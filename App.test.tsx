import React, { act } from 'react';
import App from './App';
import { acceptPage, draftQueue, finishDraft, newDraft, readDraft } from './draft';
import { savePdf } from './save';
import { Alert } from 'react-native';

jest.mock('react-native', () => ({
  View: 'View', Text: 'Text', Pressable: 'Pressable', Image: 'Image', FlatList: 'FlatList', Modal: 'Modal', ActivityIndicator: 'Spinner',
  StyleSheet: { create: (s: unknown) => s, absoluteFill: {} },
  useWindowDimensions: () => ({ width: 400, height: 800 }), PixelRatio: { get: () => 2 },
  Platform: { OS: 'ios' }, I18nManager: { isRTL: false },
  BackHandler: { addEventListener: () => ({ remove() {} }) },
  AccessibilityInfo: { announceForAccessibility() {} }, Alert: { alert: jest.fn() }, Linking: {},
}));
jest.mock('@shopify/react-native-skia', () => ({ Canvas: 'Canvas', Circle: 'Circle', Image: 'SkiaImage', Path: 'Path' }));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('@react-native-community/slider', () => 'Slider');
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'SafeAreaProvider', useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('expo-file-system', () => ({ File: class { delete() {} } }));
jest.mock('expo-camera', () => ({ CameraView: 'CameraView', Camera: { requestCameraPermissionsAsync: async () => ({ granted: true }) } }));
jest.mock('./clean', () => ({ cleanPages: jest.fn(), filterPreviews: async () => null, sharedFilter: () => null }));
jest.mock('./crop', () => ({ reviewPhoto: async () => ({ width: 100, height: 200, corners: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }], dispose() {} }), isConvex: () => true }));
jest.mock('./scans', () => ({ listScans: () => [], heldPhoto: (p: string) => p }));
jest.mock('./upright', () => ({}));
jest.mock('./liveImages', () => ({ disposeNextFrame() {} }));
jest.mock('./useStrengthPreview', () => ({ useStrengthPreview: () => ({ image: null, session: { hide() {}, swipe() {}, pageLoaded() {} } }) }));
jest.mock('./save', () => ({ clearScannerCache() {}, pagesToSave: (p: string[]) => p, savePdf: jest.fn() }));
jest.mock('./draft', () => ({ readDraft: jest.fn(() => null), newDraft: jest.fn(), draftQueue: jest.fn(), acceptPage: jest.fn(), finishDraft: jest.fn() }));

// An in-memory host for the installed React reconciler. Runs App's real hooks and event handlers;
// native camera/files/picker are mocked because this cloud has no mobile runtime.
type Node = { type: string; props: any; children: Node[] };
// The installed native renderer dependency has no bundled TypeScript declarations.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Reconciler = require('react-reconciler');
let priority = 0;
const append = (parent: Node, child: Node) => { parent.children.push(child); };
const renderer = Reconciler({
  supportsMutation: true, isPrimaryRenderer: false,
  getRootHostContext: () => ({}), getChildHostContext: () => ({}),
  createInstance: (type: string, props: any) => ({ type, props, children: [] }),
  createTextInstance: (text: string) => ({ type: '#text', props: { text }, children: [] }),
  appendInitialChild: append, appendChild: append, appendChildToContainer: append,
  removeChild: (parent: Node, child: Node) => { parent.children = parent.children.filter(n => n !== child); },
  removeChildFromContainer: (parent: Node, child: Node) => { parent.children = parent.children.filter(n => n !== child); },
  insertBefore: append, insertInContainerBefore: append,
  finalizeInitialChildren: () => false, shouldSetTextContent: () => false,
  prepareForCommit: () => null, resetAfterCommit() {},
  commitUpdate: (node: Node, _type: string, _old: any, props: any) => { node.props = props; },
  commitTextUpdate: (node: Node, _old: string, text: string) => { node.props.text = text; },
  clearContainer: (node: Node) => { node.children = []; },
  getPublicInstance: (node: Node) => node.type === 'CameraView' ? { takePictureAsync: async () => ({ uri: 'camera' }) } : node,
  scheduleTimeout: setTimeout, cancelTimeout: clearTimeout, noTimeout: -1,
  getCurrentUpdatePriority: () => priority, setCurrentUpdatePriority: (p: number) => { priority = p; }, resolveUpdatePriority: () => priority || 32,
  maySuspendCommit: () => false, preloadInstance: () => true, startSuspendingCommit() {}, waitForCommitToBeReady: () => null,
  NotPendingTransition: null, HostTransitionContext: React.createContext(null),
  requestPostPaintCallback() {}, shouldAttemptEagerTransition: () => false, trackSchedulerEvent() {}, resolveEventType: () => null, resolveEventTimeStamp: () => -1,
  detachDeletedInstance() {},
});
beforeEach(() => { jest.clearAllMocks(); jest.mocked(readDraft).mockReturnValue(null); });
const tick = () => new Promise(r => setTimeout(r, 15));
const nodes = (n: Node): Node[] => [n, ...n.children.flatMap(nodes)];

it('uses Scan → shutter → Next page without waiting for crop, then waits on Done and hands PDF off after iOS dismissal', async () => {
  const draft = { revision: 1, scanId: '123', first: 1, added: false, pages: [], filter: { kind: 'clean', strength: 1 } } as any;
  jest.mocked(newDraft).mockResolvedValue(draft);
  let release!: () => void;
  const pending = new Promise<void>(r => { release = r; });
  const queue = { start: jest.fn().mockResolvedValue(undefined), retry: jest.fn(() => pending), pending: () => 0, failed: () => [] };
  jest.mocked(draftQueue).mockReturnValue(queue);
  jest.mocked(acceptPage).mockImplementation(async (_draft, _uri, _corners, replace) => { if (replace === undefined) draft.pages.push({ shot: 'durable-shot', corners: _corners }); });
  jest.mocked(finishDraft).mockResolvedValue({ id: '123', name: 'Scan', pages: ['p1.jpg'] });
  const container: Node = { type: 'root', props: {}, children: [] };
  const root = renderer.createContainer(container, 1, null, false, null, '', (e: Error) => { throw e; }, (e: Error) => { throw e; }, () => {}, null);
  const find = (predicate: (n: Node) => boolean) => {
    const node = nodes(container).find(predicate);
    if (!node) throw new Error('Control not found');
    return node;
  };
  const pressText = async (text: string) => {
    const button = find(n => n.type === 'Pressable' && nodes(n).some(c => c.type === '#text' && c.props.text === text));
    await act(async () => { button.props.onPress(); await tick(); });
  };
  await act(async () => { renderer.updateContainer(<App />, root, null, null); });
  await pressText('Scan');
  await act(async () => { find(n => n.type === 'View' && !!n.props.onLayout).props.onLayout({ nativeEvent: { layout: { width: 400, height: 600 } } }); });
  await act(async () => { find(n => n.type === 'CameraView').props.onCameraReady(); });
  await act(async () => { find(n => n.props.accessibilityLabel === 'Take photo').props.onPress(); await tick(); });
  await pressText('Next page');
  expect(acceptPage).toHaveBeenCalled();
  await act(async () => { find(n => n.type === 'CameraView').props.onMountError({ message: 'Camera unavailable' }); });
  expect(find(n => n.props.accessibilityLabel === 'Take photo').props.disabled).toBe(true);
  const retryCamera = find(n => n.type === 'Pressable' && nodes(n).some(c => c.type === '#text' && c.props.text.includes('Retry camera')));
  await act(async () => { retryCamera.props.onPress(); });
  expect(draft.pages).toHaveLength(1);
  await act(async () => { find(n => n.type === 'CameraView').props.onCameraReady(); });
  expect(nodes(container).some(n => n.props.accessibilityLabel === 'Take photo' && !n.props.disabled)).toBe(true);
  await act(async () => { find(n => n.props.accessibilityLabel === '1 page taken. Review pages').props.onPress(); });
  const chooser = find(n => n.type === 'FlatList' && n.props.data === draft.pages);
  const acceptedTile = chooser.props.renderItem({ item: draft.pages[0], index: 0 });
  await act(async () => { acceptedTile.props.onPress(); await tick(); });
  await pressText('Next page');
  expect(acceptPage).toHaveBeenLastCalledWith(draft, 'durable-shot', expect.anything(), 0);
  await pressText('Done');
  expect(finishDraft).not.toHaveBeenCalled();
  await act(async () => { release(); await tick(); });
  const editor = find(n => n.type === 'Modal' && n.props.visible);
  const saveButton = nodes(editor).find(n => n.props.accessibilityLabel === 'Save PDF')!;
  await act(async () => { saveButton.props.onPress(); });
  expect(savePdf).not.toHaveBeenCalled();
  await act(async () => { find(n => n.type === 'Modal' && !!n.props.onDismiss).props.onDismiss(); await tick(); });
  expect(savePdf).toHaveBeenCalledTimes(1);
  await act(async () => { renderer.updateContainer(null, root, null, null); });
});


it('locks an interrupted finalization on launch and refuses to discard or leave its partial scan', async () => {
  const draft = { revision: 2, scanId: '123', first: 2, added: true, finalizing: true, pages: [{ shot: 'kept-shot' }], filter: { kind: 'clean', strength: 1 } } as any;
  jest.mocked(readDraft).mockReturnValue(draft);
  jest.mocked(draftQueue).mockReturnValue({ start: jest.fn().mockResolvedValue(undefined), retry: jest.fn().mockResolvedValue(undefined), pending: () => 0, failed: () => [] });
  const container: Node = { type: 'root', props: {}, children: [] };
  const fail = (e: Error) => { throw e; };
  const root = renderer.createContainer(container, 1, null, false, null, '', fail, fail, () => {}, null);
  await act(async () => { renderer.updateContainer(<App />, root, null, null); });
  expect(Alert.alert).not.toHaveBeenCalled(); // No unsafe Resume/Discard choice.
  expect(nodes(container).some(n => n.props.accessibilityLabel === 'Take photo' && n.props.disabled)).toBe(true);
  const close = nodes(container).find(n => n.props.accessibilityLabel === 'Close camera')!;
  await act(async () => { close.props.onPress(); });
  expect(Alert.alert).toHaveBeenCalledWith('Finish saving this scan', expect.any(String));
  expect(nodes(container).some(n => n.props.accessibilityLabel === 'Close camera')).toBe(true);
  expect(nodes(container).some(n => n.props.accessibilityLabel === 'Delete scan')).toBe(false);
  await act(async () => { renderer.updateContainer(null, root, null, null); });
});
