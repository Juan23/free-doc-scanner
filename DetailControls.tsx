import { I18nManager, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { MotionButton } from './scannerMotion';
import { C } from './scannerUi';

export const NAV_HEIGHT = 44;
export type ExportKind = 'pdf' | 'jpeg';

export function ExportButtons({ busy, onSave, dark }: { dark?: boolean; busy: boolean; onSave: (kind: ExportKind) => void }) {
  const disabled = busy && detailStyles.disabled;
  return (
    <>
      <MotionButton
        accessibilityRole="button"
        accessibilityLabel="Save JPEG"
        android_disableSound
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => onSave('jpeg')}
        style={[detailStyles.action, dark ? detailStyles.darkJpeg : detailStyles.secondary, disabled]}>
        <Text style={dark ? detailStyles.darkButtonText : detailStyles.secondaryText} maxFontSizeMultiplier={1.5}>Save JPEG</Text>
      </MotionButton>
      <MotionButton
        accessibilityRole="button"
        accessibilityLabel="Save PDF"
        android_disableSound
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => onSave('pdf')}
        style={[detailStyles.action, dark ? detailStyles.darkPdf : detailStyles.primary, disabled]}>
        <Text style={dark ? detailStyles.darkButtonText : detailStyles.primaryText} maxFontSizeMultiplier={1.5}>Save PDF</Text>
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

export function Toast({ message, style }: { message: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[detailStyles.toast, style]}>
      <Check />
      <Text style={detailStyles.toastText}>{message}</Text>
    </View>
  );
}

export const detailStyles = StyleSheet.create({
  flex: { flex: 1 },
  disabled: { opacity: 0.4 },
  nav: {
    minHeight: NAV_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 8,
    paddingRight: 12,
  },
  back: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
  darkJpeg: { borderRadius: 16, backgroundColor: '#30343D' },
  darkPdf: { borderRadius: 16, backgroundColor: '#3568F5' },
  darkButtonText: { color: '#fff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  editorToastSlot: { position: 'absolute', top: 8, left: 20, right: 20, alignItems: 'center' },
  editorToast: { backgroundColor: '#2E323A', marginBottom: 0 },
  navButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 999,
    backgroundColor: C.text,
    marginBottom: 16,
  },
  toastText: { fontSize: 15, lineHeight: 20, fontWeight: '500', color: '#fff' },
  action: { flex: 1, minHeight: 52, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: C.accent },
  secondary: { backgroundColor: C.accentSoft },
  primaryText: { fontSize: 17, fontWeight: '600', color: '#fff', textAlign: 'center' },
  secondaryText: { fontSize: 17, fontWeight: '600', color: C.accent, textAlign: 'center' },
});
