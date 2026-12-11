import React, { act } from 'react';
import { createRoot, type Root, type TestInstance } from 'test-renderer';
import App from './App';
import { acceptPage, discardDraft, draftQueue, finishDraft, newDraft, readDraft, type Draft } from './draft';
import { savePdf } from './save';
import { Alert } from 'react-native';

let mockBack: () => boolean;

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', Pressable: 'Pressable', Image: 'Image', FlatList: 'FlatList', Modal: 'Modal', ActivityIndicator: 'Spinner',
  StyleSheet: { create: (s: unknown) => s, absoluteFill: {} },
  useWindowDimensions: () => ({ width: 400, height: 800 }), PixelRatio: { get: () => 2 },
  Platform: { OS: 'ios' }, I18nManager: { isRTL: false },
  BackHandler: { addEventListener: (_name: string, handler: () => boolean) => { mockBack = handler; return { remove() {} }; } },
  AccessibilityInfo: { announceForAccessibility() {} }, Alert: { alert: jest.fn() }, Linking: {},
}));
jest.mock('@shopify/react-native-skia', () => ({ Canvas: 'Canvas', Circle: 'Circle', Image: 'SkiaImage', Path: 'Path' }));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('expo-file-system', () => ({ File: class { delete() {} } }));
jest.mock('expo-camera', () => {
  const { createElement, useImperativeHandle } = jest.requireActual<typeof React>('react');
  return {
    CameraView: ({ ref, ...props }: { ref: React.Ref<unknown> }) => {
      useImperativeHandle(ref, () => ({ takePictureAsync: async () => ({ uri: 'camera' }) }));
      return createElement('CameraView', props);
    },
    Camera: { requestCameraPermissionsAsync: async () => ({ granted: true }) },
  };
});
jest.mock('./clean', () => ({ cleanPages: jest.fn(), filterPreviews: async () => null, sharedFilter: () => null }));
jest.mock('./crop', () => ({ reviewPhoto: async () => ({ width: 100, height: 200, corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }], crop: jest.fn(), dispose() {} }), isConvex: () => true }));
jest.mock('./scans', () => ({ listScans: () => [], heldPhoto: (p: string) => p }));
jest.mock('./upright', () => ({}));
jest.mock('./liveImages', () => ({ disposeNextFrame() {} }));
jest.mock('./useStrengthPreview', () => ({ useStrengthPreview: () => ({ image: null, session: { hide() {}, swipe() {}, pageLoaded() {} } }) }));
jest.mock('./save', () => ({ clearScannerCache() {}, pagesToSave: (p: string[]) => p, savePdf: jest.fn() }));
jest.mock('./draft', () => ({ readDraft: jest.fn(() => null), discardDraft: jest.fn(), newDraft: jest.fn(), draftQueue: jest.fn(), acceptPage: jest.fn(), finishDraft: jest.fn() }));

let root: Root;
let draft: Draft;
let queue: ReturnType<typeof draftQueue>;
const scan = { id: '123', name: 'Scan', pages: ['p1.jpg'] };

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(readDraft).mockReturnValue(null);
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
});

function find(predicate: (node: TestInstance) => boolean) {
  const node = root.container.queryAll(predicate)[0];
  if (!node) throw new Error('Control not found');
  return node;
}

const label = (text: string) => find(node => node.props.accessibilityLabel === text);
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

it('returns to the camera after Next page and waits for the crop on Done', async () => {
  let release!: () => void;
  jest.mocked(queue.retry).mockReturnValue(new Promise<void>(resolve => { release = resolve; }));
  await acceptFirstPage();
  expect(label('Take photo').props.disabled).toBe(false);
  await pressText('Done');
  expect(finishDraft).not.toHaveBeenCalled();
  await act(async () => release());
  expect(finishDraft).toHaveBeenCalledTimes(1);
});

it('waits for iOS to dismiss the one-page editor before opening the PDF picker', async () => {
  await acceptFirstPage();
  await pressText('Done');
  const editor = find(node => node.type === 'Modal' && node.props.visible && node.props.onDismiss);
  await press(editor.queryAll(node => node.props.accessibilityLabel === 'Save PDF')[0]);
  expect(savePdf).not.toHaveBeenCalled();
  await act(async () => editor.props.onDismiss());
  expect(savePdf).toHaveBeenCalledTimes(1);
});

it('offers Retry when the camera never reports ready', async () => {
  jest.useFakeTimers();
  try {
    await openCamera();
    await act(async () => jest.advanceTimersByTime(5000));
    expect(label('Take photo').props.disabled).toBe(true);
    await pressText('Camera did not start — Retry camera');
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
