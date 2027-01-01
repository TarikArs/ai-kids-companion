import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { gatePassed, markGatePassed, ParentGate } from '@/components/parent-gate';
import { Button, ErrorText, Screen } from '@/components/ui';
import { ParentHome, type Household } from '@/features/parent/home';
import { Setup } from '@/features/parent/setup';
import { SignIn } from '@/features/parent/sign-in';
import { forgetPhoto } from '@/lib/photo';
import { useAppStore } from '@/lib/store';
import { supabase } from '@/lib/supabase';
import { colors } from '@/lib/theme';
import { useSession } from '@/lib/use-session';
import { t } from '@/lib/i18n';
import { paper } from '@/lib/paper-theme';

export default function Parent() {
  const session = useSession();
  const setRole = useAppStore((s) => s.setRole);
  const [household, setHousehold] = useState<Household | null | undefined>(undefined);
  const [error, setError] = useState('');

  const signedInParent = !!session && !session.user.is_anonymous;
  const role = useAppStore((s) => s.role);
  // Parental gate: an already signed-in parent area opens only after a question a child cannot answer; signing in
  // here (password or Google) counts as passing it.
  const [gateOk, setGateOk] = useState(gatePassed);
  const wasSignedIn = useRef<boolean | null>(null);
  useEffect(() => {
    if (session === undefined) return;
    if (wasSignedIn.current === false && signedInParent) {
      markGatePassed();
      setGateOk(true);
    }
    wasSignedIn.current = signedInParent;
  }, [session, signedInParent]);

  const loadHousehold = useCallback(async () => {
    setError('');
    const { data, error: e } = await supabase
      .from('households')
      .select('id, name, children(id, name, tutor_language, grade)')
      .order('created_at')
      .limit(1)
      .maybeSingle();
    if (e) setError(e.message);
    setHousehold((data as Household | null) ?? null);
  }, []);

  useEffect(() => {
    if (signedInParent) loadHousehold();
    else setHousehold(undefined);
  }, [signedInParent, loadHousehold]);

  function changeRole() {
    setRole(null);
    router.replace('/');
  }

  async function signOut() {
    forgetPhoto();
    await supabase.auth.signOut();
  }

  if (session === undefined) return <Loading />;
  if (!signedInParent) return <SignIn onBack={changeRole} />;
  if (!gateOk) {
    return (
      <Screen center>
        <ParentGate
          onPass={() => setGateOk(true)}
          // the parent's own phone (role « parent ») has nowhere else to go: no cancel there
          onCancel={role === 'parent' ? undefined : () => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      </Screen>
    );
  }
  if (household === undefined) return <Loading error={error} onRetry={loadHousehold} />;
  if (household === null) return <Setup onDone={loadHousehold} />;
  return <ParentHome household={household} onSignOut={signOut} onChanged={loadHousehold} />;
}

function Loading({ error, onRetry }: { error?: string; onRetry?: () => void }) {
  return (
    <Screen center>
      {error ? (
        <>
          <ErrorText>{error}</ErrorText>
          {onRetry ? <Button label={t('Réessayer')} onPress={onRetry} /> : null}
        </>
      ) : (
        <ActivityIndicator color={paper.ink} size="large" />
      )}
    </Screen>
  );
}
