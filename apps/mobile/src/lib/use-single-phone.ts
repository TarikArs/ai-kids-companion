import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { useAppStore, type PairedDevice } from './store';
import { supabase } from './supabase';

/** How often the open Camera checks whether a Board was linked or removed. */
const CHECK_MS = 10_000;
/** A photo waits this long for the first check, on a slow connection. */
const FIRST_CHECK_MS = 3000;

/**
 * Does this phone work alone? Yes with the parent's setting « Un seul téléphone », or when the family has no linked
 * Board. A Board that could not be read is unknown, never « none »: then only the setting counts. The last answer is
 * kept on the phone, for a slow or missing connection.
 */
export function useSinglePhone(device: PairedDevice | null) {
  const stored = useAppStore((s) => s.family);
  const family = device && stored?.householdId === device.householdId ? stored : null;
  const solo = family?.solo ?? false;
  /** null = not known. */
  const boardLinked = family?.boardLinked ?? null;
  const single = solo || boardLinked === false;
  const known = solo || boardLinked !== null;

  const now = useRef({ single, known });
  now.current = { single, known };
  const [firstCheck] = useState(() => {
    let done: () => void = () => undefined;
    const promise = new Promise<void>((resolve) => (done = resolve));
    return { promise, done };
  });

  useEffect(() => {
    if (!device) return;
    let stopped = false;
    const check = async () => {
      const [{ data: home }, { data: devices }] = await Promise.all([
        supabase.from('households').select('solo_mode, voice_enabled').eq('id', device.householdId).maybeSingle(),
        supabase.from('devices').select('id, role').eq('household_id', device.householdId).is('revoked_at', null),
      ]);
      // No household: offline, signed out or removed. The device list would then be empty without an error.
      if (stopped || !home) return;
      const cur = useAppStore.getState().family;
      const before = cur?.householdId === device.householdId ? cur : null;
      const readable = devices && (device.viaParent || devices.some((d) => d.id === device.id));
      const next = {
        householdId: device.householdId,
        solo: home.solo_mode === true,
        voiceOn: home.voice_enabled !== false,
        boardLinked: readable ? devices.some((d) => d.role === 'board') : (before?.boardLinked ?? null),
      };
      if (JSON.stringify(next) !== JSON.stringify(before)) useAppStore.getState().setFamily(next);
    };
    // the store is up to date (and `now` at the next render) before a waiting photo goes on
    void check().finally(() => setTimeout(firstCheck.done, 50));
    const timer = setInterval(check, CHECK_MS);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void check());
    return () => {
      stopped = true;
      clearInterval(timer);
      sub.remove();
    };
  }, [device, firstCheck]);

  /** For a photo taken before the first check ended: waits for it, but not for long. */
  const [decide] = useState(() => async () => {
    if (!now.current.known) await Promise.race([firstCheck.promise, new Promise((r) => setTimeout(r, FIRST_CHECK_MS))]);
    return now.current.single;
  });

  return { single, known, decide, boardLinked: boardLinked !== false, voiceOn: family?.voiceOn ?? false };
}
