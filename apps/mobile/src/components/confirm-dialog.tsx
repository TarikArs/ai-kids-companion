// A yes/no question in the paper design, the same on iOS, Android, Android TV and web (no system alert).
// Made for signing out; reusable for other yes/no questions (e.g. account deletion later).
import { useEffect, useRef, useState } from 'react';
import { Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { ChunkyButton, Tape } from '@/components/paper';
import { t } from '@/lib/i18n';
import { font, hardShadow, paper } from '@/lib/paper-theme';

/** A double tap on the button that opens the dialog must not answer it: the card appears right under the finger. */
const OPENING_MS = 500;

/** Back, Escape and a tap outside the card all answer "no". */
export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  icon,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  icon?: IconName;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  // "Annuler" takes the focus once the window is shown, not on mount: on the web the Modal first has to remember
  // which button opened it, to give the focus back on close.
  const [shown, setShown] = useState(false);
  // One answer per opening: the card can still be tapped while it fades out.
  const answered = useRef(false);
  const openedAt = useRef(0);

  useEffect(() => {
    if (visible) {
      answered.current = false;
      openedAt.current = Date.now();
    } else setShown(false);
  }, [visible]);

  function answer(action: () => void) {
    if (answered.current) return;
    answered.current = true;
    action();
  }
  const cancel = () => answer(onCancel);
  /** For the places a second tap can land on by accident; ignored, it does not count as the answer. */
  const afterOpening = (action: () => void) => () => {
    if (Date.now() - openedAt.current >= OPENING_MS) answer(action);
  };
  const confirm = afterOpening(onConfirm);
  const tapOutside = afterOpening(onCancel);
  // Web: wait for the click. Closing on touchend would let the browser's click through to the page underneath.
  const backdropTap =
    Platform.OS === 'web' ? { onClick: tapOutside } : { onStartShouldSetResponder: () => true, onResponderRelease: tapOutside };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      supportedOrientations={['landscape', 'portrait']}
      onShow={() => setShown(true)}
      onRequestClose={cancel}
      aria-label={title}
    >
      <View style={styles.backdrop}>
        {/* Not a Pressable: it would take the keyboard focus before the buttons. */}
        <View style={StyleSheet.absoluteFill} {...backdropTap} />
        <View style={styles.card}>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            {icon ? (
              <View style={styles.badge} aria-hidden>
                <Icon name={icon} size={28} color={paper.ink} />
              </View>
            ) : null}
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            <Text style={styles.message}>{message}</Text>
            <View style={styles.buttons}>
              <ChunkyButton label={t('Annuler')} color="white" size="md" preferFocus={shown} onPress={cancel} style={styles.button} />
              <ChunkyButton label={confirmLabel} color="red" size="md" onPress={confirm} style={styles.button} />
            </View>
          </ScrollView>
          <Tape />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(30,32,44,0.6)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '100%',
    backgroundColor: paper.card,
    borderWidth: 2.5,
    borderColor: paper.ink,
    borderRadius: 14,
    ...hardShadow(5),
  },
  scroll: { flexGrow: 0 },
  content: { padding: 22, gap: 12, alignItems: 'center' },
  badge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 2.5,
    borderColor: paper.ink,
    backgroundColor: paper.stickyPink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...font.bold, fontSize: 24, color: paper.ink, textAlign: 'center' },
  message: { ...font.medium, fontSize: 17, lineHeight: 24, color: paper.ink, textAlign: 'center' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignSelf: 'stretch', marginTop: 8 },
  button: { flexGrow: 1 },
});
