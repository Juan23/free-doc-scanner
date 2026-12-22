import { Animated, I18nManager, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { MotionButton, usePresence } from './scannerMotion';
import { C, D, ui } from './scannerUi';

export const NAV_HEIGHT = 44;
export type ExportKind = 'pdf' | 'jpeg';

export function ExportButtons({ busy, onSave, dark }: { dark?: boolean; busy: boolean; onSave: (kind: ExportKind) => void }) {
  const disabled = busy && ui.disabled;
  return (
    <>
      <MotionButton
        accessibilityRole="button"
        accessibilityLabel="Save JPEG"
        android_disableSound
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => onSave('jpeg')}
        style={[ui.action, dark ? ui.secondaryDark : ui.secondary, disabled]}>
        <Text style={dark ? ui.actionText : ui.secondaryText} maxFontSizeMultiplier={1.5}>Save JPEG</Text>
      </MotionButton>
      <MotionButton
        accessibilityRole="button"
        accessibilityLabel="Save PDF"
        android_disableSound
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => onSave('pdf')}
        style={[ui.action, dark ? ui.primaryDark : ui.primary, disabled]}>
        <Text style={ui.actionText} maxFontSizeMultiplier={1.5}>Save PDF</Text>
      </MotionButton>
    </>
  );
}

export function Chevron(props: { color: string; left?: boolean }) {
  return (
    <View
      style={{
        width: 10,
        height: 10,
        borderColor: props.color,
        borderTopWidth: 2,
        borderRightWidth: 2,
        borderRadius: 1,
        // Right-to-left phones swap the right border to the left, so the turn runs the other way.
        transform: [{ rotate: `${(props.left ? -135 : 45) * (I18nManager.isRTL ? -1 : 1)}deg` }],
        marginLeft: props.left ? 4 : 0,
      }}
    />
  );
}

export function Check() {
  return (
    <View
      style={{
        width: 7,
        height: 12,
        borderColor: '#fff',
        borderRightWidth: 2.4,
        borderBottomWidth: 2.4,
        transform: [{ rotate: '45deg' }, { translateY: -2 }],
        marginHorizontal: 4,
      }}
    />
  );
}

/** Floats over its positioned parent, so a message never moves the page behind it. */
export function Toast({ message, dark, style }: { message: string; dark?: boolean; style: StyleProp<ViewStyle> }) {
  const { held, progress } = usePresence(message || null, 160);
  return (
    <View style={[styles.toastSlot, style]} pointerEvents="none" accessibilityLiveRegion="polite" collapsable={false}>
      {!!held && (
        <Animated.View style={[styles.toast, dark && styles.toastDark, { opacity: progress }]}>
          <Check />
          <Text style={styles.toastText}>{held}</Text>
        </Animated.View>
      )}
    </View>
  );
}

export const navStyles = StyleSheet.create({
  bar: {
    minHeight: NAV_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 8,
    paddingRight: 12,
  },
  back: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
});

const styles = StyleSheet.create({
  toastSlot: { position: 'absolute', left: 20, right: 20, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: C.text,
  },
  toastDark: { backgroundColor: D.control },
  toastText: { fontSize: 15, lineHeight: 20, fontWeight: '500', color: '#fff' },
});
