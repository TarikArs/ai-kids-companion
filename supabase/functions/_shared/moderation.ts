// Moderation (OpenAI moderation API, free): what the child says or types, and what Silia is about to say.
// Child: flagged words are not sent to the tutor model; Silia brings the talk back to the homework and an « auto »
// report tells the parent. Silia: a flagged message is replaced by a neutral line before it reaches the Board.
// The check must never block homework: on any error or timeout, the text goes through.

import { admin } from './supabase.ts';

const KEY = Deno.env.get('OPENAI_API_KEY') ?? '';
const MODEL = Deno.env.get('OPENAI_MODERATION_MODEL') ?? 'omni-moderation-latest';
const TIMEOUT_MS = 2500;

export interface Verdict {
  flagged: boolean;
  categories: string[];
}

export async function moderate(text: string): Promise<Verdict> {
  const input = text.trim();
  if (!KEY || input.length < 2) return { flagged: false, categories: [] };
  try {
    const res = await fetch('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({ model: MODEL, input: input.slice(0, 4000) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error('moderation', res.status, (await res.text()).slice(0, 200));
      return { flagged: false, categories: [] };
    }
    const r = (await res.json())?.results?.[0];
    const categories = Object.entries((r?.categories ?? {}) as Record<string, boolean>)
      .filter(([, on]) => on)
      .map(([k]) => k);
    return { flagged: !!r?.flagged, categories };
  } catch (e) {
    console.error('moderation skipped', (e as Error).message);
    return { flagged: false, categories: [] };
  }
}

/** What Silia says instead: back to the homework, kindly, without repeating anything. */
const BACK_TO_HOMEWORK: Record<string, string> = {
  fr: 'On reste sur les devoirs, d’accord ? Montre-moi ton exercice ou pose-moi une question dessus.',
  en: 'Let’s stay on the homework, okay? Show me your exercise or ask me about it.',
  ar: 'نبقاو فالواجبات، واخا؟ ورّيني التمرين ولا سولني عليه.',
  fus: 'لنبقَ في الواجبات، حسنًا؟ أرني تمرينك أو اسألني عنه.',
};
export const safeLine = (lang: string | null | undefined) => BACK_TO_HOMEWORK[lang ?? 'fr'] ?? BACK_TO_HOMEWORK.fr;

/** An « auto » report the parent sees in the app (best effort). */
export async function autoReport(householdId: string, sessionId: string | null, kind: 'moderation_child' | 'moderation_tutor', message: string, categories: string[]) {
  const { error } = await admin.from('reports').insert({
    household_id: householdId,
    session_id: sessionId,
    source: 'auto',
    kind,
    message: message.slice(0, 2000),
    categories,
  });
  if (error) console.error('auto report not saved (migration?)', error.message);
}
