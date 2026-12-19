import React, { act } from 'react';
import { Camera, type PermissionResponse, type PermissionStatus } from 'expo-camera';
import { createRoot, type Root, type TestInstance } from 'test-renderer';
import App from './App';
import { acceptPage, discardDraft, draftQueue, finishDraft, newDraft, readDraft, type Draft } from './draft';
import { deleteScan, editScanPage, heldPhoto, listScanBatches, listScans, readHistoryScan, renameScan, scanExists } from './scans';
import { saveJpegs, savePdf } from './save';
import { cleanPages, setDefaultFilter, sharedFilter, strengthPreview, type Filter } from './clean';
import { rotatePage } from './upright';
import { Alert, Animated, Linking, Platform, type AppStateStatus } from 'react-native';

const mockDisposePhoto = jest.fn();
let mockBack: () => boolean;
let mockAppStateChange: ((state: AppStateStatus) => void) | undefined;
const mockTakePicture = jest.fn<Promise<{ uri: string }>, []>();

jest.mock('react-native', () => ({
  View: ({ ref, ...props }: { ref: React.Ref<unknown> }) => {
    const { createElement, useImperativeHandle } = jest.requireActual<typeof React>('react');
    useImperativeHandle(ref, () => ({ measure: (callback: (...box: number[]) => void) => callback(0, 0, 400, 500, 20, 60) }));
    return createElement('View', props);
  },
  Text: 'Text', TextInput: 'TextInput', Pressable: 'Pressable', Image: 'Image', Modal: 'Modal', ActivityIndicator: 'Spinner',
  Animated: {
    View: 'AnimatedView',
    createAnimatedComponent: (component: unknown) => component,
    timing: jest.fn(() => ({ start() {}, stop() {} })),
  },
  useAnimatedValue: () => {
    const { useState } = jest.requireActual<typeof React>('react');
    return useState(() => ({ setValue() {}, interpolate() { return 0; } }))[0];
  },
  FlatList: (props: { ListHeaderComponent?: React.ReactNode; data: unknown[]; renderItem: (item: { item: unknown; index: number }) => React.ReactNode }) => {
    const { createElement, Fragment } = jest.requireActual<typeof React>('react');
    return createElement('FlatList', props, props.ListHeaderComponent, props.data.map((item, index) =>
      createElement(Fragment, { key: index }, props.renderItem({ item, index }))));
  },
  StyleSheet: { create: (s: unknown) => s, absoluteFill: {} },
  useWindowDimensions: () => ({ width: 400, height: 800 }), PixelRatio: { get: () => 2 },
  Platform: { OS: 'ios', Version: 35 }, I18nManager: { isRTL: false },
  BackHandler: { addEventListener: (_name: string, handler: () => boolean) => { mockBack = handler; return { remove() {} }; } },
  AppState: { addEventListener: (_name: string, handler: (state: AppStateStatus) => void) => {
    mockAppStateChange = handler;
    return { remove() { mockAppStateChange = undefined; } };
  } },
  AccessibilityInfo: { announceForAccessibility() {} }, Alert: { alert: jest.fn() }, Linking: { openSettings: jest.fn() },
}));
jest.mock('@shopify/react-native-skia', () => ({ Canvas: 'Canvas', Circle: 'Circle', Group: 'Group', Image: 'SkiaImage', Path: 'Path' }));
const mockExportSound = jest.fn<Promise<void>, []>();
jest.mock('expo', () => ({
  requireOptionalNativeModule: (name: string) => name === 'ExportSound' ? { play: () => mockExportSound() } : null,
}));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn<Promise<void>, [string]>(),
  ImpactFeedbackStyle: { Light: 'light', Rigid: 'rigid' },
  notificationAsync: jest.fn<Promise<void>, [string]>(),
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
  selectionAsync: jest.fn<Promise<void>, []>(),
  performAndroidHapticsAsync: jest.fn<Promise<void>, [string]>(),
  AndroidHaptics: {
    Clock_Tick: 'clock-tick', Segment_Tick: 'segment-tick', Context_Click: 'context-click',
    Virtual_Key: 'virtual-key', Confirm: 'confirm', Reject: 'reject', Long_Press: 'long-press',
  },
}), { virtual: true });
const { impactAsync: mockImpact, notificationAsync: mockNotification, performAndroidHapticsAsync: mockAndroidHaptics } =
  jest.requireMock<Record<string, jest.Mock<Promise<void>, [string]>>>('expo-haptics');
const { selectionAsync: mockSelection } = jest.requireMock<{ selectionAsync: jest.Mock<Promise<void>, []> }>('expo-haptics');
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('expo-file-system', () => ({ File: class { delete() {} } }));
jest.mock('expo-media-library', () => ({}));
jest.mock('expo-camera', () => {
  const { createElement, useImperativeHandle } = jest.requireActual<typeof React>('react');
  return {
    CameraView: ({ ref, ...props }: { ref: React.Ref<unknown> }) => {
      useImperativeHandle(ref, () => ({ takePictureAsync: mockTakePicture }));
      return createElement('CameraView', props);
    },
    Camera: { getCameraPermissionsAsync: jest.fn(), requestCameraPermissionsAsync: jest.fn() },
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
jest.mock('./scans', () => ({ deleteScan: jest.fn(), listScans: jest.fn(), listScanBatches: jest.fn(), scanExists: jest.fn(), readHistoryScan: jest.fn(), heldPhoto: jest.fn(), renameScan: jest.fn(), MAX_SCAN_NAME_LENGTH: 56, editScanPage: jest.fn() }));
jest.mock('./upright', () => ({ rotatePage: jest.fn() }));
jest.mock('./save', () => ({
  pagesToSave: jest.requireActual<typeof import('./save')>('./save').pagesToSave,
  clearScannerCache() {}, savePdf: jest.fn(), saveJpegs: jest.fn(),
}));
jest.mock('./draft', () => ({
  draftPagePosition: jest.requireActual<typeof import('./draft')>('./draft').draftPagePosition,
  pageFailure: jest.requireActual<typeof import('./draft')>('./draft').pageFailure,
  readDraft: jest.fn(() => null), discardDraft: jest.fn(), newDraft: jest.fn(), draftQueue: jest.fn(), acceptPage: jest.fn(), finishDraft: jest.fn(),
}));

let root: Root;
let draft: Draft;
let queue: ReturnType<typeof draftQueue>;
const scan = { id: '123', name: 'Scan', pages: ['p1.jpg'] };
const undetermined: PermissionResponse = { status: 'undetermined' as PermissionStatus, granted: false, canAskAgain: true, expires: 'never' };
const granted = { ...undetermined, status: 'granted' as PermissionStatus, granted: true };
const denied = { ...undetermined, status: 'denied' as PermissionStatus };
const blocked = { ...denied, canAskAgain: false };

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(undetermined);
  jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValue(granted);
  jest.mocked(Linking.openSettings).mockResolvedValue(undefined);
  jest.mocked(listScans).mockReturnValue([]);
  jest.mocked(scanExists).mockReturnValue(true);
  jest.mocked(listScanBatches).mockImplementation(function* () { return listScans(); });
  jest.mocked(Animated.timing).mockImplementation(() => ({ start() {}, stop() {}, reset() {} }));
  mockExportSound.mockResolvedValue(undefined);
  mockImpact.mockResolvedValue(undefined);
  mockNotification.mockResolvedValue(undefined);
  mockAndroidHaptics.mockResolvedValue(undefined);
  mockSelection.mockResolvedValue(undefined);
  jest.mocked(heldPhoto).mockImplementation(p => `original-${p}`);
  mockTakePicture.mockResolvedValue({ uri: 'camera' });
  jest.mocked(readDraft).mockReturnValue(null);
  jest.mocked(sharedFilter).mockReturnValue(null);
  jest.mocked(cleanPages).mockImplementation(async (pages, _filter, _progress, result) => {
    for (const uri of pages) result?.({ uri, status: 'changed', written: true });
    return 0;
  });
  jest.mocked(strengthPreview).mockReturnValue({ preview() {}, warm() {}, stop() {}, isStopped: () => false, async finish() {} });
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
  await layoutCamera();
}

async function layoutCamera() {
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

it('cancels an inline name edit and uses the saved name in detail, history and exports', async () => {
  jest.mocked(listScans).mockReturnValue([scan]);
  jest.mocked(renameScan).mockResolvedValue('Tax receipts');
  jest.mocked(savePdf).mockResolvedValue('saved');
  jest.mocked(saveJpegs).mockResolvedValue('saved');
  await act(async () => root.render(<App />));
  await pressText(scan.name);
  await press(label('More'));
  await pressText('Rename');
  expect(root.container.queryAll(node => node.type === 'Modal' && node.props.visible)).toHaveLength(0);
  await act(async () => label('Scan name').props.onChangeText('Discard me'));
  await pressText('Cancel');
  expect(renameScan).not.toHaveBeenCalled();
  expect(hasText(scan.name)).toBe(true);

  await press(label('More'));
  await pressText('Rename');
  await act(async () => label('Scan name').props.onChangeText('Tax receipts'));
  await pressText('Save');
  expect(renameScan).toHaveBeenCalledWith(scan, 'Tax receipts');
  expect(hasText('Tax receipts')).toBe(true);
  await pressText('Save PDF');
  await pressText('Save JPEG');
  expect(savePdf).toHaveBeenCalledWith(scan.pages, 'Tax receipts', expect.any(Function));
  expect(saveJpegs).toHaveBeenCalledWith(scan.pages, 'Tax receipts', expect.any(Function), scan.pages);
  await press(label('Back to Scans'));
  await pressText('Tax receipts');
  expect(hasText('Tax receipts')).toBe(true);
});

it('offers to retry an unreadable draft before Scan can replace it', async () => {
  await act(async () => root.render(<App />));
  jest.mocked(readDraft).mockImplementationOnce(() => { throw new Error('Could not read saved draft'); });
  await pressText('Scan');
  expect(Alert.alert).toHaveBeenLastCalledWith('Could not read saved draft', undefined, expect.arrayContaining([
    expect.objectContaining({ text: 'Retry' }),
    expect.objectContaining({ text: 'Discard', style: 'destructive' }),
  ]), { cancelable: true });
  expect(newDraft).not.toHaveBeenCalled();
  expect(discardDraft).not.toHaveBeenCalled();

  await acceptPage(draft, 'camera', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }]);
  jest.mocked(readDraft).mockReturnValue(draft);
  await act(async () => jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === 'Retry')?.onPress?.());
  expect(jest.mocked(Alert.alert).mock.lastCall?.[0]).toBe('Resume scan?');
  expect(newDraft).not.toHaveBeenCalled();
});

it('asks on Scan and waits for Retry before asking again after a refusal', async () => {
  jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValueOnce(denied);
  await act(async () => root.render(<App />));
  expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();

  await pressText('Scan');
  expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(hasText('Camera access needed')).toBe(true);

  jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(denied);
  await pressText('Retry');
  expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(2);
  expect(label('Close camera')).toBeDefined();
});

it('asks again on Scan when Android can prompt after a cached refusal', async () => {
  jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(blocked);
  await act(async () => root.render(<App />));
  await pressText('Scan');
  expect(label('Close camera')).toBeDefined();
});

it.each(['launch', 'Add pages'])('finds an older draft target directly from %s', async entry => {
  const newest = { ...scan, id: '124', name: 'Newest' };
  const saved = { ...draft, added: true, first: 2 };
  jest.mocked(listScans).mockReturnValue([newest]);
  if (entry === 'launch') jest.mocked(readDraft).mockReturnValue(saved);
  await act(async () => root.render(<App />));
  if (entry === 'Add pages') {
    await press(label('Newest, 1 page'));
    jest.mocked(readDraft).mockReturnValue(saved);
    await press(label('Add pages'));
  }

  expect(jest.mocked(Alert.alert).mock.lastCall?.[0]).toBe('Resume scan?');
  expect(scanExists).toHaveBeenCalledWith(scan.id);
  expect(listScans).toHaveBeenCalledTimes(1);
});

it.each(['Resume', 'Discard'])('offers a saved Add pages draft once at launch and can %s it', async action => {
  jest.mocked(listScans).mockReturnValue([scan]);
  await acceptPage(draft, 'camera', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }]);
  const saved = { ...draft, added: true, first: 2, finalizing: true };
  jest.mocked(readDraft).mockReturnValue(saved);
  await act(async () => root.render(<React.StrictMode><App /></React.StrictMode>));
  await act(async () => root.render(<React.StrictMode><App /></React.StrictMode>));
  expect(jest.mocked(Alert.alert).mock.calls.map(([title]) => title)).toEqual(['Resume scan?']);

  await act(async () => {
    jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === action)?.onPress?.();
  });
  if (action === 'Resume') {
    await pressText('Finish scan');
    expect(finishDraft).toHaveBeenCalledWith(saved, expect.any(Function));
  } else {
    expect(discardDraft).toHaveBeenCalledTimes(1);
    expect(deleteScan).not.toHaveBeenCalled();
    expect(label('Scan, 1 page')).toBeDefined();
  }
  expect(jest.mocked(Alert.alert).mock.calls.map(([title]) => title)).toEqual(['Resume scan?']);
});

it.each([false, true])('finishes an accepted draft with camera access denied (Add pages: %s)', async added => {
  jest.mocked(listScans).mockReturnValue(added ? [scan] : []);
  jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(blocked);
  jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValue(blocked);
  await acceptPage(draft, 'camera', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }]);
  const saved: Draft = { ...draft, added, first: added ? 2 : 1, filter: { kind: 'gray', strength: 0.5 } };
  jest.mocked(readDraft).mockReturnValue(saved);
  const result = { ...scan, pages: added ? ['p1.jpg', 'p2.jpg'] : ['p1.jpg'] };
  jest.mocked(finishDraft).mockResolvedValue(result);

  let finishCrop!: () => void;
  jest.mocked(queue.retry).mockReturnValue(new Promise<void>(resolve => { finishCrop = resolve; }));
  await act(async () => root.render(<React.StrictMode><App /></React.StrictMode>));
  const [title, , buttons] = jest.mocked(Alert.alert).mock.lastCall!;
  expect(title).toBe('Resume scan?');
  expect(buttons!.length).toBeLessThanOrEqual(3);
  const finish = buttons!.find(button => button.text === 'Finish scan');
  expect(finish).toBeDefined();
  await act(async () => finish?.onPress?.());
  await layoutCamera();
  expect(root.container.queryAll(node => node.type === 'CameraView')).toHaveLength(0);
  expect(Camera.getCameraPermissionsAsync).not.toHaveBeenCalled();
  expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  expect(saved.finalizing).toBeUndefined();
  expect(finishDraft).not.toHaveBeenCalled();
  await act(async () => finishCrop());
  expect(finishDraft).toHaveBeenCalledTimes(1);
  expect(finishDraft).toHaveBeenCalledWith(expect.objectContaining({
    scanId: scan.id, added, first: added ? 2 : 1, filter: { kind: 'gray', strength: 0.5 }, pages: saved.pages,
  }), expect.any(Function));
  expect(label(`Edit page ${result.pages.length}`)).toBeDefined();
});

it('can resume to retake a failed crop after finishing without camera access', async () => {
  await acceptPage(draft, 'camera', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }]);
  jest.mocked(readDraft).mockReturnValue(draft);
  queue.failed = () => [1];
  await act(async () => root.render(<App />));
  await act(async () => jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === 'Finish scan')?.onPress?.());

  expect(jest.mocked(Alert.alert).mock.lastCall?.[1]).toContain('Could not prepare page 1');
  expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  await act(async () => jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === 'Resume')?.onPress?.());
  expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(label('1 page taken. Review pages').props.disabled).toBe(false);
  expect(discardDraft).not.toHaveBeenCalled();
});

it('offers Finish scan again after canceling a refused camera request', async () => {
  await acceptPage(draft, 'camera', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }]);
  jest.mocked(readDraft).mockReturnValue(draft);
  jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValue(denied);
  await act(async () => root.render(<App />));
  const choose = (text: string) => act(async () => {
    const button = jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(action => action.text === text);
    expect(button).toBeDefined();
    button?.onPress?.();
  });

  await choose('Resume');
  expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(hasText('Camera access needed')).toBe(true);
  await pressText('Cancel');
  expect(discardDraft).not.toHaveBeenCalled();
  expect(finishDraft).not.toHaveBeenCalled();
  expect(draft.finalizing).toBeUndefined();

  await pressText('Scan');
  expect(jest.mocked(Alert.alert).mock.lastCall?.[0]).toBe('Resume scan?');
  await choose('Finish scan');
  expect(finishDraft).toHaveBeenCalledWith(draft, expect.any(Function));
  expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(newDraft).not.toHaveBeenCalled();
});

it('resumes the existing draft after choosing Ask every time in Settings from Add pages', async () => {
  jest.mocked(listScans).mockReturnValue([scan]);
  jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(blocked);
  jest.mocked(Camera.requestCameraPermissionsAsync).mockResolvedValueOnce(blocked);
  await act(async () => root.render(<App />));
  await press(label('Scan, 1 page'));
  jest.mocked(readDraft).mockReturnValue({ ...draft, added: true, first: 2, pages: [{
    shot: 'accepted-photo', output: 'crop', corners: [
      { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 },
    ],
  }] });
  await press(label('Add pages'));
  const resume = jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === 'Resume');
  expect(resume).toBeDefined();
  await act(async () => { resume?.onPress?.(); });
  await pressText('Open Settings');
  expect(Linking.openSettings).toHaveBeenCalledTimes(1);

  await act(async () => mockAppStateChange?.('background'));
  await act(async () => mockAppStateChange?.('active'));

  expect(Camera.requestCameraPermissionsAsync).toHaveBeenCalledTimes(2);
  expect(label('Close camera')).toBeDefined();
  await layoutCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  await press(label('Take photo'));
  expect(hasText('Page 3')).toBe(true);
});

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
  expect(mockTakePicture).toHaveBeenCalledWith(expect.objectContaining({ shutterSound: false }));
  await act(async () => prepared());
  expect(label('Take photo').props.disabled).toBe(false);
  expect(label('Take photo').props.style).toEqual(readyStyle);
});

it('waits for camera readiness and gives one immediate response to quick taps', async () => {
  let deliverPicture!: (picture: { uri: string }) => void;
  mockTakePicture.mockReturnValueOnce(new Promise(resolve => { deliverPicture = resolve; }));
  await openCamera();
  expect(hasText('Opening camera…')).toBe(true);
  await press(label('Take photo'));
  expect(mockTakePicture).not.toHaveBeenCalled();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  const shutter = label('Take photo');
  await act(async () => { shutter.props.onPress(); shutter.props.onPress(); });
  expect(mockTakePicture).toHaveBeenCalledTimes(1);
  expect(hasText('Hold still')).toBe(true);
  expect(mockImpact).not.toHaveBeenCalledWith('rigid');
  expect(label('Take photo').props.disabled).toBe(true);
  await act(async () => deliverPicture({ uri: 'camera' }));
  expect(mockImpact.mock.calls.filter(([style]) => style === 'rigid')).toHaveLength(1);
  await pressText('Retake');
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
  expect(mockImpact.mock.calls).toEqual([['light'], ['rigid'], ['light']]);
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
  const thumbnailMotion = expect.objectContaining({ duration: 220, useNativeDriver: true });
  expect(Animated.timing).not.toHaveBeenCalledWith(expect.anything(), thumbnailMotion);
  const thumb = label('1 page taken. Review pages').queryAll(node => node.type === 'Image')[0];
  await act(async () => thumb.props.onLoad());
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), thumbnailMotion);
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
    expect(mockNotification).not.toHaveBeenCalled();
    await act(async () => published(scan));
    expect(mockNotification.mock.calls).toEqual([['success']]);
    expect(hasText('Saving page 1 of 1')).toBe(false);
    expect(hasText('Save PDF')).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

it('names the one page that could not be prepared on Finish scan', async () => {
  await acceptFirstPage();
  queue.failed = () => [1];
  await pressText('Finish scan');
  expect(Alert.alert).toHaveBeenCalledWith('Could not save pages', 'Could not prepare page 1. Tap Finish scan to retry.');
});

it('reports the failed stage when finishing from corner review', async () => {
  jest.mocked(acceptPage).mockRejectedValueOnce(new Error('Could not write draft'));
  jest.mocked(finishDraft).mockRejectedValueOnce(new Error('Could not write scan'));
  await openCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  await press(label('Take photo'));

  await pressText('Finish scan');
  expect(Alert.alert).toHaveBeenLastCalledWith('Could not keep page', 'Could not write draft');
  expect(finishDraft).not.toHaveBeenCalled();

  await pressText('Finish scan');
  expect(Alert.alert).toHaveBeenLastCalledWith('Could not save pages', 'Could not write scan');
});

it('keeps the first export when another save is tapped during iOS editor dismissal', async () => {
  jest.mocked(savePdf).mockResolvedValueOnce('cancelled');
  await openCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  await press(label('Take photo'));
  await pressText('Finish scan');
  const editor = find(node => node.type === 'Modal' && node.props.visible && node.props.onDismiss);
  const pdf = editor.queryAll(node => node.props.accessibilityLabel === 'Save PDF')[0];
  const jpeg = editor.queryAll(node => node.props.accessibilityLabel === 'Save JPEG')[0];
  await act(async () => { pdf.props.onPress(); jpeg.props.onPress(); });
  expect(label('Save JPEG').props.disabled).toBe(true);
  expect(savePdf).not.toHaveBeenCalled();
  expect(saveJpegs).not.toHaveBeenCalled();
  await act(async () => editor.props.onDismiss());
  expect(savePdf).toHaveBeenCalledTimes(1);
  expect(savePdf).toHaveBeenCalledWith(['p1.jpg'], 'Scan', expect.any(Function));
  expect(saveJpegs).not.toHaveBeenCalled();
  expect(label('Save JPEG').props.disabled).toBe(false);
});

it('saves JPEG directly from the one-page editor and keeps the edit when photo access is denied', async () => {
  jest.mocked(saveJpegs).mockResolvedValueOnce('denied');
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Grayscale'));

  const editor = find(node => node.type === 'Modal' && node.props.visible && node.props.onDismiss);
  await press(editor.queryAll(node => node.props.accessibilityLabel === 'Save JPEG')[0]);
  expect(saveJpegs).not.toHaveBeenCalled();
  await act(async () => editor.props.onDismiss());

  expect(saveJpegs).toHaveBeenCalledWith(['p1.jpg'], 'Scan', expect.any(Function), ['p1.jpg']);
  expect(Alert.alert).toHaveBeenCalledWith('Photo access needed', expect.any(String), expect.any(Array));
  expect(label('Edit page 1').queryAll(node => node.type === 'Image')[0].props.source.uri).toBe('p1.jpg?v=1');
});

it('closes the Android selection sheet before the PDF picker and keeps picked pages in order after cancellation', async () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg', 'p3.jpg'] });
    await acceptFirstPage();
    await pressText('Finish scan');
    await pressText('Select');
    await press(label('Page 3'));
    await press(label('Page 1'));
    await press(label('Save or filter'));
    const sheet = find(node => node.type === 'Modal' && node.props.visible && node.props.transparent);
    let sheetVisibleAtPicker = true;
    jest.mocked(savePdf).mockImplementationOnce(async () => {
      sheetVisibleAtPicker = sheet.props.visible;
      return 'cancelled';
    });
    await pressText('Save as PDF');

    expect(sheetVisibleAtPicker).toBe(false);
    expect(savePdf).toHaveBeenCalledWith(['p1.jpg', 'p3.jpg'], 'Scan', expect.any(Function));
    expect(label('Page 1').props.accessibilityState.checked).toBe(true);
    expect(label('Page 2').props.accessibilityState.checked).toBe(false);
    expect(label('Page 3').props.accessibilityState.checked).toBe(true);
  } finally {
    platform.restore();
  }
});

it('delays PDF progress, shows the current stage during the write and clears it on completion', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Back to pages'));
  mockNotification.mockClear();
  jest.mocked(savePdf).mockResolvedValueOnce('cancelled');
  await pressText('Save PDF');
  expect(mockNotification).not.toHaveBeenCalled();
  jest.useFakeTimers();
  try {
    jest.mocked(savePdf).mockImplementationOnce(async (_pages, _name, report) => {
      report?.('Creating PDF…');
      return 'saved';
    });
    await pressText('Save PDF');
    await act(async () => jest.advanceTimersByTime(1000));
    expect(hasText('Creating PDF…')).toBe(false);
    expect(mockNotification.mock.calls).toEqual([['success']]);
    mockNotification.mockClear();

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
    expect(mockNotification).not.toHaveBeenCalled();
    await act(async () => saved('saved'));
    expect(hasText('Writing file…')).toBe(false);
    expect(hasText('PDF saved')).toBe(true);
    expect(mockNotification.mock.calls).toEqual([['success']]);
  } finally {
    jest.useRealTimers();
  }
});

it('keeps JPEG progress until a library error and allows a fresh export', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Back to pages'));
  mockNotification.mockClear();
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
    expect(hasText('Saved 1 JPEG to Photos')).toBe(false);
    await act(async () => writeFailed(new Error('disk full')));
    expect(hasText('Saving JPEG 1 of 1')).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('Could not save', 'disk full');
    expect(mockNotification.mock.calls).toEqual([['error']]);
    expect(label('Save JPEG').props.disabled).toBe(false);
    jest.mocked(saveJpegs).mockResolvedValueOnce('saved');
    await pressText('Save JPEG');
    expect(hasText('Saved 1 JPEG to Photos')).toBe(true);
    expect(mockNotification.mock.calls).toEqual([['error'], ['success']]);
  } finally {
    jest.useRealTimers();
  }
});

it('disables Before when an older page has no original', async () => {
  jest.mocked(heldPhoto).mockImplementation(p => p);
  await acceptFirstPage();
  await pressText('Finish scan');
  const compare = find(node => node.type === 'Pressable' && node.queryAll(
    child => child.type === 'Text' && child.children.includes('Before')).length > 0);
  expect(compare.props.disabled).toBe(true);
});

it('shows the untouched photo on a tap of Before or while holding the page without saving a filter', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  const images = () => root.container.queryAll(node => node.type === 'Image').map(node => node.props.source.uri);
  await pressText('Before');
  await pressText('Before');
  expect(images()).toContain('original-p1.jpg');
  await pressText('After');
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
  await pressText('Before');
  await act(async () => pager().props.onScroll({ nativeEvent: { contentOffset: { x: 400 } } }));
  const second = label('Page 2 of 2');
  expect(second.queryAll(node => node.props.source?.uri === 'original-p2.jpg')).toHaveLength(0);
  expect(second.queryAll(node => node.props.source?.uri === 'p2.jpg')).toHaveLength(1);
  expect(root.container.queryAll(node => node.props.source?.uri === 'original-p1.jpg')).toHaveLength(0);
});

it('keeps the batch strength slider scoped to the selected pages', async () => {
  jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg', 'p3.jpg'] });
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  await acceptFirstPage();
  await pressText('Finish scan');
  await pressText('Select');
  await press(label('Page 1'));
  await press(label('Page 3'));
  await press(label('Save or filter'));
  await pressText('Filter these pages');
  const slider = label('Clean-up strength');
  await act(async () => {
    slider.props.onSlidingStart();
    slider.props.onSlidingComplete(1.5);
  });
  expect(cleanPages).toHaveBeenCalledWith(['p1.jpg', 'p3.jpg'], { kind: 'clean', strength: 1.5 }, expect.any(Function), expect.any(Function));
});

it('shows the recorded filter for the current page or picks and refreshes it after an edit', async () => {
  jest.mocked(listScans).mockReturnValue([{ ...scan, pages: ['p1.jpg', 'p2.jpg'] }]);
  const clean: Filter = { kind: 'clean', strength: 1 };
  const gray: Filter = { kind: 'gray', strength: 1 };
  const records = new Map([['p1.jpg', clean], ['p2.jpg', gray]]);
  jest.mocked(sharedFilter).mockImplementation(pages => {
    const first = records.get(pages[0]);
    return first && pages.every(page => records.get(page) === first) ? first : null;
  });
  jest.mocked(cleanPages).mockImplementationOnce(async (pages, filter, _progress, result) => {
    records.set(pages[0], filter!);
    result?.({ uri: pages[0], status: 'changed', written: true });
    return 0;
  });
  await act(async () => root.render(<App />));
  await press(label('Scan, 2 pages'));
  await press(label('Edit page 1'));
  const activeModal = () => find(node => node.type === 'Modal' && node.props.visible);
  const checked = (filter: string) => activeModal().queryAll(node => node.props.accessibilityLabel === filter)[0].props.accessibilityState.checked;
  expect(checked('Clean')).toBe(true);

  jest.mocked(sharedFilter).mockClear();
  await pressText('Before');
  expect(sharedFilter).not.toHaveBeenCalled();
  const pager = find(node => node.type === 'FlatList' && node.props.pagingEnabled);
  await act(async () => pager.props.onScroll({ nativeEvent: { contentOffset: { x: 400 } } }));
  expect(checked('Grayscale')).toBe(true);
  await press(activeModal().queryAll(node => node.props.accessibilityLabel === 'Original')[0]);
  expect(checked('Original')).toBe(true);
  await press(label('Back to pages'));

  await pressText('Select');
  await pressText('All');
  await press(label('Save or filter'));
  await pressText('Filter these pages');
  expect(['Original', 'Clean', 'Grayscale'].map(checked)).toEqual([false, false, false]);
  await act(async () => activeModal().props.onRequestClose());
  await press(label('Page 1'));
  await press(label('Save or filter'));
  await pressText('Filter these pages');
  expect(checked('Original')).toBe(true);
});

it('keeps the filter sheet open through final preview and saving, then allows PDF export', async () => {
  jest.mocked(listScans).mockReturnValue([{ ...scan, pages: ['p1.jpg', 'p2.jpg'] }]);
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  let finishPreview!: () => void;
  let finishSave!: () => void;
  jest.mocked(strengthPreview).mockReturnValue({
    preview() {}, warm() {}, stop() {}, isStopped: () => false,
    finish: () => new Promise(resolve => { finishPreview = resolve; }),
  });
  jest.mocked(cleanPages).mockImplementation((pages, _filter, _progress, result) => new Promise(resolve => {
    finishSave = () => {
      for (const uri of pages) result?.({ uri, status: 'changed', written: true });
      resolve(0);
    };
  }));
  await act(async () => root.render(<App />));
  await press(label('Scan, 2 pages'));
  await pressText('Select');
  await pressText('All');
  await press(label('Save or filter'));
  await pressText('Filter these pages');
  const sheet = find(node => node.type === 'Modal' && node.props.visible && node.props.transparent);
  const close = (text: string) => sheet.queryAll(node => node.props.accessibilityLabel === text)[0];
  const slider = label('Clean-up strength');
  await act(async () => {
    slider.props.onSlidingStart();
    slider.props.onValueChange(1.5);
    slider.props.onSlidingComplete(1.5);
    sheet.props.onRequestClose();
  });
  expect(sheet.props.visible).toBe(true);
  expect(cleanPages).not.toHaveBeenCalled();
  await press(close('Done'));
  expect(sheet.props.visible).toBe(true);
  await act(async () => finishPreview());
  await press(close('Close'));
  expect(sheet.props.visible).toBe(true);
  await act(async () => finishSave());
  await press(close('Done'));
  expect(sheet.props.visible).toBe(false);

  jest.mocked(savePdf).mockResolvedValueOnce('saved');
  await press(label('Save or filter'));
  await pressText('Save as PDF');
  expect(sheet.props.visible).toBe(false);
  expect(savePdf).not.toHaveBeenCalled();
  await act(async () => sheet.props.onDismiss());
  expect(savePdf).toHaveBeenCalledWith(['p1.jpg', 'p2.jpg'], 'Scan', expect.any(Function));
  expect(hasText('PDF saved')).toBe(true);
});

it('returns to Pages with Done when reopening a captured page', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  await pressText('Pages');
  await press(label('Edit page 1'));
  const editor = find(node => node.type === 'Modal' && node.props.visible && node.props.onDismiss);
  await press(editor.queryAll(node => node.props.accessibilityLabel === 'Done')[0]);
  expect(root.container.queryAll(node => node.type === 'Modal' && node.props.visible)).toHaveLength(0);
  expect(savePdf).not.toHaveBeenCalled();
  expect(saveJpegs).not.toHaveBeenCalled();
});

it('opens Strength at the current Grayscale value and disables it for Original', async () => {
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'gray', strength: 1.5 });
  jest.mocked(cleanPages).mockImplementationOnce(async (pages, filter, _progress, result) => {
    jest.mocked(sharedFilter).mockReturnValue(filter ?? null);
    result?.({ uri: pages[0], status: 'changed', written: true });
    return 0;
  });
  await acceptFirstPage();
  await pressText('Finish scan');

  await pressText('Strength');
  expect(label('Clean-up strength').props.value).toBe(1.5);
  await press(label('Original'));
  const strength = find(node => node.type === 'Pressable' && node.queryAll(
    child => child.type === 'Text' && child.children.includes('Strength')).length > 0);
  expect(strength.props.disabled).toBe(true);
});

it('gives filter selection feedback through Android system haptics on older phones', async () => {
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  const version = jest.replaceProperty(Platform, 'Version', 29);
  try {
    jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
    await acceptFirstPage();
    await pressText('Finish scan');
    mockAndroidHaptics.mockClear();
    await press(label('Grayscale'));
    expect(mockAndroidHaptics.mock.calls).toEqual([['clock-tick']]);
    expect(mockSelection).not.toHaveBeenCalled();
  } finally {
    version.restore();
    os.restore();
  }
});

it('allows another Rotate tap while the newly loaded page is still turning', async () => {
  jest.mocked(rotatePage).mockResolvedValue(undefined);
  await acceptFirstPage();
  await pressText('Finish scan');
  const pager = find(node => node.type === 'FlatList' && node.props.pagingEnabled);
  await act(async () => pager.props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  await pressText('Rotate');
  const saved = label('Page 1 of 1').queryAll(node => node.props.source?.uri === 'p1.jpg?v=1')[0];
  await act(async () => saved.props.onLoad({ nativeEvent: { source: { width: 600, height: 400 } } }));
  expect(Animated.timing).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ duration: 200 }));
  await pressText('Rotate');
  expect(rotatePage).toHaveBeenCalledTimes(2);
});

it('shares the rotation session between taps and clears it after filtering or closing for export', async () => {
  jest.mocked(rotatePage).mockResolvedValue(undefined);
  jest.mocked(saveJpegs).mockResolvedValue('saved');
  await acceptFirstPage();
  await pressText('Finish scan');
  await pressText('Rotate');
  await pressText('Rotate');

  const session = jest.mocked(rotatePage).mock.calls[0][2];
  expect(session).toBeDefined();
  expect(rotatePage).toHaveBeenLastCalledWith('p1.jpg', 1, session);

  await press(label('Grayscale'));
  expect(cleanPages).toHaveBeenCalledWith(['p1.jpg'], { kind: 'gray', strength: 1 }, expect.any(Function), expect.any(Function));
  await pressText('Rotate');
  const afterFilter = jest.mocked(rotatePage).mock.lastCall![2];
  expect(afterFilter).not.toBe(session);

  const editor = find(node => node.type === 'Modal' && node.props.visible);
  const dismiss = editor.props.onDismiss;
  await press(editor.queryAll(node => node.props.accessibilityLabel === 'Save JPEG')[0]);
  await act(async () => dismiss());
  expect(saveJpegs).toHaveBeenCalledWith(['p1.jpg'], scan.name, expect.any(Function), scan.pages);
  expect(label('Edit page 1').queryAll(node => node.props.source?.uri === 'p1.jpg?v=4')).toHaveLength(1);

  await press(label('Edit page 1'));
  await pressText('Rotate');
  expect(jest.mocked(rotatePage).mock.lastCall![2]).not.toBe(afterFilter);
});

it('gives one selection cue as the thumb enters the Normal detent and lifts there', async () => {
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1.5 });
  jest.mocked(strengthPreview).mockReturnValue({
    preview() {}, warm() {}, stop() {}, isStopped: () => false, async finish() {},
  });
  await acceptFirstPage();
  await pressText('Finish scan');
  await pressText('Strength');
  const slider = label('Clean-up strength');
  await act(async () => {
    slider.props.onSlidingStart();
    slider.props.onValueChange(1.4);
    expect(mockSelection).not.toHaveBeenCalled();
    slider.props.onValueChange(1.08);
    slider.props.onValueChange(1.04);
    slider.props.onSlidingComplete(1.03);
  });
  expect(mockSelection).toHaveBeenCalledTimes(1);
  expect(cleanPages).toHaveBeenCalledWith(['p1.jpg'], { kind: 'clean', strength: 1 }, expect.any(Function), expect.any(Function));
});

it('shows a detail-sized strength preview in the same position as the original and the saved page', async () => {
  const image = { dispose: jest.fn() } as unknown as Parameters<Parameters<typeof strengthPreview>[2]>[0];
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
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
  const secondPressStartsAt = 464;
  const pressDurationMs = 117;
  for (const timestamp of [0, secondPressStartsAt]) {
    await act(async () => page().props.onTouchStart({ nativeEvent: { timestamp, touches: [touch] } }));
    await act(async () => page().props.onTouchEnd({ nativeEvent: { timestamp: timestamp + pressDurationMs, touches: [] } }));
  }
  const transform = () => page().queryAll(node => !!node.props.style?.transform)[0].props.style.transform;
  const inspected = transform();
  await pressText('Strength');
  expect(inspected).toEqual([{ translateX: 40 }, { translateY: 0 }, { scale: 2 }]);
  await act(async () => {
    label('Clean-up strength').props.onSlidingStart();
    label('Clean-up strength').props.onValueChange(1.25);
  });
  expect(page().queryAll(node => node.type === 'SkiaImage')).toHaveLength(1);
  expect(strengthPreview).toHaveBeenCalledWith('p1.jpg', 1024, expect.any(Function), 2048);
  const preview = page().queryAll(node => node.type === 'SkiaImage')[0];
  expect(preview.props.width).toBeGreaterThan(400);
  expect(preview.props.height / preview.props.width).toBeCloseTo(1.5);
  await pressText('Before');
  expect(page().queryAll(node => node.props.source?.uri === 'original-p1.jpg')).toHaveLength(1);
  expect(transform()).toEqual(inspected);
  await act(async () => {
    label('Clean-up strength').props.onValueChange(1.5);
  });
  expect(page().queryAll(node => node.type === 'SkiaImage')).toHaveLength(1);
  const editor = find(node => node.type === 'Modal' && node.props.visible);
  const save = editor.queryAll(node => node.props.accessibilityLabel === 'Save PDF')[0];
  await act(async () => {
    label('Clean-up strength').props.onSlidingComplete(1.5);
    editor.props.onRequestClose();
    save.props.onPress();
  });
  expect(editor.props.visible).toBe(true);
  expect(cleanPages).toHaveBeenCalledWith(['p1.jpg'], { kind: 'clean', strength: 1.5 }, expect.any(Function), expect.any(Function));
  expect(Alert.alert).not.toHaveBeenCalled();
  const saved = page().queryAll(node => node.props.source?.uri === 'p1.jpg?v=1')[0];
  expect(saved).toBeDefined();
  expect(page().queryAll(node => node.type === 'SkiaImage')).toHaveLength(1);
  await act(async () => saved.props.onLoad({ nativeEvent: { source: { width: 400, height: 600 } } }));
  expect(page().queryAll(node => node.type === 'SkiaImage')).toHaveLength(0);
  expect(transform()).toEqual(inspected);
});

it('keeps the editor open during batch filtering and restores dismissal after a partial failure', async () => {
  jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg'] });
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  let pageStarted!: (page: number, total: number) => void;
  let filtered!: (failed: number) => void;
  jest.mocked(cleanPages).mockImplementation((_pages, _filter, report, result) => {
    pageStarted = (page, total) => report?.(page, total);
    pageStarted(1, 2);
    return new Promise(resolve => {
      filtered = (failed) => {
        result?.({ uri: 'p1.jpg', status: 'changed', written: true });
        result?.({ uri: 'p2.jpg', status: 'failed', written: false });
        resolve(failed);
      };
    });
  });
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Edit page 1'));
  const editor = find(node => node.type === 'Modal' && node.props.visible);
  const editorHas = (status: string) => editor
    .queryAll(node => node.type === 'Text' && node.children.includes(status)).length > 0;
  const platform = jest.replaceProperty(Platform, 'OS', 'android');
  jest.useFakeTimers();
  try {
    await pressText('Apply to all 2');
    expect(editorHas('Processing page 1 of 2')).toBe(false);
    await act(async () => editor.props.onRequestClose());
    expect(editor.props.visible).toBe(true);
    await press(label('Back to pages'));
    expect(editor.props.visible).toBe(true);
    await press(editor.queryAll(node => node.props.accessibilityLabel === 'Done')[0]);
    expect(editor.props.visible).toBe(true);
    await act(async () => jest.advanceTimersByTime(1000));
    expect(editorHas('Processing page 1 of 2')).toBe(true);
    await act(async () => pageStarted(2, 2));
    expect(editorHas('Processing page 2 of 2')).toBe(true);
    await act(async () => filtered(1));
    expect(editorHas('Processing page 2 of 2')).toBe(false);
    expect(editorHas('1 page changed')).toBe(true);
    expect(Alert.alert).toHaveBeenCalledWith('Could not change filter', 'Could not filter page 2.');
    expect(setDefaultFilter).not.toHaveBeenCalled();
    await act(async () => editor.props.onRequestClose());
    expect(editor.props.visible).toBe(false);
  } finally {
    platform.restore();
    jest.useRealTimers();
  }
});

it('reports one changed page and leaves the skipped image alone when applying to all', async () => {
  jest.mocked(listScans).mockReturnValue([{ ...scan, pages: ['p1.jpg', 'p2.jpg'] }]);
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  jest.mocked(cleanPages).mockImplementationOnce(async (_pages, _filter, _progress, result) => {
    result?.({ uri: 'p1.jpg', status: 'unchanged', written: false });
    result?.({ uri: 'p2.jpg', status: 'changed', written: true });
    return 0;
  });
  await act(async () => root.render(<App />));
  await press(label('Scan, 2 pages'));
  await press(label('Edit page 1'));
  await pressText('Apply to all 2');

  expect(hasText('1 page changed')).toBe(true);
  await press(label('Back to pages'));
  expect(label('Edit page 1').queryAll(node => node.type === 'Image')[0].props.source.uri).toBe('p1.jpg');
  expect(label('Edit page 2').queryAll(node => node.type === 'Image')[0].props.source.uri).toBe('p2.jpg?v=1');
});

it('reports failed picks by scan position and reloads an image whose filter record failed', async () => {
  jest.mocked(listScans).mockReturnValue([{ ...scan, pages: ['p1.jpg', 'p3.jpg', 'p2.jpg', 'p4.jpg'] }]);
  jest.mocked(cleanPages).mockImplementationOnce(async (_pages, _filter, _progress, result) => {
    result?.({ uri: 'p3.jpg', status: 'failed', written: true });
    result?.({ uri: 'p4.jpg', status: 'failed', written: false });
    return 2;
  });
  await act(async () => root.render(<App />));
  await press(label('Scan, 4 pages'));
  await pressText('Select');
  await press(label('Page 4'));
  await press(label('Page 2'));
  await press(label('Save or filter'));
  await pressText('Filter these pages');
  await press(label('Grayscale'));

  expect(Alert.alert).toHaveBeenCalledWith('Could not change filter', 'Could not filter pages 2, 4.');
  const sheet = find(node => node.type === 'Modal' && node.props.visible && node.props.transparent);
  expect(sheet.queryAll(node => node.type === 'Text' && String(node.children[0]).endsWith(' changed'))).toHaveLength(0);
  await act(async () => sheet.props.onRequestClose());
  expect(label('Page 2').queryAll(node => node.type === 'Image')[0].props.source.uri).toBe('p3.jpg?v=1');
  expect(label('Page 4').queryAll(node => node.type === 'Image')[0].props.source.uri).toBe('p4.jpg');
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

it('identifies the page a retake will replace before the shutter is pressed', async () => {
  await acceptFirstPage();
  await press(label('1 page taken. Review pages'));
  const chooser = find(node => node.type === 'FlatList' && node.props.data === draft.pages);
  await act(async () => chooser.props.renderItem({ item: draft.pages[0], index: 0 }).props.onPress());
  await pressText('Retake');
  expect(hasText('Retake page 1')).toBe(true);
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

it.each([
  ['cold launch', true, false, false],
  ['another scan', true, true, false],
  ['a deleted target', true, true, true],
  ['a new capture', false, true, false],
])('routes camera discard after resuming from %s', async (_case, added, fromOtherScan, deleted) => {
  const other = { id: '456', name: 'Other scan', pages: ['other-p1.jpg'] };
  const refreshed = { ...scan, pages: ['p1.jpg', 'p2.jpg'] };
  await acceptPage(draft, 'camera', [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }]);
  const saved = { ...draft, added, first: added ? 2 : 1, finalizing: true };
  jest.mocked(listScans).mockReturnValue([scan, other]);
  if (!fromOtherScan) jest.mocked(readDraft).mockReturnValue(saved);
  await act(async () => root.render(<App />));
  if (fromOtherScan) {
    await press(label('Other scan, 1 page'));
    jest.mocked(readDraft).mockReturnValue(saved);
    await press(label('Add pages'));
  }
  expect(jest.mocked(Alert.alert).mock.lastCall?.[0]).toBe('Resume scan?');
  await act(async () => jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === 'Resume')?.onPress?.());
  await press(label('Close camera'));
  jest.mocked(listScans).mockReturnValue(deleted ? [other] : [refreshed, other]);
  await act(async () => jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === 'Discard')?.onPress?.());

  expect(discardDraft).toHaveBeenCalledTimes(1);
  if (added && !deleted) {
    expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Edit page 2')).toHaveLength(1);
    expect(label('Add pages')).toBeDefined();
  } else {
    expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Other scan, 1 page')).toHaveLength(1);
    expect(hasText('Scans')).toBe(true);
  }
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

it('opens a loaded history card while older scans are still waiting', async () => {
  const newest = { ...scan, id: '124', name: 'Newest' };
  jest.mocked(listScans).mockReturnValue([newest, scan]);
  const readOlder = jest.fn(() => [scan]);
  jest.mocked(listScanBatches).mockImplementation(function* () {
    yield [];
    yield [newest];
    return readOlder();
  });
  jest.useFakeTimers();
  try {
    await act(async () => root.render(<App />));
    expect(label('Scan').props.disabled).toBe(true);
    expect(hasText('Stored on this phone')).toBe(false);

    await act(async () => { jest.advanceTimersToNextTimer(); });
    expect(label('Newest, 1 page').props.disabled).toBe(false);
    expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Scan, 1 page')).toHaveLength(0);
    await press(label('Newest, 1 page'));
    expect(label('Edit page 1')).toBeDefined();
    await act(async () => { jest.advanceTimersToNextTimer(); });
    expect(readOlder).not.toHaveBeenCalled();
    await pressText('Scans');
    expect(label('Scan, 1 page').props.disabled).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

it('warns once about unfinished rotations while continuing to load history', async () => {
  jest.mocked(listScanBatches).mockImplementation(function* (onPendingRotation) {
    onPendingRotation?.();
    yield [];
    onPendingRotation?.();
    return [scan];
  });
  jest.useFakeTimers();
  try {
    await act(async () => root.render(<App />));
    await act(async () => { jest.advanceTimersToNextTimer(); });
    expect(label('Scan, 1 page').props.disabled).toBe(false);
    const warning = 'Some pages are hidden because rotation didn’t finish. Restart the app to try again.';
    expect(root.container.queryAll(node => node.type === 'Text' && node.children.includes(warning))).toHaveLength(1);
    expect(Alert.alert).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('shows the completed scan in history without waiting for another directory listing', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Back to pages'));
  await pressText('Scans');
  await press(label('Scan, 1 page'));
  expect(label('Edit page 1')).toBeDefined();
});

it('moves a saved page and asks before deleting the page at its new position', async () => {
  const original = { ...scan, pages: ['p1.jpg', 'p2.jpg', 'p3.jpg'] };
  jest.mocked(listScans).mockReturnValue([original]);
  jest.mocked(editScanPage)
    .mockReturnValueOnce({ ...scan, pages: ['p2.jpg', 'p1.jpg', 'p3.jpg'] })
    .mockReturnValueOnce({ ...scan, pages: ['p2.jpg', 'p3.jpg'] });
  await act(async () => root.render(<App />));
  await press(label('Scan, 3 pages'));
  await press(label('More'));
  expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Manage pages')).toHaveLength(1);
  await press(label('Manage pages'));
  await press(label('Move page 2 earlier'));
  expect(editScanPage).toHaveBeenCalledWith(scan.id, 'p2.jpg', 'earlier');
  await press(label('Delete page 2'));
  expect(editScanPage).toHaveBeenCalledTimes(1);
  expect(Alert.alert).toHaveBeenLastCalledWith('Delete page 2?', expect.any(String), expect.any(Array));
  await act(async () => { jest.mocked(Alert.alert).mock.lastCall![2]!.find(button => button.text === 'Delete')?.onPress?.(); });
  expect(editScanPage).toHaveBeenLastCalledWith(scan.id, 'p1.jpg', 'delete');
  await pressText('Done');
  expect(label('Edit page 1').queryAll(node => node.props.source?.uri === 'p2.jpg')).toHaveLength(1);
  expect(label('Edit page 2').queryAll(node => node.props.source?.uri === 'p3.jpg')).toHaveLength(1);
  await pressText('Scans');
  await press(label('Scan, 2 pages'));
  expect(label('Edit page 1').queryAll(node => node.props.source?.uri === 'p2.jpg')).toHaveLength(1);
});

it('uses the restored order for detail and exports when reopening the app', async () => {
  const restored = { ...scan, pages: ['p3.jpg', 'p1.jpg'] };
  jest.mocked(listScans).mockReturnValue([restored]);
  jest.mocked(savePdf).mockResolvedValue('cancelled');
  jest.mocked(saveJpegs).mockResolvedValue('saved');
  await act(async () => root.render(<App />));
  expect(label('Scan, 2 pages').queryAll(node => node.props.source?.uri === 'p3.jpg')).toHaveLength(1);
  await press(label('Scan, 2 pages'));
  expect(label('Edit page 1').queryAll(node => node.props.source?.uri === 'p3.jpg')).toHaveLength(1);
  await press(label('Save PDF'));
  expect(savePdf).toHaveBeenCalledWith(restored.pages, scan.name, expect.any(Function));
  await press(label('Save JPEG'));
  expect(saveJpegs).toHaveBeenCalledWith(restored.pages, scan.name, expect.any(Function), restored.pages);
});

it.each([false, true])('updates only the deleted scan while older history loads (partial failure: %s)', async partial => {
  const newest = { ...scan, id: '124', name: 'Newest', pages: ['new-p1.jpg', 'new-p2.jpg'] };
  const survivor = { ...newest, pages: ['new-p2.jpg'] };
  jest.mocked(listScans).mockReturnValueOnce([newest, scan]).mockReturnValue(partial ? [survivor, scan] : [scan]);
  jest.mocked(listScanBatches).mockImplementation(function* () {
    yield [newest];
    return [scan];
  });
  if (partial) {
    jest.mocked(deleteScan).mockImplementation(() => { throw new Error('delete failed'); });
    jest.mocked(readHistoryScan).mockReturnValue(survivor);
  }

  await act(async () => root.render(<App />));
  await press(label('Newest, 2 pages'));
  await press(label('More'));
  await press(label('Delete scan'));
  await act(async () => { jest.mocked(Alert.alert).mock.lastCall?.[2]?.find(button => button.text === 'Delete')?.onPress?.(); });

  expect(listScans).not.toHaveBeenCalled();
  expect(label('Scan, 1 page')).toBeDefined();
  expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Newest, 2 pages')).toHaveLength(0);
  if (partial) {
    expect(readHistoryScan).toHaveBeenCalledTimes(1);
    expect(readHistoryScan).toHaveBeenCalledWith(newest.id);
    expect(Alert.alert).toHaveBeenLastCalledWith('Could not delete', 'delete failed');
    await press(label('Newest, 1 page'));
    expect(label('Edit page 1').queryAll(node => node.props.source?.uri === 'new-p2.jpg')).toHaveLength(1);
  } else {
    expect(readHistoryScan).not.toHaveBeenCalled();
    expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Newest, 1 page')).toHaveLength(0);
  }
});

it('asks to delete the scan when its last page is deleted', async () => {
  jest.mocked(listScans).mockReturnValueOnce([scan]).mockReturnValue([]);
  await act(async () => root.render(<App />));
  await press(label('Scan, 1 page'));
  await press(label('More'));
  await press(label('Manage pages'));
  await press(label('Delete page 1'));
  expect(deleteScan).not.toHaveBeenCalled();
  const [title, message, buttons] = jest.mocked(Alert.alert).mock.lastCall!;
  expect(title).toBe('Delete the last page?');
  expect(message).toContain('This also deletes the scan.');
  await act(async () => { buttons?.find(button => button.text === 'Delete')?.onPress?.(); });
  expect(deleteScan).toHaveBeenCalledWith(scan);
  expect(editScanPage).not.toHaveBeenCalled();
  expect(hasText('Scans')).toBe(true);
});

it('offers draft recovery before changing the order of a partially published scan', async () => {
  const partial = { ...scan, pages: ['p1.jpg', 'p2.jpg'] };
  jest.mocked(listScans).mockReturnValue([partial]);
  await act(async () => root.render(<App />));
  await press(label('Scan, 2 pages'));
  await press(label('More'));
  await press(label('Manage pages'));
  jest.mocked(readDraft).mockReturnValue({ ...draft, finalizing: true, added: true, first: 2 });
  await press(label('Move page 2 earlier'));
  expect(editScanPage).not.toHaveBeenCalled();
  expect(jest.mocked(Alert.alert).mock.lastCall?.[0]).toBe('Resume scan?');
});

it('changes one page to Grayscale without changing the default for the next scan', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');

  await press(label('Grayscale'));

  expect(cleanPages).toHaveBeenCalledWith(['p1.jpg'], { kind: 'gray', strength: 1 }, expect.any(Function), expect.any(Function));
  expect(setDefaultFilter).not.toHaveBeenCalled();
});

it('saves the current filter and strength for new scans on explicit request', async () => {
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'gray', strength: 1 });
  jest.mocked(cleanPages).mockImplementationOnce(async (pages, filter, _progress, result) => {
    jest.mocked(sharedFilter).mockReturnValue(filter ?? null);
    result?.({ uri: pages[0], status: 'changed', written: true });
    return 0;
  });
  await acceptFirstPage();
  await pressText('Finish scan');
  await pressText('Strength');
  await act(async () => {
    const slider = label('Clean-up strength');
    slider.props.onSlidingStart();
    slider.props.onValueChange(1.5);
    slider.props.onSlidingComplete(1.5);
  });
  expect(setDefaultFilter).not.toHaveBeenCalled();

  await press(label('Page options'));
  expect(setDefaultFilter).not.toHaveBeenCalled();
  await pressText('Use for new scans');

  expect(setDefaultFilter).toHaveBeenCalledWith({ kind: 'gray', strength: 1.5 });
  expect(cleanPages).toHaveBeenCalledTimes(1);
  expect(hasText('Default saved for new scans')).toBe(true);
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
    expect(mockSelection).toHaveBeenCalledTimes(1);
    await act(async () => jest.advanceTimersByTime(1000));
    expect(hasText('Processing page 1 of 1')).toBe(true);
    await act(async () => finish(0));
    expect(hasText('Processing page 1 of 1')).toBe(false);
  } finally {
    jest.useRealTimers();
  }
});

it('confirms how many selected JPEGs reached Gallery on Android', async () => {
  const os = jest.replaceProperty(Platform, 'OS', 'android');
  try {
    jest.mocked(listScans).mockReturnValue([{ ...scan, pages: ['p1.jpg', 'p2.jpg', 'p3.jpg'] }]);
    jest.mocked(saveJpegs).mockResolvedValue('saved');
    await act(async () => root.render(<App />));
    await press(label('Scan, 3 pages'));
    await pressText('Select');
    await press(label('Page 1'));
    await press(label('Page 3'));
    await press(label('Save or filter'));
    expect(hasText('2 images to Gallery')).toBe(true);
    await pressText('Save as JPEG');
    expect(hasText('Saved 2 JPEGs to Gallery')).toBe(true);
  } finally {
    os.restore();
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

it('uses session sound for the shutter and once per confirmed export', async () => {
  await openCamera();
  await act(async () => find(node => node.type === 'CameraView').props.onCameraReady());
  await press(label('Take photo'));
  expect(mockTakePicture).toHaveBeenLastCalledWith(expect.objectContaining({ shutterSound: false }));
  await pressText('Retake');
  await press(label('Sound off'));
  await press(label('Take photo'));
  expect(mockTakePicture).toHaveBeenLastCalledWith(expect.objectContaining({ shutterSound: true }));
  await pressText('Finish scan');
  await press(label('Back to pages'));
  jest.mocked(savePdf).mockResolvedValueOnce('cancelled').mockResolvedValueOnce('saved');
  await pressText('Save PDF');
  jest.mocked(saveJpegs).mockResolvedValueOnce({ remaining: scan.pages, checkGallery: [] });
  await pressText('Save JPEG');
  expect(mockExportSound).not.toHaveBeenCalled();
  await press(label('Cancel selecting'));

  await pressText('Save PDF');
  expect(mockExportSound).toHaveBeenCalledTimes(1);
  jest.mocked(saveJpegs).mockResolvedValueOnce('saved');
  await pressText('Save JPEG');
  expect(mockExportSound).toHaveBeenCalledTimes(2);

  jest.mocked(saveJpegs).mockResolvedValueOnce({ remaining: [], checkGallery: ['Scan p1.jpg'] });
  await pressText('Save JPEG');
  expect(mockExportSound).toHaveBeenCalledTimes(3);

  await press(label('Back to Scans'));
  await press(label('Scan, 1 page'));
  jest.mocked(savePdf).mockResolvedValueOnce('saved');
  await pressText('Save PDF');
  expect(hasText('PDF saved')).toBe(true);
  expect(mockExportSound).toHaveBeenCalledTimes(3);
});

it('keeps grid export available after a late tap from a dismissed editor', async () => {
  jest.mocked(saveJpegs).mockResolvedValueOnce('saved');
  await acceptFirstPage();
  await pressText('Finish scan');
  const editor = find(node => node.type === 'Modal' && node.props.visible && node.props.onDismiss);
  const lateTap = editor.queryAll(node => node.props.accessibilityLabel === 'Save PDF')[0].props.onPress;
  await pressText('Pages');
  await act(async () => editor.props.onDismiss());
  await act(async () => { lateTap(); });
  await press(label('Save JPEG'));
  expect(saveJpegs).toHaveBeenCalledTimes(1);
  expect(savePdf).not.toHaveBeenCalled();
});

it('warms the strength preview only for the page where a swipe settles', async () => {
  jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg', 'p3.jpg'] });
  jest.mocked(sharedFilter).mockReturnValue({ kind: 'clean', strength: 1 });
  await acceptFirstPage();
  await pressText('Finish scan');
  jest.useFakeTimers();
  try {
    await press(label('Edit page 1'));
    const pager = () => find(node => node.type === 'FlatList' && node.props.pagingEnabled);
    await act(async () => pager().props.onScrollBeginDrag());
    for (const x of [400, 800]) {
      await act(async () => pager().props.onScroll({ nativeEvent: { contentOffset: { x } } }));
      await act(async () => jest.advanceTimersByTime(40));
    }
    await act(async () => jest.advanceTimersByTime(100));
    expect(jest.mocked(strengthPreview).mock.calls.map(([uri]) => uri)).toEqual(['p3.jpg']);
  } finally {
    jest.useRealTimers();
  }
});

it('opens the camera without a system request when access is already granted', async () => {
  jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(granted);
  await openCamera();
  expect(label('Close camera')).toBeDefined();
  expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();
});
