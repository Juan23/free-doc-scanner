import { Canvas, Image as SkiaImage, type SkImage } from '@shopify/react-native-skia';
import { useLayoutEffect, useRef, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, useAnimatedValue, View, type GestureResponderEvent, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FilterStrip, StrengthSlider, type FilterControls } from './FilterStrip';
import { type ExportKind, NAV_HEIGHT, Toast } from './DetailControls';
import { ProgressOverlay } from './ScanProgress';
import { animateTo, MotionButton } from './scannerMotion';
import { bottomPad, C, D, jpegDestination, pagesLabel, RADIUS, ui } from './scannerUi';

export const PANEL_PREVIEW_MARGIN = 16;
// A drag this far down, or a quick flick, closes the sheet.
const CLOSE_DRAG = 80;
const FLICK_DRAG = 20;
const FLICK_MS = 200;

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
  filter: FilterControls;
  requestClose: () => boolean;
  onDismiss: () => void;
  onSave: (kind: ExportKind) => void;
  onFilterPanel: () => void;
}) {
  const { open: sheetOpen, panel, busy, pickedCount, panelImage, requestClose: requestCloseSheet } = props;
  const { width, height } = props.viewport;
  const insets = useSafeAreaInsets();
  const { recorded } = props.filter;
  const [panelHeight, setPanelHeight] = useState(0);
  const hiddenOffset = height / 2;
  const offset = useAnimatedValue(hiddenOffset);
  useLayoutEffect(() => {
    const animation = animateTo(offset, sheetOpen ? 0 : hiddenOffset, 220);
    return () => animation.stop();
  }, [sheetOpen, offset, hiddenOffset]);
  const drag = useRef<{ startY: number; startedAt: number } | null>(null);
  const dragged = (event: GestureResponderEvent) => Math.max(0, event.nativeEvent.pageY - (drag.current?.startY ?? event.nativeEvent.pageY));
  const endDrag = (event: GestureResponderEvent) => {
    const distance = dragged(event);
    const flicked = distance > FLICK_DRAG && event.nativeEvent.timestamp - (drag.current?.startedAt ?? 0) < FLICK_MS;
    drag.current = null;
    if ((distance > CLOSE_DRAG || flicked) && requestCloseSheet()) return;
    animateTo(offset, 0, 160);
  };
  const handle = {
    testID: 'sheet-handle',
    onStartShouldSetResponder: () => true,
    onResponderTerminationRequest: () => false,
    onResponderGrant: ({ nativeEvent }: GestureResponderEvent) => { drag.current = { startY: nativeEvent.pageY, startedAt: nativeEvent.timestamp }; },
    onResponderMove: (event: GestureResponderEvent) => offset.setValue(dragged(event)),
    onResponderRelease: endDrag,
    onResponderTerminate: endDrag,
  };
  const slide = { transform: [{ translateY: offset }] };
  // Below the top bar, which shows through the panel's backdrop.
  const panelPreviewTop = insets.top + NAV_HEIGHT + 8;
  const panelPreviewBox = { width: width - 2 * PANEL_PREVIEW_MARGIN, height: Math.max(0, height - panelPreviewTop - panelHeight - 12) };
  return (
    <Modal
      visible={sheetOpen}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => { requestCloseSheet(); }}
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
          <Animated.View
            style={[styles.sheet, styles.sheetDark, { paddingBottom: bottomPad(insets.bottom) }, slide]}
            onLayout={(e) => setPanelHeight(e.nativeEvent.layout.height)}>
            <Toast message={props.message} dark style={styles.toast} />
            <View {...handle}>
              <View style={[styles.grabber, styles.grabberDark]} />
              <Text style={styles.sheetHeading} accessibilityRole="header" maxFontSizeMultiplier={1.5}>
                Filter {pagesLabel(pickedCount)}
                {panelImage && pickedCount > 1 ? ', the first shown' : ''}
              </Text>
            </View>
            <View style={styles.filters}>
              <StrengthSlider {...props.filter} />
              <FilterStrip {...props.filter} />
            </View>
            {recorded && (
              <MotionButton
                accessibilityRole="button"
                disabled={busy}
                onPress={() => props.filter.onUseForNewScans(recorded)}
                style={styles.useForNewScans}>
                <Text style={styles.useForNewScansText} maxFontSizeMultiplier={1.5}>Use for new scans</Text>
              </MotionButton>
            )}
            <View style={styles.buttons}>
              <MotionButton
                accessibilityRole="button"
                accessibilityLabel="Done"
                disabled={busy}
                onPress={requestCloseSheet}
                style={[ui.action, ui.primaryDark]}>
                <Text style={ui.actionText} maxFontSizeMultiplier={1.5}>Done</Text>
              </MotionButton>
            </View>
          </Animated.View>
        </>
      ) : (
        <Animated.View style={[styles.sheet, { paddingBottom: bottomPad(insets.bottom) }, slide]}>
          <View {...handle}>
            <View style={styles.grabber} />
            <Text style={styles.sheetTitle} accessibilityRole="header" maxFontSizeMultiplier={1.5}>
              {pagesLabel(pickedCount)}
            </Text>
          </View>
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
          <View style={styles.buttons}>
            <MotionButton
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              disabled={busy}
              onPress={requestCloseSheet}
              style={[ui.action, styles.sheetCancel]}>
              <Text style={styles.sheetCancelText} maxFontSizeMultiplier={1.5}>Cancel</Text>
            </MotionButton>
          </View>
        </Animated.View>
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
    <MotionButton
      accessibilityRole="button"
      accessibilityLabel={props.title}
      android_disableSound={props.icon !== 'filter'}
      accessibilityState={{ disabled: props.busy }}
      disabled={props.busy}
      onPress={props.onPress}
      style={styles.sheetRow}>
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
      <View style={ui.flex}>
        <Text style={styles.sheetRowTitle} maxFontSizeMultiplier={1.5}>{props.title}</Text>
        <Text style={styles.sheetRowSub} maxFontSizeMultiplier={1.5}>{props.subtitle}</Text>
      </View>
    </MotionButton>
  );
}

const styles = StyleSheet.create({
  backdrop: { backgroundColor: C.backdrop },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    borderTopLeftRadius: RADIUS.sheet,
    borderTopRightRadius: RADIUS.sheet,
    backgroundColor: '#fff',
  },
  sheetDark: { backgroundColor: D.panel },
  panelPreview: { position: 'absolute', left: PANEL_PREVIEW_MARGIN },
  grabber: { alignSelf: 'center', width: 36, height: 5, borderRadius: 3, marginTop: 8, backgroundColor: C.dashed },
  grabberDark: { backgroundColor: D.track },
  sheetTitle: { paddingTop: 16, paddingBottom: 8, fontSize: 17, fontWeight: '700', color: C.text },
  sheetHeading: { paddingTop: 12, paddingBottom: 12, textAlign: 'center', fontSize: 17, fontWeight: '600', color: '#fff' },
  sheetRow: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.hairline,
  },
  sheetIcon: { width: 40, height: 40, borderRadius: RADIUS.button, backgroundColor: C.accentSoft, alignItems: 'center', justifyContent: 'center' },
  sheetRowTitle: { fontSize: 16, fontWeight: '700', color: C.text },
  sheetRowSub: { fontSize: 13, color: C.muted },
  iconDoc: { width: 16, height: 20, borderRadius: 3, borderWidth: 2, borderColor: C.accent, justifyContent: 'center', gap: 3, paddingHorizontal: 2 },
  iconLine: { height: 2, borderRadius: 1, backgroundColor: C.accent },
  iconPhoto: { width: 21, height: 16, borderRadius: 3, borderWidth: 2, borderColor: C.accent, alignItems: 'center', justifyContent: 'center' },
  iconSun: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.accent },
  iconRings: { flexDirection: 'row' },
  iconRing: { width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: C.accent },
  iconRingBack: { marginLeft: -6 },
  toast: { top: -56 },
  filters: { gap: 12 },
  useForNewScans: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  useForNewScansText: { fontSize: 15, color: D.text },
  buttons: { flexDirection: 'row', marginTop: 12 },
  sheetCancel: { backgroundColor: C.tile },
  sheetCancelText: { fontSize: 17, fontWeight: '600', color: C.text },
});
