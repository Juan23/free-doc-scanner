import { mockAndroidHaptics, mockSelection, root, scan, find, label, hasText, press, pressText, acceptFirstPage } from './App.testSupport';
import { act } from 'react';
import App from './App';
import { finishDraft } from './draft';
import { heldPhoto, listScans } from './scans';
import { saveJpegs, savePdf } from './save';
import { cleanPages, filterPreviews, setDefaultFilter, sharedFilter, strengthPreview, type Filter } from './clean';
import { rotatePage } from './upright';
import { Alert, Animated, Platform } from 'react-native';

// Longer than the zoom animation.
const zoomSettles = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });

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
  await zoomSettles();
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

it('keeps both pages and the filter pictures drawn while a swipe changes the current page', async () => {
  const picture = { dispose() {} } as unknown as NonNullable<Awaited<ReturnType<typeof filterPreviews>>>['clean'];
  jest.mocked(filterPreviews)
    .mockResolvedValueOnce({ original: picture, clean: picture, gray: picture })
    .mockReturnValue(new Promise(() => {}));
  jest.mocked(finishDraft).mockResolvedValue({ ...scan, pages: ['p1.jpg', 'p2.jpg'] });
  await acceptFirstPage();
  await pressText('Finish scan');
  await press(label('Edit page 1'));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 150)); });
  const pager = find(node => node.type === 'FlatList' && node.props.pagingEnabled);
  const images = () => pager.queryAll(node => node.type === 'Image');
  const pictures = () => label('Clean').queryAll(node => node.type === 'SkiaImage');
  const before = images();
  expect(before.map(image => image.props.source.uri)).toEqual(['p1.jpg', 'p2.jpg']);
  expect(pictures()).toHaveLength(1);
  await act(async () => pager.props.onScroll({ nativeEvent: { contentOffset: { x: 400 } } }));
  expect(hasText('2')).toBe(true);
  images().forEach((image, index) => expect(image).toBe(before[index]));
  expect(pictures()).toHaveLength(1);
});

it('lets a flicked page glide on, and holds it where a resting finger lifts', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  const pager = find(node => node.type === 'FlatList' && node.props.pagingEnabled);
  await act(async () => pager.props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  const page = () => label('Page 1 of 1');
  const send = (event: string, timestamp: number, xs: number[]) => act(async () => {
    page().props[event]({ nativeEvent: { timestamp, touches: xs.map((locationX, identifier) => ({ identifier, locationX, locationY: 300 })) } });
  });
  const left = () => page().queryAll(node => !!node.props.style?.transform)[0].props.style.transform[0].translateX;
  await send('onTouchStart', 0, [100, 300]);
  await send('onTouchMove', 20, [0, 400]);
  await send('onTouchEnd', 40, []);
  const pan = async (liftAt: number) => {
    await send('onTouchStart', 1000, [200]);
    await send('onTouchMove', 1016, [215]);
    await send('onTouchMove', 1032, [230]);
    await send('onTouchEnd', liftAt, []);
    const lifted = left();
    await zoomSettles();
    return left() - lifted;
  };
  expect(await pan(1500)).toBe(0);
  expect(await pan(1040)).toBeGreaterThan(20);
});

it('finishes zooming out when a swipe starts before the animation ends', async () => {
  await acceptFirstPage();
  await pressText('Finish scan');
  const pager = find(node => node.type === 'FlatList' && node.props.pagingEnabled);
  await act(async () => pager.props.onLayout({ nativeEvent: { layout: { height: 600 } } }));
  const page = () => label('Page 1 of 1');
  const touch = (event: string, timestamp: number, touches: object[]) => act(async () => { page().props[event]({ nativeEvent: { timestamp, touches } }); });
  const finger = { identifier: 0, locationX: 200, locationY: 300 };
  const doubleTap = async (from: number) => {
    for (const at of [from, from + 100]) {
      await touch('onTouchStart', at, [finger]);
      await touch('onTouchEnd', at + 40, []);
    }
  };
  const scale = () => page().queryAll(node => !!node.props.style?.transform)[0].props.style.transform[2].scale;
  await doubleTap(0);
  await zoomSettles();
  expect(scale()).toBe(2);
  await doubleTap(1000);
  await touch('onTouchStart', 1200, [finger]);
  expect(scale()).toBe(1);
});
