import { useRef, useState } from 'react';
import { AccessibilityInfo, FlatList, I18nManager, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Filter } from './clean';
import { heldPhoto, type Scan } from './scans';
import type { RotationSession } from './upright';
import type { useStrengthPreview } from './useStrengthPreview';
import { InspectionPage } from './InspectionPage';
import { EditorIcon, FilterStrip, hasStrength, StrengthSlider, type FilterControls } from './FilterStrip';
import { Chevron, ExportButtons, type ExportKind, NAV_HEIGHT, navStyles, Toast } from './DetailControls';
import { ProgressOverlay } from './ScanProgress';
import { MotionButton } from './scannerMotion';
import { C, D, RADIUS, ui } from './scannerUi';

export type PageEditorOperations = {
  scan: Scan;
  shown: (page: string) => string;
  turns: Record<string, number>;
  progressStatus: string;
  message: string;
  onRotate: (page: string, session: RotationSession) => void;
  onFilterPage: (page: string, filter: Filter, kindChanged?: boolean) => Promise<boolean>;
  onFilterPages: (pages: string[], filter: Filter, kindChanged?: boolean) => Promise<boolean>;
  onUseForNewScans: (filter: Filter) => void;
};

export function PageEditor(props: {
  detail: PageEditorOperations;
  width: number;
  index: number | null;
  current: number;
  automaticEditor: boolean;
  busy: boolean;
  previewKey: string;
  stripProps: Omit<FilterControls, 'onFilter'>;
  livePreview: ReturnType<typeof useStrengthPreview>;
  onChangePage: (index: number) => void;
  dismissalBlocked: () => boolean;
  onClose: () => void;
  onDismiss: () => void;
  onSave: (kind: ExportKind, close: () => void) => void;
}) {
  const { detail, width, index: editorIndex, current, automaticEditor, busy, previewKey, stripProps, livePreview } = props;
  const { scan, shown, turns, message, progressStatus } = detail;
  const insets = useSafeAreaInsets();
  const editing = editorIndex !== null;
  const editedPage = scan.pages[current] as string | undefined;
  const { recorded } = stripProps;
  const original = editing && editedPage ? heldPhoto(editedPage) : undefined;
  const canCompare = !!original && original !== editedPage;
  const rotationSession = useRef<RotationSession | null>(null);
  const [pageOptions, setPageOptions] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [turning, setTurning] = useState<{ page: string; turn: number } | null>(null);
  const [lockedPage, setLockedPage] = useState<string | null>(null);
  const [pagerHeight, setPagerHeight] = useState(0);
  const pagerLocked = lockedPage === previewKey;
  const [strengthOpen, setStrengthOpen] = useState(false);
  const adjustable = hasStrength(recorded);
  const closeEditor = () => {
    rotationSession.current = null;
    setPageOptions(false);
    setStrengthOpen(false);
    setLockedPage(null);
    setComparing(false);
    setTurning(null);
    props.onClose();
  };
  const requestCloseEditor = () => {
    if (props.dismissalBlocked()) return;
    if (pageOptions) setPageOptions(false);
    else closeEditor();
  };
  const filterControls: FilterControls = {
    ...stripProps,
    onPreview: (filter) => {
      setComparing(false);
      livePreview.preview(filter);
    },
    onFilter: (filter, kindChanged) => {
      if (!editedPage) return;
      setComparing(false);
      if (filter.kind !== recorded?.kind) {
        setStrengthOpen(false);
        livePreview.session.hide();
      }
      void livePreview.session.store(filter, (f) => {
        rotationSession.current = null;
        return detail.onFilterPage(editedPage, f, kindChanged);
      }, { keep: 'untilPageLoads' });
    },
  };
  return (
    <Modal
      visible={editing}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={requestCloseEditor}
      onDismiss={props.onDismiss}>
      <StatusBar style="light" />
      <View style={[styles.pageEditor, { paddingTop: insets.top + 8 }]}>
        <View style={navStyles.bar}>
          <MotionButton
            accessibilityRole="button"
            accessibilityLabel="Back to pages"
            disabled={busy}
            onPress={requestCloseEditor}
            style={navStyles.back}>
            <Chevron color="#fff" left />
            <Text style={ui.navTextDark} maxFontSizeMultiplier={1.5}>Pages</Text>
          </MotionButton>
          <View pointerEvents="none" style={styles.centerCount}>
            <Text style={[ui.title, styles.count]} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.5}>
              {current + 1} of {scan.pages.length}
            </Text>
          </View>
          <MotionButton
            accessibilityLabel="Page options"
            accessibilityRole="button"
            disabled={busy || !recorded}
            onPress={() => setPageOptions(true)}
            style={[ui.navButton, !recorded && ui.disabled]}>
            <Text style={styles.pageDots}>⋯</Text>
          </MotionButton>
        </View>
        <View style={[ui.flex, { marginTop: 12 }]}>
          {editing && <FlatList
            style={ui.flex}
            onLayout={(e) => setPagerHeight(e.nativeEvent.layout.height)}
            data={scan.pages}
            horizontal
            pagingEnabled
            scrollEnabled={!pagerLocked}
            windowSize={3}
            initialNumToRender={1}
            showsHorizontalScrollIndicator={false}
            keyExtractor={(uri) => uri}
            initialScrollIndex={editorIndex ?? 0}
            getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
            scrollEventThrottle={16}
            onScrollBeginDrag={livePreview.session.swipe}
            // Keep Rotate pointed at the visible page during a swipe.
            onScroll={(e) => {
              if (pagerLocked) return;
              const slid = Math.round(e.nativeEvent.contentOffset.x / width);
              // A horizontal list is mirrored on right-to-left phones, so page 1 sits at the far end.
              const page = I18nManager.isRTL ? scan.pages.length - 1 - slid : slid;
              if (scan.pages[page] && page !== current) {
                rotationSession.current = null;
                props.onChangePage(page);
                setComparing(false);
                setTurning(null);
                setStrengthOpen(false);
                // Android reads the count's live region itself; iOS needs an explicit announcement.
                if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(`Page ${page + 1} of ${scan.pages.length}`);
              }
            }}
            // One component draws every page, so a page keeps its picture as it becomes the current one.
            renderItem={({ item, index }) => {
              const saved = shown(item);
              const active = index === current;
              const turn = turns[item] ?? 0;
              const animateTurn = active && turning?.page === item && turning.turn === turn;
              return (
                <InspectionPage
                  key={`${item}#${turn}`}
                  label={`Page ${index + 1} of ${scan.pages.length}`}
                  width={width}
                  height={pagerHeight}
                  active={active}
                  saved={saved}
                  original={!active || !original || original === item ? saved : turn ? `${original}?v=${turn}` : original}
                  comparing={active && comparing}
                  live={active ? livePreview.image : null}
                  animateTurn={animateTurn}
                  onSavedLoad={() => {
                    if (!active) return;
                    if (animateTurn) setTurning(pending => pending?.page === item && pending.turn === turn ? null : pending);
                    livePreview.session.pageLoaded();
                  }}
                  lockPager={(locked) => setLockedPage(locked ? previewKey : null)}
                />
              );
            }}
          />}
          <Toast message={message} dark style={styles.toast} />
          {strengthOpen && <View style={styles.strength} pointerEvents="box-none"><StrengthSlider {...filterControls} /></View>}
        </View>
        <View style={styles.tools}>
          <View style={styles.segments}>
            {['Before', 'After'].map((title) => {
              const before = title === 'Before';
              const selected = comparing === before;
              const unavailable = before && !canCompare;
              return (
                <MotionButton
                  key={title}
                  accessibilityRole="button"
                  disabled={unavailable}
                  accessibilityState={{ selected, disabled: unavailable }}
                  onPress={() => setComparing(before)}
                  style={[styles.segment, selected && styles.segmentOn, unavailable && ui.disabled]}>
                  <Text style={[styles.segmentLabel, selected && styles.segmentLabelOn]} maxFontSizeMultiplier={1.2}>{title}</Text>
                </MotionButton>
              );
            })}
          </View>
          <Tool
            icon="rotate"
            title="Rotate"
            label={`Rotate page ${current + 1}`}
            disabled={busy}
            onPress={() => {
              const page = scan.pages[current];
              setTurning({ page, turn: (turns[page] ?? 0) + 1 });
              detail.onRotate(page, rotationSession.current ??= {});
            }}
          />
          <Tool
            icon="strength"
            title="Strength"
            label="Strength"
            on={strengthOpen && adjustable}
            unavailable={!adjustable}
            disabled={busy || !adjustable}
            onPress={() => setStrengthOpen(open => !open)}
          />
          {recorded && scan.pages.length > 1 && (
            <Tool
              icon="apply"
              title={`Apply to all ${scan.pages.length}`}
              label={`Use this page's filter on all ${scan.pages.length} pages`}
              disabled={busy}
              onPress={() => {
                rotationSession.current = null;
                void detail.onFilterPages(scan.pages, recorded);
              }}
            />
          )}
        </View>
        <View style={[styles.editorPanel, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          {editedPage && <FilterStrip {...filterControls} compact />}
          <View style={styles.editorDone}>
            {automaticEditor ? (
              <ExportButtons dark busy={busy} onSave={(kind) => props.onSave(kind, closeEditor)} />
            ) : (
              <MotionButton
                accessibilityRole="button"
                accessibilityLabel="Done"
                disabled={busy}
                onPress={requestCloseEditor}
                style={[ui.action, ui.primaryDark]}>
                <Text style={ui.actionText} maxFontSizeMultiplier={1.5}>Done</Text>
              </MotionButton>
            )}
          </View>
        </View>
        {pageOptions && recorded && (
          <View style={StyleSheet.absoluteFill}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setPageOptions(false)} />
            <MotionButton
              accessibilityRole="button"
              disabled={busy}
              style={[styles.pageMenu, { top: insets.top + 8 + NAV_HEIGHT }]}
              onPress={() => {
                setPageOptions(false);
                detail.onUseForNewScans(recorded);
              }}>
              <Text style={ui.navTextDark} maxFontSizeMultiplier={1.5}>Use for new scans</Text>
            </MotionButton>
          </View>
        )}
        {editing && <ProgressOverlay status={progressStatus} />}
      </View>
    </Modal>
  );
}

function Tool({ icon, title, label, on, unavailable, disabled, onPress }: {
  icon: 'rotate' | 'strength' | 'apply';
  title: string;
  label: string;
  on?: boolean;
  unavailable?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const color = on ? D.selected : D.text;
  return (
    <MotionButton
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.tool, unavailable && ui.disabled]}>
      <EditorIcon name={icon} color={color} />
      <Text style={[styles.toolLabel, { color }]} maxFontSizeMultiplier={1.2} numberOfLines={1} adjustsFontSizeToFit>{title}</Text>
    </MotionButton>
  );
}

const styles = StyleSheet.create({
  pageEditor: { flex: 1, backgroundColor: D.background },
  centerCount: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  count: { color: '#fff' },
  pageDots: { color: '#fff', fontSize: 24 },
  toast: { top: 8 },
  strength: { position: 'absolute', left: 0, right: 0, bottom: 8 },
  tools: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, marginTop: 12, marginBottom: 8 },
  segments: { flexDirection: 'row', backgroundColor: D.control, padding: 3, borderRadius: 12 },
  segment: { minWidth: 62, minHeight: 38, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: '#fff', borderRadius: 9 },
  segmentLabel: { fontSize: 15, fontWeight: '600', color: D.muted },
  segmentLabelOn: { color: C.text },
  tool: { flexShrink: 1, minHeight: 44, minWidth: 52, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', gap: 4 },
  toolLabel: { fontSize: 12, fontWeight: '600' },
  editorPanel: { backgroundColor: D.panel, paddingTop: 12 },
  editorDone: { flexDirection: 'row', gap: 12, marginTop: 12, paddingHorizontal: 20 },
  pageMenu: { position: 'absolute', right: 16, paddingHorizontal: 18, paddingVertical: 16, backgroundColor: D.control, borderRadius: RADIUS.tile },
});
