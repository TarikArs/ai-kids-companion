// What Silia says, or what went wrong, on the Camera: a sticky note above the buttons, until it is closed or replaced.
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { FocusPressable as Pressable } from '@/components/focus-pressable';
import { Icon } from '@/components/icons';
import { ChunkyButton } from '@/components/paper';
import { isRtl, t } from '@/lib/i18n';
import { font, hardShadow, paper } from '@/lib/paper-theme';

export interface Note {
  text: string;
  /** Silia's own words, in this language. Without it: a message of the app. */
  language?: string;
  retry?: () => void;
  /** The retry takes a new photo: said on the button. */
  newPhoto?: boolean;
}

export function SiliaNote({
  note,
  maxHeight,
  retryDisabled,
  onReport,
  onClose,
}: {
  note: Note;
  /** Of the text: longer words scroll, so the page frame keeps its room. */
  maxHeight: number;
  retryDisabled: boolean;
  onReport: () => void;
  onClose: () => void;
}) {
  const rtl = note.language ? note.language === 'ar' || note.language === 'fus' : isRtl();
  const { retry } = note;
  const color = note.language ? paper.stickyYellow : paper.stickyPink;
  return (
    <View style={[styles.note, { backgroundColor: color }]}>
      <View style={styles.row}>
        <NoteText key={note.text} text={note.text} rtl={rtl} maxHeight={maxHeight} color={color} />
        <View style={styles.side}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Fermer')} onPress={onClose} hitSlop={8} style={styles.sideButton}>
            <Text style={styles.close}>✕</Text>
          </Pressable>
          {note.language ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('Signaler ce message')} onPress={onReport} hitSlop={8} style={styles.sideButton}>
              <Icon name="flag" size={18} color={paper.inkSoft} />
            </Pressable>
          ) : null}
        </View>
      </View>
      {retry ? <ChunkyButton label={t(note.newPhoto ? 'Reprendre la photo' : 'Réessayer')} icon={note.newPhoto ? 'camera' : 'refresh'} color="white" size="sm" disabled={retryDisabled} onPress={retry} /> : null}
    </View>
  );
}

/** The words; while some are hidden below, the last line fades and a small arrow shows that the note scrolls. */
function NoteText({ text, rtl, maxHeight, color }: { text: string; rtl: boolean; maxHeight: number; color: string }) {
  const size = useRef({ box: 0, content: 0, y: 0 }).current;
  const [more, setMore] = useState(false);
  const measure = (part: Partial<typeof size>) => {
    Object.assign(size, part);
    setMore(size.box > 0 && size.content - size.box - size.y > 4);
  };
  return (
    <View style={styles.scroll}>
      <ScrollView
        style={{ maxHeight }}
        onLayout={(e) => measure({ box: e.nativeEvent.layout.height })}
        onContentSizeChange={(_, content) => measure({ content })}
        onScroll={(e) => measure({ y: e.nativeEvent.contentOffset.y })}
        scrollEventThrottle={64}
      >
        <Text style={[styles.text, rtl && styles.rtl]} accessibilityLiveRegion="polite">
          {text}
        </Text>
      </ScrollView>
      {more ? (
        <View pointerEvents="none" aria-hidden style={styles.more}>
          {[0.2, 0.45, 0.7, 0.9].map((opacity) => (
            <View key={opacity} style={{ height: 6, backgroundColor: color, opacity }} />
          ))}
          <Text style={styles.moreArrow}>▾</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  more: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  moreArrow: { ...font.bold, position: 'absolute', bottom: -4, alignSelf: 'center', color: paper.ink, fontSize: 20, lineHeight: 22 },
  note: { borderWidth: 2, borderColor: paper.ink, borderRadius: 3, borderBottomRightRadius: 14, padding: 10, gap: 8, ...hardShadow(3) },
  row: { flexDirection: 'row', gap: 8 },
  scroll: { flex: 1, minWidth: 0 },
  text: { ...font.semi, color: paper.ink, fontSize: 18, lineHeight: 25 },
  rtl: { textAlign: 'right', writingDirection: 'rtl' },
  side: { gap: 10, alignItems: 'center' },
  sideButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  close: { ...font.bold, color: paper.ink, fontSize: 20, lineHeight: 24 },
});
