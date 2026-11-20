// Silia's words on her Post-it: they appear word by word, at about the pace of her voice, and the note follows the
// last line by itself (older lines slide up out of sight). A long message never needs a scroll, a tap or the remote.
import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View, type ScrollViewInstance, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';

/** About the speed of her voice; a long message types faster so it never lags far behind. */
const MS_PER_WORD = 300;
const MAX_TOTAL_MS = 14_000;
const MIN_MS_PER_WORD = 60;

export function TypingText({
  text,
  style,
  boxStyle,
  fadeColor,
  instant = false,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
  boxStyle?: StyleProp<ViewStyle>;
  /** The note's colour: the top edge fades into it when older lines are scrolled away. */
  fadeColor?: string;
  /** Show the whole text at once (greeting, waiting messages). */
  instant?: boolean;
}) {
  const words = text.split(/(\s+)/); // keeps the spaces, so the text is rebuilt exactly
  const count = words.length;
  const [shown, setShown] = useState(instant ? count : 0);
  const [scrolled, setScrolled] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    if (instant) {
      setShown(count);
      return;
    }
    setShown(0);
    const realWords = Math.max(1, Math.ceil(count / 2));
    const step = Math.max(MIN_MS_PER_WORD, Math.min(MS_PER_WORD, MAX_TOTAL_MS / realWords));
    let n = 0;
    const timer = setInterval(() => {
      n += 2; // one word and the space after it
      setShown(n);
      if (n >= count) clearInterval(timer);
    }, step);
    return () => clearInterval(timer);
  }, [text, instant, count]);

  const typing = shown < count;
  return (
    <View style={[{ flexShrink: 1, minHeight: 0 }, boxStyle]}>
      <ScrollView
        ref={scrollRef}
        style={{ flexGrow: 0 }}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > 4)}
        scrollEventThrottle={64}
      >
        <Text style={style} accessibilityLiveRegion="polite" accessibilityLabel={text}>
          {words.slice(0, shown).join('')}
          {typing ? <Text style={{ opacity: 0.45 }}>▍</Text> : null}
        </Text>
      </ScrollView>
      {/* older lines fade out at the top instead of being cut sharply */}
      {scrolled && fadeColor ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 22 }}>
          {[0.9, 0.65, 0.4, 0.18].map((o, i) => (
            <View key={i} style={{ height: 5.5, backgroundColor: fadeColor, opacity: o }} />
          ))}
        </View>
      ) : null}
    </View>
  );
}
