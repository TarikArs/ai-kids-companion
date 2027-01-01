import { FunctionsFetchError, isAuthRetryableFetchError } from '@supabase/supabase-js';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';

import { RoleArt } from '@/components/illustrations';
import { Body, Button, Card, ErrorText, Field, Screen, Title } from '@/components/ui';
import { useAppStore } from '@/lib/store';
import { functionError, supabase } from '@/lib/supabase';
import { deviceName } from '@/lib/device-name';
import { t } from '@/lib/i18n';
import { logError } from '@/lib/log';
import { space } from '@/lib/theme';

/** What to tell the family when linking failed: no network, wrong code, camera already there, or anything else. */
async function claimErrorText(e: unknown): Promise<string> {
  // auth-js uses the same error for a 5xx answer: only « no status » means there was no connection
  const offline = e instanceof FunctionsFetchError || (isAuthRetryableFetchError(e) && !e.status);
  const msg = await functionError(e);
  if (/wrong, expired|already used/i.test(msg)) return t('Ce code est faux, expiré ou déjà utilisé. Demande un nouveau code.');
  if (/camera_exists|déjà reliée/i.test(msg)) return t('Une caméra est déjà reliée. Dans l’espace parent, touche-la, puis «\u00a0Retirer cet appareil\u00a0». Puis demande un nouveau code.');
  logError('pair', 'claim failed', msg);
  return t(offline ? 'Pas de connexion. Vérifie le Wi-Fi, puis appuie encore sur «\u00a0Relier\u00a0».' : 'Ça n’a pas marché. Attends un peu, puis réessaie.');
}

/** Board or Camera: sign in anonymously, then claim the 6-digit code shown on the parent's phone. */
export default function Pair() {
  const role = useAppStore((s) => s.role);
  const setDevice = useAppStore((s) => s.setDevice);
  const setRole = useAppStore((s) => s.setRole);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /** Big screen (TV, tablet sideways): two columns, so that everything fits without scrolling. */
  const wide = useWindowDimensions().width >= 900;

  const label = role === 'board' ? 'Tableau' : 'Caméra';

  async function claim() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { data: current } = await supabase.auth.getSession();
      if (!current.session || !current.session.user.is_anonymous) {
        const { error: signInError } = await supabase.auth.signInAnonymously();
        if (signInError) throw signInError;
      }
      const { data, error: fnError } = await supabase.functions.invoke('pair-device', {
        body: { action: 'claim', code, name: deviceName() },
      });
      if (fnError) throw fnError;
      if (data.role !== role) {
        setError(t(data.role === 'board' ? 'Ce code est pour le Tableau. Demande un autre code.' : 'Ce code est pour la Caméra. Demande un autre code.'));
        return;
      }
      setDevice({ id: data.device_id, householdId: data.household_id, role: data.role });
      router.replace(role === 'board' ? '/board' : '/camera');
    } catch (e) {
      setError(await claimErrorText(e));
    } finally {
      setBusy(false);
    }
  }

  const headEl = (
    <View style={{ alignItems: 'center', gap: space.sm }}>
      <RoleArt name={role === 'board' ? 'board' : 'camera'} size={90} />
      {/* Title aligns itself to the start: this wrapper is what gets centred */}
      <View>
        <Title>{t('Relier : {name}', { name: t(label) })}</Title>
      </View>
    </View>
  );
  const cardEl = (
    <Card>
      {/* one text per step: each Arabic line takes its own direction */}
      <View style={{ gap: space.xs }}>
        <Body muted>{t('1. Sur le téléphone du parent, ouvre Cahio et choisis «\u00a0Parent\u00a0».')}</Body>
        <Body muted>{t('2. Appuie sur «\u00a0Lier un appareil\u00a0», puis «\u00a0{name}\u00a0».', { name: t(label) })}</Body>
        <Body muted>{t('3. Tape ici le code affiché.')}</Body>
      </View>
      <Field
        label={t('Code à 6 chiffres')}
        value={code}
        onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        returnKeyType="done"
        blurOnSubmit={Platform.OS !== 'web'} // web: keeps the focus; native: « Done » closes the keyboard, which could hide the error
        onSubmitEditing={() => {
          if (code.length === 6 && !busy) claim();
        }}
        placeholder="123456"
        maxLength={6}
        autoFocus
      />
      <ErrorText>{error}</ErrorText>
      <Button label={t('Relier')} onPress={claim} loading={busy} disabled={code.length !== 6} />
    </Card>
  );
  const changeEl = (
    <Button
      label={t('Changer d’appareil')}
      variant="ghost"
      onPress={() => {
        setRole(null);
        router.replace('/');
      }}
    />
  );

  return (
    <Screen center wide={wide}>
      {wide ? (
        <View style={styles.columns}>
          <View style={[styles.column, { gap: space.md }]}>
            {headEl}
            {changeEl}
          </View>
          <View style={styles.column}>{cardEl}</View>
        </View>
      ) : (
        <>
          {headEl}
          {cardEl}
          {changeEl}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  columns: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  column: { flex: 1, minWidth: 0 },
});
