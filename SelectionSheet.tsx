import { Canvas, Image as SkiaImage, type SkImage } from '@shopify/react-native-skia';
import { useLayoutEffect, useState, type ComponentProps } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, useAnimatedValue, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FilterStrip } from './FilterStrip';
import { detailStyles, type ExportKind, NAV_HEIGHT, Toast } from './DetailControls';
import { ProgressOverlay } from './ScanProgress';
import { animateTo } from './scannerMotion';
import { bottomPad, C, jpegDestination, pagesLabel } from './scannerUi';

export const PANEL_PREVIEW_MARGIN = 16;

export function SelectionSheet(props: {
  open: boolean;
  panel: 'actions' | 'filter';
  busy: boolean;
  pickedCount: number;
  viewport: { width: number; height: number };
  message: string;
  progressStatus: string;
  panelImage: SkImage | null;
  fadePreview: boolean;
  filter: ComponentProps<typeof FilterStrip>;
  requestClose: () => void;
  onDismiss: () => void;
  onSave: (kind: ExportKind) => void;
  onFilterPanel: () => void;
}) {
  const { open: sheetOpen, panel, busy, pickedCount, panelImage, requestClose: requestCloseSheet } = props;
  const { width, height } = props.viewport;
  const insets = useSafeAreaInsets();
  const [panelHeight, setPanelHeight] = useState(0);
  // Below the top bar, which shows through the panel's backdrop.
  const panelPreviewTop = insets.top + NAV_HEIGHT + 8;
  const panelPreviewBox = { width: width - 2 * PANEL_PREVIEW_MARGIN, height: Math.max(0, height - panelPreviewTop - panelHeight - 12) };
  return (
    <Modal
      visible={sheetOpen}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={requestCloseSheet}
      onDismiss={props.onDismiss}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        disabled={busy}
        onPress={requestCloseSheet}
        style={[StyleSheet.absoluteFill, styles.backdrop]}
      />
      {panel === 'filter' ? (
        <>
          {panelImage && <LivePage image={panelImage} fade={props.fadePreview} style={[styles.panelPreview, { top: panelPreviewTop }]} {...panelPreviewBox} />}
          <View
            style={[styles.sheet, styles.sheetDark, { paddingBottom: bottomPad(insets.bottom) }]}
            onLayout={(e) => setPanelHeight(e.nativeEvent.layout.height)}>
            <View
              style={[detailStyles.editorToastSlot, styles.sheetToastSlot]}
              pointerEvents="none"
              accessibilityLiveRegion="polite"
              collapsable={false}>
              {!!props.message && <Toast message={props.message} style={detailStyles.editorToast} />}
            </View>
            <Text style={styles.sheetHeading} accessibilityRole="header" maxFontSizeMultiplier={1.5}>
              Filter {pagesLabel(pickedCount)}
              {panelImage && pickedCount > 1 ? ', the first shown' : ''}
            </Text>
            <FilterStrip {...props.filter} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Done"
              disabled={busy}
              onPress={requestCloseSheet}
              style={[styles.doneButton, styles.sheetPill, styles.sheetDone]}>
              <Text style={styles.doneText} maxFontSizeMultiplier={1.5}>Done</Text>
            </Pressable>
          </View>
        </>
      ) : (
        <View style={[styles.sheet, { paddingBottom: bottomPad(insets.bottom) }]}>
          <View style={styles.grabber} />
          <Text style={styles.sheetTitle} accessibilityRole="header" maxFontSizeMultiplier={1.5}>
            {pagesLabel(pickedCount)}
          </Text>
          <SheetRow
            icon="pdf"
            title="Save as PDF"
            subtitle={`One file with ${pickedCount === 2 ? 'both pages' : pagesLabel(pickedCount)}`}
            busy={busy}
            onPress={() => props.onSave('pdf')}
          />
          <SheetRow
            icon="jpeg"
            title="Save as JPEG"
            subtitle={`${pickedCount} ${pickedCount === 1 ? 'image' : 'images'} to ${jpegDestination()}`}
            busy={busy}
            onPress={() => props.onSave('jpeg')}
          />
          <SheetRow
            icon="filter"
            title="Filter these pages"
            subtitle="Original, Clean or Grayscale"
            busy={busy}
            onPress={props.onFilterPanel}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Cancel"
            disabled={busy}
            onPress={requestCloseSheet}
            style={[styles.sheetPill, styles.sheetCancel]}>
            <Text style={styles.sheetCancelText} maxFontSizeMultiplier={1.5}>Cancel</Text>
          </Pressable>
        </View>
      )}
      {sheetOpen && <ProgressOverlay status={props.progressStatus} />}
    </Modal>
  );
}

function LivePage({ image, fade, style, width, height }: {
  image: SkImage; fade: boolean; style: StyleProp<ViewStyle>; width: number; height: number;
}) {
  const opacity = useAnimatedValue(1);
  useLayoutEffect(() => {
    opacity.setValue(fade ? 0.7 : 1);
    if (!fade) return;
    const animation = animateTo(opacity, 1, 120);
    return () => animation.stop();
  }, [fade, opacity]);
  return (
    <Animated.View style={[style, { opacity }]} pointerEvents="none">
      <Canvas style={{ width, height }}>
        <SkiaImage image={image} x={0} y={0} width={width} height={height} fit="contain" />
      </Canvas>
    </Animated.View>
  );
}

function SheetRow(props: { icon: 'pdf' | 'jpeg' | 'filter'; title: string; subtitle: string; busy: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      android_disableSound={props.icon !== 'filter'}
      accessibilityState={{ disabled: props.busy }}
      disabled={props.busy}
      onPress={props.onPress}
      style={[styles.sheetRow, props.busy && detailStyles.disabled]}>
      <View style={styles.sheetIcon}>
        {props.icon === 'pdf' && (
          <View style={styles.iconDoc}>
            <View style={styles.iconLine} />
            <View style={styles.iconLine} />
          </View>
        )}
        {props.icon === 'jpeg' && (
          <View style={styles.iconPhoto}>
            <View style={styles.iconSun} />
          </View>
        )}
        {props.icon === 'filter' && (
          <View style={styles.iconRings}>
            <View style={styles.iconRing} />
            <View style={[styles.iconRing, styles.iconRingBack]} />
          </View>
        )}
      </View>
      <View style={detailStyles.flex}>
        <Text style={styles.sheetRowTitle} maxFontSizeMultiplier={1.5}>{props.title}</Text>
        <Text style={styles.sheetRowSub} maxFontSizeMultiplier={1.5}>{props.subtitle}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  doneButton: {
    marginLeft: 'auto',
    minHeight: 44,
    paddingHorizontal: 26,
    borderRadius: 22,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: { fontSize: 16, fontWeight: '600', color: C.text },
  backdrop: { backgroundColor: 'rgba(21,23,28,.42)' },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    backgroundColor: '#fff',
  },
  sheetDark: { backgroundColor: C.text, paddingHorizontal: 0, paddingTop: 20 },
  panelPreview: { position: 'absolute', left: PANEL_PREVIEW_MARGIN },
  grabber: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3, marginTop: 8, backgroundColor: '#D5D9DF' },
  sheetTitle: { paddingTop: 16, paddingBottom: 8, fontSize: 17, fontWeight: '700', color: C.text },
  sheetHeading: { textAlign: 'center', fontSize: 17, fontWeight: '600', color: '#fff' },
  sheetRow: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.hairline,
  },
  sheetIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
  sheetRowTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  sheetRowSub: { fontSize: 13, color: C.muted },
  iconDoc: { width: 16, height: 20, borderRadius: 3, borderWidth: 2, borderColor: C.accent, justifyContent: 'center', gap: 3, paddingHorizontal: 2 },
  iconLine: { height: 2, borderRadius: 1, backgroundColor: C.accent },
  iconPhoto: { width: 21, height: 16, borderRadius: 3, borderWidth: 2, borderColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  iconSun: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.accent },
  iconRings: { flexDirection: 'row' },
  iconRing: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: C.accent },
  iconRingBack: { marginLeft: -6 },
  sheetPill: { minHeight: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  sheetToastSlot: { top: -56 },
  sheetDone: { marginLeft: 20, marginRight: 20 },
  sheetCancel: { backgroundColor: C.tile },
  sheetCancelText: { fontSize: 16, fontWeight: '600', color: C.text },
});
