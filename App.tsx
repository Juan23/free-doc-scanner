import { Canvas, Circle, Group, Image as SkiaImage, Path, type SkImage } from '@shopify/react-native-skia';
import { requireOptionalNativeModule } from 'expo';
import { Camera, CameraView } from 'expo-camera';
import { File } from 'expo-file-system';
import * as Haptics from 'expo-haptics';
import { StatusBar } from 'expo-status-bar';
import { Fragment, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  AppState,
  Animated,
  BackHandler,
  FlatList,
  I18nManager,
  Image,
  Linking,
  Modal,
  type GestureResponderEvent,
  PixelRatio,
  Platform,
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  useAnimatedValue,
  useWindowDimensions,
  type ViewStyle,
  View,
} from 'react-native';
import Slider from '@react-native-community/slider';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { cleanPages, filterPreviews, setDefaultFilter, sharedFilter, type Filter } from './clean';
import { isConvex, reviewPhoto, type Point, type Quad } from './crop';
import { clearScannerCache, pagesToSave, pickOnLongPress, saveJpegs, savePdf } from './save';
import { deleteScan, editScanPage, heldPhoto, listScanBatches, listScans, MAX_SCAN_NAME_LENGTH, readHistoryScan, renameScan, scanExists, type PageEdit, type Scan } from './scans';
import { rotatePage, type RotationSession } from './upright';
import { disposeNextFrame } from './liveImages';
import { acceptPage, discardDraft, draftPagePosition, draftQueue, finishDraft, newDraft, pageFailure, readDraft, type Draft } from './draft';
import { useStrengthPreview } from './useStrengthPreview';
import { InspectionPage, inspectionDensity } from './InspectionPage';
import { animateTo, MotionButton } from './scannerMotion';

const exportSound = requireOptionalNativeModule<{ play(): Promise<void> }>('ExportSound');
const NAV_HEIGHT = 44;
const C = {
  text: '#15171C',
  muted: '#5F6673',
  hairline: '#E7E9ED',
  accent: '#2457E6',
  accentSoft: '#EAF0FE',
  tile: '#EDF0F4',
  dashed: '#B9C0CB',
  chevron: '#9AA1AD',
  danger: '#D92D20',
};

const bottomPad = (inset: number) => Math.max(inset + 12, 16);

const PILL_H = 52;
const CAPTURE_INSET = 8;
const THUMB_START = 22;
const CAPTURE_THUMB_WIDTH = 44;

const jpegDestination = () => Platform.OS === 'android' ? 'Gallery' : 'Photos';
const pagesLabel = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function notify(success: boolean) {
  if (Platform.OS === 'android') {
    const { Confirm, Reject, Virtual_Key, Long_Press } = Haptics.AndroidHaptics;
    const [confirm, reject] = Platform.Version >= 30 ? [Confirm, Reject] : [Virtual_Key, Long_Press];
    void Haptics.performAndroidHapticsAsync(success ? confirm : reject).catch(() => {});
  } else {
    void Haptics.notificationAsync(success ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error)
      .catch(() => {});
  }
}

function selectFeedback() {
  void (Platform.OS === 'android'
    ? Haptics.performAndroidHapticsAsync(Platform.Version >= 34 ? Haptics.AndroidHaptics.Segment_Tick : Haptics.AndroidHaptics.Clock_Tick)
    : Haptics.selectionAsync()).catch(() => {});
}

function impactFeedback(capture = false) {
  void (Platform.OS === 'android'
    ? Haptics.performAndroidHapticsAsync(capture ? Haptics.AndroidHaptics.Context_Click : Haptics.AndroidHaptics.Virtual_Key)
    : Haptics.impactAsync(capture ? Haptics.ImpactFeedbackStyle.Rigid : Haptics.ImpactFeedbackStyle.Light))
    .catch(() => {});
}

const PROGRESS_DELAY_MS = 1000;
type PendingProgress = { latest: string; timer?: ReturnType<typeof setTimeout> };
type ExportKind = 'pdf' | 'jpeg';
type ExportModal = 'editor' | 'sheet';

function useDelayedProgress() {
  const [status, setStatus] = useState('');
  const progress = useRef<PendingProgress | null>(null);
  useEffect(() => () => clearTimeout(progress.current?.timer), []);

  function report(latest: string) {
    if (progress.current) {
      progress.current.latest = latest;
      if (progress.current.timer === undefined) setStatus(latest);
      return;
    }
    const pending: PendingProgress = { latest };
    pending.timer = setTimeout(() => {
      pending.timer = undefined;
      setStatus(pending.latest);
    }, PROGRESS_DELAY_MS);
    progress.current = pending;
  }

  function clear() {
    clearTimeout(progress.current?.timer);
    progress.current = null;
    setStatus('');
  }

  return { status, report, clear };
}

function ProgressOverlay({ status }: { status: string }) {
  if (!status) return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.backdrop, styles.savingOverlay]}>
      <View style={styles.savingCard}>
        <ActivityIndicator color={C.accent} />
        <Text style={styles.savingText}>{status}</Text>
      </View>
    </View>
  );
}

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
  // Detail reads this only when it mounts.
  const [editFirst, setEditFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const progress = useDelayedProgress();
  const [message, setMessage] = useState('');
  const [exportSoundEnabled, setExportSoundEnabled] = useState(false);
  const [capture, setCapture] = useState<{ draft: Draft; finishOnOpen?: boolean } | null>(null);
  const [cameraRecovery, setCameraRecovery] = useState<{ scan?: Scan; resumed?: Draft; canAskAgain: boolean } | null>(null);
  // Pages picked in Select mode, or null outside it.
  const [picked, setPicked] = useState<string[] | null>(null);
  // Edits per page (hand turns and filter changes), added to its URI as a query: Image keeps showing a page it already
  // loaded from the same URI, and both platforms read a file:// image by its path, ignoring the query.
  const [edits, setEdits] = useState<Record<string, number>>({});
  // Turns per page; thumbnails come from the untouched photo, so only a turn changes them.
  const [turns, setTurns] = useState<Record<string, number>>({});
  // State updates are async, so a second tap in the same frame would still see busy=false.
  const inFlight = useRef(false);
  const settingsReturn = useRef<ReturnType<typeof AppState.addEventListener> | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const checkedLaunchDraft = useRef(false);
  const promptLaunchDraft = useEffectEvent((draft: ReturnType<typeof lookupDraft>) => recoverDraft(draft));

  // Scans left behind when the app was killed mid-scan.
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
      else if (picked) setPicked(null);
      else setOpen(null);
      return true;
    });
    return () => sub.remove();
  }, [cameraRecovery, cancelCameraRecovery, managing, nameDraft, open, picked]);

  const showToast = useCallback((text: string) => {
    setMessage(text);
    // Android reads the live region itself; iOS needs an explicit announcement.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setMessage(''), 2500);
  }, []);

  // Runs one scan/save/delete action at a time; resolves to false when another one turned it away or it failed.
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
    setPicked(null);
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
        // Show recovery in the app while the system permission prompt closes.
        setCameraRecovery({ scan, resumed, canAskAgain: permission.canAskAgain });
      }
    }, 'Scan failed');
  }
  const scanNew = () => scanPages();
  const addToOpen = () => open && scanPages(open);
  const endCapture = (scan?: Scan, sound = false) => {
    setExportSoundEnabled(sound);
    setEditFirst(!!scan && !capture?.draft.added && scan.pages.length === 1);
    setCapture(null);
    if (!scan) {
      refresh(capture?.draft.added ? capture.draft.scanId : null);
      return;
    }
    // Finish already read this folder. Leave the rest of the library off the save path.
    setScans(previous => [scan, ...previous.filter(item => item.id !== scan.id)]
      .sort((a, b) => Number(b.id) - Number(a.id)));
    setPicked(null);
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

  // Pages that did change reload even when another failed.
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
    const pages = pagesToSave(scan.pages, picked ?? []);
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
        setPicked(result.remaining);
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
      if (edit === 'delete') setPicked(previous => previous?.filter(page => page !== uri) ?? null);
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
          editFirst={editFirst}
          busy={busy}
          isBusy={() => inFlight.current}
          progressStatus={progress.status}
          message={message}
          picked={picked}
          onPick={setPicked}
          shown={shown}
          edits={edits}
          turns={turns}
          onBack={() => setOpen(null)}
          onDelete={() => confirmDelete()}
          onManage={() => { setEditFirst(false); setManaging(true); }}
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
          onOpen={(s) => { setExportSoundEnabled(false); setMessage(''); setPicked(null); setEditFirst(false); setOpen(s); }}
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

const THUMB_W = 66;
const THUMB_H = 88;

const FILTER_KINDS: { kind: Filter['kind']; label: string }[] = [
  { kind: 'original', label: 'Original' },
  { kind: 'clean', label: 'Clean' },
  { kind: 'gray', label: 'Grayscale' },
];

const STRENGTH_NAMES = ['Light', 'Normal', 'Strong'];

// A finger snaps to Normal near the middle mark. A screen reader's or keyboard's step is smaller than that zone, so it is not snapped: it would never leave Normal.
const snapped = (s: number) => (Math.abs(s - 1) < 0.1 ? 1 : s);

// What a screen reader says for a strength: its name at 0, 1 and 2, else the two it lies between.
const strengthText = (s: number) =>
  Number.isInteger(s) ? STRENGTH_NAMES[s] : `Between ${STRENGTH_NAMES[Math.floor(s)]} and ${STRENGTH_NAMES[Math.ceil(s)]}`;

function ExportButtons({ busy, onSave, dark }: { dark?: boolean; busy: boolean; onSave: (kind: ExportKind) => void }) {
  const disabled = busy && styles.disabled;
  return (
    <>
      <MotionButton
        accessibilityRole="button"
        accessibilityLabel="Save JPEG"
        android_disableSound
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => onSave('jpeg')}
        style={[styles.action, dark ? styles.darkJpeg : styles.secondary, disabled]}>
        <Text style={dark ? styles.darkButtonText : styles.secondaryText} maxFontSizeMultiplier={1.5}>Save JPEG</Text>
      </MotionButton>
      <MotionButton
        accessibilityRole="button"
        accessibilityLabel="Save PDF"
        android_disableSound
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={() => onSave('pdf')}
        style={[styles.action, dark ? styles.darkPdf : styles.primary, disabled]}>
        <Text style={dark ? styles.darkButtonText : styles.primaryText} maxFontSizeMultiplier={1.5}>Save PDF</Text>
      </MotionButton>
    </>
  );
}

function Detail(props: {
  scan: Scan;
  editFirst: boolean;
  busy: boolean;
  isBusy: () => boolean;
  progressStatus: string;
  message: string;
  picked: string[] | null;
  onPick: (pages: string[] | null) => void;
  shown: (page: string) => string;
  edits: Record<string, number>;
  turns: Record<string, number>;
  onBack: () => void;
  nameDraft: string | null;
  onNameChange: (text: string | null) => void;
  onSaveName: () => void;
  onDelete: () => void;
  onManage: () => void;
  onAdd: () => void;
  onRotate: (page: string, session: RotationSession) => void;
  onFilterPage: (page: string, filter: Filter, kindChanged?: boolean) => Promise<boolean>;
  onFilterPages: (pages: string[], filter: Filter, kindChanged?: boolean) => Promise<boolean>;
  onSave: (kind: ExportKind, dismiss?: () => Promise<void>) => void;
  onUseForNewScans: (filter: Filter) => void;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [editorIndex, setEditorIndex] = useState<number | null>(props.editFirst ? 0 : null);
  const [automaticEditor, setAutomaticEditor] = useState(props.editFirst);
  const [current, setCurrent] = useState(0);
  const rotationSession = useRef<RotationSession | null>(null);
  const [pageOptions, setPageOptions] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [turning, setTurning] = useState<{ page: string; turn: number } | null>(null);
  const [lockedPage, setLockedPage] = useState<string | null>(null);
  const [pagerHeight, setPagerHeight] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  // Over the grid while selecting. Closing keeps `panel`, so the fade-out never shows the white rows.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [panel, setPanel] = useState<'actions' | 'filter'>('actions');
  const [panelHeight, setPanelHeight] = useState(0);
  // Below the top bar, which shows through the panel's backdrop.
  const panelPreviewTop = insets.top + NAV_HEIGHT + 8;
  const panelPreviewBox = { width: width - 32, height: Math.max(0, height - panelPreviewTop - panelHeight - 12) };
  const exportDismissal = useRef<{ modal: ExportModal; resolve: () => void } | null>(null);
  // Thumbnails and the page + turn count they were made for; kept across editor/panel close so reopening is instant.
  const [previews, setPreviews] = useState<{ key: string; images: Record<Filter['kind'], SkImage> | null }>({
    key: '',
    images: null,
  });
  const cell = (width - 40 - 16) / 2;
  const { scan, picked } = props;
  const editing = editorIndex !== null;
  const editedPage = scan.pages[current] as string | undefined;
  const original = editing && editedPage ? heldPhoto(editedPage) : undefined;
  const canCompare = !!original && original !== editedPage;
  const pickedPages = useMemo(() => scan.pages.filter((p) => picked?.includes(p)), [scan.pages, picked]);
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
  const pagerLocked = lockedPage === previewKey;
  const thumbs = previewKey && previews.key === previewKey ? previews.images : null;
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
  // Runs when the images are replaced and when Detail unmounts.
  useEffect(() => () => disposeNextFrame(Object.values(previews.images ?? {})), [previews]);
  // Keep the preview size stable through zoom and slider layout changes so they can share a warm source.
  const previewHeight = height - insets.top - insets.bottom;
  const previewDensity = PixelRatio.get() * (editing ? inspectionDensity(width, previewHeight) : 1);
  const livePreview = useStrengthPreview(previewPage, (editing ? width : panelPreviewBox.width) * previewDensity, previewHeight * previewDensity, subjectKey, recorded?.kind === 'original' ? null : recorded);
  // A tapped filter's thumbnail stands in on the Select panel while the picked pages are stored.
  const [tapped, setTapped] = useState<Filter['kind'] | null>(null);
  const panelImage = livePreview.image ?? (tapped && thumbs ? thumbs[tapped] : null);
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
  const disabled = busy && styles.disabled;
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
    if (dismissalBlocked()) return;
    exportSource.current = null;
    setSheetOpen(false);
    closeFilterPanel();
  };
  const closeEditor = () => {
    rotationSession.current = null;
    exportSource.current = null;
    setPageOptions(false);
    setAutomaticEditor(false);
    setEditorIndex(null);
    setLockedPage(null);
    setComparing(false);
    setTurning(null);
    closeFilterPanel();
  };
  const requestCloseEditor = () => {
    if (dismissalBlocked()) return;
    if (pageOptions) setPageOptions(false);
    else closeEditor();
  };
  const saveFromModal = (kind: ExportKind, modal: ExportModal) => {
    if (busy || dismissalBlocked() || exportSource.current !== modal) return;
    props.onSave(kind, () => new Promise<void>((resolve) => {
      exportDismissal.current = { modal, resolve };
      if (modal === 'editor') closeEditor();
      else setSheetOpen(false);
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
    <View style={[styles.flex, { paddingTop: insets.top + 8, paddingBottom: bottomPad(insets.bottom) }]}>
      <View style={styles.nav}>
        {picked ? (
          <>
            <View style={styles.navSide}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel selecting"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => props.onPick(null)}
                style={[styles.navButton, disabled]}>
                <Text style={styles.selectText} maxFontSizeMultiplier={1.5}>Cancel</Text>
              </Pressable>
            </View>
            <Text style={styles.navCount} maxFontSizeMultiplier={1.5}>{picked.length} selected</Text>
            <View style={[styles.navSide, styles.navSideEnd]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Select all pages"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => props.onPick(scan.pages)}
                style={[styles.navButton, disabled]}>
                <Text style={styles.selectText} maxFontSizeMultiplier={1.5}>All</Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to Scans"
              accessibilityState={{ disabled: busy }}
              disabled={busy}
              onPress={props.onBack}
              style={[styles.back, disabled]}>
              <Chevron color={C.accent} left />
              <Text style={styles.backText} maxFontSizeMultiplier={1.5}>Scans</Text>
            </Pressable>
            <View style={styles.navRight}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Select pages"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => props.onPick([])}
                style={[styles.navButton, disabled]}>
                <Text style={styles.selectText} maxFontSizeMultiplier={1.5}>Select</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="More"
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={() => setMenuOpen(true)}
                style={[styles.navButton, disabled]}>
                <View style={styles.dots}>
                  {[0, 1, 2].map((i) => (
                    <View key={i} style={styles.dot} />
                  ))}
                </View>
              </Pressable>
            </View>
          </>
        )}
      </View>
      <FlatList
        style={styles.flex}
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
                  <Pressable accessibilityRole="button" disabled={props.busy} onPress={() => props.onNameChange(null)} style={styles.navButton}>
                    <Text style={styles.backText}>Cancel</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" disabled={props.busy} onPress={props.onSaveName} style={styles.navButton}>
                    <Text style={styles.selectText}>Save</Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <View style={styles.titleRow}>
                <Text style={styles.detailTitle} accessibilityRole="header" numberOfLines={2}>{scan.name}</Text>
                {!picked && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Add pages"
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={props.onAdd}
                    style={[styles.addPages, disabled]}>
                    <View style={styles.plus}>
                      <View style={[styles.plusBar, styles.plusH]} />
                      <View style={[styles.plusBar, styles.plusV]} />
                    </View>
                    <Text style={styles.addText} maxFontSizeMultiplier={1.5}>Add pages</Text>
                  </Pressable>
                )}
              </View>
            )}
            <Text style={styles.subtitle}>{pagesLabel(scan.pages.length)}</Text>
          </View>
        }
        renderItem={({ item: uri, index }) => {
          const on = !!picked?.includes(uri);
          return (
            <Pressable
              accessibilityRole={picked ? 'checkbox' : 'button'}
              accessibilityLabel={picked ? `Page ${index + 1}` : `Edit page ${index + 1}`}
              accessibilityState={picked ? { checked: on, disabled: busy } : { disabled: busy }}
              disabled={busy}
              onLongPress={() => props.onPick(pickOnLongPress(picked, uri))}
              onPress={() => {
                if (picked) return props.onPick(on ? picked.filter((p) => p !== uri) : [...picked, uri]);
                setCurrent(index);
                setEditorIndex(index);
              }}
              style={[styles.card, { width: cell }, disabled]}>
              <View style={[styles.tile, on && styles.pageTilePicked]}>
                <Image source={{ uri: props.shown(uri) }} style={styles.tilePage} resizeMode="contain" resizeMethod="resize" />
                {picked && <View style={[styles.pickMark, on && styles.pickMarkOn]}>{on && <Check />}</View>}
              </View>
              <Text style={styles.cardName} importantForAccessibility="no" accessible={false} maxFontSizeMultiplier={1.5}>
                Page {index + 1}
              </Text>
            </Pressable>
          );
        }}
      />
      <View style={styles.bottom}>
        <View accessibilityLiveRegion="polite" collapsable={false}>
          {!!props.message && <Toast message={props.message} />}
        </View>
        <View style={styles.saveBar}>
          {picked ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save or filter"
              accessibilityState={{ disabled: busy || !picked.length }}
              disabled={busy || !picked.length}
              onPress={() => {
                setPanel('actions');
                setSheetOpen(true);
              }}
              style={[styles.action, styles.primary, (busy || !picked.length) && styles.disabled]}>
              <Text style={styles.primaryText} maxFontSizeMultiplier={1.5}>Save or filter</Text>
            </Pressable>
          ) : (
            <ExportButtons busy={busy} onSave={props.onSave} />
          )}
        </View>
      </View>
      <Modal
        visible={editing}
        animationType="fade"
        statusBarTranslucent
        onRequestClose={requestCloseEditor}
        onDismiss={() => finishExportDismissal('editor')}>
        <StatusBar style="light" />
        <View style={[styles.pageEditor, { paddingTop: insets.top + 8 }]}>
          <View style={styles.nav}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to pages"
              disabled={busy}
              onPress={requestCloseEditor}
              style={styles.back}>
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
              style={[styles.navButton, (busy || !recorded) && styles.disabled]}>
              <Text style={styles.pageDots}>⋯</Text>
            </Pressable>
          </View>
          <View style={[styles.flex, { marginTop: 12 }]}>
            {editing && <FlatList
              style={styles.flex}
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
              // Updated during the slide, not after it: Rotate turns this page and takes taps mid-slide.
              onScroll={(e) => {
                if (pagerLocked) return;
                const slid = Math.round(e.nativeEvent.contentOffset.x / width);
                // A horizontal list is mirrored on right-to-left phones, so page 1 sits at the far end.
                const page = I18nManager.isRTL ? scan.pages.length - 1 - slid : slid;
                if (scan.pages[page] && page !== current) {
                  rotationSession.current = null;
                  setCurrent(page);
                  setComparing(false);
                  setTurning(null);
                  // Android reads the count's live region itself; iOS needs an explicit announcement.
                  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(`Page ${page + 1} of ${scan.pages.length}`);
                }
              }}
              renderItem={({ item, index }) => {
                const saved = props.shown(item);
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
            {/* Over the pager's top edge, so the pager and strip never move. The grid's toast sits behind this Modal. */}
            <View
              style={styles.editorToastSlot}
              pointerEvents="none"
              accessibilityLiveRegion="polite"
              collapsable={false}>
              {!!props.message && <Toast message={props.message} style={styles.editorToast} />}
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
                    style={[styles.segment, selected && styles.segmentOn, unavailable && styles.disabled]}>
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
                setTurning({ page, turn: (props.turns[page] ?? 0) + 1 });
                props.onRotate(page, rotationSession.current ??= {});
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
                  return props.onFilterPages(scan.pages, filter);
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
                    return props.onFilterPage(editedPage, f, kindChanged);
                  }, { keep: 'untilPageLoads' });
                }}
              />
            )}
            <View style={styles.editorDone}>
              {automaticEditor ? (
                <ExportButtons dark busy={busy} onSave={(kind) => saveFromModal(kind, 'editor')} />
              ) : (
                <MotionButton
                  accessibilityRole="button"
                  accessibilityLabel="Done"
                  disabled={busy}
                  onPress={requestCloseEditor}
                  style={[styles.action, styles.darkPdf]}>
                  <Text style={styles.darkButtonText} maxFontSizeMultiplier={1.5}>Done</Text>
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
                  props.onUseForNewScans(recorded);
                }}>
                <Text style={styles.editorAction} maxFontSizeMultiplier={1.5}>Use for new scans</Text>
              </Pressable>
            </View>
          )}
          {editing && <ProgressOverlay status={props.progressStatus} />}
        </View>
      </Modal>
      <Modal
        visible={sheetOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={requestCloseSheet}
        onDismiss={() => finishExportDismissal('sheet')}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          disabled={busy}
          onPress={requestCloseSheet}
          style={[StyleSheet.absoluteFill, styles.backdrop]}
        />
        {panel === 'filter' ? (
          <>
            {panelImage && <LivePage image={panelImage} fade={!!tapped && !livePreview.image} style={[styles.panelPreview, { top: panelPreviewTop }]} {...panelPreviewBox} />}
            <View
              style={[styles.sheet, styles.sheetDark, { paddingBottom: bottomPad(insets.bottom) }]}
              onLayout={(e) => setPanelHeight(e.nativeEvent.layout.height)}>
              {/* Above the panel's top edge, so the heading and strip never move. */}
              <View
                style={[styles.editorToastSlot, styles.sheetToastSlot]}
                pointerEvents="none"
                accessibilityLiveRegion="polite"
                collapsable={false}>
                {!!props.message && <Toast message={props.message} style={styles.editorToast} />}
              </View>
              <Text style={styles.sheetHeading} accessibilityRole="header" maxFontSizeMultiplier={1.5}>
                Filter {pagesLabel(pickedPages.length)}
                {panelImage && pickedPages.length > 1 ? ', the first shown' : ''}
              </Text>
              <FilterStrip
                {...stripProps}
                onFilter={async (filter, kindChanged) => {
                  if (filter.kind !== recorded?.kind) livePreview.session.hide();
                  // The grid behind shows the pages as they were until every picked page is stored, so the first is shown filtered meanwhile.
                  setTapped(filter.kind);
                  try {
                    await livePreview.session.store(filter, (f) => props.onFilterPages(pickedPages, f, kindChanged), { keep: 'untilNextChange' });
                  } finally {
                    setTapped(null);
                  }
                }}
              />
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
              {pagesLabel(pickedPages.length)}
            </Text>
            <SheetRow
              icon="pdf"
              title="Save as PDF"
              subtitle={`One file with ${pickedPages.length === 2 ? 'both pages' : pagesLabel(pickedPages.length)}`}
              busy={busy}
              onPress={() => saveFromModal('pdf', 'sheet')}
            />
            <SheetRow
              icon="jpeg"
              title="Save as JPEG"
              subtitle={`${pickedPages.length} ${pickedPages.length === 1 ? 'image' : 'images'} to ${jpegDestination()}`}
              busy={busy}
              onPress={() => saveFromModal('jpeg', 'sheet')}
            />
            <SheetRow
              icon="filter"
              title="Filter these pages"
              subtitle="Original, Clean or Grayscale"
              busy={busy}
              onPress={() => setPanel('filter')}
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
          <Pressable accessibilityRole="button" onPress={() => {
            setMenuOpen(false);
            props.onNameChange(scan.name);
          }} style={styles.menuItem}>
            <Text style={[styles.menuText, styles.manageMenuText]} maxFontSizeMultiplier={1.5}>Rename</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Manage pages" onPress={() => {
            setMenuOpen(false);
            props.onManage();
          }} style={styles.menuItem}>
            <Text style={[styles.menuText, styles.manageMenuText]} maxFontSizeMultiplier={1.5}>Manage pages</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete scan"
            onPress={() => {
              setMenuOpen(false);
              props.onDelete();
            }}
            style={styles.menuItem}>
            <Text style={styles.menuText} maxFontSizeMultiplier={1.5}>Delete scan</Text>
          </Pressable>
        </View>
      </Modal>
      {!editing && !sheetOpen && <ProgressOverlay status={props.progressStatus} />}
    </View>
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

const editorIcons = {
  rotate: 'M2 2V7H7 M2 7A7.5 7.5 0 1 1 2 12 M7 7H12V12H7Z',
  apply: 'M2 6L9 2.5L16 6L9 9.5Z M2 9L9 12.5L16 9 M2 12L9 15.5L16 12',
  strength: 'M2 5H5 M8 5H16 M2 13H10 M13 13H16 M5 5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0 M10 13a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0',
};

function EditorIcon({ name }: { name: keyof typeof editorIcons }) {
  return (
    <Canvas style={{ width: 18, height: 18 }} pointerEvents="none">
      <Path path={editorIcons[name]} color="#DFE3EB" style="stroke" strokeWidth={1.4} strokeJoin="round" strokeCap="round" />
    </Canvas>
  );
}

// The filter strip of the page editor and of the Select sheet's filter panel; both sit on a dark background.
function FilterStrip(props: {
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
  // Bumped to put the thumb back when a release changes nothing.
  const [resets, setResets] = useState(0);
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
    // A release while a filter runs is not applied, so the thumb goes back; so does one that snaps to where it was.
    // During the lift's own catch-up the preview stays; a release that is not applied ends it.
    if (props.finishing) setResets(resets + 1);
    else if (props.busy || strength === recorded.strength) {
      setResets(resets + 1);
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
          // Remounted when the strength changes elsewhere (another page): the slider only reads value as it mounts, and 0 not at all.
          key={`${recorded.kind}:${recorded.strength}:${resets}`}
          style={styles.strengthSlider}
          minimumValue={0}
          maximumValue={2}
          value={recorded.strength}
          disabled={busy}
          minimumTrackTintColor="#fff"
          maximumTrackTintColor="#5A5F69"
          thumbTintColor="#fff"
          accessibilityLabel="Clean-up strength"
          accessibilityValue={{ text: strengthText(recorded.strength) }}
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

function SheetRow(props: { icon: 'pdf' | 'jpeg' | 'filter'; title: string; subtitle: string; busy: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      android_disableSound={props.icon !== 'filter'}
      accessibilityState={{ disabled: props.busy }}
      disabled={props.busy}
      onPress={props.onPress}
      style={[styles.sheetRow, props.busy && styles.disabled]}>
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
      <View style={styles.flex}>
        <Text style={styles.sheetRowTitle} maxFontSizeMultiplier={1.5}>{props.title}</Text>
        <Text style={styles.sheetRowSub} maxFontSizeMultiplier={1.5}>{props.subtitle}</Text>
      </View>
    </Pressable>
  );
}

const MAX_PENDING_CROPS = 1;
const CAMERA_READY_TIMEOUT_MS = 5000;

type Photo = Awaited<ReturnType<typeof reviewPhoto>> & { uri: string };

const deleteQuietly = (uri: string) => {
  try {
    new File(uri).delete();
  } catch {}
};

// Only unaccepted shots are temporary; accepted photos and corners live in the durable draft.
function Capture(props: {
  draft: Draft;
  finishOnOpen?: boolean;
  onPrepareFailed: (message: string) => void;
  onEnd: (scan?: Scan, sound?: boolean) => void;
}) {
  const insets = useSafeAreaInsets();
  const camera = useRef<CameraView>(null);
  const [, redraw] = useState(0);
  const [queue] = useState(() => draftQueue(props.draft, () => redraw(n => n + 1)));
  const pages = props.draft.pages;
  const preparing = queue.pending() >= MAX_PENDING_CROPS;
  const failedPages = queue.failed();
  const [replacing, setReplacing] = useState<number | undefined>();
  const [chooserOpen, setChooserOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraKey, setCameraKey] = useState(0);
  const progress = useDelayedProgress();
  useEffect(() => {
    if (!props.finishOnOpen) void queue.start();
  }, [queue, props.finishOnOpen]);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const shutterShade = useAnimatedValue(0);
  const cornerReveal = useAnimatedValue(0.65);
  const thumbnailTravel = useAnimatedValue(0);
  const arriving = useRef<string | undefined>(undefined);
  const reviewOpen = !!photo;
  const { width } = useWindowDimensions();
  const thumbnailTransform = useMemo(() => [
    { translateX: thumbnailTravel.interpolate({ inputRange: [0, 1], outputRange: [0, (width / 2 - THUMB_START - CAPTURE_THUMB_WIDTH / 2) * (I18nManager.isRTL ? -1 : 1)] }) },
    { translateY: thumbnailTravel.interpolate({ inputRange: [0, 1], outputRange: [0, -104] }) },
    { scale: thumbnailTravel.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] }) },
  ], [width, thumbnailTravel]);
  useLayoutEffect(() => {
    if (!reviewOpen) return;
    cornerReveal.setValue(0.65);
    const animation = animateTo(cornerReveal, 1, 150);
    return () => animation.stop();
  }, [reviewOpen, cornerReveal]);
  const [working, setWorking] = useState(false);
  const [shotStage, setShotStage] = useState<'capturing' | 'preparing' | null>(null);
  const [ready, setReady] = useState(false);
  const [shutterSound, setShutterSound] = useState(false);
  const [torch, setTorch] = useState(false);
  const [viewfinder, setViewfinder] = useState({ width: 0, height: 0 });
  // State updates are async, so a second tap in the same frame would still see working=false.
  const inFlight = useRef(false);

  async function step(task: () => Promise<void>, errorTitle: string | (() => string)) {
    if (inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    try {
      await task();
    } catch (e) {
      notify(false);
      Alert.alert(typeof errorTitle === 'string' ? errorTitle : errorTitle(), errorText(e));
    } finally {
      inFlight.current = false;
      progress.clear();
      setWorking(false);
    }
  }

  const shoot = () => {
    const view = camera.current;
    if (!view || !ready || cameraError || photo || props.draft.finalizing || queue.pending() >= MAX_PENDING_CROPS) return;
    return step(async () => {
      setShotStage('capturing');
      shutterShade.setValue(0.32);
      animateTo(shutterShade, 0, 90);
      try {
        const picture = await view.takePictureAsync({ quality: 0.9, shutterSound });
        if (!picture) return;
        setShotStage('preparing');
        try {
          setPhoto({ uri: picture.uri, ...(await reviewPhoto(picture.uri)) });
          impactFeedback(true);
        } catch (e) {
          deleteQuietly(picture.uri);
          throw e;
        }
      } finally {
        setShotStage(null);
      }
    }, 'Could not take photo');
  };

  const retake = (replaceAgain = false) => {
    if (inFlight.current || !photo) return;
    disposeNextFrame([photo]);
    if (!pages.some(page => page.shot === photo.uri)) deleteQuietly(photo.uri);
    setPhoto(null);
    if (!replaceAgain) setReplacing(undefined);
    void queue.start();
  };

  const finish = async () => {
    progress.report('Preparing pages…');
    await queue.retry();
    const failed = queue.failed();
    if (failed.length) {
      const message = pageFailure('prepare', failed);
      if (props.finishOnOpen) {
        notify(false);
        props.onPrepareFailed(message);
        return;
      }
      throw new Error(`${message} Tap Finish scan to retry.`);
    }
    const scan = await finishDraft(props.draft, (n, total) => progress.report(`Saving page ${n} of ${total}`));
    notify(true);
    props.onEnd(scan, shutterSound);
  };
  const finishAccepted = () => step(finish, 'Could not save pages');
  const finishOnEntry = useEffectEvent(finishAccepted);
  const startedFinish = useRef(false);
  useEffect(() => {
    if (props.finishOnOpen && !startedFinish.current) {
      startedFinish.current = true;
      void finishOnEntry();
    }
  }, [props.finishOnOpen]);
  const keep = (done: boolean) => {
    let errorTitle = 'Could not keep page';
    return step(async () => {
      if (!photo) return;
      if (done) progress.report('Preparing pages…');
      const page = await acceptPage(props.draft, photo.uri, photo.corners, replacing);
      if (done) errorTitle = 'Could not save pages';
      if (!done && (replacing === undefined || replacing === props.draft.pages.length - 1)) {
        arriving.current = page.shot;
      }
      if (!pages.some(page => page.shot === photo.uri)) deleteQuietly(photo.uri);
      queue.enqueue(page, photo);
      setPhoto(null);
      setReplacing(undefined);
      redraw(n => n + 1);
      void queue.start();
      if (done) await finish();
    }, () => errorTitle);
  };

  function cancel() {
    if (inFlight.current) return;
    const discard = async () => {
      await queue.pause();
      discardDraft();
      props.onEnd();
    };
    if (!pages.length) {
      void step(discard, 'Could not discard draft');
      return;
    }
    Alert.alert(
      props.draft.finalizing ? 'Discard unfinished save?' : `Discard ${pagesLabel(pages.length)}?`,
      props.draft.finalizing ? 'Pages already added to Scans will stay there.' : undefined,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => step(discard, 'Could not discard draft') },
      ],
    );
  }
  const reviewAccepted = (index: number) => step(async () => {
    await queue.pause();
    const page = props.draft.pages[index];
    try {
      const reviewed = await reviewPhoto(page.shot);
      setReplacing(index);
      setPhoto({ uri: page.shot, ...reviewed, corners: page.corners });
      setChooserOpen(false);
    } catch (error) {
      void queue.start();
      throw error;
    }
  }, 'Could not review page');

  // The Back handler needs the latest capture state on every render.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (photo) retake();
      else if (replacing !== undefined && !inFlight.current) setReplacing(undefined);
      else cancel();
      return true;
    });
    return () => sub.remove();
  });

  const pad = { paddingTop: insets.top, paddingBottom: bottomPad(insets.bottom) };
  const position = draftPagePosition(props.draft, replacing ?? pages.length);
  const review = photo && (
    <Animated.View style={[styles.corners, pad, { opacity: cornerReveal }]}>
      <View style={styles.cornersBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: working }}
          disabled={working}
          onPress={() => retake(true)}
          style={[styles.cornersSide, working && styles.disabled]}>
          <Text style={styles.retakeText} maxFontSizeMultiplier={1.5}>Retake</Text>
        </Pressable>
        <Text style={styles.cornersTitle} maxFontSizeMultiplier={1.5}>{`Page ${position}`}</Text>
        <View style={styles.cornersSide} />
      </View>
      <PageEditor photo={photo} onChange={(corners) => setPhoto({ ...photo, corners })} />
      <Text style={styles.cornersHint} maxFontSizeMultiplier={1.5}>Drag corners to the page edges</Text>
      <View style={styles.cornersRow}>
        <MotionButton
          accessibilityRole="button"
          accessibilityState={{ disabled: working }}
          disabled={working}
          onPress={() => keep(false)}
          style={[styles.cornersPill, styles.nextPill, working && styles.disabled]}>
          <Text style={styles.cornersPillText} maxFontSizeMultiplier={1.5}>Next page</Text>
        </MotionButton>
        <MotionButton
          accessibilityRole="button"
          accessibilityState={{ disabled: working }}
          disabled={working}
          onPress={() => keep(true)}
          style={[styles.cornersPill, styles.donePill, working && styles.disabled]}>
          <Text style={styles.cornersPillText} maxFontSizeMultiplier={1.5}>Finish scan</Text>
        </MotionButton>
      </View>
    </Animated.View>
  );
  const last = pages[pages.length - 1]?.shot;
  const photoWidth = Math.min(viewfinder.width, (viewfinder.height * 3) / 4);
  const photoHeight = (photoWidth * 4) / 3;
  const toolsOverlap = (viewfinder.height - photoHeight) / 2 < insets.top + 50;
  const cameraButton = [styles.cameraButton, toolsOverlap && styles.cameraBackdrop];
  const cameraOff = !!(props.finishOnOpen || props.draft.finalizing);
  useEffect(() => {
    if (ready || cameraError || photoWidth <= 0 || cameraOff) return;
    const timer = setTimeout(() => setCameraError('Camera did not start'), CAMERA_READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [cameraKey, photoWidth, ready, cameraError, cameraOff]);
  const shutterDisabled = working || !ready || !!cameraError || preparing || cameraOff || !!photo;
  const waitingForCrop = preparing && !working;
  let cameraStatus = '';
  if (!cameraError && !cameraOff) {
    if (shotStage === 'capturing') cameraStatus = 'Hold still';
    else if (shotStage === 'preparing') cameraStatus = 'Finding corners…';
    else if (!ready) cameraStatus = 'Opening camera…';
    else if (waitingForCrop) cameraStatus = 'Preparing pages…';
    else if (replacing !== undefined) cameraStatus = `Retake page ${position}`;
  }
  const live = (
    <View style={styles.capture} pointerEvents={photo ? 'none' : 'auto'}>
      <View style={[styles.flex, styles.viewfinder]} onLayout={(e) => setViewfinder(e.nativeEvent.layout)}>
        {/* Sized to the photo's 4:3 so the preview shows exactly what the shutter takes. */}
        {photoWidth > 0 && !cameraOff && (
          <View style={{ width: photoWidth, height: photoHeight }}>
            <CameraView
              key={cameraKey}
              ref={camera}
              onMountError={(e) => { setReady(false); setCameraError(e.message); }}
              style={styles.flex}
              facing="back"
              ratio="4:3"
              animateShutter={false}
              enableTorch={torch && !photo}
              onCameraReady={() => { setReady(true); setCameraError(''); }}
            />
            {ready && !cameraError && (
              <View pointerEvents="none" style={styles.frameGuides}>
                <View style={[styles.guide, { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3 }]} />
                <View style={[styles.guide, { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3 }]} />
                <View style={[styles.guide, { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3 }]} />
                <View style={[styles.guide, { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3 }]} />
              </View>
            )}
          </View>
        )}
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: shutterShade }]}
        />
        {!!cameraError && <Pressable onPress={() => { setCameraError(''); setReady(false); setCameraKey(k => k + 1); }}><Text style={styles.pillText}>{cameraError} — Retry camera</Text></Pressable>}
        <View style={[styles.cameraTools, { top: insets.top + 6 }]} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close camera"
            accessibilityState={{ disabled: working }}
            disabled={working}
            onPress={cancel}
            style={[cameraButton, working && styles.disabled]}>
            <View style={[styles.closeBar, { transform: [{ rotate: '45deg' }] }]} />
            <View style={[styles.closeBar, { transform: [{ rotate: '-45deg' }] }]} />
          </Pressable>
          <View style={styles.flex} pointerEvents="none" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shutterSound ? 'Sound on' : 'Sound off'}
            disabled={working}
            style={cameraButton}
            onPress={() => setShutterSound(enabled => !enabled)}>
            <Canvas style={styles.cameraIcon} pointerEvents="none">
              <Path path="M 2 8 H 6 L 11 3 V 19 L 6 14 H 2 Z" style="stroke" strokeWidth={1.7} strokeJoin="round" color="#fff" />
              <Path path={shutterSound ? 'M 14 8 Q 17 11 14 14 M 17 5 Q 23 11 17 17' : 'M 15 9 L 20 14 M 20 9 L 15 14'}
                style="stroke" strokeWidth={1.7} strokeCap="round" color="#fff" />
            </Canvas>
          </Pressable>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Torch"
            accessibilityState={{ checked: torch }}
            onPress={() => setTorch(!torch)}
            style={[cameraButton, torch && styles.torchOn]}>
            <Canvas style={styles.cameraIcon} pointerEvents="none">
              <Path path="M 13 2 L 4 13 H 10 L 9 20 L 18 9 H 12 Z" style="stroke" strokeWidth={1.8} strokeJoin="round" color={torch ? '#000' : '#fff'} />
            </Canvas>
          </Pressable>
        </View>
        {!!cameraStatus && <View style={styles.captureStatus} pointerEvents="none">
          <Text style={styles.captureChip} maxFontSizeMultiplier={1.5}>{cameraStatus}</Text>
        </View>}
      </View>
      <View style={[styles.captureBar, { paddingBottom: bottomPad(insets.bottom) }]}>
        <View style={styles.captureSlot}>
          {!!last && (
            <Pressable disabled={working || cameraOff} onPress={() => setChooserOpen(true)} accessibilityLabel={`${pagesLabel(pages.length)} taken. Review pages`} style={styles.camThumbBox}>
              <Animated.View pointerEvents="none" style={{ transform: thumbnailTransform }}>
                <Image
                  key={last}
                  source={{ uri: last }}
                  style={styles.camThumb}
                  resizeMode="cover"
                  resizeMethod="resize"
                  fadeDuration={0}
                  onLoad={() => {
                    if (arriving.current !== last) return;
                    arriving.current = undefined;
                    if (photo || working) return;
                    thumbnailTravel.setValue(1);
                    animateTo(thumbnailTravel, 0, 220);
                  }}
                />
              </Animated.View>
              <Text style={styles.thumbCount} maxFontSizeMultiplier={1.5}>{pages.length}</Text>
            </Pressable>
          )}
        </View>
        <MotionButton
          accessibilityRole="button"
          accessibilityLabel="Take photo"
          android_disableSound
          accessibilityState={{ disabled: shutterDisabled }}
          disabled={shutterDisabled}
          onPress={shoot}
          style={[styles.shutter, shutterDisabled && styles.disabled]}>
          {shotStage || waitingForCrop ? <ActivityIndicator color="#fff" /> : <View style={styles.shutterInner} />}
        </MotionButton>
        <View style={styles.captureSlot}>
          {!!last && (
            <MotionButton
              accessibilityRole="button"
              accessibilityState={{ disabled: working }}
              disabled={working}
              onPress={finishAccepted}
              style={[styles.finishCamera, working && styles.disabled]}>
              <Text style={styles.finishScanText} maxFontSizeMultiplier={1.5}>Finish scan</Text>
            </MotionButton>
          )}
        </View>
      </View>
    </View>
  );
  return (
    <>
      {live}
      {review}
      <Modal visible={chooserOpen} animationType="slide" onRequestClose={() => setChooserOpen(false)}>
        <View style={[styles.editor, pad]}>
          <Pressable onPress={() => setChooserOpen(false)} style={styles.navButton}>
            <Text style={styles.editorAction}>Back</Text>
          </Pressable>
          <FlatList
            data={pages}
            extraData={failedPages}
            numColumns={2}
            keyExtractor={page => page.shot}
            renderItem={({ item, index }) => {
              const position = draftPagePosition(props.draft, index);
              return (
                <Pressable disabled={working} onPress={() => reviewAccepted(index)} accessibilityLabel={`Review accepted page ${position}`} style={[styles.flex, { padding: 12 }]}>
                  <Image source={{ uri: item.shot }} style={{ height: 180, width: '100%' }} resizeMode="contain" />
                  <Text style={styles.editorCount}>Page {position}{failedPages.includes(position) ? ' · Could not prepare' : ''}</Text>
                </Pressable>
              );
            }}
          />
        </View>
      </Modal>
      <ProgressOverlay status={progress.status} />
    </>
  );
}

function PageEditor(props: { photo: Photo; onChange: (corners: Quad) => void }) {
  // Touches use page coordinates: locationX/Y is relative to whichever child view the finger lands on.
  const view = useRef<React.ComponentRef<typeof View>>(null);
  const [box, setBox] = useState({ width: 0, height: 0, pageX: 0, pageY: 0 });
  const [dragPoint, setDragPoint] = useState<{ corner: number; finger: Point } | null>(null);
  const { photo } = props;
  // Android's back gesture can take a drag near the edge of the screen.
  const sideMargin = Platform.OS === 'android' ? 48 : 16;
  const endMargin = 20;
  const scale = Math.max(
    0,
    Math.min((box.width - 2 * sideMargin) / photo.width, (box.height - 2 * endMargin) / photo.height),
  );
  const left = (box.width - photo.width * scale) / 2;
  const top = (box.height - photo.height * scale) / 2;
  const onScreen = photo.corners.map((p) => ({ x: left + p.x * scale, y: top + p.y * scale }));

  const drag = useRef<{ corner: number; startOnScreen: Point; startInPhoto: Point } | null>(null);
  const onGrant = (e: GestureResponderEvent) => {
    const { pageX, pageY } = e.nativeEvent;
    const finger = { x: pageX - box.pageX, y: pageY - box.pageY };
    const distances = onScreen.map((p) => Math.hypot(p.x - finger.x, p.y - finger.y));
    const corner = distances.indexOf(Math.min(...distances));
    if (scale <= 0 || distances[corner] >= 60) return;
    impactFeedback();
    drag.current = { corner, startOnScreen: { x: pageX, y: pageY }, startInPhoto: photo.corners[corner] };
    setDragPoint({ corner, finger });
  };
  const onMove = (e: GestureResponderEvent) => {
    const d = drag.current;
    if (!d || scale <= 0) return;
    const { pageX, pageY } = e.nativeEvent;
    setDragPoint({ corner: d.corner, finger: { x: pageX - box.pageX, y: pageY - box.pageY } });
    const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
    const corners = [...photo.corners] as Quad;
    corners[d.corner] = {
      x: clamp(d.startInPhoto.x + (pageX - d.startOnScreen.x) / scale, photo.width),
      y: clamp(d.startInPhoto.y + (pageY - d.startOnScreen.y) / scale, photo.height),
    };
    // A corner dragged past another would cut out a mirrored or twisted page.
    if (isConvex(corners)) props.onChange(corners);
  };
  const endDrag = () => {
    drag.current = null;
    setDragPoint(null);
  };

  let loupe = null;
  const inset = 4;
  const fingerGap = 28;
  // A top corner needs room for the loupe beside the finger.
  const diameter = Math.min(108, box.width / 2 - fingerGap - inset, box.height - 2 * inset);
  if (dragPoint && diameter > 0) {
    const { finger, corner } = dragPoint;
    const radius = diameter / 2;
    const min = inset + radius;
    const offset = radius + fingerGap;
    const above = finger.y - offset >= min;
    const side = finger.x < box.width / 2 ? offset : -offset;
    const x = Math.min(box.width - min, Math.max(min, above ? finger.x : finger.x + side));
    const y = Math.min(box.height - min, Math.max(min, above ? finger.y - offset : finger.y));
    const clip = { rect: { x: x - radius, y: y - radius, width: diameter, height: diameter }, rx: radius, ry: radius };
    const detailScale = 3 * scale;
    const point = photo.corners[corner];
    const arm = Math.min(12, radius / 2);
    const crosshair = `M ${x - arm} ${y} H ${x + arm} M ${x} ${y - arm} V ${y + arm}`;
    loupe = (
      <>
        <Group clip={clip}>
          <Circle cx={x} cy={y} r={radius} color="#17181B" />
          <SkiaImage image={photo.image} fit="fill" x={x - point.x * detailScale} y={y - point.y * detailScale}
            width={photo.width * detailScale} height={photo.height * detailScale} />
          <Path path={crosshair} style="stroke" strokeWidth={3} color="#000" />
          <Path path={crosshair} style="stroke" strokeWidth={1} color="#fff" />
        </Group>
        <Circle cx={x} cy={y} r={radius} style="stroke" strokeWidth={2} color="#fff" />
      </>
    );
  }

  const outline = `M ${onScreen.map((p) => `${p.x} ${p.y}`).join(' L ')} Z`;
  return (
    <View
      style={styles.editorArea}
      ref={view}
      onLayout={() => view.current?.measure((_x, _y, width, height, pageX, pageY) => setBox({ width, height, pageX, pageY }))}
      accessible
      accessibilityLabel="Photo with the page outlined"
      onStartShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={onGrant}
      onResponderMove={onMove}
      onResponderRelease={endDrag}
      onResponderTerminate={endDrag}>
      {scale > 0 && (
        <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
          <SkiaImage image={photo.image} fit="fill" x={left} y={top} width={photo.width * scale} height={photo.height * scale} />
          <Path path={outline} color="rgba(61,120,255,0.10)" />
          <Path path={outline} style="stroke" strokeWidth={2} color="#397BFF" />
          {onScreen.map((p, i) => (
            <Fragment key={i}>
              <Circle cx={p.x} cy={p.y} r={15} color="#fff" />
              <Circle cx={p.x} cy={p.y} r={12} color="#397BFF" />
            </Fragment>
          ))}
          {loupe}
        </Canvas>
      )}
    </View>
  );
}

function askForSettings(title: string, message: string) {
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Open Settings', onPress: () => Linking.openSettings().catch(() => {}) },
  ]);
}

// Four L-shaped corners plus a middle bar, drawn from bordered Views.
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

function Chevron(props: { color: string; left?: boolean }) {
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

function Check() {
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

function Toast({ message, style }: { message: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.toast, style]}>
      <Check />
      <Text style={styles.toastText}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: '#fff' },
  savingOverlay: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  savingCard: { alignItems: 'center', gap: 12, padding: 20, borderRadius: 16, backgroundColor: '#fff' },
  permissionActions: { flexDirection: 'row', alignSelf: 'stretch', gap: 8 },
  savingText: { color: C.text, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  disabled: { opacity: 0.4 },
  homeHeader: { paddingHorizontal: 20, paddingBottom: 12, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 },
  homeTitle: { fontSize: 34, lineHeight: 41, fontWeight: '700', letterSpacing: -0.5, color: C.text },
  subtitle: { marginTop: 4, fontSize: 14, lineHeight: 20, color: C.muted },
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
  nav: {
    minHeight: NAV_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 8,
    paddingRight: 12,
  },
  back: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
  backText: { fontSize: 17, fontWeight: '500', color: C.accent },
  navCount: { flexShrink: 0, textAlign: 'center', fontSize: 17, fontWeight: '600', color: C.text },
  // Equal sides keep the count centred whatever the buttons' widths.
  navSide: { flex: 1, flexDirection: 'row' },
  navSideEnd: { justifyContent: 'flex-end' },
  editor: { flex: 1, backgroundColor: C.text },
  editorCount: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: '#fff' },
  editorAction: { fontSize: 16, fontWeight: '500', color: '#fff' },
  compareRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 22, paddingRight: 14, marginTop: 12, marginBottom: 5 },
  segments: { flexDirection: 'row', backgroundColor: '#292D35', padding: 3, borderRadius: 12 },
  segment: { minWidth: 78, minHeight: 36, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: '#F7F8FB', borderRadius: 9 },
  segmentLabel: { fontSize: 15, fontWeight: '600', color: '#A9AFBA' },
  segmentLabelOn: { color: C.text },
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
  pageEditor: { flex: 1, backgroundColor: '#111317' },
  editorPanel: { backgroundColor: '#1D2026', borderTopWidth: 1, borderTopColor: '#2B2E35' },
  darkJpeg: { borderRadius: 16, backgroundColor: '#30343D' },
  darkPdf: { borderRadius: 16, backgroundColor: '#3568F5' },
  darkButtonText: { color: '#fff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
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
  useForNewScans: { alignSelf: 'center', minHeight: 44, justifyContent: 'center', paddingHorizontal: 16 },
  filterActionText: { fontSize: 15, color: '#C9CDD4' },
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
  editorToastSlot: { position: 'absolute', top: 8, left: 20, right: 20, alignItems: 'center' },
  editorToast: { backgroundColor: '#2E323A', marginBottom: 0 },
  navRight: { flexDirection: 'row', alignItems: 'center' },
  navButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  selectText: { fontSize: 16, fontWeight: '500', color: C.accent },
  detailHeader: { paddingTop: 12, paddingBottom: 20 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailTitle: { flex: 1, fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.24, color: C.text },
  nameInput: { minHeight: 44, borderWidth: 1, borderColor: C.accent, borderRadius: 8, paddingHorizontal: 12, color: C.text, fontSize: 18 },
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
  saveBar: {
    width: '100%',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  pageTilePicked: { borderColor: C.accent },
  dots: { flexDirection: 'row', gap: 3 },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: C.accent },
  menu: {
    position: 'absolute',
    right: 12,
    minWidth: 160,
    borderRadius: 14,
    backgroundColor: '#fff',
    boxShadow: '0 4px 16px rgba(21,23,28,0.18)',
    overflow: 'hidden',
  },
  menuItem: { minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' },
  menuText: { fontSize: 16, fontWeight: '500', color: C.danger },
  manageMenuText: { color: C.text },
  manageNav: { paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  manageRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.hairline },
  manageThumb: { width: 44, height: 58, borderRadius: 5, backgroundColor: C.tile },
  manageNumber: { flex: 1, paddingHorizontal: 8, color: C.text, fontSize: 16 },
  moveArrow: { color: C.accent, fontSize: 22 },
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
  panelPreview: { position: 'absolute', left: 16 },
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
  capture: { flex: 1, backgroundColor: '#000' },
  frameGuides: { position: 'absolute', left: 22, right: 22, top: 26, bottom: 26 },
  guide: { position: 'absolute', width: 34, height: 34, borderColor: '#fff' },
  captureStatus: { position: 'absolute', left: 0, right: 0, bottom: 20, alignItems: 'center' },
  captureChip: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 14, overflow: 'hidden', backgroundColor: 'rgba(0,0,0,0.5)', fontSize: 13, color: '#fff' },
  cameraTools: { position: 'absolute', left: 7, right: 7, flexDirection: 'row', gap: 4 },
  cameraButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  cameraBackdrop: { backgroundColor: 'rgba(0,0,0,0.45)' },
  torchOn: { backgroundColor: '#FFD60A' },
  cameraIcon: { width: 22, height: 22 },
  viewfinder: { alignItems: 'center', justifyContent: 'center' },
  closeBar: { position: 'absolute', width: 18, height: 2, borderRadius: 1, backgroundColor: '#fff' },
  captureBar: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: CAPTURE_INSET, paddingTop: 12 },
  captureSlot: { flex: 1, alignItems: 'center' },
  camThumbBox: { alignSelf: 'flex-start', marginStart: THUMB_START - CAPTURE_INSET, flexDirection: 'row', alignItems: 'center', gap: 8 },
  camThumb: { width: CAPTURE_THUMB_WIDTH, height: 60, borderRadius: 6 },
  thumbCount: { fontSize: 16, fontWeight: '600', color: '#fff' },
  finishCamera: { minHeight: 48, maxWidth: '100%', justifyContent: 'center' },
  finishScanText: { fontSize: 16, fontWeight: '600', color: '#fff', textAlign: 'center' },
  pillText: { fontSize: 16, fontWeight: '600', color: '#fff' },
  cornersPillText: { fontSize: 16, fontWeight: '600', color: '#fff' },
  corners: { ...StyleSheet.absoluteFill, backgroundColor: '#111317' },
  cornersBar: { height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 },
  cornersSide: { width: 88, minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 },
  retakeText: { fontSize: 16, fontWeight: '600', color: '#fff' },
  cornersTitle: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '700', color: '#fff' },
  editorArea: { flex: 1 },
  cornersHint: { marginTop: 10, textAlign: 'center', fontSize: 15, color: '#C5CBD4' },
  cornersRow: { flexDirection: 'row', gap: 12, paddingHorizontal: 20, marginTop: 24 },
  cornersPill: { flex: 1, minHeight: 52, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  nextPill: { backgroundColor: '#30343D' },
  donePill: { backgroundColor: '#3566F6' },
  shutter: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 3,
    borderColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterInner: { width: 68, height: 68, borderRadius: 34, backgroundColor: '#fff' },
});
