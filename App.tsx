import { requireOptionalNativeModule } from 'expo';
import { Camera } from 'expo-camera';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  FlatList,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { cleanPages, setDefaultFilter, type Filter } from './clean';
import { clearScannerCache, pagesToSave, saveJpegs, savePdf } from './save';
import { deleteScan, editScanPage, listScanBatches, listScans, readHistoryScan, renameScan, scanExists, type PageEdit, type Scan } from './scans';
import { rotatePage, type RotationSession } from './upright';
import { discardDraft, newDraft, pageFailure, readDraft, type Draft } from './draft';
import { MotionButton } from './scannerMotion';
import { Capture } from './Capture';
import { Detail } from './Detail';
import type { ExportKind } from './DetailControls';
import { useDelayedProgress } from './ScanProgress';
import { errorText, impactFeedback, notify, selectFeedback } from './scannerFeedback';
import { bottomPad, C, jpegDestination, pagesLabel } from './scannerUi';

const exportSound = requireOptionalNativeModule<{ play(): Promise<void> }>('ExportSound');
const PILL_H = 52;


export default function App() {
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  );
}

function lookupDraft() {
  try {
    return readDraft();
  } catch {
    return undefined;
  }
}

function Root() {
  const [scans, setScans] = useState<Scan[]>([]);
  const [pendingRotation, setPendingRotation] = useState(false);
  const [history] = useState(() => listScanBatches(() => setPendingRotation(true)));
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [open, setOpen] = useState<Scan | null>(null);
  const [managing, setManaging] = useState(false);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [initiallyEditFirstPage, setInitiallyEditFirstPage] = useState(false);
  const [busy, setBusy] = useState(false);
  const progress = useDelayedProgress();
  const [message, setMessage] = useState('');
  const [exportSoundEnabled, setExportSoundEnabled] = useState(false);
  const [capture, setCapture] = useState<{ draft: Draft; finishOnOpen?: boolean } | null>(null);
  const [cameraRecovery, setCameraRecovery] = useState<{ scan?: Scan; resumed?: Draft; canAskAgain: boolean } | null>(null);
  // Pages picked in Select mode, or null outside it.
  const [selectedPageUris, setSelectedPageUris] = useState<string[] | null>(null);
  // Version the URI to reload Image after an edit. File reads ignore the query.
  const [edits, setEdits] = useState<Record<string, number>>({});
  // Turns per page; thumbnails come from the untouched photo, so only a turn changes them.
  const [turns, setTurns] = useState<Record<string, number>>({});
  // State updates are async, so a second tap in the same frame would still see busy=false.
  const inFlight = useRef(false);
  const settingsReturn = useRef<ReturnType<typeof AppState.addEventListener> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const checkedLaunchDraft = useRef(false);
  const promptLaunchDraft = useEffectEvent((draft: ReturnType<typeof lookupDraft>) => recoverDraft(draft));

  useEffect(() => {
    clearScannerCache();
    if (!checkedLaunchDraft.current) {
      checkedLaunchDraft.current = true;
      promptLaunchDraft(lookupDraft());
    }
    return () => {
      clearTimeout(toastTimer.current);
      settingsReturn.current?.remove();
      settingsReturn.current = null;
    };
  }, []);

  const pauseHistory = busy || !!open || !!capture;
  useEffect(() => {
    if (historyLoaded || pauseHistory) return;
    let frame: number | undefined;
    function loadBatch() {
      // Reading a folder can recover interrupted writes, so wait for active scan work to finish.
      if (!inFlight.current) {
        const batch = history.next();
        if (batch.value?.length) {
          setScans(previous => {
            const known = new Set(previous.map(scan => scan.id));
            return [...previous, ...batch.value.filter(scan => !known.has(scan.id))]
              .sort((a, b) => Number(b.id) - Number(a.id));
          });
        }
        if (batch.done) {
          setHistoryLoaded(true);
          return;
        }
      }
      frame = requestAnimationFrame(loadBatch);
    }
    loadBatch();
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [history, historyLoaded, pauseHistory]);

  const cancelCameraRecovery = useCallback(() => {
    settingsReturn.current?.remove();
    settingsReturn.current = null;
    setCameraRecovery(null);
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // Still consumes the event while busy, so Android back never falls through to closing the app.
      if (inFlight.current) return true;
      if (cameraRecovery) { cancelCameraRecovery(); return true; }
      if (!open) return false;
      if (managing) setManaging(false);
      else if (nameDraft !== null) setNameDraft(null);
      else if (selectedPageUris) setSelectedPageUris(null);
      else setOpen(null);
      return true;
    });
    return () => sub.remove();
  }, [cameraRecovery, cancelCameraRecovery, managing, nameDraft, open, selectedPageUris]);

  const showToast = useCallback((text: string) => {
    setMessage(text);
    // Android reads the live region itself; iOS needs an explicit announcement.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setMessage(''), 2500);
  }, []);

  // Returns false if another action is running or this action fails.
  async function guarded(task: () => Promise<void>, errorTitle: string) {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    try {
      await task();
      return true;
    } catch (e) {
      notify(false);
      Alert.alert(errorTitle, errorText(e));
    } finally {
      inFlight.current = false;
      progress.clear();
      setBusy(false);
    }
    return false;
  }

  // Discard can leave published pages that the scan list and open scan need to show.
  function refresh(scanId = open?.id ?? null) {
    let pending = false;
    const all = listScans(() => { pending = true; });
    history.return([]);
    setScans(all);
    setPendingRotation(pending);
    setHistoryLoaded(true);
    setSelectedPageUris(null);
    setOpen(all.find(s => s.id === scanId) ?? null);
  }

  function discardSavedDraft() {
    return guarded(async () => { discardDraft(); refresh(); }, 'Could not discard draft');
  }

  function offerUnreadableDraft(retry: () => void) {
    Alert.alert('Could not read saved draft', undefined, [
      { text: 'Retry', onPress: retry },
      { text: 'Discard', style: 'destructive', onPress: discardSavedDraft },
      { text: 'Cancel', style: 'cancel' },
    ], { cancelable: true });
  }

  function recoverDraft(draft: ReturnType<typeof lookupDraft>) {
    if (draft === undefined) offerUnreadableDraft(() => recoverDraft(lookupDraft()));
    else if (draft) offerDraft(draft);
  }

  function offerDraft(draft: Draft, failure?: string) {
    const missingTarget = draft.added && !scanExists(draft.scanId);
    const message = draft.finalizing && !missingTarget ? 'Pages already added to Scans will stay there if you discard.' : failure;
    Alert.alert(missingTarget ? 'Scan was deleted' : 'Resume scan?', message, [
      ...(missingTarget ? [] : [{ text: 'Resume', onPress: () => scanPages(undefined, draft) }]),
      {
        text: 'Discard',
        style: 'destructive',
        onPress: discardSavedDraft,
      },
      ...(missingTarget || draft.finalizing ? [] : [{
        text: 'Finish scan',
        onPress: () => {
          setMessage('');
          setCapture({ draft, finishOnOpen: true });
        },
      }]),
    ], { cancelable: false });
  }

  function openCapture(scan?: Scan, resumed?: Draft) {
    setCapture({ draft: resumed ?? newDraft(scan) });
    setCameraRecovery(null);
  }

  function openCameraSettings() {
    if (!cameraRecovery || settingsReturn.current) return;
    const recovery = cameraRecovery;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      subscription.remove();
      settingsReturn.current = null;
      void scanPages(recovery.scan, recovery.resumed);
    });
    settingsReturn.current = subscription;
    void Linking.openSettings().catch(e => {
      if (settingsReturn.current !== subscription) return;
      subscription.remove();
      settingsReturn.current = null;
      Alert.alert('Could not open Settings', errorText(e));
    });
  }

  function scanPages(scan?: Scan, resumed?: Draft) {
    // Neither VisionKit nor Google's scanner can open in manual capture, so both platforms use our camera.
    return guarded(async () => {
      if (!scan && !resumed && !cameraRecovery) impactFeedback();
      setMessage('');
      if (!resumed) {
        const draft = lookupDraft();
        if (draft === undefined) {
          offerUnreadableDraft(() => { void scanPages(scan); });
          return;
        }
        if (draft) { offerDraft(draft); return; }
      }
      if (resumed?.finalizing) { openCapture(undefined, resumed); return; }
      // Android can prompt again after a dismissal or Settings change even when Expo cached a refusal.
      let permission = await Camera.getCameraPermissionsAsync();
      if (!permission.granted) permission = await Camera.requestCameraPermissionsAsync();
      if (permission.granted) {
        openCapture(scan, resumed);
      } else {
        setCameraRecovery({ scan, resumed, canAskAgain: permission.canAskAgain });
      }
    }, 'Scan failed');
  }
  const scanNew = () => scanPages();
  const addToOpen = () => open && scanPages(open);
  const endCapture = (scan?: Scan, sound = false) => {
    setExportSoundEnabled(sound);
    setInitiallyEditFirstPage(!!scan && !capture?.draft.added && scan.pages.length === 1);
    setCapture(null);
    if (!scan) {
      refresh(capture?.draft.added ? capture.draft.scanId : null);
      return;
    }
    // Finish already read this folder. Leave the rest of the library off the save path.
    setScans(previous => [scan, ...previous.filter(item => item.id !== scan.id)]
      .sort((a, b) => Number(b.id) - Number(a.id)));
    setSelectedPageUris(null);
    setOpen(scan);
  };

  const touchPages = (pages: string[]) =>
    setEdits((edits) => {
      const next = { ...edits };
      for (const page of pages) next[page] = (next[page] ?? 0) + 1;
      return next;
    });

  const rotate = (page: string, session: RotationSession) =>
    guarded(async () => {
      await rotatePage(page, 1, session);
      setTurns((t) => ({ ...t, [page]: (t[page] ?? 0) + 1 }));
      touchPages([page]);
    }, 'Could not rotate');

  const filterPages = (pages: string[], filter: Filter, showCount: boolean, kindChanged = false) =>
    guarded(async () => {
      if (kindChanged) selectFeedback();
      const updated: string[] = [];
      const failed = new Set<string>();
      let changed = 0;
      await cleanPages(
        pages,
        filter,
        (page, total) => progress.report(`Processing page ${page} of ${total}`),
        ({ uri, status, written }) => {
          if (status === 'changed') changed++;
          if (status === 'failed') failed.add(uri);
          if (written || status === 'changed') updated.push(uri);
        },
      );
      if (updated.length) touchPages(updated);
      if (showCount && changed > 0) showToast(`${changed} ${changed === 1 ? 'page' : 'pages'} changed`);
      if (failed.size) {
        const numbers = (open?.pages ?? pages).flatMap((page, index) => failed.has(page) ? [index + 1] : []);
        throw new Error(pageFailure('filter', numbers));
      }
    }, 'Could not change filter');

  const useForNewScans = (filter: Filter) =>
    guarded(async () => {
      setDefaultFilter(filter);
      showToast('Default saved for new scans');
    }, 'Could not save default filter');

  const shown = (page: string) => (edits[page] ? `${page}?v=${edits[page]}` : page);

  function confirmExport(message: string, gallery?: string) {
    notify(true);
    if (gallery) Alert.alert(message, gallery);
    else showToast(message);
    if (exportSoundEnabled) void exportSound?.play().catch(() => {});
  }

  function save(kind: ExportKind, dismiss?: () => Promise<void>) {
    if (!open) return;
    const scan = open;
    const pages = pagesToSave(scan.pages, selectedPageUris ?? []);
    guarded(async () => {
      setMessage('');
      if (dismiss) await dismiss();
      if (kind === 'pdf') {
        if ((await savePdf(pages, scan.name, progress.report)) === 'saved') {
          confirmExport('PDF saved');
        }
        return;
      }
      const result = await saveJpegs(pages, scan.name, progress.report, scan.pages);
      if (result === 'saved') {
        confirmExport(`Saved ${pages.length} ${pages.length === 1 ? 'JPEG' : 'JPEGs'} to ${jpegDestination()}`);
      } else if (result === 'denied') {
        askForSettings('Photo access needed', 'Allow photo access in Settings to save JPEGs.');
      } else {
        const gallery = result.checkGallery.length
          ? `Check Gallery for these files:\n${result.checkGallery.join('\n')}`
          : '';
        if (!result.remaining.length) {
          confirmExport('JPEGs saved', gallery);
          return;
        }
        setSelectedPageUris(result.remaining);
        const saved = pages.length - result.remaining.length;
        const retry = `Saved ${saved} of ${pages.length} JPEGs. The remaining pages are selected for retry.`;
        throw new Error(gallery ? `${retry}\n\n${gallery}` : retry);
      }
    }, 'Could not save');
  }

  function saveName() {
    if (!open || nameDraft === null) return;
    const scan = open;
    guarded(async () => {
      if (nameDraft.trim() !== scan.name) {
        const name = await renameScan(scan, nameDraft);
        const renamed = { ...scan, name };
        setOpen(renamed);
        setScans(previous => previous.map(item => item.id === scan.id ? renamed : item));
      }
      setNameDraft(null);
    }, 'Could not rename');
  }

  function resolvePageDraft(scan: Scan) {
    const draft = readDraft();
    // A resumed save still writes to its reserved page URIs.
    if (draft?.scanId !== scan.id) return false;
    setManaging(false);
    offerDraft(draft);
    return true;
  }

  function changePage(uri: string, edit: PageEdit) {
    if (!open || inFlight.current) return;
    const scan = open;
    const apply = () => guarded(async () => {
      if (resolvePageDraft(scan)) return;
      const updated = editScanPage(scan.id, uri, edit);
      setOpen(updated);
      setScans(previous => previous.map(item => item.id === scan.id ? updated : item));
      if (edit === 'delete') setSelectedPageUris(previous => previous?.filter(page => page !== uri) ?? null);
    }, edit === 'delete' ? 'Could not delete page' : 'Could not move page');
    if (edit !== 'delete') { void apply(); return; }
    if (scan.pages.length === 1) { confirmDelete(true); return; }
    Alert.alert(`Delete page ${scan.pages.indexOf(uri) + 1}?`, 'Files you already saved stay.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: apply },
    ]);
  }

  function confirmDelete(lastPage = false) {
    if (!open) return;
    const scan = open;
    Alert.alert(lastPage ? 'Delete the last page?' : 'Delete this scan?', lastPage
      ? 'This also deletes the scan. Files you already saved stay.'
      : 'It’s removed from this app. Files you already saved stay.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          guarded(async () => {
            if (lastPage && resolvePageDraft(scan)) return;
            let remaining: Scan | null = null;
            try {
              deleteScan(scan);
            } catch (error) {
              remaining = readHistoryScan(scan.id);
              throw error;
            } finally {
              setScans(previous => previous.flatMap(item =>
                item.id !== scan.id ? [item] : remaining ? [remaining] : []));
              setManaging(false);
              setOpen(null);
            }
          }, 'Could not delete'),
      },
    ]);
  }

  return (
    <View style={styles.screen}>
      {capture ? (
        <Capture
          draft={capture.draft}
          finishOnOpen={capture.finishOnOpen}
          onPrepareFailed={message => {
            setCapture(null);
            offerDraft(capture.draft, message);
          }}
          onEnd={endCapture}
        />
      ) : open && managing ? (
        <ManagePages scan={open} busy={busy} shown={shown} onEdit={changePage} onDone={() => setManaging(false)} />
      ) : open ? (
        <Detail
          scan={open}
          initiallyEditFirstPage={initiallyEditFirstPage}
          busy={busy}
          isBusy={() => inFlight.current}
          progressStatus={progress.status}
          message={message}
          selectedPageUris={selectedPageUris}
          onPick={setSelectedPageUris}
          shown={shown}
          edits={edits}
          turns={turns}
          onBack={() => setOpen(null)}
          onDelete={() => confirmDelete()}
          onManage={() => { setInitiallyEditFirstPage(false); setManaging(true); }}
          nameDraft={nameDraft}
          onNameChange={setNameDraft}
          onSaveName={saveName}
          onAdd={addToOpen}
          onRotate={rotate}
          onFilterPage={(page, filter, kindChanged) => filterPages([page], filter, false, kindChanged)}
          onFilterPages={(pages, filter, kindChanged) => filterPages(pages, filter, true, kindChanged)}
          onUseForNewScans={useForNewScans}
          onSave={save}
        />
      ) : (
        <Home
          scans={scans}
          loading={!historyLoaded}
          pendingRotation={pendingRotation}
          busy={busy}
          shown={shown}
          onScan={scanNew}
          onOpen={(s) => { setExportSoundEnabled(false); setMessage(''); setSelectedPageUris(null); setInitiallyEditFirstPage(false); setOpen(s); }}
        />
      )}
      {cameraRecovery && (
        <View style={[StyleSheet.absoluteFill, styles.backdrop, styles.savingOverlay]}>
          <View style={styles.savingCard}>
            <Text style={styles.messageTitle}>Camera access needed</Text>
            <Text style={styles.messageText}>
              {cameraRecovery.canAskAgain ? 'Allow camera access to scan.' : 'Allow camera access in Settings to scan.'}
            </Text>
            <View style={styles.permissionActions}>
              <Pressable disabled={busy} style={[styles.action, styles.secondary, busy && styles.disabled]} onPress={cancelCameraRecovery}>
                <Text style={styles.secondaryText}>Cancel</Text>
              </Pressable>
              <Pressable disabled={busy} style={[styles.action, styles.primary, busy && styles.disabled]} onPress={cameraRecovery.canAskAgain
                ? () => scanPages(cameraRecovery.scan, cameraRecovery.resumed)
                : openCameraSettings}>
                <Text style={styles.primaryText}>{cameraRecovery.canAskAgain ? 'Retry' : 'Open Settings'}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      )}
      <StatusBar style={capture ? 'light' : 'dark'} />
    </View>
  );
}

function ManagePages({ scan, busy, shown, onEdit, onDone }: {
  scan: Scan;
  busy: boolean;
  shown: (uri: string) => string;
  onEdit: (uri: string, edit: PageEdit) => void;
  onDone: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.flex, { paddingTop: insets.top + 8, paddingBottom: bottomPad(insets.bottom) }]}>
      <View style={styles.manageNav}>
        <Text style={styles.navCount} maxFontSizeMultiplier={1.5}>Manage pages</Text>
        <Pressable accessibilityRole="button" disabled={busy} onPress={onDone} style={styles.navButton}>
          <Text style={styles.selectText} maxFontSizeMultiplier={1.5}>Done</Text>
        </Pressable>
      </View>
      <FlatList
        data={scan.pages}
        keyExtractor={uri => uri}
        contentContainerStyle={styles.gridContent}
        renderItem={({ item: uri, index }) => (
          <View style={styles.manageRow}>
            <Image source={{ uri: shown(uri) }} style={styles.manageThumb} resizeMode="contain" resizeMethod="resize" />
            <Text style={styles.manageNumber} maxFontSizeMultiplier={1.5}>Page {index + 1}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={`Move page ${index + 1} earlier`}
              disabled={busy || index === 0} onPress={() => onEdit(uri, 'earlier')}
              style={[styles.navButton, (busy || index === 0) && styles.disabled]}>
              <Text style={styles.moveArrow} maxFontSizeMultiplier={1.5}>↑</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Move page ${index + 1} later`}
              disabled={busy || index === scan.pages.length - 1} onPress={() => onEdit(uri, 'later')}
              style={[styles.navButton, (busy || index === scan.pages.length - 1) && styles.disabled]}>
              <Text style={styles.moveArrow} maxFontSizeMultiplier={1.5}>↓</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel={`Delete page ${index + 1}`}
              disabled={busy} onPress={() => onEdit(uri, 'delete')} style={[styles.navButton, busy && styles.disabled]}>
              <Text style={styles.menuText} maxFontSizeMultiplier={1.5}>Delete</Text>
            </Pressable>
          </View>
        )}
      />
    </View>
  );
}

function Home(props: {
  scans: Scan[];
  loading: boolean;
  pendingRotation: boolean;
  busy: boolean;
  shown: (page: string) => string;
  onScan: () => void;
  onOpen: (s: Scan) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const card = (width - 40 - 16) / 2;
  const pillRoom = PILL_H + bottomPad(insets.bottom);
  const header = (
    <View style={styles.homeHeader}>
      <Text style={styles.homeTitle} accessibilityRole="header">Scans</Text>
      {props.scans.length > 0 && (
        <View style={styles.privacy}>
          <LockIcon />
          <Text style={styles.privacyText}>Stored on this phone</Text>
        </View>
      )}
    </View>
  );
  let body;
  const waitingForCards = props.loading && props.scans.length === 0;
  const scanDisabled = props.busy || waitingForCards;
  if (waitingForCards) {
    body = <View style={styles.message}><ActivityIndicator color={C.accent} /></View>;
  } else if (props.scans.length === 0) {
    body = (
      <View style={[styles.message, { paddingBottom: pillRoom + 16 }]}>
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <FirstRunArt />
        </View>
        <Text style={styles.messageText}>Stored on this phone</Text>
      </View>
    );
  } else {
    body = (
      <FlatList
        style={styles.flex}
        contentContainerStyle={[styles.gridList, { paddingBottom: pillRoom + 24 }]}
        data={props.scans}
        numColumns={2}
        columnWrapperStyle={styles.gridRow}
        keyExtractor={(s) => s.id}
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${item.name}, ${pagesLabel(item.pages.length)}`}
            accessibilityState={{ disabled: props.busy }}
            disabled={props.busy}
            onPress={() => props.onOpen(item)}
            style={[styles.card, { width: card }, props.busy && styles.disabled]}>
            <View style={styles.tile}>
              <Image source={{ uri: props.shown(item.pages[0]) }} style={styles.tilePage} resizeMode="contain" resizeMethod="resize" />
            </View>
            <View>
              <Text style={styles.cardName} numberOfLines={2}>{item.name}</Text>
              <Text style={styles.cardSub}>{pagesLabel(item.pages.length)}</Text>
            </View>
          </Pressable>
        )}
      />
    );
  }
  const grid = props.scans.length > 0;
  return (
    <View style={[styles.flex, { paddingTop: insets.top + 16 }]}>
      {header}
      {props.pendingRotation && (
        <View style={styles.homeHeader}>
          <Text style={styles.messageText}>Some pages are hidden because rotation didn’t finish. Restart the app to try again.</Text>
        </View>
      )}
      {body}
      {grid && <View pointerEvents="none" style={[styles.fade, { height: pillRoom + 44 }]} />}
      <View pointerEvents="box-none" style={[styles.pillWrap, { bottom: bottomPad(insets.bottom) }]}>
        <MotionButton
          accessibilityRole="button"
          accessibilityLabel="Scan"
          accessibilityState={{ disabled: scanDisabled }}
          disabled={scanDisabled}
          onPress={props.onScan}
          style={[styles.pill, scanDisabled && styles.disabled]}>
          <ScanIcon />
          <Text style={styles.scanButtonText} maxFontSizeMultiplier={1.5}>Scan</Text>
        </MotionButton>
      </View>
    </View>
  );
}

function askForSettings(title: string, message: string) {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Open Settings', onPress: () => Linking.openSettings().catch(() => {}) },
  ]);
}

function Corners(props: { size: number; arm: number; color: string; w: number; bar?: boolean }) {
  const { size, arm, color, w } = props;
  const base = { position: 'absolute', width: arm, height: arm, borderColor: color } as const;
  const r = arm / 3;
  return (
    <View style={{ width: size, height: size }}>
      <View style={[base, { top: 0, left: 0, borderTopWidth: w, borderLeftWidth: w, borderTopLeftRadius: r }]} />
      <View style={[base, { top: 0, right: 0, borderTopWidth: w, borderRightWidth: w, borderTopRightRadius: r }]} />
      <View style={[base, { bottom: 0, right: 0, borderBottomWidth: w, borderRightWidth: w, borderBottomRightRadius: r }]} />
      <View style={[base, { bottom: 0, left: 0, borderBottomWidth: w, borderLeftWidth: w, borderBottomLeftRadius: r }]} />
      {props.bar && (
        <View
          style={{
            position: 'absolute',
            left: size * 0.29,
            right: size * 0.29,
            top: (size - w) / 2,
            height: w,
            borderRadius: w,
            backgroundColor: color,
          }}
        />
      )}
    </View>
  );
}

const ScanIcon = () => <Corners size={22} arm={9} color="#fff" w={2} bar />;

function FirstRunArt() {
  return (
    <View style={styles.art}>
      {[-8, 6].map((deg, i) => (
        <View key={deg} style={[styles.artPage, { transform: [{ rotate: `${deg}deg` }], marginLeft: i ? 16 : -16 }]}>
          {[44, 58, 58, 36].map((w, j) => (
            <View key={j} style={[styles.artLine, { width: w }]} />
          ))}
        </View>
      ))}
    </View>
  );
}

function LockIcon() {
  return (
    <View style={styles.lock}>
      <View style={styles.lockShackle} />
      <View style={styles.lockBody} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: '#fff' },
  savingOverlay: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  savingCard: { alignItems: 'center', gap: 12, padding: 20, borderRadius: 16, backgroundColor: '#fff' },
  permissionActions: { flexDirection: 'row', alignSelf: 'stretch', gap: 8 },
  disabled: { opacity: 0.4 },
  homeHeader: { paddingHorizontal: 20, paddingBottom: 12, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  homeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700', letterSpacing: -0.5, color: C.text },
  privacy: { marginTop: 2, flexDirection: 'row', alignItems: 'center', gap: 6 },
  privacyText: { fontSize: 13, lineHeight: 18, color: C.muted },
  lock: { width: 10, height: 13, alignItems: 'center' },
  lockShackle: {
    width: 7,
    height: 7,
    borderWidth: 1.5,
    borderBottomWidth: 0,
    borderColor: C.muted,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
  },
  lockBody: { width: 10, height: 7, marginTop: -1, borderRadius: 2, backgroundColor: C.muted },
  gridList: { paddingHorizontal: 20, paddingTop: 8 },
  card: { gap: 10 },
  tile: {
    aspectRatio: 0.83,
    maxHeight: 300,
    borderRadius: 14,
    backgroundColor: C.tile,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  tilePage: { width: '78%', height: '86%', boxShadow: '0 3px 8px rgba(21,23,28,0.12)' },
  cardName: { fontSize: 16, lineHeight: 21, fontWeight: '600', color: C.text },
  cardSub: { marginTop: 2, fontSize: 13, lineHeight: 18, color: C.muted },
  pillWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  pill: {
    minHeight: PILL_H,
    paddingHorizontal: 48,
    borderRadius: 15,
    backgroundColor: C.accent,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    boxShadow: '0 3px 8px rgba(36, 87, 230, 0.16)',
  },
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    experimental_backgroundImage: 'linear-gradient(to bottom, rgba(255, 255, 255, 0), #fff 45%)',
  },
  scanButtonText: { fontSize: 17, fontWeight: '600', color: '#fff' },
  message: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 40,
  },
  messageTitle: { marginTop: 8, fontSize: 20, lineHeight: 26, fontWeight: '600', color: C.text, textAlign: 'center' },
  messageText: { fontSize: 15, lineHeight: 22, color: C.muted, textAlign: 'center' },
  art: { width: 150, height: 150, alignItems: 'center', justifyContent: 'center' },
  artPage: {
    position: 'absolute',
    width: 86,
    height: 114,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: C.dashed,
    backgroundColor: '#fff',
    boxShadow: '0 2px 8px rgba(21, 23, 28, 0.12)',
    paddingTop: 18,
    paddingLeft: 12,
    gap: 9,
  },
  artLine: { height: 4, borderRadius: 2, backgroundColor: '#D5D9DF' },
  navCount: { flexShrink: 0, textAlign: 'center', fontSize: 17, fontWeight: '600', color: C.text },
  navButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  selectText: { fontSize: 16, fontWeight: '500', color: C.accent },
  gridContent: { paddingHorizontal: 20 },
  gridRow: { gap: 16, marginBottom: 24 },
  menuText: { fontSize: 16, fontWeight: '500', color: C.danger },
  manageNav: { paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  manageRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.hairline },
  manageThumb: { width: 44, height: 58, borderRadius: 5, backgroundColor: C.tile },
  manageNumber: { flex: 1, paddingHorizontal: 8, color: C.text, fontSize: 16 },
  moveArrow: { color: C.accent, fontSize: 22 },
  action: { flex: 1, minHeight: 52, paddingVertical: 8, paddingHorizontal: 4, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: C.accent },
  secondary: { backgroundColor: C.accentSoft },
  primaryText: { fontSize: 17, fontWeight: '600', color: '#fff', textAlign: 'center' },
  secondaryText: { fontSize: 17, fontWeight: '600', color: C.accent, textAlign: 'center' },
  backdrop: { backgroundColor: 'rgba(21,23,28,.42)' },
});
