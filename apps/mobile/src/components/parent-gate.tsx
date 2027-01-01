// Parental gate (Google Play Families): the parent area and links out of the app (the store) open only after a
// question a young child cannot answer. Signing in with the parent's password counts too. Passed once, it stays
// open for 15 minutes on this device, or until the homework starts.
import { useMemo, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';

import { ChunkyButton, PaperInput } from '@/components/paper';
import { t } from '@/lib/i18n';
import { font, hardShadow, paper } from '@/lib/paper-theme';

const OPEN_MS = 15 * 60_000;
let passedAt = 0;

export const gatePassed = () => Date.now() - passedAt < OPEN_MS;
/** The parent just signed in (password or Google): no question needed. */
export const markGatePassed = () => {
  passedAt = Date.now();
};
/** The homework starts, the phone goes to the child: the next visit asks again. */
export const lockGate = () => {
  passedAt = 0;
};

function question() {
  const a = 12 + Math.floor(Math.random() * 8); // 12..19
  const b = 3 + Math.floor(Math.random() * 7); // 3..9
  return { a, b, answer: a * b };
}

/** Full-screen check; `onPass` runs once the right answer is typed. */
export function ParentGate({ visible = true, onPass, onCancel }: { visible?: boolean; onPass: () => void; onCancel?: () => void }) {
  const [seed, setSeed] = useState(0);
  const q = useMemo(question, [seed]);
  const [value, setValue] = useState('');
  const [wrong, setWrong] = useState(false);

  function check() {
    if (Number(value.trim()) === q.answer) {
      markGatePassed();
      setValue('');
      setWrong(false);
      onPass();
    } else {
      setWrong(true);
      setValue('');
      setSeed((s) => s + 1); // a new question after a wrong answer: no guessing by trying
    }
  }

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel} supportedOrientations={['landscape', 'portrait']}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{t('Réservé aux parents')}</Text>
          <Text style={styles.text}>{t('Pour continuer, réponds à cette question :')}</Text>
          <Text style={styles.q} accessibilityLabel={`${q.a} × ${q.b}`}>
            {q.a} × {q.b} = ?
          </Text>
          <PaperInput value={value} onChangeText={setValue} keyboardType="number-pad" returnKeyType="done" onSubmitEditing={check} maxLength={4} autoFocus />
          {wrong ? <Text style={styles.error}>{t('Ce n’est pas ça. Voici une autre question.')}</Text> : null}
          <View style={styles.row}>
            {onCancel ? <ChunkyButton label={t('Annuler')} color="white" size="sm" onPress={onCancel} /> : null}
            <ChunkyButton label={t('Continuer')} size="sm" disabled={!value.trim()} onPress={check} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(30,32,44,0.6)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  card: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: paper.card,
    borderWidth: 2.5,
    borderColor: paper.ink,
    borderRadius: 14,
    padding: 22,
    gap: 12,
    ...hardShadow(5),
  },
  title: { ...font.bold, fontSize: 24, color: paper.ink },
  text: { ...font.medium, fontSize: 17, color: paper.ink },
  q: { ...font.bold, fontSize: 34, color: paper.ink, textAlign: 'center', marginVertical: 4 },
  error: { ...font.semi, fontSize: 15, color: '#D63B30' },
  row: { flexDirection: 'row', gap: 12, justifyContent: 'flex-end', flexWrap: 'wrap' },
});
