import React, { act } from 'react';
import { createRoot, type Root, type TestInstance } from 'test-renderer';
import App from './App';
import { acceptPage, discardDraft, draftQueue, finishDraft, newDraft, readDraft, type Draft } from './draft';
import { heldPhoto } from './scans';
import { saveJpegs, savePdf } from './save';
import { cleanPages, setDefaultFilter, sharedFilter, strengthPreview } from './clean';
import { Alert } from 'react-native';

const mockDisposePhoto = jest.fn();
let mockBack: () => boolean;
const mockTakePicture = jest.fn<Promise<{ uri: string }>, []>();

jest.mock('react-native', () => ({
  View: ({ ref, ...props }: { ref: React.Ref<unknown> }) => {
    const { createElement, useImperativeHandle } = jest.requireActual<typeof React>('react');
    useImperativeHandle(ref, () => ({ measure: (callback: (...box: number[]) => void) => callback(0, 0, 400, 500, 20, 60) }));
    return createElement('View', props);
  },
  Text: 'Text', Pressable: 'Pressable', Image: 'Image', Modal: 'Modal', ActivityIndicator: 'Spinner',
  FlatList: (props: { pagingEnabled?: boolean; numColumns?: number; data: unknown[]; renderItem: (item: { item: unknown; index: number }) => React.ReactNode }) => {
    const { createElement, Fragment } = jest.requireActual<typeof React>('react');
    return createElement('FlatList', props, props.pagingEnabled || props.numColumns === 2 ? props.data.map((item, index) =>
      createElement(Fragment, { key: index }, props.renderItem({ item, index }))) : null);
  },
  StyleSheet: { create: (s: unknown) => s, absoluteFill: {} },
  useWindowDimensions: () => ({ width: 400, height: 800 }), PixelRatio: { get: () => 2 },
  Platform: { OS: 'ios' }, I18nManager: { isRTL: false },
  BackHandler: { addEventListener: (_name: string, handler: () => boolean) => { mockBack = handler; return { remove() {} }; } },
  AccessibilityInfo: { announceForAccessibility() {} }, Alert: { alert: jest.fn() }, Linking: {},
}));
jest.mock('@shopify/react-native-skia', () => ({ Canvas: 'Canvas', Circle: 'Circle', Group: 'Group', Image: 'SkiaImage', Path: 'Path' }));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('expo-file-system', () => ({ File: class { delete() {} } }));
jest.mock('expo-camera', () => {
  const { createElement, useImperativeHandle } = jest.requireActual<typeof React>('react');
  return {
    CameraView: ({ ref, ...props }: { ref: React.Ref<unknown> }) => {
      useImperativeHandle(ref, () => ({ takePictureAsync: mockTakePicture }));
      return createElement('CameraView', props);
    },
    Camera: { requestCameraPermissionsAsync: async () => ({ granted: true }) },
  };
});
jest.mock('./crop', () => ({
  reviewPhoto: async () => ({ image: {}, width: 100, height: 200, corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }], crop: jest.fn(), dispose: mockDisposePhoto }),
  isConvex: jest.requireActual<typeof import('./crop')>('./crop').isConvex,
}));
jest.mock('./clean', () => ({
  cleanPages: jest.fn(), setDefaultFilter: jest.fn(), filterPreviews: async () => null,
  sharedFilter: jest.fn(), strengthPreview: jest.fn(),
}));
jest.mock('./scans', () => ({ listScans: () => [], heldPhoto: jest.fn() }));
jest.mock('./upright', () => ({}));
jest.mock('./save', () => ({ clearScannerCache() {}, pagesToSave: (p: string[]) => p, savePdf: jest.fn(), saveJpegs: jest.fn() }));
jest.mock('./draft', () => ({ readDraft: jest.fn(() => null), discardDraft: jest.fn(), newDraft: jest.fn(), draftQueue: jest.fn(), acceptPage: jest.fn(), finishDraft: jest.fn() }));

let root: Root;
let draft: Draft;
let queue: ReturnType<typeof draftQueue>;
const scan = { id: '123', name: 'Scan', pages: ['p1.jpg'] };

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(heldPhoto).mockImplementation(p => `original-${p}`);
  mockTakePicture.mockResolvedValue({ uri: 'camera' });
  jest.mocked(readDraft).mockReturnValue(null);
  jest.mocked(sharedFilter).mockReturnValue(null);
  root = createRoot({ textComponentTypes: ['Text'] });
  draft = { revision: 0, scanId: scan.id, first: 1, added: false, pages: [], filter: { kind: 'clean', strength: 1 } };
  queue = {
    start: jest.fn().mockResolvedValue(undefined),
    pause: jest.fn().mockResolvedValue(undefined),
    retry: jest.fn().mockResolvedValue(undefined),
    enqueue: jest.fn(),
    pending: () => 0,
    failed: () => [],
  };
  jest.mocked(newDraft).mockReturnValue(draft);
  jest.mocked(draftQueue).mockReturnValue(queue);
  jest.mocked(acceptPage).mockImplementation(async (target, _uri, corners, replace) => {
    const page = { shot: 'accepted-photo', output: 'crop', corners };
    const pages = [...target.pages];
    pages[replace ?? pages.length] = page;
    target.pages = pages;
    return page;
  });
  jest.mocked(finishDraft).mockResolvedValue(scan);
});

afterEach(async () => {
  await act(async () => root.unmount());
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
});

function find(predicate: (node: TestInstance) => boolean) {
  const node = root.container.queryAll(predicate)[0];
  if (!node) throw new Error('Control not found');
  return node;
}

const label = (text: string) => find(node => node.props.accessibilityLabel === text);
const hasText = (text: string) => root.container.queryAll(node => node.type === 'Text' && node.children.includes(text)).length > 0;
const press = async (node: TestInstance) => { await act(async () => { node.props.onPress(); }); };
const pressText = (text: string) => press(find(node => node.type === 'Pressable' &&
  node.queryAll(child => child.type === 'Text' && child.children.filter(part => typeof part === 'string').join('') === text).length > 0));

async function openCamera() {
  await act(async () => root.render(<App />));
  await pressText('Scan');
  await act(async () => {
    find(node => node.type === 'View' && node.props.onLayout).props.onLayout({ nativeEvent: { layout: { width: 400, height: 600 } } });
  });
}

async function acceptFirstPage() {
  await openCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  await press(label('Take photo'));
  await pressText('Next page');
}

it('dims and blocks the shutter until the previous page is prepared', async () => {
  let prepared!: () => void;
  jest.mocked(draftQueue).mockImplementation((_draft, changed) => {
    let pending = 0;
    queue.pending = () => pending;
    queue.enqueue = () => { pending = 1; };
    prepared = () => { pending = 0; changed(); };
    return queue;
  });
  await openCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  const readyStyle = label('Take photo').props.style;
  await press(label('Take photo'));
  await pressText('Next page');
  expect(hasText('Preparing pages…')).toBe(true);
  expect(label('Take photo').props.disabled).toBe(true);
  expect(label('Take photo').props.style).not.toEqual(readyStyle);
  await press(label('Take photo'));
  expect(mockTakePicture).toHaveBeenCalledTimes(1);
  await act(async () => prepared());
  expect(hasText('Ready')).toBe(true);
  expect(label('Take photo').props.disabled).toBe(false);
  expect(label('Take photo').props.style).toEqual(readyStyle);
});

it('prompts for the first manual shot and gives one immediate response to quick taps', async () => {
  let deliverPicture!: (picture: { uri: string }) => void;
  mockTakePicture.mockReturnValueOnce(new Promise(resolve => { deliverPicture = resolve; }));
  await openCamera();
  expect(hasText('Opening camera…')).toBe(true);
  await press(label('Take photo'));
  expect(mockTakePicture).not.toHaveBeenCalled();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  expect(hasText('Tap the shutter')).toBe(true);
  const shutter = label('Take photo');
  await act(async () => { shutter.props.onPress(); shutter.props.onPress(); });
  expect(mockTakePicture).toHaveBeenCalledTimes(1);
  expect(hasText('Hold still')).toBe(true);
  expect(label('Take photo').props.disabled).toBe(true);
  await act(async () => deliverPicture({ uri: 'camera' }));
  await pressText('Retake');
  expect(hasText('Ready')).toBe(true);
  expect(label('Take photo').props.disabled).toBe(false);
});

it('keeps the photo alive for the last drawing frame after Retake', async () => {
  await openCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  await press(label('Take photo'));
  jest.useFakeTimers();
  try {
    await pressText('Retake');
    expect(mockDisposePhoto).not.toHaveBeenCalled();
    jest.advanceTimersByTime(32);
    expect(mockDisposePhoto).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

it('magnifies the adjusted corner and saves that point with the handle offset intact', async () => {
  await openCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  await press(label('Take photo'));
  const review = () => label('Photo with the page outlined');
  const touch = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY } });
  await act(async () => review().props.onLayout());
  await act(async () => review().props.onResponderGrant(touch(114, 87)));
  await act(async () => review().props.onResponderMove(touch(160, 110)));
  const lens = find(node => node.type === 'Group' && !!node.props.clip);
  const image = lens.queryAll(node => node.type === 'SkiaImage')[0].props;
  const { rect } = lens.props.clip;
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  expect(100 * (center.x - image.x) / image.width).toBeCloseTo(20);
  expect(200 * (center.y - image.y) / image.height).toBeCloseTo(10);
  expect(rect.x).toBeGreaterThanOrEqual(140 + 28);
  await act(async () => review().props.onResponderMove(touch(344, 547)));
  await act(async () => review().props.onResponderTerminate());
  expect(review().queryAll(node => node.type === 'Group')).toHaveLength(0);
  await pressText('Next page');
  expect(draft.pages[0].corners).toEqual([{ x: 20, y: 10 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }]);
});

it('returns to the camera after Next page and waits for the crop on Finish scan', async () => {
  let cropReady!: () => void;
  jest.mocked(queue.retry).mockReturnValue(new Promise<void>(resolve => { cropReady = resolve; }));
  let published!: (result: typeof scan) => void;
  jest.mocked(finishDraft).mockImplementation((_draft, report) => {
    report(1, 1);
    return new Promise(resolve => { published = resolve; });
  });
  await acceptFirstPage();
  expect(label('Take photo').props.disabled).toBe(false);
  jest.useFakeTimers();
  try {
    await pressText('Finish scan');
    expect(finishDraft).not.toHaveBeenCalled();
    expect(hasText('Preparing pages…')).toBe(false);
    expect(label('Take photo').props.disabled).toBe(true);
    await act(async () => jest.advanceTimersByTime(1000));
    expect(hasText('Preparing pages…')).toBe(true);
    await act(async () => cropReady());
    expect(finishDraft).toHaveBeenCalledTimes(1);
    expect(hasText('Saving page 1 of 1')).toBe(true);
    await act(async () => published(scan));
    expect(hasText('Saving page 1 of 1')).toBe(false);
    expect(hasText('Save PDF')).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

it('waits for iOS to dismiss the one-page editor before opening the PDF picker', async () => {
  await openCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  await press(label('Take photo'));
  await pressText('Finish scan');
  const editor = find(node => node.type === 'Modal' && node.props.visible && node.props.onDismiss);
  await press(editor.queryAll(node => node.props.accessibilityLabel === 'Save PDF')[0]);
  expect(savePdf).not.toHaveBeenCalled();
  await act(async () => editor.props.onDismiss());
  expect(savePdf).toHaveBeenCalledTimes(1);
});

it('delays PDF progress, shows the current stage during the write and clears it on completion', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Back to pages'));
  jest.useFakeTimers();
  try {
    jest.mocked(savePdf).mockImplementationOnce(async (_pages, _name, report) => {
      report?.('Creating PDF…');
      return 'saved';
    });
    await pressText('Save PDF');
    await act(async () => jest.advanceTimersByTime(1000));
    expect(hasText('Creating PDF…')).toBe(false);

    let reportStage!: (status: string) => void;
    let saved!: (value: 'saved') => void;
    jest.mocked(savePdf).mockImplementationOnce((_pages, _name, report) => {
      reportStage = report!;
      return new Promise(resolve => { saved = resolve; });
    });
    await pressText('Save PDF');
    await act(async () => jest.advanceTimersByTime(2000));
    await act(async () => reportStage('Creating PDF · page 1 of 5'));
    await act(async () => jest.advanceTimersByTime(999));
    expect(hasText('Creating PDF · page 1 of 5')).toBe(false);
    expect(hasText('PDF saved')).toBe(false);
    await act(async () => reportStage('Creating PDF · page 2 of 5'));
    await act(async () => jest.advanceTimersByTime(1));
    expect(hasText('Creating PDF · page 2 of 5')).toBe(true);
    await act(async () => reportStage('Writing file…'));
    expect(hasText('Writing file…')).toBe(true);
    expect(hasText('PDF saved')).toBe(false);
    await act(async () => saved('saved'));
    expect(hasText('Writing file…')).toBe(false);
    expect(hasText('PDF saved')).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

it('keeps JPEG progress until a library error and allows a fresh export', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Back to pages'));
  let writeFailed!: (error: Error) => void;
  jest.mocked(saveJpegs).mockImplementationOnce((_pages, _name, report) => {
    report?.('Saving JPEG 1 of 1');
    return new Promise((_resolve, reject) => { writeFailed = reject; });
  });
  jest.useFakeTimers();
  try {
    await pressText('Save JPEG');
    expect(hasText('Saving JPEG 1 of 1')).toBe(false);
    await act(async () => jest.advanceTimersByTime(1000));
    expect(hasText('Saving JPEG 1 of 1')).toBe(true);
    expect(hasText('JPEGs saved to Photos')).toBe(false);
    await act(async () => writeFailed(new Error('disk full')));
    expect(hasText('Saving JPEG 1 of 1')).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('Could not save', 'disk full');
    expect(label('Save JPEG').props.disabled).toBe(false);
    jest.mocked(saveJpegs).mockResolvedValueOnce('saved');
    await pressText('Save JPEG');
    expect(hasText('JPEGs saved to Photos')).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

it('disables Compare when an older page has no original', async () => {
  jest.mocked(heldPhoto).mockImplementation(p => p);
  await acceptFirstPage();
  await pressText('Finish scan');
  const compare = find(node => node.type === 'Pressable' && node.queryAll(
    child => child.type === 'Text' && child.children.includes('Compare')).length > 0);
  expect(compare.props.disabled).toBe(true);
});

it('shows the untouched photo on a tap of Compare or while holding the page without saving a filter', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  const images = () => root.container.queryAll(node => node.type === 'Image').map(node => node.props.source.uri);
  await pressText('Compare');
  expect(images()).toContain('original-p1.jpg');
  await pressText('Compare');
  expect(images()).not.toContain('original-p1.jpg');
  jest.useFakeTimers();
  try {
    const page = label('Page 1 of 1');
    const touch = { identifier: 0, locationX: 150, locationY: 300 };
    await act(async () => page.props.onTouchStart({ nativeEvent: { timestamp: Date.now(), touches: [touch] } }));
    await act(async () => jest.advanceTimersByTime(500));
    expect(images()).toContain('original-p1.jpg');
    await act(async () => page.props.onTouchEnd({ nativeEvent: { timestamp: Date.now(), touches: [] } }));
    expect(images()).not.toContain('original-p1.jpg');
  } finally {
    jest.useRealTimers();
  }
  expect(cleanPages).not.toHaveBeenCalled();
  expect(setDefaultFilter).not.toHaveBeenCalled();
});

it('keeps the pager at the current page while pinching and panning, then re-enables swiping at fit', async () => {
  jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg'] });
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Edit page 1'));
  const pager = () => find(node => node.type === 'FlatList' && node.props.pagingEnabled);
  await act(async () => pager().props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  const page = () => label('Page 1 of 2');
  const transform = () => page().queryAll(node => !!node.props.style?.transform)[0].props.style.transform;
  const touch = (identifier: number, locationX: number, locationY: number) => ({ identifier, locationX, locationY });
  const send = async (event: string, touches: ReturnType<typeof touch>[], changedTouches = touches) => {
    await act(async () => page().props[event]({ nativeEvent: { timestamp: Date.now(), touches, changedTouches } }));
  };
  expect(pager().props.scrollEnabled).not.toBe(false);
  await send('onTouchStart', [touch(0, 150, 300)]);
  const pinch = [touch(0, 150, 300), touch(1, 250, 300)];
  const claims = (touches: typeof pinch) => page().props.onStartShouldSetResponder?.({ nativeEvent: { touches } }) ?? false;
  expect(claims(pinch.slice(0, 1))).toBe(false);
  expect(claims(pinch)).toBe(true);
  expect(page().props.onResponderGrant?.()).toBe(true);
  await send('onTouchStart', pinch);
  expect(pager().props.scrollEnabled).toBe(false);
  await send('onTouchMove', [touch(0, 100, 300), touch(1, 300, 300)]);
  await send('onTouchEnd', [touch(0, 100, 300)], [touch(1, 300, 300)]);
  await send('onTouchMove', [touch(0, 135, 300)]);
  await send('onTouchEnd', [], [touch(0, 135, 300)]);
  expect(transform()).toEqual([{ translateX: 35 }, { translateY: 0 }, { scale: 2 }]);
  await act(async () => pager().props.onScroll({ nativeEvent: { contentOffset: { x: 400 } } }));
  expect(pager().props.scrollEnabled).toBe(false);
  for (let i = 0; i < 2; i++) {
    await send('onTouchStart', [touch(0, 200, 300)]);
    await send('onTouchEnd', [], [touch(0, 200, 300)]);
  }
  expect(pager().props.scrollEnabled).toBe(true);
  await pressText('Compare');
  await act(async () => pager().props.onScroll({ nativeEvent: { contentOffset: { x: 400 } } }));
  const second = label('Page 2 of 2');
  expect(second.queryAll(node => node.props.source?.uri === 'p2.jpg')).toHaveLength(1);
  expect(root.container.queryAll(node => node.props.source?.uri === 'original-p1.jpg')).toHaveLength(0);
});

it('shows a detail-sized strength preview in the same position as the original and the saved page', async () => {
  const image = { dispose: jest.fn() } as unknown as Parameters<Parameters<typeof strengthPreview>[2]>[0];
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  jest.mocked(cleanPages).mockResolvedValue(0);
  jest.mocked(strengthPreview).mockImplementation((_uri, _width, show) => ({
    preview: () => show(image), warm() {}, stop() {}, isStopped: () => false, async finish() {},
  }));
  await acceptFirstPage();
  await pressText('Finish scan');
  const pager = find(node => node.type === 'FlatList' && node.props.pagingEnabled);
  await act(async () => pager.props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  const page = () => label('Page 1 of 1');
  const touch = { identifier: 0, locationX: 160, locationY: 300 };
  // The second contact starts within the double-tap window, but ends outside it.
  for (const timestamp of [0, 464]) {
    await act(async () => page().props.onTouchStart({ nativeEvent: { timestamp, touches: [touch] } }));
    await act(async () => page().props.onTouchEnd({ nativeEvent: { timestamp: timestamp + 117, touches: [] } }));
  }
  const transform = () => page().queryAll(node => !!node.props.style?.transform)[0].props.style.transform;
  const inspected = transform();
  expect(inspected).toEqual([{ translateX: 40 }, { translateY: 0 }, { scale: 2 }]);
  await press(label('Clean'));
  expect(strengthPreview).toHaveBeenCalledWith('p1.jpg', 1024, expect.any(Function), 2048);
  expect(page().queryAll(node => node.type === 'SkiaImage')).toHaveLength(1);
  const preview = page().queryAll(node => node.type === 'SkiaImage')[0];
  expect(preview.props.width).toBeGreaterThan(400);
  expect(preview.props.height / preview.props.width).toBeCloseTo(1.5);
  await pressText('Compare');
  expect(page().queryAll(node => node.props.source?.uri === 'original-p1.jpg')).toHaveLength(1);
  expect(transform()).toEqual(inspected);
  await act(async () => {
    label('Clean-up strength').props.onSlidingStart();
    label('Clean-up strength').props.onValueChange(1.5);
  });
  expect(page().queryAll(node => node.type === 'SkiaImage')).toHaveLength(1);
  await act(async () => label('Clean-up strength').props.onSlidingComplete(1.5));
  expect(cleanPages).toHaveBeenCalledWith(['p1.jpg'], { kind: 'clean', strength: 1.5 }, expect.any(Function));
  expect(Alert.alert).not.toHaveBeenCalled();
  const saved = page().queryAll(node => node.props.source?.uri === 'p1.jpg?v=1')[0];
  expect(saved).toBeDefined();
  expect(page().queryAll(node => node.type === 'SkiaImage')).toHaveLength(1);
  await act(async () => saved.props.onLoad({ nativeEvent: { source: { width: 400, height: 600 } } }));
  expect(page().queryAll(node => node.type === 'SkiaImage')).toHaveLength(0);
  expect(transform()).toEqual(inspected);
});

it('shows delayed batch filter progress inside the editor and clears it after a partial failure', async () => {
  jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg'] });
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  let pageStarted!: (page: number, total: number) => void;
  let filtered!: (failed: number) => void;
  jest.mocked(cleanPages).mockImplementation((_pages, _filter, report) => {
    pageStarted = (page, total) => report?.(page, total);
    pageStarted(1, 2);
    return new Promise(resolve => { filtered = resolve; });
  });
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Edit page 1'));
  const editorHas = (status: string) => find(node => node.type === 'Modal' && node.props.visible)
    .queryAll(node => node.type === 'Text' && node.children.includes(status)).length > 0;
  jest.useFakeTimers();
  try {
    await pressText('Use on all 2 pages');
    expect(editorHas('Processing page 1 of 2')).toBe(false);
    await act(async () => jest.advanceTimersByTime(1000));
    expect(editorHas('Processing page 1 of 2')).toBe(true);
    await act(async () => pageStarted(2, 2));
    expect(editorHas('Processing page 2 of 2')).toBe(true);
    await act(async () => filtered(1));
    expect(editorHas('Processing page 2 of 2')).toBe(false);
    expect(editorHas('1 page changed')).toBe(true);
    expect(Alert.alert).toHaveBeenCalledWith('Could not change filter', 'One page could not be changed.');
    expect(setDefaultFilter).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('offers Retry when the camera never reports ready', async () => {
  jest.useFakeTimers();
  try {
    await openCamera();
    await act(async () => jest.advanceTimersByTime(5000));
    expect(label('Take photo').props.disabled).toBe(true);
    await pressText('Camera did not start — Retry camera');
    expect(hasText('Opening camera…')).toBe(true);
    expect(label('Take photo').props.disabled).toBe(true);
    await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
    expect(label('Take photo').props.disabled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

it('appends the next page after Android Back leaves review', async () => {
  await acceptFirstPage();
  await press(label('1 page taken. Review pages'));
  const chooser = find(node => node.type === 'FlatList' && node.props.data === draft.pages);
  const tile = chooser.props.renderItem({ item: draft.pages[0], index: 0 });
  await act(async () => tile.props.onPress());
  await act(async () => { mockBack(); });
  await press(label('Take photo'));
  await pressText('Next page');
  expect(acceptPage).toHaveBeenLastCalledWith(draft, 'camera', expect.anything(), undefined);
});

it('can discard an interrupted save and return to Scans', async () => {
  draft.finalizing = true;
  draft.pages = [{ shot: 'accepted-photo', output: 'crop', corners: [
    { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 },
  ] }];
  jest.mocked(readDraft).mockReturnValue(draft);
  await act(async () => root.render(<App />));
  const recovery = jest.mocked(Alert.alert).mock.lastCall![2]!;
  await act(async () => { recovery.find(button => button.text === 'Resume')?.onPress?.(); });
  await press(label('Close camera'));
  const confirmation = jest.mocked(Alert.alert).mock.lastCall![2]!;
  await act(async () => { confirmation.find(button => button.text === 'Discard')?.onPress?.(); });
  expect(discardDraft).toHaveBeenCalledTimes(1);
  expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Close camera')).toHaveLength(0);
});

it('closes an empty camera without a discard prompt', async () => {
  await openCamera();
  await press(label('Close camera'));
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Close camera')).toHaveLength(0);
});

it('selects only the unconfirmed pages after a partial JPEG export', async () => {
  jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg'] });
  await acceptFirstPage();
  await pressText('Finish scan');
  jest.mocked(saveJpegs).mockResolvedValueOnce({ remaining: ['p2.jpg'], checkGallery: [] });
  await pressText('Save JPEG');
  expect(label('Page 1').props.accessibilityState.checked).toBe(false);
  expect(label('Page 2').props.accessibilityState.checked).toBe(true);
  expect(Alert.alert).toHaveBeenCalledWith('Could not save', 'Saved 1 of 2 JPEGs. The remaining pages are selected for retry.');
});

it('shows the completed scan in history without waiting for another directory listing', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Back to pages'));
  await pressText('Scans');
  expect(hasText('No scans yet')).toBe(false);
  await press(label('Scan, 1 page'));
  expect(label('Edit page 1')).toBeDefined();
});

it('reports a slow single-page filter inside the editor', async () => {
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  let finish!: (failed: number) => void;
  jest.mocked(cleanPages).mockImplementation((_pages, _filter, report) => {
    report?.(1, 1);
    return new Promise(resolve => { finish = resolve; });
  });
  await acceptFirstPage();
  await pressText('Finish scan');
  jest.useFakeTimers();
  try {
    await press(label('Original'));
    await act(async () => jest.advanceTimersByTime(1000));
    expect(hasText('Processing page 1 of 1')).toBe(true);
    await act(async () => finish(0));
    expect(hasText('Processing page 1 of 1')).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

it('reports published JPEGs together without offering a retry when only album lookup failed', async () => {
  jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg'] });
  await acceptFirstPage();
  await pressText('Finish scan');
  jest.mocked(saveJpegs).mockResolvedValueOnce({ remaining: [], checkGallery: ['Scan p1.jpg', 'Scan p2.jpg'] });
  await pressText('Save JPEG');
  expect(Alert.alert).toHaveBeenCalledWith('JPEGs saved', 'Check Gallery for these files:\nScan p1.jpg\nScan p2.jpg');
  expect(label('Save JPEG').props.disabled).toBe(false);
});
