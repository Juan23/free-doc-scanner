import { useRef, useState, type ComponentProps } from 'react';
import { AccessibilityInfo, FlatList, I18nManager, Image, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Filter } from './clean';
import { heldPhoto, type Scan } from './scans';
import type { RotationSession } from './upright';
import type { useStrengthPreview } from './useStrengthPreview';
import { InspectionPage } from './InspectionPage';
import { EditorIcon, FilterStrip } from './FilterStrip';
import { Chevron, detailStyles, ExportButtons, type ExportKind, NAV_HEIGHT, Toast } from './DetailControls';
import { ProgressOverlay } from './ScanProgress';
import { MotionButton } from './scannerMotion';
import { C } from './scannerUi';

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
  turned: number;
  stripProps: Omit<ComponentProps<typeof FilterStrip>, 'editor' | 'onFilter'>;
  livePreview: ReturnType<typeof useStrengthPreview>;
  onChangePage: (index: number) => void;
  dismissalBlocked: () => boolean;
  onClose: () => void;
  onDismiss: () => void;
  onSave: (kind: ExportKind, close: () => void) => void;
}) {
  const { detail, width, index: editorIndex, current, automaticEditor, busy, previewKey, turned, stripProps, livePreview } = props;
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
  const disabled = busy && detailStyles.disabled;
  const closeEditor = () => {
    rotationSession.current = null;
    setPageOptions(false);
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
  return (
    <Modal
      visible={editing}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={requestCloseEditor}
      onDismiss={props.onDismiss}>
      <StatusBar style="light" />
      <View style={[styles.pageEditor, { paddingTop: insets.top + 8 }]}>
        <View style={detailStyles.nav}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to pages"
            disabled={busy}
            onPress={requestCloseEditor}
            style={detailStyles.back}>
            <Chevron color="#fff" left />
            <Text style={styles.editorAction} maxFontSizeMultiplier={1.5}>Pages</Text>
          </Pressable>
          <View pointerEvents="none" style={styles.centerCount}>
            <Text style={styles.navCountDark} accessibilityLiveRegion="polite" maxFontSizeMultiplier={1.5}>
              {current + 1} of {scan.pages.length}
            </Text>
          </View>
          <Pressable
            accessibilityLabel="Page options"
            accessibilityRole="button"
            disabled={busy || !recorded}
            onPress={() => setPageOptions(true)}
            style={[detailStyles.navButton, (busy || !recorded) && detailStyles.disabled]}>
            <Text style={styles.pageDots}>⋯</Text>
          </Pressable>
        </View>
        <View style={[detailStyles.flex, { marginTop: 12 }]}>
          {editing && <FlatList
            style={detailStyles.flex}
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
                // Android reads the count's live region itself; iOS needs an explicit announcement.
                if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(`Page ${page + 1} of ${scan.pages.length}`);
              }
            }}
            renderItem={({ item, index }) => {
              const saved = shown(item);
              if (index !== current) {
                return <Image source={{ uri: saved }} style={{ width, height: pagerHeight }} resizeMode="contain" resizeMethod="resize" />;
              }
              const animateTurn = turning?.page === item && turning.turn === turned;
              return (
                <InspectionPage
                  key={`${item}#${turned}`}
                  label={`Page ${index + 1} of ${scan.pages.length}`}
                  width={width}
                  height={pagerHeight}
                  saved={saved}
                  original={!original || original === item ? saved : turned ? `${original}?v=${turned}` : original}
                  comparing={comparing}
                  live={livePreview.image}
                  animateTurn={animateTurn}
                  onSavedLoad={() => {
                    if (animateTurn) setTurning(pending => pending?.page === item && pending.turn === turned ? null : pending);
                    livePreview.session.pageLoaded();
                  }}
                  lockPager={(locked) => setLockedPage(locked ? previewKey : null)}
                />
            );
          }}
        />}
        {/* Overlay the toast inside the modal so it stays visible without moving the pager. */}
        <View
          style={detailStyles.editorToastSlot}
          pointerEvents="none"
          accessibilityLiveRegion="polite"
          collapsable={false}>
          {!!message && <Toast message={message} style={detailStyles.editorToast} />}
        </View>
      </View>
      <View style={styles.compareRow}>
        <View style={styles.segments}>
          {['Before', 'After'].map((title) => {
            const before = title === 'Before';
            const selected = comparing === before;
            const unavailable = before && !canCompare;
            return (
              <Pressable
                key={title}
                accessibilityRole="button"
                disabled={unavailable}
                accessibilityState={{ selected, disabled: unavailable }}
                onPress={() => setComparing(before)}
                style={[styles.segment, selected && styles.segmentOn, unavailable && detailStyles.disabled]}>
                <Text style={[styles.segmentLabel, selected && styles.segmentLabelOn]} maxFontSizeMultiplier={1.5}>{title}</Text>
              </Pressable>
            );
          })}
        </View>
        <MotionButton
          accessibilityRole="button"
          accessibilityLabel={`Rotate page ${current + 1}`}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => {
            const page = scan.pages[current];
            setTurning({ page, turn: (turns[page] ?? 0) + 1 });
            detail.onRotate(page, rotationSession.current ??= {});
          }}
          style={[styles.toolButton, disabled]}>
          <EditorIcon name="rotate" />
          <Text style={styles.toolLabel} maxFontSizeMultiplier={1.5}>Rotate</Text>
        </MotionButton>
      </View>
      <View style={[styles.editorPanel, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        {editedPage && (
          <FilterStrip
            {...stripProps}
            key={editing ? editedPage : undefined}
            editor={{ count: scan.pages.length, apply: (filter) => {
              rotationSession.current = null;
              return detail.onFilterPages(scan.pages, filter);
            } }}
            onPreview={(filter) => {
              setComparing(false);
              livePreview.preview(filter);
            }}
            onFilter={(filter, kindChanged) => {
              setComparing(false);
              if (filter.kind !== recorded?.kind) livePreview.session.hide();
              return livePreview.session.store(filter, (f) => {
                rotationSession.current = null;
                return detail.onFilterPage(editedPage, f, kindChanged);
              }, { keep: 'untilPageLoads' });
            }}
          />
        )}
        <View style={styles.editorDone}>
          {automaticEditor ? (
            <ExportButtons dark busy={busy} onSave={(kind) => props.onSave(kind, closeEditor)} />
          ) : (
            <MotionButton
              accessibilityRole="button"
              accessibilityLabel="Done"
              disabled={busy}
              onPress={requestCloseEditor}
              style={[detailStyles.action, detailStyles.darkPdf]}>
              <Text style={detailStyles.darkButtonText} maxFontSizeMultiplier={1.5}>Done</Text>
            </MotionButton>
          )}
        </View>
      </View>
      {pageOptions && recorded && (
        <View style={StyleSheet.absoluteFill}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPageOptions(false)} />
          <Pressable
            accessibilityRole="button"
            disabled={busy}
            style={[styles.pageMenu, { top: insets.top + 8 + NAV_HEIGHT }]}
            onPress={() => {
              setPageOptions(false);
              detail.onUseForNewScans(recorded);
            }}>
            <Text style={styles.editorAction} maxFontSizeMultiplier={1.5}>Use for new scans</Text>
          </Pressable>
        </View>
      )}
      {editing && <ProgressOverlay status={progressStatus} />}
    </View>
  </Modal>
  );
}

const styles = StyleSheet.create({
  editorAction: { fontSize: 16, fontWeight: '500', color: '#fff' },
  compareRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 22, paddingRight: 14, marginTop: 12, marginBottom: 5 },
  segments: { flexDirection: 'row', backgroundColor: '#292D35', padding: 3, borderRadius: 12 },
  segment: { minWidth: 78, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: '#F7F8FB', borderRadius: 9 },
  segmentLabel: { fontSize: 15, fontWeight: '600', color: '#A9AFBA' },
  segmentLabelOn: { color: C.text },
  toolButton: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 8 },
  toolLabel: { color: '#DFE3EB', fontSize: 14, fontWeight: '600' },
  pageEditor: { flex: 1, backgroundColor: '#111317' },
  editorPanel: { backgroundColor: '#1D2026', borderTopWidth: 1, borderTopColor: '#2B2E35' },
  editorDone: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 12,
    paddingHorizontal: 20,
  },
  centerCount: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
  navCountDark: { color: '#fff', fontSize: 17, fontWeight: '700' },
  pageDots: { color: '#fff', fontSize: 24 },
  pageMenu: { position: 'absolute', right: 16, paddingHorizontal: 18, paddingVertical: 16, backgroundColor: '#30343D', borderRadius: 14 },
});
