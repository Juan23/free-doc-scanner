import {
  mockDisposePhoto, mockBack, mockAppStateChange, mockTakePicture, mockImpact, mockNotification,
  root, draft, queue, scan, granted, denied, blocked,
  find, label, hasText, press, pressText, openCamera, layoutCamera, acceptFirstPage,
} from './App.testSupport';
import React, { act } from 'react';
import { Camera } from 'expo-camera';
import App from './App';
import { acceptPage, discardDraft, draftQueue, finishDraft, newDraft, readDraft, type Draft } from './draft';
import { deleteScan, listScans, scanExists } from './scans';
import { Alert, Animated, Linking } from 'react-native';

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

it('opens the camera without a system request when access is already granted', async () => {
  jest.mocked(Camera.getCameraPermissionsAsync).mockResolvedValue(granted);
  await openCamera();
  expect(label('Close camera')).toBeDefined();
  expect(Camera.requestCameraPermissionsAsync).not.toHaveBeenCalled();
});
