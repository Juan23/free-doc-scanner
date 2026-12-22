import type { SkImage } from '@shopify/react-native-skia';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, PixelRatio, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { filterPreviews, sharedFilter, type Filter } from './clean';
import { pickOnLongPress } from './save';
import { MAX_SCAN_NAME_LENGTH, scanTitle } from './scans';
import { disposeNextFrame } from './liveImages';
import { useStrengthPreview } from './useStrengthPreview';
import { inspectionDensity } from './InspectionPage';
import { THUMB_W } from './FilterStrip';
import { PageEditor, type PageEditorOperations } from './PageEditor';
import { PANEL_PREVIEW_MARGIN, SelectionSheet } from './SelectionSheet';
import { Check, Chevron, ExportButtons, type ExportKind, navStyles, Toast } from './DetailControls';
import { PageTile } from './PageImage';
import { MotionButton } from './scannerMotion';
import { ProgressOverlay } from './ScanProgress';
import { bottomPad, C, pagesLabel, RADIUS, ui } from './scannerUi';

type ExportModal = 'editor' | 'sheet';

export function Detail(props: PageEditorOperations & {
  initiallyEditFirstPage: boolean;
  busy: boolean;
  isBusy: () => boolean;
  selectedPageUris: string[] | null;
  onPick: (pages: string[] | null) => void;
  edits: Record<string, number>;
  onBack: () => void;
  nameDraft: string | null;
  onNameChange: (text: string | null) => void;
  onSaveName: () => void;
  onDelete: () => void;
  onManage: () => void;
  onAdd: () => void;
  onSave: (kind: ExportKind, dismiss?: () => Promise<void>) => void;
}) {
  const viewport = useWindowDimensions();
  const { width, height } = viewport;
  const insets = useSafeAreaInsets();
  const [editorIndex, setEditorIndex] = useState<number | null>(props.initiallyEditFirstPage ? 0 : null);
  const [automaticEditor, setAutomaticEditor] = useState(props.initiallyEditFirstPage);
  const [current, setCurrent] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  // Keep the filter panel through dismissal so the action rows do not flash.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [panel, setPanel] = useState<'actions' | 'filter'>('actions');
  const exportDismissal = useRef<{ modal: ExportModal; resolve: () => void } | null>(null);
  // Keep thumbnails across closes so reopening does not regenerate them.
  const [previews, setPreviews] = useState<{ key: string; images: Record<Filter['kind'], SkImage> | null }>({
    key: '',
    images: null,
  });
  const cell = (width - 40 - 16) / 2;
  const { scan, selectedPageUris } = props;
  const editing = editorIndex !== null;
  const editedPage = scan.pages[current] as string | undefined;
  const pickedPages = useMemo(() => scan.pages.filter((p) => selectedPageUris?.includes(p)), [scan.pages, selectedPageUris]);
  const filtering = sheetOpen && panel === 'filter';
  const { previewPage, subjectKey, recorded } = useMemo(() => {
    const pages = editing && editedPage ? [editedPage] : filtering ? pickedPages : [];
    return {
      previewPage: pages[0] as string | undefined,
      subjectKey: pages.map(uri => `${uri}?v=${props.edits[uri] ?? 0}`).join('|'),
      recorded: sharedFilter(pages),
    };
  }, [editing, editedPage, filtering, pickedPages, props.edits]);
  const turned = previewPage ? (props.turns[previewPage] ?? 0) : 0;
  const previewKey = previewPage ? `${previewPage}#${turned}` : '';
  // The last page's thumbnails stay until this page's are ready.
  const thumbs = previewKey ? previews.images : null;
  const thumbsReady = previews.key === previewKey;
  useEffect(() => {
    if (!previewPage || previews.key === previewKey) return;
    let stale = false;
    // After the slide has settled, and dropped if the page changes meanwhile.
    const timer = setTimeout(async () => {
      try {
        const images = await filterPreviews(previewPage, THUMB_W * 2, () => stale);
        if (images && stale) Object.values(images).forEach((m) => m.dispose());
        else if (images) setPreviews({ key: previewKey, images });
      } catch {}
    }, 100);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [previewPage, previewKey, previews.key]);
  useEffect(() => () => disposeNextFrame(Object.values(previews.images ?? {})), [previews]);
  // Keep the preview size stable through zoom and slider layout changes so they can share a warm source.
  const previewHeight = height - insets.top - insets.bottom;
  const previewDensity = PixelRatio.get() * (editing ? inspectionDensity(width, previewHeight) : 1);
  const livePreview = useStrengthPreview(previewPage, (editing ? width : width - 2 * PANEL_PREVIEW_MARGIN) * previewDensity, previewHeight * previewDensity, subjectKey, recorded?.kind === 'original' ? null : recorded);
  const [tapped, setTapped] = useState<Filter['kind'] | null>(null);
  const panelImage = livePreview.image ?? (tapped && thumbs && thumbsReady ? thumbs[tapped] : null);
  // Until a lift's store starts, another action would take its turn in Root's queue and drop it.
  const renaming = props.nameDraft !== null;
  const busy = props.busy || livePreview.finishing || renaming;
  const stripProps = {
    thumbs,
    recorded,
    busy: props.busy,
    finishing: livePreview.finishing,
    onPreview: livePreview.preview,
    onUseForNewScans: props.onUseForNewScans,
  };
  // Work that ends in a moment only blocks taps: fading the screen for it reads as a flicker.
  const navDisabled = renaming && ui.disabled;
  const closeFilterPanel = () => {
    setTapped(null);
    livePreview.session.hide();
  };
  // A queued native press can still carry the handler from a dismissed modal.
  const exportSource = useRef<ExportModal | null>(null);
  useLayoutEffect(() => {
    exportSource.current = automaticEditor && editing ? 'editor' : sheetOpen && panel === 'actions' ? 'sheet' : null;
    return () => { exportSource.current = null; };
  }, [automaticEditor, editing, sheetOpen, panel]);
  const dismissalBlocked = () => props.isBusy() || livePreview.session.isStoring();
  const requestCloseSheet = () => {
    if (dismissalBlocked()) return false;
    exportSource.current = null;
    setSheetOpen(false);
    closeFilterPanel();
    return true;
  };
  const saveFromModal = (kind: ExportKind, modal: ExportModal, close: () => void) => {
    if (busy || dismissalBlocked() || exportSource.current !== modal) return;
    props.onSave(kind, () => new Promise<void>((resolve) => {
      exportDismissal.current = { modal, resolve };
      close();
    }));
  };
  const finishExportDismissal = useCallback((modal: ExportModal) => {
    const dismissal = exportDismissal.current;
    if (dismissal?.modal !== modal) return;
    exportDismissal.current = null;
    dismissal.resolve();
  }, []);
  useEffect(() => {
    // iOS signals native dismissal. Android removes the Modal when its visibility change commits.
    if (Platform.OS === 'ios') return;
    if (!editing) finishExportDismissal('editor');
    if (!sheetOpen) finishExportDismissal('sheet');
  }, [editing, sheetOpen, finishExportDismissal]);
  return (
    <View style={[ui.flex, { paddingTop: insets.top + 8, paddingBottom: bottomPad(insets.bottom) }]}>
      <View style={navStyles.bar}>
        {selectedPageUris ? (
          <>
            <View style={styles.navSide}>
              <MotionButton
                accessibilityRole="button"
                accessibilityLabel="Cancel selecting"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => props.onPick(null)}
                style={[ui.navButton, navDisabled]}>
                <Text style={ui.navText} maxFontSizeMultiplier={1.5}>Cancel</Text>
              </MotionButton>
            </View>
            <Text style={ui.title} maxFontSizeMultiplier={1.5}>{selectedPageUris.length} selected</Text>
            <View style={[styles.navSide, styles.navSideEnd]}>
              <MotionButton
                accessibilityRole="button"
                accessibilityLabel="Select all pages"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => props.onPick(scan.pages)}
                style={[ui.navButton, navDisabled]}>
                <Text style={ui.navText} maxFontSizeMultiplier={1.5}>All</Text>
              </MotionButton>
            </View>
          </>
        ) : (
          <>
            <MotionButton
              accessibilityRole="button"
              accessibilityLabel="Back to Scans"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={props.onBack}
              style={[navStyles.back, navDisabled]}>
              <Chevron color={C.accent} left />
              <Text style={ui.navText} maxFontSizeMultiplier={1.5}>Scans</Text>
            </MotionButton>
            <View style={styles.navRight}>
              <MotionButton
                accessibilityRole="button"
                accessibilityLabel="Select pages"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => props.onPick([])}
                style={[ui.navButton, navDisabled]}>
                <Text style={ui.navText} maxFontSizeMultiplier={1.5}>Select</Text>
              </MotionButton>
              <MotionButton
                accessibilityRole="button"
                accessibilityLabel="More"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => setMenuOpen(true)}
                style={[ui.navButton, navDisabled]}>
                <View style={styles.dots}>
                  {[0, 1, 2].map((i) => (
                    <View key={i} style={styles.dot} />
                  ))}
                </View>
              </MotionButton>
            </View>
          </>
        )}
      </View>
      <FlatList
        style={ui.flex}
        keyboardShouldPersistTaps="handled"
        data={scan.pages}
        numColumns={2}
        keyExtractor={(uri) => uri}
        contentContainerStyle={styles.gridContent}
        columnWrapperStyle={styles.gridRow}
        ListHeaderComponent={
          <View style={styles.detailHeader}>
            {renaming ? (
              <>
                <TextInput
                  accessibilityLabel="Scan name"
                  value={props.nameDraft ?? ''}
                  onChangeText={props.onNameChange}
                  onSubmitEditing={props.onSaveName}
                  submitBehavior="submit"
                  returnKeyType="done"
                  placeholder="Scan name"
                  placeholderTextColor={C.muted}
                  autoFocus
                  editable={!props.busy}
                  maxLength={MAX_SCAN_NAME_LENGTH}
                  style={styles.nameInput}
                />
                <View style={[styles.navRight, styles.nameActions]}>
                  <MotionButton accessibilityRole="button" disabled={props.busy} onPress={() => props.onNameChange(null)} style={ui.navButton}>
                    <Text style={ui.navText}>Cancel</Text>
                  </MotionButton>
                  <MotionButton accessibilityRole="button" disabled={props.busy} onPress={props.onSaveName} style={ui.navButton}>
                    <Text style={ui.navText}>Save</Text>
                  </MotionButton>
                </View>
              </>
            ) : (
              <View style={styles.titleRow}>
                <Text style={styles.detailTitle} accessibilityRole="header" numberOfLines={2}>{scanTitle(scan)}</Text>
                {!selectedPageUris && (
                  <MotionButton
                    accessibilityRole="button"
                    accessibilityLabel="Add pages"
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={props.onAdd}
                    style={[styles.addPages, navDisabled]}>
                    <View style={styles.plus}>
                      <View style={[styles.plusBar, styles.plusH]} />
                      <View style={[styles.plusBar, styles.plusV]} />
                    </View>
                    <Text style={styles.addText} maxFontSizeMultiplier={1.5}>Add pages</Text>
                  </MotionButton>
                )}
              </View>
            )}
            <Text style={styles.subtitle}>{pagesLabel(scan.pages.length)}</Text>
          </View>
        }
        renderItem={({ item: uri, index }) => {
          const on = !!selectedPageUris?.includes(uri);
          return (
            <MotionButton
              accessibilityRole={selectedPageUris ? 'checkbox' : 'button'}
              accessibilityLabel={selectedPageUris ? `Page ${index + 1}` : `Edit page ${index + 1}`}
              accessibilityState={selectedPageUris ? { checked: on, disabled: busy } : { disabled: busy }}
              disabled={busy}
              onLongPress={() => props.onPick(pickOnLongPress(selectedPageUris, uri))}
              onPress={() => {
                if (selectedPageUris) return props.onPick(on ? selectedPageUris.filter((p) => p !== uri) : [...selectedPageUris, uri]);
                setCurrent(index);
                setEditorIndex(index);
              }}
              unstable_pressDelay={80}
              style={[styles.card, { width: cell }]}>
              <PageTile uri={props.shown(uri)} width={cell} selected={on}>
                {selectedPageUris && <View style={[styles.pickMark, on && styles.pickMarkOn]}>{on && <Check />}</View>}
              </PageTile>
              <Text style={styles.cardName} importantForAccessibility="no" accessible={false} maxFontSizeMultiplier={1.5}>
                Page {index + 1}
              </Text>
            </MotionButton>
          );
        }}
      />
      <View style={styles.bottom}>
        <Toast message={props.message} style={styles.toast} />
        <View style={styles.saveBar}>
          {selectedPageUris ? (
            <MotionButton
              accessibilityRole="button"
              accessibilityLabel="Save or filter"
              accessibilityState={{ disabled: busy || !selectedPageUris.length }}
              disabled={busy || !selectedPageUris.length}
              onPress={() => {
                setPanel('actions');
                setSheetOpen(true);
              }}
              style={[ui.action, ui.primary, (busy || !selectedPageUris.length) && ui.disabled]}>
              <Text style={ui.actionText} maxFontSizeMultiplier={1.5}>Save or filter</Text>
            </MotionButton>
          ) : (
            <ExportButtons busy={busy} onSave={props.onSave} />
          )}
        </View>
      </View>
      <PageEditor
        detail={props}
        width={width}
        index={editorIndex}
        current={current}
        automaticEditor={automaticEditor}
        busy={busy}
        previewKey={previewKey}
        stripProps={stripProps}
        livePreview={livePreview}
        onChangePage={setCurrent}
        dismissalBlocked={dismissalBlocked}
        onClose={() => {
          exportSource.current = null;
          setAutomaticEditor(false);
          setEditorIndex(null);
          closeFilterPanel();
        }}
        onDismiss={() => finishExportDismissal('editor')}
        onSave={(kind, close) => saveFromModal(kind, 'editor', close)}
      />
      <SelectionSheet
        open={sheetOpen}
        panel={panel}
        busy={busy}
        pickedCount={pickedPages.length}
        viewport={viewport}
        message={props.message}
        progressStatus={props.progressStatus}
        panelImage={panelImage}
        fadePreview={!!tapped && !livePreview.image}
        filter={{
          ...stripProps,
          onFilter: async (filter, kindChanged) => {
            if (filter.kind !== recorded?.kind) livePreview.session.hide();
            // Preview the filter while the grid still shows the previous pages.
            setTapped(filter.kind);
            try {
              await livePreview.session.store(filter, (f) => props.onFilterPages(pickedPages, f, kindChanged), { keep: 'untilNextChange' });
            } finally {
              setTapped(null);
            }
          },
        }}
        requestClose={requestCloseSheet}
        onDismiss={() => finishExportDismissal('sheet')}
        onSave={(kind) => saveFromModal(kind, 'sheet', () => setSheetOpen(false))}
        onFilterPanel={() => setPanel('filter')}
      />
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setMenuOpen(false)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close menu"
          onPress={() => setMenuOpen(false)}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.menu, { top: insets.top + 8 + 44 }]}>
          <MotionButton accessibilityRole="button" onPress={() => {
            setMenuOpen(false);
            props.onNameChange(scan.name);
          }} style={styles.menuItem}>
            <Text style={[styles.menuText, styles.manageMenuText]} maxFontSizeMultiplier={1.5}>Rename</Text>
          </MotionButton>
          <MotionButton accessibilityRole="button" accessibilityLabel="Manage pages" onPress={() => {
            setMenuOpen(false);
            props.onManage();
          }} style={styles.menuItem}>
            <Text style={[styles.menuText, styles.manageMenuText]} maxFontSizeMultiplier={1.5}>Manage pages</Text>
          </MotionButton>
          <MotionButton
            accessibilityRole="button"
            accessibilityLabel="Delete scan"
            onPress={() => {
              setMenuOpen(false);
              props.onDelete();
            }}
            style={styles.menuItem}>
            <Text style={styles.menuText} maxFontSizeMultiplier={1.5}>Delete scan</Text>
          </MotionButton>
        </View>
      </Modal>
      {!editing && !sheetOpen && <ProgressOverlay status={props.progressStatus} />}
    </View>
  );
}

const styles = StyleSheet.create({
  subtitle: { marginTop: 4, fontSize: 14, lineHeight: 20, color: C.muted },
  card: { gap: 10 },
  cardName: { fontSize: 16, lineHeight: 21, fontWeight: '600', color: C.text },
  // Equal sides keep the count centred whatever the buttons' widths.
  navSide: { flex: 1, flexDirection: 'row' },
  navSideEnd: { justifyContent: 'flex-end' },
  navRight: { flexDirection: 'row', alignItems: 'center' },
  detailHeader: { paddingTop: 12, paddingBottom: 20 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailTitle: { flex: 1, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.24, color: C.text },
  nameInput: { minHeight: 44, borderWidth: 1, borderColor: C.accent, borderRadius: RADIUS.button, paddingHorizontal: 12, color: C.text, fontSize: 18 },
  nameActions: { justifyContent: 'flex-end' },
  gridContent: { paddingHorizontal: 20 },
  gridRow: { gap: 16, marginBottom: 24 },
  pickMark: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: '#fff',
    backgroundColor: 'rgba(21,23,28,.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickMarkOn: { backgroundColor: C.accent },
  addPages: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 2 },
  plus: { width: 26, height: 26, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  plusBar: { position: 'absolute', backgroundColor: C.accent, borderRadius: 1 },
  plusH: { width: 14, height: 2 },
  plusV: { width: 2, height: 14 },
  addText: { fontSize: 16, fontWeight: '500', color: C.accent, textAlign: 'center' },
  bottom: { alignItems: 'center' },
  toast: { bottom: '100%', marginBottom: 4 },
  saveBar: {
    width: '100%',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  dots: { flexDirection: 'row', gap: 3 },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: C.accent },
  menu: {
    position: 'absolute',
    right: 12,
    minWidth: 160,
    borderRadius: RADIUS.tile,
    backgroundColor: '#fff',
    boxShadow: '0 4px 16px rgba(21,23,28,0.18)',
    overflow: 'hidden',
  },
  menuItem: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
  menuText: { fontSize: 16, fontWeight: '500', color: C.danger },
  manageMenuText: { color: C.text },
});
