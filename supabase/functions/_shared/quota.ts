// Daily limits per family (plans, migration 20261120100000_plans.sql).
// Each request uses one of its kind: photo (a page to read), audio (a voice message), prompt (a tap for help, a typed
// answer). Over the family's limit for today: Silia says so kindly and nothing is sent to the AI.
// If the plans migration is not applied yet (or the database hiccups), the request goes through: a limit must never
// break homework.

import { tutorLang, type Lang } from './language.ts';
import { admin } from './supabase.ts';

export type QuotaKind = 'photo' | 'audio' | 'prompt';

export interface Quota {
  allowed: boolean;
  used: number;
  limit: number | null;
  plan: string;
}

export async function useQuota(householdId: string, kind: QuotaKind, log?: (step: string, data?: unknown) => void): Promise<Quota> {
  const { data, error } = await admin.rpc('use_quota', { p_household: householdId, p_kind: kind, p_amount: 1 });
  if (error) {
    log?.('quota check skipped', error.message);
    return { allowed: true, used: 0, limit: null, plan: 'free' };
  }
  const row = (Array.isArray(data) ? data[0] : data) as { allowed: boolean; used: number; day_limit: number | null; plan_id: string } | null;
  if (!row) return { allowed: true, used: 0, limit: null, plan: 'free' };
  const q = { allowed: row.allowed, used: row.used, limit: row.day_limit, plan: row.plan_id };
  log?.('quota', { kind, ...q });
  return q;
}

/** What Silia says when the family used all of today's photos / voice messages / requests. */
const LIMIT_REACHED: Record<QuotaKind, Record<Lang | string, string>> = {
  photo: {
    fr: 'Waouh, on a regardé beaucoup de pages aujourd’hui ! J’ai besoin de me reposer les yeux. On continue demain ?',
    en: 'Wow, we looked at lots of pages today! My eyes need a rest. Shall we go on tomorrow?',
    ar: 'واو، شفنا بزاف ديال الصفحات اليوم! عينيا محتاجين يرتاحو. نكملو غدا؟',
    fus: 'رائع، نظرنا إلى صفحات كثيرة اليوم! عيناي تحتاجان إلى الراحة. هل نكمل غدًا؟',
  },
  audio: {
    fr: 'On a beaucoup parlé aujourd’hui ! Pour le reste de la journée, écris-moi ta réponse ou appuie sur les boutons.',
    en: 'We talked a lot today! For the rest of the day, type your answer or use the buttons.',
    ar: 'هضرنا بزاف اليوم! باقي النهار، كتب ليا الجواب ولا ورّك على البوطونات.',
    fus: 'تحدثنا كثيرًا اليوم! لبقية اليوم، اكتب لي جوابك أو استعمل الأزرار.',
  },
  prompt: {
    fr: 'Quel travail aujourd’hui ! On a fait le plein d’exercices pour la journée. On se retrouve demain ?',
    en: 'What a lot of work today! We did all our exercises for the day. See you tomorrow?',
    ar: 'خدمنا بزاف اليوم! كملنا التمارين ديال النهار. نتلاقاو غدا؟',
    fus: 'عمل رائع اليوم! أنهينا تمارين اليوم. نلتقي غدًا؟',
  },
};

export function limitMessage(kind: QuotaKind, setting: string | null | undefined): { text: string; language: Lang } {
  const language = tutorLang(setting, null);
  return { text: LIMIT_REACHED[kind][language] ?? LIMIT_REACHED[kind].fr, language };
}
