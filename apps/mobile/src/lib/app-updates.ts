// How the installed app stays up to date.
//   1. Over-the-air (EAS Update): `eas update --channel production` sends new screens and texts (the JavaScript) to every
//      phone, no Play Store review. The app downloads it in the background on launch and every few hours, and switches
//      to it the next time it comes back to the foreground (never in the middle of a sentence of Silia).
//   2. Minimum build: when a change needs a new Play Store version (native code, permissions, icon…), the
//      `app_settings.min_app_build` row (migration 20261120110000_min_app_build.sql) says which builds are too old; those
//      show « Mise à jour nécessaire » with a button to the store.
import * as Application from 'expo-application';
import * as Updates from 'expo-updates';
import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, Platform } from 'react-native';

import { supabase } from './supabase';

const CHECK_EVERY_MS = 6 * 3600_000;

/** Over-the-air updates: fetched in the background, applied when the app comes back to the foreground. */
export function useOtaUpdates() {
  const pending = useRef(false);
  useEffect(() => {
    if (__DEV__ || Platform.OS === 'web' || !Updates.isEnabled) return;
    const fetchNew = async () => {
      try {
        const check = await Updates.checkForUpdateAsync();
        if (!check.isAvailable) return;
        const got = await Updates.fetchUpdateAsync();
        if (got.isNew) pending.current = true;
      } catch {
        // offline, or no update server: try again later
      }
    };
    void fetchNew();
    const timer = setInterval(fetchNew, CHECK_EVERY_MS);
    let last = AppState.currentState;
    const sub = AppState.addEventListener('change', (next) => {
      // back from the background with an update ready: restart on it (the screen was not in use)
      if (/inactive|background/.test(String(last)) && next === 'active' && pending.current) void Updates.reloadAsync().catch(() => undefined);
      last = next;
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);
}

/** This build is older than the minimum the server accepts: the app must be updated from the store. */
export function useUpdateRequired(): boolean {
  const [required, setRequired] = useState(false);
  useEffect(() => {
    if (__DEV__ || Platform.OS === 'web') return;
    const build = Number(Application.nativeBuildVersion);
    if (!Number.isFinite(build)) return;
    void (async () => {
      const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'min_app_build').maybeSingle();
      if (error || !data) return; // not set up yet, or offline: never block on a doubt
      const min = Number((data.value as Record<string, unknown> | null)?.[Platform.OS]);
      if (Number.isFinite(min) && build < min) setRequired(true);
    })();
  }, []);
  return required;
}

/** The app's page in the store (Play Store app if installed, else the web page). */
export async function openStore() {
  const id = Application.applicationId;
  if (Platform.OS !== 'android' || !id) return;
  try {
    await Linking.openURL(`market://details?id=${id}`);
  } catch {
    await Linking.openURL(`https://play.google.com/store/apps/details?id=${id}`);
  }
}
