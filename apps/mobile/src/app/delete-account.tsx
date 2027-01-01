// /delete-account (on the web: https://<domain>/app/delete-account): a parent deletes the account and all the family's
// data without installing the app (Google Play: account deletion must be possible from the web). Same server function
// as Settings → Supprimer mon compte (supabase/functions/delete-account).
import { router } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';

import { Body, Button, ErrorText, Screen, Title } from '@/components/ui';
import { SignInBox } from '@/features/parent/sign-in';
import { t } from '@/lib/i18n';
import { font, paper } from '@/lib/paper-theme';
import { forgetPhoto } from '@/lib/photo';
import { functionError, supabase } from '@/lib/supabase';
import { useSession } from '@/lib/use-session';

export default function DeleteAccount() {
  const session = useSession();
  const [step, setStep] = useState<'ask' | 'confirm' | 'busy' | 'done'>('ask');
  const [error, setError] = useState('');
  const parent = !!session && !session.user.is_anonymous;

  async function remove() {
    setStep('busy');
    setError('');
    const { error: e } = await supabase.functions.invoke('delete-account', { body: { confirm: 'DELETE' } });
    if (e) {
      setError(await functionError(e));
      setStep('confirm');
      return;
    }
    forgetPhoto();
    await supabase.auth.signOut();
    setStep('done');
  }

  if (step === 'done') {
    return (
      <Screen center>
        <Title>{t('Compte supprimé')}</Title>
        <Body>{t('Le compte et toutes les données de la famille ont été supprimés.')}</Body>
        <Button label={t('Retour à l’accueil')} variant="secondary" onPress={() => router.replace('/')} />
      </Screen>
    );
  }

  return (
    <Screen center>
      <Title>{t('Supprimer mon compte')}</Title>
      <Body>{t('Toutes les données de la famille seront supprimées : enfants, photos, bilans, appareils. C’est définitif.')}</Body>
      {session === undefined ? null : !parent ? (
        <>
          <Body muted>{t('Connecte-toi avec le compte parent à supprimer.')}</Body>
          <SignInBox />
        </>
      ) : (
        <>
          <Text style={{ ...font.semi, fontSize: 16, color: paper.inkSoft }}>{session.user.email}</Text>
          {error ? <ErrorText>{error}</ErrorText> : null}
          {step === 'ask' ? (
            <Button label={t('Supprimer mon compte')} onPress={() => setStep('confirm')} />
          ) : (
            <>
              <Body>{t('Es-tu sûr ? Cette action ne peut pas être annulée.')}</Body>
              <Button label={t('Oui, tout supprimer')} loading={step === 'busy'} onPress={remove} />
              <Button label={t('Annuler')} variant="ghost" onPress={() => setStep('ask')} />
            </>
          )}
        </>
      )}
    </Screen>
  );
}
