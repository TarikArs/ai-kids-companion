import type { DeviceRole, SessionSummary } from '@hc/shared';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, AppState, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { lockGate } from '@/components/parent-gate';
import { FocusPressable as Pressable } from '@/components/focus-pressable';
import { Icon } from '@/components/icons';
import { Chunky, HandCaption, NotebookPage, PaperSwitch, Polaroid, Spiral, StickyTabs } from '@/components/paper';
import { Avatar } from '@/features/board/avatar';
import { font, hardShadow, paper } from '@/lib/paper-theme';
import { StatusBar } from 'expo-status-bar';
import { Button, ErrorText } from '@/components/ui';
import { ReportSheet } from '@/components/report-sheet';
import { useAppStore } from '@/lib/store';
import { forgetPhoto } from '@/lib/photo';
import { usePlan } from '@/lib/plan';
import { functionError, supabase } from '@/lib/supabase';
import { colors, radius, space } from '@/lib/theme';
import { TUTOR_NAME } from '@/lib/tutor';
import { APP_LANGS, applyFamilyLang, dateLocale, systemLang, t } from '@/lib/i18n';

export type TutorLanguage = 'auto' | 'fr' | 'ar' | 'fus' | 'en';

export interface Household {
  id: string;
  name: string;
  children: { id: string; name: string; tutor_language: TutorLanguage; grade: number }[];
}

type Child = Household['children'][number];

export const GRADES: { value: number; label: string }[] = [
  { value: 1, label: '1re année' },
  { value: 2, label: '2e année' },
  { value: 3, label: '3e année' },
  { value: 4, label: '4e année' },
  { value: 5, label: '5e année' },
  { value: 6, label: '6e année' },
  { value: 7, label: 'Collège' },
];

const LANGUAGES: { value: TutorLanguage; label: string; hint: string }[] = [
  { value: 'auto', label: 'Auto', hint: 'Suit la page : français, ou arabe classique pour une page en arabe' },
  { value: 'fr', label: 'Français', hint: 'Toujours en français' },
  { value: 'fus', label: 'العربية', hint: 'Arabe classique (fusha)' },
  { value: 'ar', label: 'Darija', hint: 'Arabe marocain' },
  { value: 'en', label: 'English', hint: 'Always in English' },
];

interface Device {
  id: string;
  role: DeviceRole;
  name: string | null;
  created_at: string;
  last_seen_at: string | null;
}

interface PairCode {
  code: string;
  role: DeviceRole;
  /** When the code was created, on the server's clock: a device of this role linked since then used it. */
  since: number;
  /** End of the code, on this phone's clock. */
  until: number;
  state: 'waiting' | 'linked' | 'expired';
}

/** Same as CODE_TTL_MINUTES (functions/pair-device) and the text on the card. */
const CODE_TTL_MS = 10 * 60_000;
const PAIR_POLL_MS = 3000;
/** A check without an answer is given up after this (long enough for a slow connection), so that the next one can run. */
const PAIR_READ_TIMEOUT_MS = 20_000;

const ROLE: Record<DeviceRole, { title: string; icon: string; hint: string }> = {
  board: { title: 'Tableau', icon: '📺', hint: 'TV ou tablette : Silia parle et montre la page' },
  camera: { title: 'Caméra', icon: '📷', hint: 'Le téléphone au-dessus du cahier (une seule par famille)' },
};

type Sheet = { kind: 'grade' | 'lang' | 'name'; child: Child } | { kind: 'device'; device: Device } | { kind: 'add' } | { kind: 'appLang' } | null;

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' });
const longDate = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'short' });
/** The device's name, without the old automatic names (« Tableau », « Caméra ») that only repeated its role. */
const deviceLabel = (d: { name: string | null }) => (d.name && !/^(tableau|caméra|camera|board)$/i.test(d.name.trim()) ? d.name.trim() : '');
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Parent space: two tabs. Accueil = start the homework, last session, devices. Réglages = everything else. */
export function ParentHome({ household, onSignOut, onChanged }: { household: Household; onSignOut: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<'home' | 'settings'>('home');
  /** The phone's own navigation bar (buttons or gesture bar): the tabs sit above it. */
  const insets = useSafeAreaInsets();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  /** The device list was read at least once: before, « no Board » is not known. */
  const [devicesRead, setDevicesRead] = useState(false);
  const [pairCode, setPairCode] = useState<PairCode | null>(null);
  /** The code being created. Cancelled when the card it would replace is closed: it is not shown then. */
  const pairRequest = useRef<{ role: DeviceRole; cancelled: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState<{ started_at: string; summary: SessionSummary } | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  /** Household switches: Silia's voice, and « Un seul téléphone ». null = not loaded. */
  const [voiceOn, setVoiceOn] = useState<boolean | null>(null);
  const [soloOn, setSoloOn] = useState<boolean | null>(null);
  const [solutionOn, setSolutionOn] = useState<boolean | null>(null);
  /** The family's plan and today's use (free at launch; plans are changed in the database). */
  const { plan } = usePlan(household.id);
  /** « Signaler ce bilan ». */
  const [reportSheet, setReportSheet] = useState(false);
  const [askOut, setAskOut] = useState(false);
  /** What the moderation check stopped this week (something the child said, or Silia was about to say). */
  const [alerts, setAlerts] = useState<{ created_at: string; kind: string; message: string }[]>([]);
  useEffect(() => {
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    supabase
      .from('reports')
      .select('created_at, kind, message')
      .eq('household_id', household.id)
      .eq('source', 'auto')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(5)
      .then(({ data }) => setAlerts((data as typeof alerts | null) ?? []));
  }, [household.id]);
  const count = (k: 'photo' | 'audio' | 'prompt') => {
    const limit = plan?.limits[k];
    return limit == null ? String(plan?.used[k] ?? 0) : `${plan?.used[k] ?? 0}/${limit}`;
  };
  const [email, setEmail] = useState('');
  const setDevice = useAppStore((s) => s.setDevice);
  const setRole = useAppStore((s) => s.setRole);
  const appLangSetting = useAppStore((s) => s.appLang);
  const setAppLang = useAppStore((s) => s.setAppLang);
  const child = household.children[0];

  useEffect(() => {
    supabase
      .from('households')
      .select('voice_enabled, solo_mode, solution_enabled, app_lang')
      .eq('id', household.id)
      .maybeSingle()
      .then(({ data }) => {
        const h = data as { voice_enabled?: boolean; solo_mode?: boolean; solution_enabled?: boolean } | null;
        setVoiceOn(h?.voice_enabled !== false);
        setSoloOn(h?.solo_mode === true);
        applyFamilyLang((data as { app_lang?: string } | null)?.app_lang);
        setSolutionOn(h?.solution_enabled === true);
      });
    // Report of the latest finished session (written by Silia at « Terminer »).
    supabase
      .from('homework_sessions')
      .select('started_at, summary')
      .eq('household_id', household.id)
      .not('summary', 'is', null)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (data?.summary) setReport(data as { started_at: string; summary: SessionSummary });
      });
    // No « Terminer » any more: the latest session is summed up here, once it has been idle for 20 min (the server checks).
    supabase
      .from('homework_sessions')
      .select('id, started_at, summary')
      .eq('household_id', household.id)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(async ({ data: last }) => {
        if (!last) return; // the server returns the saved report when nothing new happened since
        const { data: sum } = await supabase.functions.invoke('session-summary', { body: { session_id: last.id, quiet: true } });
        if (sum && (sum as SessionSummary).parent_text) setReport({ started_at: last.started_at, summary: sum as SessionSummary });
      });
    supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ''));
  }, [household.id]);

  /** The linked devices, or null if they could not be read. `quiet`: no error on screen (background checks). */
  const loadDevices = useCallback(async (quiet = false, signal?: AbortSignal): Promise<Device[] | null> => {
    let query = supabase
      .from('devices')
      .select('id, role, name, created_at, last_seen_at')
      .eq('household_id', household.id)
      .is('revoked_at', null)
      .order('created_at');
    if (signal) query = query.abortSignal(signal);
    const { data, error: e } = await query;
    if (e) {
      if (!quiet) setError(e.message);
      return null;
    }
    const list: Device[] = data ?? [];
    setDevices(list);
    setDevicesRead(true);
    return list;
  }, [household.id]);

  useEffect(() => {
    loadDevices();
  }, [loadDevices]);

  // While a code is on screen: look for the newly linked device until it appears or the code expires.
  useEffect(() => {
    if (pairCode?.state !== 'waiting') return;
    const { code, role, since, until } = pairCode;
    let stopped = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (state: 'linked' | 'expired') => setPairCode((p) => (p?.code === code ? { ...p, state } : p));
    const check = async () => {
      if (running) return;
      running = true;
      clearTimeout(timer);
      const abort = new AbortController();
      let giveUp: ReturnType<typeof setTimeout> | undefined;
      // A race, not only the signal: it does not stop the session refresh that comes before the request.
      const timeout = new Promise<null>((resolve) => {
        giveUp = setTimeout(() => {
          resolve(null);
          abort.abort();
        }, PAIR_READ_TIMEOUT_MS);
      });
      const list = await Promise.race([loadDevices(true, abort.signal), timeout]);
      clearTimeout(giveUp);
      running = false;
      if (stopped) return;
      // last_seen_at is written only when a code is claimed, also for a device that keeps its id
      if (list?.some((d) => d.role === role && Date.parse(d.last_seen_at ?? '') >= since)) return finish('linked');
      if (Date.now() >= until) return finish('expired');
      timer = setTimeout(check, PAIR_POLL_MS);
    };
    timer = setTimeout(check, PAIR_POLL_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void check();
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      sub.remove();
    };
  }, [pairCode, loadDevices]);

  /** This phone becomes the Camera (and the Board too with « Un seul téléphone »). « Parent » on the Camera comes back here. */
  function startHomework() {
    lockGate();
    setDevice({ id: `parent:${household.id}`, householdId: household.id, role: 'camera', viaParent: true });
    setRole('camera');
    router.replace('/camera');
  }

  async function setHouseholdFlag(column: 'voice_enabled' | 'solo_mode' | 'solution_enabled', on: boolean) {
    const set = column === 'voice_enabled' ? setVoiceOn : column === 'solo_mode' ? setSoloOn : setSolutionOn;
    set(on);
    const { error: e } = await supabase
      .from('households')
      .update({ [column]: on })
      .eq('id', household.id);
    if (e) {
      set(!on);
      setError(e.message);
    }
  }

  async function updateChild(childId: string, patch: { grade?: number; tutor_language?: TutorLanguage; name?: string }) {
    const { error: e } = await supabase.from('children').update(patch).eq('id', childId);
    if (e) setError(e.message);
    onChanged();
  }

  async function addDevice(role: DeviceRole) {
    setSheet(null);
    setBusy(true);
    setError('');
    const request = { role, cancelled: false };
    pairRequest.current = request;
    const { data, error: e } = await supabase.functions.invoke('pair-device', { body: { action: 'create', household_id: household.id, role } });
    setBusy(false);
    pairRequest.current = null;
    if (request.cancelled) return;
    if (e) return setError(await functionError(e));
    // `since` uses only server times, `until` only this phone's: their clocks may differ.
    setPairCode({ code: data.code, role, since: Date.parse(data.expires_at) - CODE_TTL_MS, until: Date.now() + CODE_TTL_MS, state: 'waiting' });
  }

  async function renameDevice(id: string, name: string) {
    setSheet(null);
    const { error: e } = await supabase
      .from('devices')
      .update({ name: name.slice(0, 60) })
      .eq('id', id);
    if (e) setError(e.message);
    loadDevices();
  }

  async function revoke(id: string) {
    setSheet(null);
    const { error: e } = await supabase.from('devices').update({ revoked_at: new Date().toISOString() }).eq('id', id);
    if (e) setError(e.message);
    loadDevices();
  }

  const hasCamera = devices.some((d) => d.role === 'camera');
  const hasBoard = devices.some((d) => d.role === 'board');
  /** What to do once the device is linked ('' = nothing to add). */
  const nextStep =
    pairCode?.role === 'board' && !hasCamera
      ? 'Maintenant, appuie sur «\u00a0Commencer les devoirs\u00a0» et pose ce téléphone au-dessus du cahier.'
      : hasCamera && hasBoard
        ? 'Tout est prêt pour les devoirs.'
        : pairCode?.role === 'camera' && !hasBoard && soloOn === false
          ? 'Il manque le Tableau\u00a0: appuie sur «\u00a0Lier un appareil\u00a0», puis «\u00a0Tableau\u00a0».'
          : '';
  const hour = new Date().getHours();

  /** Deletes the parent's account and the family's data (asked twice: it cannot be undone). */
  async function deleteAccount() {
    const warning = t('Toutes les données de la famille seront supprimées : enfants, photos, bilans, appareils. C’est définitif.');
    const ok = await confirmDanger(t('Supprimer mon compte'), warning, t('Supprimer'));
    if (!ok) return;
    setError('');
    const { error: e } = await supabase.functions.invoke('delete-account', { body: { confirm: 'DELETE' } });
    if (e) {
      setError(await functionError(e));
      return;
    }
    forgetPhoto();
    await supabase.auth.signOut();
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />
      <Spiral />
      <StickyTabs
        tabs={[
          { key: 'home', label: t('Accueil'), icon: 'home', color: paper.stickyYellow },
          { key: 'settings', label: t('Réglages'), icon: 'gear', color: paper.stickyBlue },
        ]}
        value={tab}
        onChange={setTab}
      />
      <NotebookPage fill top={20} style={styles.page}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 48 }]} keyboardShouldPersistTaps="handled">
          {tab === 'home' ? (
            <>
              <View style={styles.header}>
                <Polaroid caption={TUTOR_NAME} width={92} tilt={-5} clip={false}>
                  <Avatar mood="idle" />
                </Polaroid>
                <View style={{ flex: 1 }}>
                  <Text style={styles.family}>{household.name}</Text>
                  <Text style={styles.hello}>{t(hour >= 17 || hour < 4 ? 'Bonsoir !' : 'Bonjour !')}</Text>
                </View>
              </View>

              {pairCode ? (
                <View style={[styles.group, styles.codeCard, pairCode.state === 'linked' && { backgroundColor: paper.stickyGreen }]}>
                  {pairCode.state === 'waiting' ? (
                    <>
                      <Text style={styles.codeLabel}>{t(pairCode.role === 'board' ? 'Sur le Tableau, tape ce code' : 'Sur la Caméra, tape ce code')}</Text>
                      <Text style={styles.code} selectable>
                        {pairCode.code.slice(0, 3)} {pairCode.code.slice(3)}
                      </Text>
                      <Text style={styles.sub}>{t('Valable 10 minutes, une seule fois.')}</Text>
                    </>
                  ) : null}
                  {/* stays mounted from one state to the next, so that screen readers announce the change */}
                  <View aria-live="polite" style={styles.codeStatus}>
                    {pairCode.state === 'waiting' ? (
                      <Text style={styles.sub}>{t('J’attends l’autre appareil…')}</Text>
                    ) : pairCode.state === 'linked' ? (
                      <>
                        <Text style={styles.codeLabel}>{t(pairCode.role === 'board' ? '✓ Le Tableau est relié !' : '✓ La Caméra est reliée !')}</Text>
                        {nextStep ? <Text style={[styles.sub, styles.codeNext]}>{t(nextStep)}</Text> : null}
                      </>
                    ) : (
                      <Text style={styles.codeLabel}>{t('Ce code a expiré.')}</Text>
                    )}
                  </View>
                  <ErrorText>{error}</ErrorText>
                  {pairCode.state === 'expired' ? <Button label={t('Nouveau code')} onPress={() => addDevice(pairCode.role)} loading={busy} /> : null}
                  <Button
                    label={t('Fermer')}
                    variant="light"
                    onPress={() => {
                      // not another device's code: that one is still wanted
                      if (pairRequest.current?.role === pairCode.role) pairRequest.current.cancelled = true;
                      setPairCode(null);
                      setError('');
                      loadDevices(true);
                    }}
                  />
                </View>
              ) : null}

              {/* the one main action; hidden while a code waits: leaving this screen would lose the code */}
              {!pairCode || pairCode.state === 'linked' ? (
                <Chunky onPress={startHomework} color="yellow" depth={6} radius={20} style={styles.start}>
                  <View style={styles.startIcon}>
                    <Icon name="camera" size={30} color={paper.ink} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.startTitle}>{t('Commencer les devoirs')}</Text>
                    <Text style={styles.startSub}>
                      {child ? t('Avec {name} · ', { name: child.name }) : ''}
                      {t(soloOn || (devicesRead && !hasBoard) ? 'ce téléphone fait tout' : 'ce téléphone devient la Caméra')}
                    </Text>
                  </View>
                  <Text style={[styles.chevron, { color: paper.ink }]}>➜</Text>
                </Chunky>
              ) : null}

              {alerts.length ? (
                <View style={[styles.aiCard, styles.alertCard]}>
                  <Icon name="flag" size={20} color="#D63B30" />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text style={styles.aiText}>
                      {t(
                        'Cette semaine, {name} a écarté {n} message(s) qui ne convenaient pas à un enfant (dernier : {date}). Parlez-en avec votre enfant si besoin.',
                        {
                          name: TUTOR_NAME,
                          n: alerts.length,
                          date: longDate(alerts[0].created_at),
                        },
                      )}
                    </Text>
                    <Text style={styles.sub} numberOfLines={2}>
                      {alerts[0].kind === 'moderation_child' ? t('Ce que l’enfant a dit :') : t('Réponse retenue :')} « {alerts[0].message} »
                    </Text>
                  </View>
                </View>
              ) : null}

              {/* Silia is an AI: a help, not the one in charge of the child's learning */}
              <View style={styles.aiCard}>
                <Icon name="info" size={20} color={paper.ink} />
                <Text style={styles.aiText}>
                  {t(
                    '{name} est une IA : elle peut mal lire une photo ou se tromper. Vérifie ses corrections : c’est une aide aux devoirs, elle ne remplace ni l’enseignant ni toi.',
                    { name: TUTOR_NAME },
                  )}
                </Text>
              </View>

              {report ? (
                <>
                  <HandCaption>{t('DERNIÈRE SÉANCE')}</HandCaption>
                  <View style={[styles.group, styles.pad]}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.rowTitle}>{capital(longDate(report.summary.last_at ?? report.started_at))}</Text>
                      <Text style={styles.sub}>{report.summary.minutes} min</Text>
                    </View>
                    <View style={styles.stats}>
                      <Stat value={report.summary.right} label={t('justes')} color="#1E8E4E" note={paper.stickyGreen} tilt={-2} />
                      <Stat value={report.summary.wrong} label={t('à revoir')} color="#D63B30" note={paper.stickyPink} tilt={1.5} />
                      <Stat value={report.summary.answers} label={t('vérifiées')} color={paper.ink} note={paper.stickyBlue} tilt={-1} />
                    </View>
                    <Text style={styles.report} numberOfLines={reportOpen ? undefined : 2}>
                      {report.summary.parent_text}
                    </Text>
                    {reportOpen ? <Text style={styles.sub}>{t('Bilan préparé par une IA : il peut contenir des erreurs.')}</Text> : null}
                    {reportOpen ? (
                      <Pressable accessibilityRole="button" onPress={() => setReportSheet(true)}>
                        <Text style={[styles.link, { color: '#B23A2E' }]}>{t('Signaler ce bilan')}</Text>
                      </Pressable>
                    ) : null}
                    <Pressable accessibilityRole="button" onPress={() => setReportOpen((v) => !v)}>
                      <Text style={styles.link}>{t(reportOpen ? 'Réduire' : 'Voir le bilan ›')}</Text>
                    </Pressable>
                  </View>
                </>
              ) : null}

              <HandCaption>{t('APPAREILS')}</HandCaption>
              {devices.length ? (
                <View style={styles.group}>
                  {devices.map((d, i) => (
                    <Row
                      key={d.id}
                      first={i === 0}
                      icon={ROLE[d.role].icon}
                      title={`${t(ROLE[d.role].title)}${deviceLabel(d) ? ` · ${deviceLabel(d)}` : ''}`}
                      sub={t('relié le {date}', { date: shortDate(d.created_at) })}
                      onPress={() => setSheet({ kind: 'device', device: d })}
                    />
                  ))}
                </View>
              ) : null}
              <Pressable accessibilityRole="button" onPress={() => setSheet({ kind: 'add' })} disabled={busy} style={styles.addDevice}>
                <Text style={styles.addDeviceText}>{t(busy ? 'Un instant…' : '＋  Lier un appareil (TV, tablette, téléphone)')}</Text>
              </Pressable>
              {pairCode ? null : <ErrorText>{error}</ErrorText>}
            </>
          ) : (
            <>
              <Text style={styles.pageTitle}>{t('Réglages')}</Text>

              {household.children.map((c) => {
                return (
                  <View key={c.id} style={{ gap: space.sm }}>
                    <HandCaption>{c.name.toUpperCase()}</HandCaption>
                    <View style={styles.group}>
                      <Row
                        first
                        icon="🎒"
                        title={t('Classe')}
                        value={t(GRADES.find((g) => g.value === (c.grade ?? 1))?.label ?? '')}
                        onPress={() => setSheet({ kind: 'grade', child: c })}
                      />
                      <Row icon="✏️" title={t('Prénom')} value={c.name} onPress={() => setSheet({ kind: 'name', child: c })} />
                    </View>
                  </View>
                );
              })}

              {/* one place for what Silia speaks, the app's own language, and whether she speaks aloud */}
              <HandCaption>{t('Langues et voix')}</HandCaption>
              <View style={styles.group}>
                {household.children.map((c, i) => {
                  const lang = LANGUAGES.find((l) => l.value === (c.tutor_language ?? 'auto')) ?? LANGUAGES[0];
                  return (
                    <Row
                      key={c.id}
                      first={i === 0}
                      icon="🗣️"
                      title={
                        household.children.length > 1
                          ? `${t('Langue de {name}', { name: TUTOR_NAME })} · ${c.name}`
                          : t('Langue de {name}', { name: TUTOR_NAME })
                      }
                      sub={t(lang.hint)}
                      value={t(lang.label)}
                      onPress={() => setSheet({ kind: 'lang', child: c })}
                    />
                  );
                })}
                <Row
                  icon="🌐"
                  title={t("Langue de l'app")}
                  sub={t('Boutons et écrans · tous les appareils de la famille')}
                  value={appLangSetting === 'system' ? t('Téléphone') : APP_LANGS.find((l) => l.value === appLangSetting)?.label}
                  onPress={() => setSheet({ kind: 'appLang' })}
                />
                <Row
                  icon="🔊"
                  title={t('{name} parle à voix haute', { name: TUTOR_NAME })}
                  sub={t(voiceOn === false ? 'Coupé : elle écrit seulement au Tableau' : 'Activé : les phrases déjà dites sont gratuites')}
                  right={voiceOn === null ? null : <Switch on={voiceOn} onChange={(on) => setHouseholdFlag('voice_enabled', on)} />}
                />
              </View>

              <HandCaption>{t('UTILISATION')}</HandCaption>
              <View style={styles.group}>
                <Row
                  first
                  icon="📱"
                  title={t('Un seul téléphone')}
                  sub={t('Pas de télé ni de tablette : après la photo, le téléphone devient le Tableau')}
                  right={soloOn === null ? null : <Switch on={soloOn} onChange={(on) => setHouseholdFlag('solo_mode', on)} />}
                />
                <Row
                  icon="🔑"
                  title={t('Solution')}
                  sub={t('Un bouton « Solution » sur le Tableau : {name} écrit les bonnes réponses et explique', { name: TUTOR_NAME })}
                  right={solutionOn === null ? null : <Switch on={solutionOn} onChange={(on) => setHouseholdFlag('solution_enabled', on)} />}
                />
              </View>

              <HandCaption>{t('COMPTE')}</HandCaption>
              <View style={styles.group}>
                {email ? <Row first icon="✉️" title={email} /> : null}
                {plan ? (
                  <Row
                    icon="⭐"
                    first={!email}
                    title={t('Forfait {name}', { name: t(plan.name) })}
                    sub={t('Aujourd’hui : {p} photos · {a} messages vocaux · {q} demandes', { p: count('photo'), a: count('audio'), q: count('prompt') })}
                  />
                ) : null}
                <Row first={!email && !plan} title={t('Se déconnecter')} danger onPress={() => setAskOut(true)} />
              </View>
              <View style={styles.group}>
                <Row first icon="📄" title={t('Conditions d’utilisation')} onPress={() => router.push('/terms')} />
                <Row icon="🔒" title={t('Politique de confidentialité')} onPress={() => router.push('/privacy')} />
                <Row
                  icon="🗑️"
                  title={t('Supprimer mon compte')}
                  sub={t('Toutes les données de la famille seront supprimées : enfants, photos, bilans, appareils. C’est définitif.')}
                  danger
                  onPress={deleteAccount}
                />
              </View>
              <ErrorText>{error}</ErrorText>
            </>
          )}
        </ScrollView>
      </NotebookPage>

      <SheetView sheet={sheet} bottom={insets.bottom} onClose={() => setSheet(null)}>
        {sheet?.kind === 'grade' ? (
          <Choices
            title={t('Classe')}
            hint={t('{name} parle et explique au niveau de {child}.', { name: TUTOR_NAME, child: sheet.child.name })}
            options={GRADES.map((g) => ({ value: g.value, label: t(g.label) }))}
            value={sheet.child.grade ?? 1}
            onChange={(grade) => {
              setSheet(null);
              updateChild(sheet.child.id, { grade });
            }}
          />
        ) : sheet?.kind === 'lang' ? (
          <Choices
            title={t('Langue de {name}', { name: TUTOR_NAME })}
            hint={t('La langue dans laquelle {name} parle à {child}. Le Tableau change tout de suite.', { name: TUTOR_NAME, child: sheet.child.name })}
            options={LANGUAGES.map((l) => ({ value: l.value, label: t(l.label), sub: t(l.hint) }))}
            value={sheet.child.tutor_language ?? 'auto'}
            onChange={(tutor_language) => {
              setSheet(null);
              updateChild(sheet.child.id, { tutor_language });
            }}
          />
        ) : sheet?.kind === 'name' ? (
          <NameEdit
            name={sheet.child.name}
            onSave={(name) => {
              setSheet(null);
              updateChild(sheet.child.id, { name });
            }}
          />
        ) : sheet?.kind === 'device' ? (
          <View style={{ gap: space.md }}>
            <Text style={styles.sheetTitle}>
              {ROLE[sheet.device.role].icon} {t(ROLE[sheet.device.role].title)}
              {deviceLabel(sheet.device) ? ` · ${deviceLabel(sheet.device)}` : ''}
            </Text>
            <NameEdit
              key={sheet.device.id}
              title={t("Nom de l'appareil")}
              placeholder={t('TV du salon')}
              name={deviceLabel(sheet.device)}
              onSave={(name) => renameDevice(sheet.device.id, name)}
            />
            <Text style={styles.sub}>
              {t('Relié le {date}. Retiré, il devra être relié à nouveau avec un code.', { date: shortDate(sheet.device.created_at) })}
            </Text>
            <Button label={t('Retirer cet appareil')} variant="secondary" onPress={() => revoke(sheet.device.id)} />
          </View>
        ) : sheet?.kind === 'add' ? (
          <View style={{ gap: space.md }}>
            <Text style={styles.sheetTitle}>{t('Lier un appareil')}</Text>
            <Text style={styles.sub}>{t('Un code s’affiche ici : tape-le sur l’autre appareil, dans l’app Cahio.')}</Text>
            <View style={styles.group}>
              {(['board', 'camera'] as const).map((role, i) => {
                const blocked = role === 'camera' && hasCamera;
                return (
                  <Row
                    key={role}
                    first={i === 0}
                    icon={ROLE[role].icon}
                    title={t(ROLE[role].title)}
                    sub={t(blocked ? 'Une caméra est déjà reliée (une seule par famille)' : ROLE[role].hint)}
                    onPress={blocked ? undefined : () => addDevice(role)}
                  />
                );
              })}
            </View>
          </View>
        ) : sheet?.kind === 'appLang' ? (
          <Choices
            title={t("Langue de l'app")}
            hint={t('Boutons et écrans de l’app, sur tous les appareils de la famille. Silia garde sa propre langue.')}
            options={APP_LANGS.map((l) => ({
              value: l.value,
              label: l.value === 'system' ? `${t(l.label)} · ${APP_LANGS.find((x) => x.value === systemLang())?.label}` : l.label,
            }))}
            value={appLangSetting}
            onChange={async (lang) => {
              setSheet(null);
              // For the whole family: the Board and the Camera follow (they reload in that language).
              const { error: e } = await supabase.from('households').update({ app_lang: lang }).eq('id', household.id);
              if (e) setError(e.message);
              setAppLang(lang);
            }}
          />
        ) : null}
      </SheetView>
      <ReportSheet
        visible={reportSheet}
        onClose={() => setReportSheet(false)}
        message={report?.summary.parent_text ?? ''}
        householdId={household.id}
        source="parent"
      />
      {/* Asks first: a single tap must not sign the parent out. */}
      <ConfirmDialog
        visible={askOut}
        title={t('Se déconnecter\u00a0?')}
        message={t('Il faudra ton e-mail et ton mot de passe pour te reconnecter.')}
        confirmLabel={t('Se déconnecter')}
        icon="logout"
        onCancel={() => setAskOut(false)}
        onConfirm={() => {
          setAskOut(false);
          onSignOut();
        }}
      />
    </SafeAreaView>
  );
}

function Stat({ value, label, color, note, tilt }: { value: number; label: string; color: string; note: string; tilt: number }) {
  return (
    <View style={[styles.stat, { backgroundColor: note, transform: [{ rotate: `${tilt}deg` }] }]}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

/** One line of a grouped list: icon, title (+ small text), value or control, chevron when it opens something. */
function Row({
  icon,
  title,
  sub,
  value,
  right,
  onPress,
  first = false,
  danger = false,
}: {
  icon?: string;
  title: string;
  sub?: string;
  value?: string;
  right?: ReactNode;
  onPress?: () => void;
  first?: boolean;
  danger?: boolean;
}) {
  const body = (
    <>
      {icon ? <Text style={styles.rowIcon}>{icon}</Text> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[styles.rowLabel, danger && { color: '#D63B30' }]} numberOfLines={1}>
          {title}
        </Text>
        {sub ? <Text style={styles.rowSub}>{sub}</Text> : null}
      </View>
      {value ? (
        <Text style={styles.rowValue} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {right}
      {onPress && !right && !danger ? <Text style={styles.chevron}>›</Text> : null}
    </>
  );
  return (
    <View>
      {first ? null : <View style={styles.sep} />}
      {onPress ? (
        <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.75 }]}>
          {body}
        </Pressable>
      ) : (
        <View style={styles.row}>{body}</View>
      )}
    </View>
  );
}

function Switch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return <PaperSwitch on={on} onChange={onChange} />;
}

/** One choice = one sheet from the bottom. */
function SheetView({ sheet, bottom, onClose, children }: { sheet: Sheet; bottom: number; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={!!sheet} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Fermer')} onPress={onClose} style={styles.backdrop} />
      <View style={[styles.sheet, { paddingBottom: Math.max(bottom, 8) + space.lg }]}>
        <Spiral rings={9} />
        {children}
        <Button label={t('Fermer')} variant="ghost" onPress={onClose} />
      </View>
    </Modal>
  );
}

function Choices<T extends string | number>({
  title,
  hint,
  options,
  value,
  onChange,
}: {
  title: string;
  hint: string;
  options: { value: T; label: string; sub?: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={{ gap: space.md }}>
      <Text style={styles.sheetTitle}>{title}</Text>
      <Text style={styles.sub}>{hint}</Text>
      <View style={styles.group}>
        {options.map((o, i) => (
          <View key={String(o.value)}>
            {i ? <View style={styles.sep} /> : null}
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: o.value === value }}
              onPress={() => onChange(o.value)}
              style={({ pressed }) => [styles.row, pressed && { opacity: 0.75 }]}
            >
              <View style={[styles.radio, o.value === value && styles.radioOn]} />
              <View style={{ flex: 1 }}>
                <Text style={styles.rowLabel}>{o.label}</Text>
                {o.sub ? <Text style={styles.rowSub}>{o.sub}</Text> : null}
              </View>
            </Pressable>
          </View>
        ))}
      </View>
    </View>
  );
}

function NameEdit({ name, onSave, title, placeholder }: { name: string; onSave: (name: string) => void; title?: string; placeholder?: string }) {
  const [value, setValue] = useState(name);
  const ok = value.trim().length > 0 && value.trim() !== name;
  return (
    <View style={{ gap: space.md }}>
      <Text style={styles.sheetTitle}>{title ?? t('Prénom')}</Text>
      <TextInput
        value={value}
        onChangeText={setValue}
        autoFocus={!title}
        maxLength={40}
        style={styles.input}
        placeholder={placeholder ?? t('Prénom')}
        placeholderTextColor={paper.inkFaint}
      />
      <Button label={t('Enregistrer')} onPress={() => ok && onSave(value.trim())} disabled={!ok} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: paper.page },
  page: { borderTopWidth: 2, borderColor: paper.ink },
  content: { paddingLeft: 46, paddingRight: 20, paddingTop: space.lg, gap: space.md, width: '100%', maxWidth: 560, alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.xs },
  family: { ...font.medium, color: paper.inkSoft, fontSize: 15 },
  hello: { ...font.bold, color: paper.ink, fontSize: 30 },
  pageTitle: { ...font.bold, color: paper.ink, fontSize: 32, marginTop: space.xs },
  start: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 18, paddingHorizontal: 16, marginVertical: space.sm },
  startIcon: {
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 2.5,
    borderColor: paper.ink,
    backgroundColor: paper.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  startTitle: { ...font.bold, color: paper.ink, fontSize: 22 },
  startSub: { ...font.medium, color: paper.ink, fontSize: 14 },
  caption: { ...font.hand, color: paper.blueInk, fontSize: 24 },
  group: { backgroundColor: paper.card, borderRadius: 10, borderWidth: 2, borderColor: paper.ink, ...hardShadow(4) },
  pad: { padding: space.md, gap: space.md },
  rowBetween: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm },
  rowTitle: { ...font.bold, color: paper.ink, fontSize: 17 },
  sub: { ...font.regular, color: paper.inkSoft, fontSize: 15, lineHeight: 20 },
  stats: { flexDirection: 'row', gap: space.sm, paddingVertical: 4 },
  stat: {
    flex: 1,
    borderWidth: 2,
    borderColor: paper.ink,
    borderRadius: 3,
    borderBottomRightRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
    ...hardShadow(3),
  },
  statValue: { ...font.bold, fontSize: 28 },
  statLabel: { ...font.semi, color: paper.ink, fontSize: 13 },
  alertCard: { backgroundColor: paper.stickyPink },
  aiCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: paper.stickyBlue,
    borderWidth: 2,
    borderColor: paper.ink,
    borderRadius: 3,
    borderBottomRightRadius: 14,
    padding: 12,
    ...hardShadow(3),
  },
  aiText: { ...font.medium, color: paper.ink, fontSize: 14, lineHeight: 20, flex: 1 },
  report: { ...font.regular, color: paper.ink, fontSize: 16, lineHeight: 23 },
  link: { ...font.semi, color: paper.blueInk, fontSize: 15, textDecorationLine: 'underline' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: space.md, minHeight: 56 },
  rowIcon: { fontSize: 22, width: 30, textAlign: 'center' },
  rowLabel: { ...font.semi, color: paper.ink, fontSize: 17 },
  rowSub: { ...font.regular, color: paper.inkSoft, fontSize: 13, lineHeight: 17, marginTop: 2 },
  rowValue: { ...font.semi, color: paper.blueInk, fontSize: 16, maxWidth: 150 },
  chevron: { ...font.bold, color: paper.ink, fontSize: 20 },
  sep: { borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: '#C9D6E3', marginLeft: 58 },
  addDevice: {
    height: 54,
    borderRadius: 12,
    borderWidth: 2.5,
    borderStyle: 'dashed',
    borderColor: paper.ink,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.6)',
  },
  addDeviceText: { ...font.semi, color: paper.ink, fontSize: 16 },
  codeCard: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.md,
    backgroundColor: paper.stickyYellow,
    borderRadius: 3,
    borderBottomRightRadius: 18,
    transform: [{ rotate: '-1deg' }],
  },
  codeLabel: { ...font.semi, color: paper.ink, fontSize: 18 },
  codeStatus: { alignItems: 'center', gap: space.xs },
  codeNext: { color: paper.ink, textAlign: 'center' },
  code: { ...font.bold, color: paper.ink, fontSize: 54, letterSpacing: 8 },
  backdrop: { flex: 1, backgroundColor: 'rgba(45,49,66,0.45)' },
  sheet: {
    backgroundColor: paper.page,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderWidth: 2,
    borderBottomWidth: 0,
    borderColor: paper.ink,
    paddingHorizontal: space.lg,
    paddingTop: 6,
    gap: space.md,
  },
  sheetTitle: { ...font.bold, color: paper.ink, fontSize: 24 },
  radio: { width: 26, height: 26, borderRadius: 13, borderWidth: 2.5, borderColor: paper.ink, backgroundColor: paper.card },
  radioOn: { borderWidth: 8, borderColor: paper.ink, backgroundColor: paper.yellow },
  input: {
    ...font.medium,
    backgroundColor: paper.card,
    color: paper.ink,
    borderWidth: 2,
    borderColor: paper.ink,
    borderRadius: 12,
    paddingHorizontal: space.md,
    minHeight: 54,
    fontSize: 19,
    boxShadow: 'inset 0px 3px 0px rgba(45,49,66,0.12)',
  },
});

/** A yes/no question before something that cannot be undone (web: the browser's dialog; phone: a system alert). */
function confirmDanger(title: string, message: string, yes: string): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(!!(globalThis as any).confirm?.(`${title}\n\n${message}`));
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: t('Annuler'), style: 'cancel', onPress: () => resolve(false) },
      { text: yes, style: 'destructive', onPress: () => resolve(true) },
    ]),
  );
}
