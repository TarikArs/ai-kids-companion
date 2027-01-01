import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  throw new Error('Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env');
}

export const supabase = createClient(url, anonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false, // auth links (Google, password reset) are handled by lib/auth.ts
    flowType: 'pkce',
  },
});

// Refresh the session only while the app is in the foreground.
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') supabase.auth.startAutoRefresh();
    else supabase.auth.stopAutoRefresh();
  });
}

/** The family used all of today's requests: nothing to try again before tomorrow. Show it with t(). */
export const DAILY_LIMIT = 'Limite du jour atteinte : on continue demain.';

/** Readable message from a failed supabase.functions.invoke call. */
export async function functionError(error: unknown): Promise<string> {
  const context = (error as { context?: Response })?.context;
  if (context && typeof context.json === 'function') {
    try {
      const body = await context.json();
      // the family's plan limit for today (supabase/functions/_shared/quota.ts): Silia already said it kindly
      if (body?.error === 'daily_limit') return DAILY_LIMIT;
      if (body?.error) return String(body.error);
    } catch {
      // not JSON
    }
  }
  return (error as Error)?.message ?? 'Erreur inconnue';
}
