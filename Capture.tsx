import { Canvas, Circle, Group, Image as SkiaImage, Path } from '@shopify/react-native-skia';
import { CameraView } from 'expo-camera';
import { File } from 'expo-file-system';
import { Fragment, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, Animated, BackHandler, FlatList, type GestureResponderEvent,
  I18nManager, Image, Modal, Platform, Pressable, StyleSheet, Text, useAnimatedValue, useWindowDimensions, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { isConvex, reviewPhoto, type Point, type Quad } from './crop';
import { acceptPage, discardDraft, draftPagePosition, draftQueue, finishDraft, pageFailure, type Draft } from './draft';
import { disposeNextFrame } from './liveImages';
import type { Scan } from './scans';
import { animateTo, MotionButton } from './scannerMotion';
import { ProgressOverlay, useDelayedProgress } from './ScanProgress';
import { errorText, impactFeedback, notify } from './scannerFeedback';
import { bottomPad, C, pagesLabel } from './scannerUi';

const CAPTURE_INSET = 8;
const THUMB_START = 22;
const CAPTURE_THUMB_WIDTH = 44;

const MAX_PENDING_CROPS = 1;
const CAMERA_READY_TIMEOUT_MS = 5000;

type Photo = Awaited<ReturnType<typeof reviewPhoto>> & { uri: string };

const deleteQuietly = (uri: string) => {
  try {
    new File(uri).delete();
  } catch {}
};

// Only unaccepted shots are temporary; accepted photos and corners live in the durable draft.
export function Capture(props: {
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
      <CornerReview photo={photo} onChange={(corners) => setPhoto({ ...photo, corners })} />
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

function CornerReview(props: { photo: Photo; onChange: (corners: Quad) => void }) {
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  disabled: { opacity: 0.4 },
  editor: { flex: 1, backgroundColor: C.text },
  editorCount: { flex: 1, textAlign: 'center', fontSize: 17, fontWeight: '600', color: '#fff' },
  editorAction: { fontSize: 16, fontWeight: '500', color: '#fff' },
  navButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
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
