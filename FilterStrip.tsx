import Slider from '@react-native-community/slider';
import { Canvas, Image as SkiaImage, Path, type SkImage } from '@shopify/react-native-skia';
import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Filter } from './clean';
import { selectFeedback } from './scannerFeedback';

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

export function EditorIcon({ name }: { name: keyof typeof editorIcons }) {
  return (
    <Canvas style={{ width: 18, height: 18 }} pointerEvents="none">
      <Path path={editorIcons[name]} color="#DFE3EB" style="stroke" strokeWidth={1.4} strokeJoin="round" strokeCap="round" />
    </Canvas>
  );
}

export function FilterStrip(props: {
  editor?: { count: number; apply: (filter: Filter) => void };
  thumbs: Record<Filter['kind'], SkImage> | null;
  recorded: Filter | null;
  busy: boolean;
  // A lift's store is waiting for the preview: a late slider event then keeps the preview on.
  finishing: boolean;
  onPreview: (filter: Filter | null) => void;
  onFilter: (filter: Filter, kindChanged?: boolean) => void;
  onUseForNewScans: (filter: Filter) => void;
}) {
  const { recorded, thumbs, editor } = props;
  const thumbWidth = editor ? 68 : THUMB_W;
  const thumbHeight = editor ? 52 : THUMB_H;
  const busy = props.busy || props.finishing;
  const disabled = busy && styles.disabled;
  const [sliderResetCount, setSliderResetCount] = useState(0);
  const [strengthOpen, setStrengthOpen] = useState(false);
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
    if (props.finishing) setSliderResetCount(sliderResetCount + 1);
    else if (props.busy || strength === recorded.strength) {
      setSliderResetCount(sliderResetCount + 1);
      props.onPreview(null);
    } else props.onFilter({ kind: recorded.kind, strength });
  };
  const adjustable = recorded && recorded.kind !== 'original';
  const slider = adjustable && (
    <View style={[styles.strengths, editor ? styles.editorSlider : styles.sheetSlider, disabled]}>
      <Text style={styles.strengthText} maxFontSizeMultiplier={1.5}>Light</Text>
      <View style={styles.strengthTrack}>
        <View style={styles.strengthMark} />
        <Slider
          // Remount to reset the thumb when the value stays the same or the wrapper drops zero.
          key={`${recorded.kind}:${recorded.strength}:${sliderResetCount}`}
          style={styles.strengthSlider}
          minimumValue={0}
          maximumValue={2}
          value={recorded.strength}
          disabled={busy}
          minimumTrackTintColor="#fff"
          maximumTrackTintColor="#5A5F69"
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
  return (
    <View style={editor ? styles.editorStrip : styles.strip}>
      {!editor && slider}
      <View style={editor ? styles.editorThumbs : styles.thumbs} accessibilityRole="radiogroup" accessibilityLabel="Filter">
        {FILTER_KINDS.map(({ kind, label }) => {
          const checked = recorded?.kind === kind;
          return (
            <Pressable
              key={kind}
              accessibilityRole="radio"
              accessibilityLabel={label}
              accessibilityState={{ checked, disabled: busy }}
              disabled={busy}
              onPress={() => {
                if (checked) return;
                setStrengthOpen(false);
                props.onFilter({ kind, strength: 1 }, true);
              }}
              style={[styles.thumb, editor && styles.editorThumb, disabled]}>
              <View style={[styles.thumbBox, checked && (editor ? styles.blueRing : styles.thumbBoxOn)]}>
                <View style={editor && styles.roundedThumb}>
                  <Canvas style={{ width: thumbWidth, height: thumbHeight }}>
                    {thumbs && <SkiaImage image={thumbs[kind]} x={0} y={0} width={thumbWidth} height={thumbHeight} fit="cover" />}
                  </Canvas>
                </View>
              </View>
              <Text
                style={[styles.thumbLabel, checked && (editor ? styles.blueLabel : styles.thumbLabelOn)]}
                maxFontSizeMultiplier={1.5}
                numberOfLines={1}
                adjustsFontSizeToFit>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {editor ? (
        <View style={styles.filterTools}>
          {strengthOpen && slider ? (
            <>
              {slider}
              <Pressable accessibilityLabel="Close strength" onPress={() => setStrengthOpen(false)} style={styles.navButton}>
                <Text style={styles.editorAction}>✕</Text>
              </Pressable>
            </>
          ) : (
            <>
              {recorded && editor.count > 1 && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Use this page's filter on all ${editor.count} pages`}
                  disabled={busy}
                  onPress={() => editor.apply(recorded)}
                  style={[styles.toolButton, { marginRight: 'auto' }, disabled]}>
                  <EditorIcon name="apply" />
                  <Text style={styles.toolLabel} maxFontSizeMultiplier={1.3}>Apply to all {editor.count}</Text>
                </Pressable>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={busy || !adjustable}
                onPress={() => setStrengthOpen(true)}
                style={[styles.toolButton, (busy || !adjustable) && styles.disabled]}>
                <EditorIcon name="strength" />
                <Text style={styles.toolLabel} maxFontSizeMultiplier={1.3}>Strength</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : recorded && (
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => props.onUseForNewScans(recorded)}
          style={[styles.useForNewScans, disabled]}>
          <Text style={styles.filterActionText} maxFontSizeMultiplier={1.5}>Use for new scans</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  disabled: { opacity: 0.4 },
  editorAction: { fontSize: 16, fontWeight: '500', color: '#fff' },
  strip: { paddingTop: 12, gap: 12 },
  toolButton: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 8 },
  toolLabel: { color: '#DFE3EB', fontSize: 14, fontWeight: '600' },
  filterTools: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', height: 44, paddingHorizontal: 20 },
  editorSlider: { flex: 1 },
  sheetSlider: { width: '92%', maxWidth: 330 },
  strengths: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 10, backgroundColor: '#22252B', borderRadius: 12, height: 44, paddingHorizontal: 14 },
  strengthText: { fontSize: 15, color: '#C9CDD4' },
  strengthTrack: { flex: 1, height: 40, justifyContent: 'center' },
  strengthMark: { position: 'absolute', alignSelf: 'center', top: 8, width: 2, height: 24, borderRadius: 1, backgroundColor: '#5A5F69' },
  strengthSlider: { width: '100%', height: 40 },
  thumbs: { flexDirection: 'row', justifyContent: 'center', gap: 18 },
  thumb: { width: 84, alignItems: 'center', gap: 6 },
  thumbBox: { padding: 3, borderRadius: 10, borderWidth: 2, borderColor: 'transparent' },
  thumbBoxOn: { borderColor: '#fff' },
  editorStrip: { paddingTop: 11, gap: 5 },
  editorThumbs: { flexDirection: 'row', paddingHorizontal: 20 },
  editorThumb: { flex: 1, gap: 4 },
  roundedThumb: { borderRadius: 6, overflow: 'hidden' },
  blueRing: { borderColor: '#79ACFF' },
  blueLabel: { color: '#8BB9FF', fontWeight: '700' },
  thumbLabel: { fontSize: 13, color: '#A9AFBA' },
  thumbLabelOn: { fontWeight: '700', color: '#fff' },
  useForNewScans: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  filterActionText: { fontSize: 15, color: '#C9CDD4' },
  navButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
});
