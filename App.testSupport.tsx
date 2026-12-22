import React, { act } from 'react';
import { Camera, type PermissionResponse, type PermissionStatus } from 'expo-camera';
import { createRoot, type Root, type TestInstance } from 'test-renderer';
import App from './App';
import { acceptPage, draftQueue, finishDraft, newDraft, readDraft, type Draft } from './draft';
import { heldPhoto, listScanBatches, listScans, scanExists } from './scans';
import { cleanPages, filterPreviews, sharedFilter, strengthPreview } from './clean';
import { Animated, Linking, type AppStateStatus } from 'react-native';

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
  ScrollView: ({ ref, ...props }: { ref: React.Ref<unknown> }) => {
    const { createElement, useImperativeHandle } = jest.requireActual<typeof React>('react');
    useImperativeHandle(ref, () => ({ scrollTo() {} }));
    return createElement('ScrollView', props);
  },
  Animated: {
    View: 'AnimatedView',
    createAnimatedComponent: (component: unknown) => component,
    timing: jest.fn(),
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
  cleanPages: jest.fn(), setDefaultFilter: jest.fn(), filterPreviews: jest.fn(),
  sharedFilter: jest.fn(), strengthPreview: jest.fn(),
}));
jest.mock('./scans', () => ({ deleteScan: jest.fn(), listScans: jest.fn(), listScanBatches: jest.fn(), scanExists: jest.fn(), readHistoryScan: jest.fn(), heldPhoto: jest.fn(), scanTitle: (item: { name: string }) => item.name, renameScan: jest.fn(), MAX_SCAN_NAME_LENGTH: 56, editScanPage: jest.fn() }));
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
  jest.mocked(Animated.timing).mockImplementation(() => ({ start: done => done?.({ finished: true }), stop() {}, reset() {} }));
  mockExportSound.mockResolvedValue(undefined);
  mockImpact.mockResolvedValue(undefined);
  mockNotification.mockResolvedValue(undefined);
  mockAndroidHaptics.mockResolvedValue(undefined);
  mockSelection.mockResolvedValue(undefined);
  jest.mocked(heldPhoto).mockImplementation(p => `original-${p}`);
  mockTakePicture.mockResolvedValue({ uri: 'camera' });
  jest.mocked(readDraft).mockReturnValue(null);
  jest.mocked(sharedFilter).mockReturnValue(null);
  jest.mocked(filterPreviews).mockResolvedValue(null);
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

export {
  mockDisposePhoto, mockBack, mockAppStateChange, mockTakePicture, mockExportSound,
  mockImpact, mockNotification, mockAndroidHaptics, mockSelection,
  root, draft, queue, scan, granted, denied, blocked,
  find, label, hasText, press, pressText, openCamera, layoutCamera, acceptFirstPage,
};
