import Slider from '@react-native-community/slider';
import { Canvas, Image as SkiaImage, Path, type SkImage } from '@shopify/react-native-skia';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { Filter } from './clean';
import { selectFeedback } from './scannerFeedback';
import { MotionButton } from './scannerMotion';
import { D, RADIUS } from './scannerUi';

export const THUMB_W = 66;
const THUMB_H = 88;

const FILTER_KINDS: { kind: Filter['kind']; label: string }[] = [
  { kind: 'original', label: 'Original' },
  { kind: 'clean', label: 'Clean' },
  { kind: 'gray', label: 'Grayscale' },
];

const STRENGTH_NAMES = ['Light', 'Normal', 'Strong'];

// Keyboard and screen reader steps bypass snapping so they can move away from Normal.
const snapped = (s: number) => (Math.abs(s - 1) < 0.1 ? 1 : s);

const strengthAccessibilityText = (s: number) =>
  Number.isInteger(s) ? STRENGTH_NAMES[s] : `Between ${STRENGTH_NAMES[Math.floor(s)]} and ${STRENGTH_NAMES[Math.ceil(s)]}`;

const editorIcons = {
  rotate: 'M2 2V7H7 M2 7A7.5 7.5 0 1 1 2 12 M7 7H12V12H7Z',
  apply: 'M2 6L9 2.5L16 6L9 9.5Z M2 9L9 12.5L16 9 M2 12L9 15.5L16 12',
  strength: 'M2 5H5 M8 5H16 M2 13H10 M13 13H16 M5 5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0 M10 13a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0',
};

export function EditorIcon({ name, color = D.text }: { name: keyof typeof editorIcons; color?: string }) {
  return (
    <Canvas style={{ width: 18, height: 18 }} pointerEvents="none">
      <Path path={editorIcons[name]} color={color} style="stroke" strokeWidth={1.4} strokeJoin="round" strokeCap="round" />
    </Canvas>
  );
}

export type FilterControls = {
  thumbs: Record<Filter['kind'], SkImage> | null;
  recorded: Filter | null;
  busy: boolean;
  // A lift's store is waiting for the preview: a late slider event then keeps the preview on.
  finishing: boolean;
  onPreview: (filter: Filter | null) => void;
  onFilter: (filter: Filter, kindChanged?: boolean) => void;
  onUseForNewScans: (filter: Filter) => void;
};

export const hasStrength = (filter: Filter | null): filter is Filter => !!filter && filter.kind !== 'original';

export function StrengthSlider(props: Pick<FilterControls, 'recorded' | 'busy' | 'finishing' | 'onPreview' | 'onFilter'>) {
  const { recorded } = props;
  const busy = props.busy || props.finishing;
  const [resetCount, setResetCount] = useState(0);
  const touching = useRef(false);
  const atNormal = useRef(false);
  const snapWithFeedback = (v: number) => {
    const strength = snapped(v);
    if (strength === 1 && !atNormal.current) {
      atNormal.current = true;
      if (!busy) selectFeedback();
    } else if (Math.abs(v - 1) > 0.14) {
      // Thumb jitter at the edge of the snap range should not repeat the cue.
      atNormal.current = false;
    }
    return strength;
  };
  const release = (strength: number) => {
    if (!recorded) return;
    // Keep the preview while its save catches up. Otherwise clear it when the release applies nothing.
    if (props.finishing) setResetCount(resetCount + 1);
    else if (props.busy || strength === recorded.strength) {
      setResetCount(resetCount + 1);
      props.onPreview(null);
    } else props.onFilter({ kind: recorded.kind, strength });
  };
  if (!hasStrength(recorded)) return null;
  return (
    <View style={styles.strengths}>
      <Text style={styles.strengthText} maxFontSizeMultiplier={1.5}>Light</Text>
      <View style={styles.strengthTrack}>
        <View style={styles.strengthMark} />
        <Slider
          // Remount to reset the thumb when the value stays the same or the wrapper drops zero.
          key={`${recorded.kind}:${recorded.strength}:${resetCount}`}
          style={styles.strengthSlider}
          minimumValue={0}
          maximumValue={2}
          value={recorded.strength}
          disabled={busy}
          minimumTrackTintColor="#fff"
          maximumTrackTintColor={D.track}
          thumbTintColor="#fff"
          accessibilityLabel="Clean-up strength"
          accessibilityValue={{ text: strengthAccessibilityText(recorded.strength) }}
          onSlidingStart={() => {
            touching.current = true;
            atNormal.current = recorded.strength === 1;
          }}
          // Saving waits for the finger to lift because filtering each full page holds about 100 MB of bitmaps.
          onSlidingComplete={(v) => {
            const strength = touching.current ? snapWithFeedback(v) : snapped(v);
            touching.current = false;
            release(strength);
          }}
          // A screen reader or a keyboard moves the thumb with no touch, so no lift follows: each step is applied.
          onValueChange={(v) => {
            if (touching.current) props.onPreview({ kind: recorded.kind, strength: snapWithFeedback(v) });
            else release(v);
          }}
        />
      </View>
      <Text style={styles.strengthText} maxFontSizeMultiplier={1.5}>Strong</Text>
    </View>
  );
}

export function FilterStrip(props: Pick<FilterControls, 'thumbs' | 'recorded' | 'busy' | 'finishing' | 'onFilter'> & { compact?: boolean }) {
  const { recorded, thumbs } = props;
  const thumbHeight = props.compact ? 52 : THUMB_H;
  const busy = props.busy || props.finishing;
  return (
    <View style={styles.thumbs} accessibilityRole="radiogroup" accessibilityLabel="Filter">
      {FILTER_KINDS.map(({ kind, label }) => {
        const checked = recorded?.kind === kind;
        return (
          <MotionButton
            key={kind}
            accessibilityRole="radio"
            accessibilityLabel={label}
            accessibilityState={{ checked, disabled: busy }}
            disabled={busy}
            onPress={() => { if (!checked) props.onFilter({ kind, strength: 1 }, true); }}
            style={styles.thumb}>
            <View style={[styles.thumbBox, checked && styles.thumbBoxOn]}>
              <View style={styles.roundedThumb}>
                <Canvas style={{ width: THUMB_W, height: thumbHeight }}>
                  {thumbs && <SkiaImage image={thumbs[kind]} x={0} y={0} width={THUMB_W} height={thumbHeight} fit="cover" />}
                </Canvas>
              </View>
            </View>
            <Text
              style={[styles.thumbLabel, checked && styles.thumbLabelOn]}
              maxFontSizeMultiplier={1.5}
              numberOfLines={1}
              adjustsFontSizeToFit>
              {label}
            </Text>
          </MotionButton>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  strengths: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', width: '92%', maxWidth: 420, gap: 10, backgroundColor: D.control, borderRadius: RADIUS.button, height: 48, paddingHorizontal: 14 },
  strengthText: { fontSize: 15, color: D.text },
  strengthTrack: { flex: 1, height: 40, justifyContent: 'center' },
  strengthMark: { position: 'absolute', alignSelf: 'center', top: 8, width: 2, height: 24, borderRadius: 1, backgroundColor: D.track },
  strengthSlider: { width: '100%', height: 40 },
  thumbs: { flexDirection: 'row', justifyContent: 'center', gap: 18 },
  thumb: { width: 84, alignItems: 'center', gap: 4 },
  thumbBox: { padding: 3, borderRadius: RADIUS.thumb + 5, borderWidth: 2, borderColor: 'transparent' },
  thumbBoxOn: { borderColor: D.selected },
  roundedThumb: { borderRadius: RADIUS.thumb, overflow: 'hidden' },
  thumbLabel: { fontSize: 13, color: D.muted },
  thumbLabelOn: { fontWeight: '700', color: D.selected },
});
