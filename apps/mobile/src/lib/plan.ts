// The family's plan and what it used today (migration 20261120100000_plans.sql). Read-only: plans are changed in the
// database, never from the app. Before the migration is run, nothing is shown.
import { useCallback, useEffect, useState } from 'react';

import { supabase } from './supabase';

export type QuotaKind = 'photo' | 'audio' | 'prompt';

export interface PlanToday {
  planId: string;
  name: string;
  /** Per day; null = no limit. */
  limits: Partial<Record<QuotaKind, number | null>>;
  used: Record<QuotaKind, number>;
  paidUntil: string | null;
}

export function usePlan(householdId: string | undefined) {
  const [plan, setPlan] = useState<PlanToday | null>(null);
  const load = useCallback(async () => {
    if (!householdId) return;
    const today = new Date().toISOString().slice(0, 10); // the limits count per UTC day, like the server
    const [{ data: p, error }, { data: rows }] = await Promise.all([
      supabase.rpc('household_plan', { p_household: householdId }),
      supabase.from('usage_daily').select('kind, used').eq('household_id', householdId).eq('day', today),
    ]);
    const row = (Array.isArray(p) ? p[0] : p) as { plan_id: string; name: string; limits: PlanToday['limits']; paid_until: string | null } | null;
    if (error || !row) return setPlan(null);
    const used: Record<QuotaKind, number> = { photo: 0, audio: 0, prompt: 0 };
    for (const r of (rows ?? []) as { kind: QuotaKind; used: number }[]) used[r.kind] = r.used;
    setPlan({ planId: row.plan_id, name: row.name, limits: row.limits ?? {}, used, paidUntil: row.paid_until });
  }, [householdId]);
  useEffect(() => {
    void load();
  }, [load]);
  return { plan, reload: load };
}
