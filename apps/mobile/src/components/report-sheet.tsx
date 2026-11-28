// « Signaler » (Google Play: AI content must be reportable from inside the app). A child on the Board or a parent on a
// summary flags a message as inappropriate or wrong; it is saved in `reports` (migration 20261128100000_reports.sql)
// and kept 30 days like the other messages.
import { useEffect, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';

import { ChunkyButton } from '@/components/paper';
import { t } from '@/lib/i18n';
import { font, hardShadow, paper } from '@/lib/paper-theme';
import { supabase } from '@/lib/supabase';

type Kind = 'inappropriate' | 'wrong' | 'other';

export function ReportSheet({
  visible,
  onClose,
  message,
  householdId,
  sessionId,
  source,
}: {
  visible: boolean;
  onClose: () => void;
  message: string;
  householdId: string | undefined;
  sessionId?: string | null;
  source: 'board' | 'parent';
}) {
  const [state, setState] = useState<'pick' | 'sending' | 'sent' | 'error'>('pick');
  useEffect(() => {
    if (visible) setState('pick');
  }, [visible]);

  async function send(kind: Kind) {
    if (!householdId) return setState('error');
    setState('sending');
    const { error } = await supabase
      .from('reports')
      .insert({ household_id: householdId, session_id: sessionId ?? null, source, kind, message: message.slice(0, 2000) });
    setState(error ? 'error' : 'sent');
    if (!error) setTimeout(onClose, 1400);
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} supportedOrientations={['landscape', 'portrait']}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{t('Signaler ce message')}</Text>
          {state === 'sent' ? (
            <Text style={styles.text}>{t('Merci, c’est envoyé. Nous allons le vérifier.')}</Text>
          ) : (
            <>
              <Text style={styles.quote} numberOfLines={4}>
                « {message} »
              </Text>
              {state === 'error' ? <Text style={styles.error}>{t('Pas envoyé. Réessaie plus tard.')}</Text> : null}
              <View style={styles.choices}>
                <ChunkyButton label={t('Pas adapté à un enfant')} color="red" size="sm" disabled={state === 'sending'} onPress={() => send('inappropriate')} />
                <ChunkyButton label={t('C’est faux')} color="blue" size="sm" disabled={state === 'sending'} onPress={() => send('wrong')} />
                <ChunkyButton label={t('Autre problème')} color="white" size="sm" disabled={state === 'sending'} onPress={() => send('other')} />
              </View>
            </>
          )}
          <ChunkyButton label={t(state === 'sent' ? 'Fermer' : 'Annuler')} color="white" size="sm" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(30,32,44,0.55)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: {
    width: '100%',
    maxWidth: 520,
    backgroundColor: paper.card,
    borderWidth: 2.5,
    borderColor: paper.ink,
    borderRadius: 14,
    padding: 20,
    gap: 14,
    ...hardShadow(5),
  },
  title: { ...font.bold, fontSize: 22, color: paper.ink },
  text: { ...font.medium, fontSize: 17, color: paper.ink },
  quote: { ...font.regular, fontSize: 16, color: paper.inkSoft, fontStyle: 'italic' },
  error: { ...font.semi, fontSize: 15, color: '#D63B30' },
  choices: { gap: 10 },
});
