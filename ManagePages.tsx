import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { Animated, ScrollView, StyleSheet, Text, useAnimatedValue, View, type GestureResponderEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PageImage } from './PageImage';
import { impactFeedback, selectFeedback } from './scannerFeedback';
import { animateTo, MotionButton } from './scannerMotion';
import type { PageEdit, Scan } from './scans';
import { bottomPad, C, ui } from './scannerUi';

const ROW_HEIGHT = 75;
const THUMB = { width: 44, height: 58 };
// Dragging this close to the list's edge scrolls it.
const EDGE = 60;
const EDGE_STEP = 8;
// A row picked up near an edge scrolls only after it moves this far towards it.
const EDGE_TRAVEL = 10;

const moved = (pages: string[], from: number, to: number) => {
  const next = [...pages];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

type Drag = { uri: string; row: Animated.Value; from: number; startY: number; startScroll: number; pageY: number };

export function ManagePages({ scan, busy, shown, onEdit, onDone }: {
  scan: Scan;
  busy: boolean;
  shown: (uri: string) => string;
  onEdit: (uri: string, edit: PageEdit) => Promise<boolean>;
  onDone: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [pages, setPages] = useState(scan.pages);
  const [order, setOrder] = useState(scan.pages);
  if (pages !== scan.pages) {
    setPages(scan.pages);
    setOrder(scan.pages);
  }
  const [dragging, setDragging] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  const area = useRef<ComponentRef<typeof View>>(null);
  const scroll = useRef(0);
  const viewport = useRef({ top: 0, height: 0 });
  const frame = useRef<number | undefined>(undefined);
  useEffect(() => () => { if (frame.current !== undefined) cancelAnimationFrame(frame.current); }, []);

  const contentHeight = scan.pages.length * ROW_HEIGHT + bottomPad(insets.bottom);
  const place = () => {
    const current = drag.current;
    if (!current) return;
    const last = (scan.pages.length - 1) * ROW_HEIGHT;
    const y = Math.min(last, Math.max(0, current.from * ROW_HEIGHT + current.pageY - current.startY + scroll.current - current.startScroll));
    current.row.setValue(y);
    const next = moved(scan.pages, current.from, Math.round(y / ROW_HEIGHT));
    if (next.indexOf(current.uri) === order.indexOf(current.uri)) return;
    selectFeedback();
    setOrder(next);
  };
  const autoScroll = () => {
    frame.current = undefined;
    const current = drag.current;
    if (!current) return;
    const { top, height } = viewport.current;
    const y = current.pageY - top;
    const travel = current.pageY - current.startY;
    const step = y < EDGE && travel < -EDGE_TRAVEL ? -EDGE_STEP : y > height - EDGE && travel > EDGE_TRAVEL ? EDGE_STEP : 0;
    if (!height || !step) return;
    const limit = Math.max(0, contentHeight - height);
    const next = Math.min(limit, Math.max(0, scroll.current + step));
    if (next === scroll.current) return;
    scroll.current = next;
    list.current?.scrollTo({ y: next, animated: false });
    latestPlace.current();
    frame.current = requestAnimationFrame(autoScroll);
  };
  const latestPlace = useRef(place);
  useLayoutEffect(() => { latestPlace.current = place; });

  const begin = (uri: string, row: Animated.Value, event: GestureResponderEvent) => {
    const { pageY } = event.nativeEvent;
    const from = scan.pages.indexOf(uri);
    drag.current = { uri, row, from, startY: pageY, startScroll: scroll.current, pageY };
    impactFeedback();
    setDragging(uri);
  };
  const move = (event: GestureResponderEvent) => {
    if (!drag.current) return;
    drag.current.pageY = event.nativeEvent.pageY;
    place();
    frame.current ??= requestAnimationFrame(autoScroll);
  };
  const reorder = async (uri: string, moveTo: number) => {
    if (await onEdit(uri, { moveTo })) return;
    setOrder(scan.pages);
  };
  const drop = () => {
    const current = drag.current;
    drag.current = null;
    setDragging(null);
    if (!current) return;
    const to = order.indexOf(current.uri);
    if (to !== current.from) void reorder(current.uri, to);
  };

  return (
    <View style={[ui.flex, { paddingTop: insets.top + 8 }]}>
      <View style={styles.nav}>
        <Text style={ui.title} maxFontSizeMultiplier={1.5}>Manage pages</Text>
        <MotionButton accessibilityRole="button" disabled={busy} onPress={onDone} style={ui.navButton}>
          <Text style={ui.navText} maxFontSizeMultiplier={1.5}>Done</Text>
        </MotionButton>
      </View>
      <View
        style={ui.flex}
        ref={area}
        onLayout={() => area.current?.measure((_x, _y, _width, height, _pageX, pageY) => { viewport.current = { top: pageY, height }; })}>
        <ScrollView
          ref={list}
          scrollEnabled={!dragging}
          scrollEventThrottle={16}
          onScroll={event => { scroll.current = event.nativeEvent.contentOffset.y; }}
          contentContainerStyle={{ height: contentHeight }}>
          {scan.pages.map(uri => (
            <PageRow
              key={uri}
              uri={shown(uri)}
              index={order.indexOf(uri)}
              count={order.length}
              busy={busy}
              lifted={dragging === uri}
              onBegin={(row, event) => begin(uri, row, event)}
              onMove={move}
              onDrop={drop}
              onStep={step => {
                const to = scan.pages.indexOf(uri) + step;
                if (to >= 0 && to < scan.pages.length) void reorder(uri, to);
              }}
              onDelete={() => { void onEdit(uri, 'delete'); }}
            />
          ))}
        </ScrollView>
      </View>
    </View>
  );
}

function PageRow(props: {
  uri: string;
  index: number;
  count: number;
  busy: boolean;
  lifted: boolean;
  onBegin: (row: Animated.Value, event: GestureResponderEvent) => void;
  onMove: (event: GestureResponderEvent) => void;
  onDrop: () => void;
  onStep: (step: number) => void;
  onDelete: () => void;
}) {
  const { index, busy, lifted } = props;
  const y = useAnimatedValue(index * ROW_HEIGHT);
  useLayoutEffect(() => {
    if (lifted) return;
    const animation = animateTo(y, index * ROW_HEIGHT, 160);
    return () => animation.stop();
  }, [lifted, index, y]);
  return (
    <Animated.View style={[styles.row, lifted && styles.lifted, { transform: [{ translateY: y }] }]}>
      <View style={styles.thumb}><PageImage uri={props.uri} box={THUMB} /></View>
      <Text style={styles.number} maxFontSizeMultiplier={1.5}>Page {index + 1}</Text>
      <MotionButton accessibilityRole="button" accessibilityLabel={`Delete page ${index + 1}`}
        disabled={busy} onPress={props.onDelete} style={ui.navButton}>
        <Text style={styles.delete} maxFontSizeMultiplier={1.5}>Delete</Text>
      </MotionButton>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`Move page ${index + 1}`}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => { if (!busy) props.onStep(event.nativeEvent.actionName === 'increment' ? 1 : -1); }}
        onStartShouldSetResponder={() => !busy && props.count > 1}
        onResponderTerminationRequest={() => false}
        // Returning true stops Android's scroll view from taking the drag.
        onResponderGrant={event => {
          props.onBegin(y, event);
          return true;
        }}
        onResponderMove={props.onMove}
        onResponderRelease={props.onDrop}
        onResponderTerminate={props.onDrop}
        style={[ui.navButton, styles.handle]}>
        {props.count > 1 && [0, 1, 2].map(line => <View key={line} style={styles.grip} />)}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  nav: { paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  row: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 12,
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: C.hairline,
    backgroundColor: '#fff',
  },
  lifted: { zIndex: 1, boxShadow: '0 4px 16px rgba(21,23,28,0.18)' },
  thumb: { ...THUMB, alignItems: 'center', justifyContent: 'center' },
  number: { flex: 1, paddingHorizontal: 12, color: C.text, fontSize: 16 },
  delete: { fontSize: 16, fontWeight: '500', color: C.danger },
  handle: { alignSelf: 'stretch' },
  grip: { width: 20, height: 2, borderRadius: 1, marginVertical: 2, backgroundColor: C.muted },
});
