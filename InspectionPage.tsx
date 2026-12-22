import type { SkImage } from '@shopify/react-native-skia';
import { Canvas, Image as SkiaImage } from '@shopify/react-native-skia';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, PixelRatio, StyleSheet, useAnimatedValue, View, type GestureResponderEvent } from 'react-native';
import { fitted } from './PageImage';
import { animateTo } from './scannerMotion';

type Point = { x: number; y: number };
type Box = { width: number; height: number };
// Offsets are fractions of the fitted page so slider layout changes preserve the inspected point.
type Position = Point & { scale: number };
type Touches = GestureResponderEvent['nativeEvent']['touches'];
type Grip = Point & { span: number };
type Gesture = { grip: Grip; position: Position; tap: boolean; started: number; pan?: { contact: Point; time: number; velocity: Point } };

const FIT: Position = { x: 0, y: 0, scale: 1 };
const MAX_ZOOM = 3;
const TAP_SLOP = 10;
const DOUBLE_TAP_MS = 375;
const HOLD_MS = 500;
const DETAIL_PIXELS = 2048;
const ZOOM_MS = 220;
const FLING_DECAY = 0.996;
const FLING_MAX_SPEED = 4;
const FLING_STOP_SPEED = 0.02;
// A finger that rests this long before lifting stops the page where it is.
const FLING_REST_MS = 60;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const point = (touch: Touches[number]): Point => ({ x: touch.locationX, y: touch.locationY });
const pageTouches = ({ nativeEvent }: GestureResponderEvent) =>
  nativeEvent.touches.filter((touch) => touch.target === nativeEvent.target);

function grip(touches: Touches): Grip {
  const a = point(touches[0]);
  if (touches.length === 1) return { ...a, span: 0 };
  const b = point(touches[1]);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.max(1, distance(a, b)) };
}

function bounded(position: Position, page: Box, box: Box): Position {
  const clamp = (offset: number, size: number, viewport: number) => {
    const limit = size ? Math.max(0, (position.scale - viewport / size) / 2) : 0;
    return Math.min(limit, Math.max(-limit, offset));
  };
  return { scale: position.scale, x: clamp(position.x, page.width, box.width), y: clamp(position.y, page.height, box.height) };
}

function anchored(from: Position, scale: number, start: Point, end: Point, page: Box, box: Box): Position {
  const ratio = scale / from.scale;
  const offset = (old: number, a: number, b: number, size: number, viewport: number) =>
    size ? ((b - viewport / 2) - (a - viewport / 2) * ratio) / size + old * ratio : 0;
  return bounded({
    scale,
    x: offset(from.x, start.x, end.x, page.width, box.width),
    y: offset(from.y, start.y, end.y, page.height, box.height),
  }, page, box);
}

export function inspectionDensity(width: number, height: number) {
  return Math.max(1, Math.min(MAX_ZOOM, DETAIL_PIXELS / (Math.max(width, height) * PixelRatio.get())));
}

export function InspectionPage(props: {
  label: string;
  width: number;
  height: number;
  // Neighbours stay drawn during a swipe but take no touches.
  active: boolean;
  saved: string;
  original: string;
  comparing: boolean;
  live: SkImage | null;
  animateTurn: boolean;
  onSavedLoad: () => void;
  lockPager: (locked: boolean) => void;
}) {
  const { width, height } = props;
  const box = { width, height };
  const [photo, setPhoto] = useState<Box | null>(null);
  const lastLoaded = useRef<string | null>(null);
  const opacity = useAnimatedValue(1);
  const turn = useAnimatedValue(props.animateTurn ? 0 : 1);
  const rotation = useMemo(() => turn.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] }), [turn]);
  const page = photo ? fitted(box, photo) : box;
  const [position, setPosition] = useState(FIT);
  const latest = useRef(FIT);
  const [holding, setHolding] = useState(false);
  const gesture = useRef<Gesture | null>(null);
  const lastTap = useRef<(Point & { time: number }) | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const motion = useRef<number | undefined>(undefined);
  const zoomingOut = useRef(false);
  const stopMotion = () => {
    if (motion.current !== undefined) cancelAnimationFrame(motion.current);
    motion.current = undefined;
  };
  useLayoutEffect(() => () => {
    clearTimeout(hold.current);
    if (motion.current !== undefined) cancelAnimationFrame(motion.current);
  }, []);

  const view = bounded(position, page, box);
  const current = () => bounded(latest.current, page, box);
  const positionAt = (next: Position) => {
    latest.current = next;
    setPosition(next);
  };
  const animate = (step: (elapsed: number, sinceLast: number) => boolean) => {
    stopMotion();
    let started: number | undefined;
    let last = 0;
    const tick = (now: number) => {
      started ??= now;
      const elapsed = now - started;
      const running = step(elapsed, elapsed - last);
      last = elapsed;
      motion.current = running ? requestAnimationFrame(tick) : undefined;
    };
    motion.current = requestAnimationFrame(tick);
  };
  const glideTo = (target: Position) => {
    const from = current();
    zoomingOut.current = target === FIT;
    animate(elapsed => {
      const left = Math.max(0, 1 - elapsed / ZOOM_MS);
      const progress = 1 - left ** 3;
      const between = (a: number, b: number) => a + (b - a) * progress;
      positionAt(left ? { x: between(from.x, target.x), y: between(from.y, target.y), scale: between(from.scale, target.scale) } : target);
      return left > 0;
    });
  };
  const fling = (velocity: Point) => {
    animate((elapsed, sinceLast) => {
      const speed = FLING_DECAY ** elapsed;
      const at = current();
      positionAt(bounded({
        scale: at.scale,
        x: at.x + velocity.x * speed * sinceLast / page.width,
        y: at.y + velocity.y * speed * sinceLast / page.height,
      }, page, box));
      return Math.hypot(velocity.x, velocity.y) * speed > FLING_STOP_SPEED;
    });
  };
  const begin = (event: GestureResponderEvent) => {
    const touches = pageTouches(event);
    if (!touches.length) return;
    stopMotion();
    // The pager is already unlocked, so a swipe must not carry a half-zoomed page away.
    if (zoomingOut.current) positionAt(FIT);
    zoomingOut.current = false;
    const contact = grip(touches);
    clearTimeout(hold.current);
    const tap = touches.length === 1;
    gesture.current = { grip: contact, position: current(), tap, started: event.nativeEvent.timestamp };
    if (tap) {
      hold.current = setTimeout(() => {
        if (gesture.current) gesture.current.tap = false;
        lastTap.current = null;
        setHolding(true);
      }, HOLD_MS);
    } else {
      lastTap.current = null;
      setHolding(false);
      props.lockPager(true);
    }
  };
  const trackPan = (pan: Gesture, contact: Point, time: number) => {
    const previous = pan.pan;
    const since = previous ? time - previous.time : 0;
    if (previous && since <= 0) return;
    const speed = (to: number, from: number) => Math.min(FLING_MAX_SPEED, Math.max(-FLING_MAX_SPEED, (to - from) / since));
    pan.pan = {
      contact: { x: contact.x, y: contact.y },
      time,
      velocity: previous ? { x: speed(contact.x, previous.contact.x), y: speed(contact.y, previous.contact.y) } : { x: 0, y: 0 },
    };
  };
  const move = (event: GestureResponderEvent) => {
    const touches = pageTouches(event);
    const start = gesture.current;
    if (!start || !touches.length) return;
    const contact = grip(touches);
    if (start.tap && distance(start.grip, contact) > TAP_SLOP) {
      start.tap = false;
      lastTap.current = null;
      clearTimeout(hold.current);
    }
    if (contact.span && start.grip.span) {
      const scale = Math.min(MAX_ZOOM, Math.max(1, start.position.scale * contact.span / start.grip.span));
      positionAt(anchored(start.position, scale, start.grip, contact, page, box));
    } else if (!contact.span && start.position.scale > 1 && !start.tap) {
      positionAt(anchored(start.position, start.position.scale, start.grip, contact, page, box));
      trackPan(start, contact, event.nativeEvent.timestamp);
    }
  };
  const end = (event: GestureResponderEvent) => {
    const touches = pageTouches(event);
    const position = current();
    clearTimeout(hold.current);
    setHolding(false);
    if (touches.length) {
      gesture.current = { grip: grip(touches), position, tap: false, started: event.nativeEvent.timestamp };
      return;
    }
    const finished = gesture.current;
    gesture.current = null;
    if (finished?.tap && event.nativeEvent.timestamp - finished.started < HOLD_MS) {
      const here = finished.grip;
      const previous = lastTap.current;
      if (previous && finished.started - previous.time <= DOUBLE_TAP_MS && distance(previous, here) <= TAP_SLOP * 2) {
        const next = position.scale > 1 ? FIT : anchored(FIT, 2, here, here, page, box);
        glideTo(next);
        props.lockPager(next.scale > 1);
        lastTap.current = null;
        return;
      }
      lastTap.current = { ...here, time: event.nativeEvent.timestamp };
    } else if (finished?.pan && event.nativeEvent.timestamp - finished.pan.time < FLING_REST_MS) {
      fling(finished.pan.velocity);
    }
    props.lockPager(position.scale > 1);
  };
  const cancel = () => {
    gesture.current = null;
    lastTap.current = null;
    clearTimeout(hold.current);
    setHolding(false);
    props.lockPager(current().scale > 1);
  };

  // Native image decoders size their requests from layout before applying transforms.
  const density = view.scale > 1 ? inspectionDensity(page.width, page.height) : 1;
  const imageBox = {
    width: page.width * density,
    height: page.height * density,
    left: (page.width * (1 - density)) / 2,
    top: (page.height * (1 - density)) / 2,
    position: 'absolute' as const,
    transform: [{ scale: 1 / density }],
  };
  const showOriginal = holding || props.comparing;
  return (
    <View
      collapsable={false}
      pointerEvents={props.active ? 'auto' : 'none'}
      accessibilityRole="image"
      accessibilityLabel={props.label}
      accessibilityHint="Hold to show the untouched photo"
      // Claim a pinch before the pager receives its next scrollEnabled update.
      onStartShouldSetResponder={(event) => pageTouches(event).length > 1}
      onResponderGrant={() => true}
      onResponderTerminationRequest={() => false}
      onResponderTerminate={cancel}
      onTouchStart={begin}
      onTouchMove={move}
      onTouchEnd={end}
      onTouchCancel={cancel}
      style={{ width, height, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }}>
      <View pointerEvents="none" style={{
        ...page,
        transform: [{ translateX: view.x * page.width }, { translateY: view.y * page.height }, { scale: view.scale }],
      }}>
        <Animated.View style={[StyleSheet.absoluteFill, { opacity, transform: [{ rotate: rotation }] }]}>
          <Image
            key={props.saved}
            source={{ uri: props.saved }}
            style={imageBox}
            resizeMode="contain"
            resizeMethod="resize"
            fadeDuration={0}
            onLoad={(event) => {
              const { width, height } = event.nativeEvent.source;
              if (width && height) setPhoto((known) => known ?? { width, height });
              if (props.saved !== lastLoaded.current) {
                if (props.animateTurn) {
                  animateTo(turn, 1, 200);
                } else if (lastLoaded.current && !props.live && !showOriginal) {
                  opacity.setValue(0.84);
                  animateTo(opacity, 1, 120);
                }
                lastLoaded.current = props.saved;
              }
              props.onSavedLoad();
            }}
          />
        </Animated.View>
        {props.live && !showOriginal && (
          <Canvas style={imageBox}>
            <SkiaImage image={props.live} x={0} y={0} width={imageBox.width} height={imageBox.height} fit="contain" />
          </Canvas>
        )}
        {showOriginal && props.original !== props.saved && (
          <Image source={{ uri: props.original }} style={imageBox} resizeMode="contain" resizeMethod="resize" fadeDuration={0} />
        )}
      </View>
    </View>
  );
}
