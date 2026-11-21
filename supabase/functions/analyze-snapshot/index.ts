// analyze-snapshot: Lina pressed « Silia, regarde » (on the Camera, or on the Board). The ONLY way a photo is read.
//
// POST { snapshot_id, image_b64?, turn? }   Caller: a member of the household.
// image_b64: the JPEG sent directly by the Camera (no Storage download). Without it (the Board's current photo, when the
// Camera did not answer within 2 s), the photo is downloaded.
//
// Flow: one fast reading of the whole page (exercises + her answers), cached on the snapshot, then:
// - a practice exercise (« Exercice similaire ») is open and this photo is her work on it -> checked against its answers;
// - the active exercise is on this page, or there is only one -> verdict on it (only when sure, see _shared/verdict.ts);
// - several exercises -> « Je vois 3 exercices sur ta page. On commence par le 1 ? » (choices on the Board and the Camera);
// - no readable page -> she is asked for a new photo.

import { encodeBase64 } from 'jsr:@std/encoding@1/base64';

import { parseTurn, turnSender } from '../_shared/broadcast.ts';
import { corsHeaders, json } from '../_shared/cors.ts';
import { checkPractice, execute, loadFocus, type HelpCtx } from '../_shared/help.ts';
import type { Decision, FocusState } from '../_shared/intent.ts';
import { gradeLabel, SPEAKING_STYLE, tutorLang } from '../_shared/language.ts';
import { logTurn, makeLog } from '../_shared/log.ts';
import { signal } from '../_shared/signals.ts';
import { DEFAULT_HINT_LANG, pageOf, READ_EFFORT, READ_MODEL, readPage, type PageContext, type PageExercise } from '../_shared/page.ts';
import { limitMessage, useQuota } from '../_shared/quota.ts';
import { admin, getCaller, isHouseholdMember } from '../_shared/supabase.ts';
import { zoomExercise } from '../_shared/zoom.ts';

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;
const inBackground = (p: Promise<unknown>) => (typeof EdgeRuntime !== 'undefined' ? EdgeRuntime.waitUntil(p) : p);

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** The words of a text, without blanks (……, ___), punctuation or one-letter bits: readings vary in those. */
const words = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^a-z0-9\u0600-\u06ff]+/)
      .filter((w) => w.length > 1),
  );
/** Share of the smaller set found in the other one (0..1): « Je trouve les nombres demandés » ~ « Trouve les nombres ». */
function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  return [...small].filter((w) => big.has(w)).length / small.size;
}
/** The printed questions only: her answers (now filled in) must not make the same exercise look different. */
const questionWords = (e: PageExercise) => words(e.items.map((i) => i.q).join(' '));

/**
 * How sure we are that `now` (new photo) is the exercise she was working on (`before`, read on the earlier photo).
 * Two readings of the same page differ: the title is worded differently, the numbering shifts when a box is or is not
 * counted, and her new answers change the lines. So several clues are added up instead of one exact match.
 */
function sameExercise(focus: FocusState, before: PageExercise | null, now: PageExercise): number {
  let score = 0;
  const label = before?.label ?? focus.label;
  if (label && now.label) score += norm(label) === norm(now.label) ? 2 : -1.5; // the printed number is the best clue
  score += 2 * overlap(words(focus.title), words(now.title));
  if (before) {
    score += 2 * overlap(questionWords(before), questionWords(now));
    score += overlap(words(before.instr ?? ''), words(now.instr ?? ''));
    if (before.r && now.r) {
      const d = Math.hypot(before.r.x + before.r.w / 2 - (now.r.x + now.r.w / 2), before.r.y + before.r.h / 2 - (now.r.y + now.r.h / 2));
      if (d < 0.15) score += 0.5; // same place on the page (the phone stays on its stand)
    }
  }
  if (now.n === focus.index) score += 0.5;
  return score;
}

/**
 * The exercise she is working on, if it is on this photo. She chose it, got help, wrote some answers and photographed
 * the page again: Silia must go on with THAT exercise, never ask « which one? » again.
 */
async function activeOnPage(focus: FocusState | null, exs: PageExercise[], log: (msg: string, data?: unknown) => void): Promise<PageExercise | null> {
  if (!focus || !exs.length) return null;
  let beforePage: PageContext | null = null;
  if (focus.snapshot_id) {
    const { data } = await admin.from('snapshots').select('exercises').eq('id', focus.snapshot_id).maybeSingle();
    beforePage = (data?.exercises as PageContext | null) ?? null;
  }
  const before = beforePage?.exercises?.find((e) => e.n === focus.index) ?? null;
  const ranked = exs.map((e) => ({ e, score: sameExercise(focus, before, e) })).sort((a, b) => b.score - a.score);
  const [best, second] = ranked;
  log('focus match', { focus: `${focus.index}. ${focus.title}`, scores: ranked.map((r) => `${r.e.n}. ${r.e.title}: ${r.score.toFixed(2)}`) });
  if (best.score >= 2 && best.score - (second?.score ?? 0) >= 0.75) return best.e;
  // Same page photographed again (same number of exercises, most titles alike): the same position is the same exercise.
  if (beforePage?.exercises?.length === exs.length) {
    const alike = exs.filter((e, i) => overlap(words(e.title), words(beforePage!.exercises[i]?.title ?? '')) >= 0.5).length;
    const same = exs.find((e) => e.n === focus.index);
    if (same && alike * 2 >= exs.length) return same;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const log = makeLog('analyze-snapshot');
  const body = (await req.json().catch(() => ({}))) as { snapshot_id?: unknown; image_b64?: unknown; turn?: unknown };
  const { snapshot_id, image_b64 } = body;
  const turn = parseTurn(body.turn);
  if (typeof snapshot_id !== 'string') return json({ error: 'snapshot_id is required' }, 400);

  const [user, { data: snap }] = await Promise.all([
    getCaller(req),
    admin.from('snapshots').select('id, household_id, session_id, storage_path').eq('id', snapshot_id).maybeSingle(),
  ]);
  if (!user) return json({ error: 'Sign in first' }, 401);
  if (!snap) return json({ error: 'Snapshot not found' }, 404);
  const [allowed, { data: session }] = await Promise.all([
    isHouseholdMember(user.id, snap.household_id),
    // '*': a column missing in the database (a migration not run yet) must not make the whole row, and the child's
    // language and name, disappear (Silia then spoke English on one turn and French on the next).
    admin.from('homework_sessions').select('*, children(name, tutor_language, grade)').eq('id', snap.session_id).maybeSingle(),
  ]);
  if (!allowed) return json({ error: 'Not allowed' }, 403);
  const child = session?.children as { name?: string; tutor_language?: string; grade?: number } | null;
  const grade = gradeLabel(child?.grade);

  const send = turnSender(`session:${snap.session_id}`, turn);
  // Daily limit of the family's plan: over it, Silia says so kindly and nothing goes to the AI.
  const quota = await useQuota(snap.household_id, 'photo', log);
  if (!quota.allowed) {
    const msg = limitMessage('photo', child?.tutor_language);
    send('tutor.say', { message_id: crypto.randomUUID(), kind: 'system', text: msg.text, language: msg.language, annotations: [] });
    return json({ error: 'daily_limit', kind: 'photo', used: quota.used, limit: quota.limit, plan: quota.plan }, 429);
  }

  // The Board shows the photo with the scan and « Je regarde ton exercice… » right away.
  send('tutor.thinking', { snapshot_id: snap.id });
  const started = Date.now();
  const t: Record<string, number> = {};
  let last = started;
  const lap = (name: string) => {
    const now = Date.now();
    t[name] = now - last;
    last = now;
  };

  try {
    let b64: string;
    if (typeof image_b64 === 'string' && image_b64.length > 1000) {
      b64 = image_b64.includes(',') ? image_b64.slice(image_b64.indexOf(',') + 1) : image_b64;
    } else {
      const { data: file, error } = await admin.storage.from('snapshots').download(snap.storage_path);
      if (error || !file) throw new Error(`download: ${error?.message}`);
      b64 = encodeBase64(new Uint8Array(await file.arrayBuffer()));
    }
    lap('download_ms');

    const setting = child?.tutor_language;
    const hintLang = setting && setting !== 'auto' ? `in ${SPEAKING_STYLE[tutorLang(setting, null)]}` : DEFAULT_HINT_LANG;
    const [reading, { focus, pending }] = await Promise.all([readPage(b64, grade, hintLang), loadFocus(snap.session_id)]);
    lap('vision_ms');
    log('reading', {
      readable: reading.readable,
      hand: reading.handBlocking,
      lang: reading.lang,
      rot: reading.rot,
      exercises: reading.exercises.map((e) => `${e.n}. ${e.title}: ${e.items.map((i) => `${i.q} -> ${i.a ?? '-'} (${i.c})`).join(' | ')}`),
      usage: reading.usage,
    });

    // Orientation is decided ONCE per session (the phone stays on its stand); the Board's rotate button can correct it.
    if (session && (session as { rotation?: number | null }).rotation === null && reading.readable) {
      await admin.from('homework_sessions').update({ rotation: reading.rot }).eq('id', snap.session_id);
      send('session.rotation', { rotation: reading.rot });
    }

    // A finger holding the page is common: the photo is used as long as exercises were read. Rejected only when there is
    // no page, or a hand hides it (nothing read).
    const usable = reading.readable && (reading.exercises.length > 0 || !reading.handBlocking);
    const page: PageContext = usable ? pageOf(reading) : { ...pageOf(reading), readable: false };
    // Saved BEFORE answering: a tap on an exercise right after uses this reading (no second reading of the page).
    await admin.from('snapshots').update({ status: usable ? 'analyzed' : 'skipped', exercises: page, page_lang: page.lang }).eq('id', snap.id);
    // Quality signal: is this the same page as the photo just before (photographed again = the first try went wrong)?
    {
      const { data: prev } = await admin
        .from('snapshots')
        .select('exercises, taken_at')
        .eq('session_id', snap.session_id)
        .neq('id', snap.id)
        .lt('taken_at', new Date().toISOString())
        .order('taken_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      const titles = (p: PageContext | null | undefined) => new Set((p?.exercises ?? []).map((e) => e.title.toLowerCase().trim()));
      const before = titles((prev as { exercises?: PageContext } | null)?.exercises);
      const now = titles(page);
      const shared = [...now].filter((x) => before.has(x)).length;
      signal(
        { session: { id: snap.session_id, household_id: snap.household_id }, snap: { id: snap.id }, log },
        'photo',
        {
          usable,
          exercises: page.exercises.length,
          same_page: now.size > 0 && shared >= Math.ceil(now.size / 2),
          since_prev_s: prev ? Math.round((Date.now() - Date.parse((prev as { taken_at: string }).taken_at)) / 1000) : null,
        },
        { model: READ_MODEL },
      );
    }
    if (!usable) send('snapshot.rejected', { snapshot_id: snap.id, reason: reading.handBlocking ? 'hand_blocking' : 'no_page' });

    const c: HelpCtx = {
      session: { id: snap.session_id, household_id: snap.household_id },
      topic: `session:${snap.session_id}`,
      turn,
      grade,
      childName: child?.name?.trim() || null,
      advanced: Number(child?.grade ?? 1) >= 4,
      setting,
      snap: { id: snap.id, storage_path: snap.storage_path, exercises: page },
      photoB64: b64,
      page,
      focus,
      pending,
      log,
    };
    const exs = page.exercises;
    const target = (await activeOnPage(focus, exs, log)) ?? (exs.length === 1 ? exs[0] : null);
    const decision: Decision = !usable
      ? { do: 'unreadable', why: reading.handBlocking ? 'hand' : 'no page' }
      : !exs.length
        ? { do: 'no_exercise' }
        : target
          ? { do: 'help', action: 'correct', exercise: target, focusChanged: focus?.index !== target.n }
          : { do: 'ask_which', action: 'correct', reason: 'several' };
    // After « Exercice similaire »: is this photo her work on that practice? Then it is checked against its answers.
    const outcome = (usable ? await checkPractice(c) : null) ?? (await execute(c, decision, 'tap'));
    lap('answer_ms');
    // Several exercises and she must choose: while she reads the list, every exercise is read again from its zoom
    // (zoom.ts) and saved, so the correction after her choice does not wait for it (it took up to 30 s).
    if (outcome.done === 'ask_which') {
      inBackground(
        (async () => {
          const zoomed = await Promise.all(page.exercises.map((e) => zoomExercise(e, async () => b64, grade, log)));
          if (zoomed.every((z, i) => z === page.exercises[i])) return;
          // Saved only if no other request changed the reading meanwhile (a tap already zoomed one exercise).
          const { data: now } = await admin.from('snapshots').select('exercises').eq('id', snap.id).maybeSingle();
          const current = ((now as { exercises?: PageContext } | null)?.exercises ?? page) as PageContext;
          const merged = { ...current, exercises: current.exercises.map((e) => (e.z ? e : (zoomed.find((z) => z.n === e.n) ?? e))) };
          await admin.from('snapshots').update({ exercises: merged }).eq('id', snap.id);
          log('zoom prewarm', { exercises: zoomed.filter((z) => z.z).map((z) => z.n) });
        })().catch((err) => log('zoom prewarm failed', (err as Error).message)),
      );
    }

    const ms = Date.now() - started;
    logTurn({
      fn: 'analyze-snapshot',
      session_id: snap.session_id,
      household_id: snap.household_id,
      turn_id: turn?.id ?? null,
      ms,
      timings: t,
      model: READ_MODEL,
      effort: READ_EFFORT,
      usage: reading.usage,
      outcome: outcome.done,
      extra: { exercises: exs.length, image_kb: Math.round((b64.length * 0.75) / 1000) },
    });
    return json({ ...outcome, exercises: exs.length, ms, timings: t });
  } catch (e) {
    console.error(e);
    await admin.from('snapshots').update({ status: 'failed' }).eq('id', snap.id);
    await send('tutor.say', { message_id: crypto.randomUUID(), kind: 'system', text: '', language: 'fr', annotations: [] });
    return json({ error: (e as Error).message }, 500);
  }
});
