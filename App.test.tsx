import { root, draft, scan, label, hasText, press, pressText, acceptFirstPage } from './App.testSupport';
import { act } from 'react';
import App from './App';
import { readDraft } from './draft';
import { deleteScan, editScanPage, listScanBatches, listScans, readHistoryScan, renameScan } from './scans';
import { saveJpegs, savePdf } from './save';
import { Alert } from 'react-native';

const stepPage = (name: string, actionName: 'increment' | 'decrement') => act(async () => {
  label(name).props.onAccessibilityAction({ nativeEvent: { actionName } });
});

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
  await stepPage('Move page 2', 'decrement');
  expect(editScanPage).toHaveBeenCalledWith(scan.id, 'p2.jpg', { moveTo: 0 });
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
  await stepPage('Move page 2', 'decrement');
  expect(editScanPage).not.toHaveBeenCalled();
  expect(jest.mocked(Alert.alert).mock.lastCall?.[0]).toBe('Resume scan?');
});

it('drags a page to a new position and puts it back when the move cannot be saved', async () => {
  const pages = ['p1.jpg', 'p2.jpg', 'p3.jpg'];
  jest.mocked(listScans).mockReturnValue([{ ...scan, pages }]);
  jest.mocked(editScanPage)
    .mockReturnValueOnce({ ...scan, pages: ['p2.jpg', 'p3.jpg', 'p1.jpg'] })
    .mockImplementationOnce(() => { throw new Error('disk full'); })
    .mockReturnValueOnce({ ...scan, pages: ['p3.jpg', 'p1.jpg'] });
  await act(async () => root.render(<App />));
  await press(label('Scan, 3 pages'));
  await press(label('More'));
  await press(label('Manage pages'));
  const dragFirst = async (distance: number) => {
    const handle = label('Move page 1').props;
    const at = (pageY: number) => ({ nativeEvent: { pageY } });
    await act(async () => handle.onResponderGrant(at(100)));
    await act(async () => label('Move page 1').props.onResponderMove(at(100 + distance)));
    const lifted = root.container.queryAll(node => node.props.accessibilityRole === 'adjustable' && node.props.accessibilityLabel === 'Move page 3')[0];
    await act(async () => lifted.props.onResponderRelease());
  };
  await dragFirst(160);
  expect(editScanPage).toHaveBeenLastCalledWith(scan.id, 'p1.jpg', { moveTo: 2 });
  await dragFirst(500);
  expect(editScanPage).toHaveBeenLastCalledWith(scan.id, 'p2.jpg', { moveTo: 2 });
  expect(Alert.alert).toHaveBeenLastCalledWith('Could not move page', 'disk full');
  await press(label('Delete page 1'));
  expect(Alert.alert).toHaveBeenLastCalledWith('Delete page 1?', expect.any(String), expect.any(Array));
  await act(async () => { jest.mocked(Alert.alert).mock.lastCall![2]!.find(button => button.text === 'Delete')?.onPress?.(); });
  expect(editScanPage).toHaveBeenLastCalledWith(scan.id, 'p2.jpg', 'delete');
});

it('keeps the history list in place while a scan is open', async () => {
  jest.mocked(listScans).mockReturnValue([scan]);
  await act(async () => root.render(<App />));
  const history = () => root.container.queryAll(node => node.type === 'FlatList' && node.props.data[0] === scan)[0];
  const before = history();
  await press(label('Scan, 1 page'));
  await press(label('Back to Scans'));
  expect(history()).toBe(before);
  expect(root.container.queryAll(node => node.props.accessibilityLabel === 'Back to Scans')).toHaveLength(0);
});

it('closes the selection sheet on a long downward drag and keeps it on a short one', async () => {
  jest.mocked(listScans).mockReturnValue([scan]);
  await act(async () => root.render(<App />));
  await press(label('Scan, 1 page'));
  await pressText('Select');
  await pressText('All');
  await press(label('Save or filter'));
  const open = () => root.container.queryAll(node => node.type === 'Modal' && node.props.visible).length > 0;
  const dragBy = async (distance: number) => {
    const handle = root.container.queryAll(node => node.props.testID === 'sheet-handle')[0].props;
    const at = (pageY: number, timestamp: number) => ({ nativeEvent: { pageY, timestamp } });
    await act(async () => {
      handle.onResponderGrant(at(500, 0));
      handle.onResponderMove(at(500 + distance, 900));
      handle.onResponderRelease(at(500 + distance, 1000));
    });
  };
  await dragBy(40);
  expect(open()).toBe(true);
  await dragBy(120);
  expect(open()).toBe(false);
  expect(label('Page 1').props.accessibilityState.checked).toBe(true);
});

describe('dragging in a scan longer than the screen', () => {
  const openLongScan = async () => {
    const pages = Array.from({ length: 12 }, (_, index) => `p${index + 1}.jpg`);
    jest.mocked(listScans).mockReturnValue([{ ...scan, pages }]);
    jest.mocked(editScanPage).mockReturnValue({ ...scan, pages });
    await act(async () => root.render(<App />));
    await press(label('Scan, 12 pages'));
    await press(label('More'));
    await press(label('Manage pages'));
    const list = root.container.queryAll(node => node.type === 'ScrollView')[0];
    const area = root.container.queryAll(node => node.type === 'View' && node.props.onLayout && node.queryAll(child => child === list).length > 0)[0];
    await act(async () => area.props.onLayout());
    return list;
  };
  const drag = async (page: number, from: number, to: number, holdMs: number) => {
    const grip = label(`Move page ${page}`);
    await act(async () => grip.props.onResponderGrant({ nativeEvent: { pageY: from } }));
    await act(async () => {
      grip.props.onResponderMove({ nativeEvent: { pageY: to } });
      await new Promise(resolve => setTimeout(resolve, holdMs));
    });
    await act(async () => grip.props.onResponderRelease());
  };

  it('leaves the order alone after a small drag at the end of the list', async () => {
    const list = await openLongScan();
    await act(async () => list.props.onScroll({ nativeEvent: { contentOffset: { y: 416 } } }));
    await drag(10, 300, 275, 50);
    expect(editScanPage).not.toHaveBeenCalled();
  });

  it('leaves the order alone after a small upward drag on a row in the edge zone', async () => {
    await openLongScan();
    await drag(7, 520, 515, 1000);
    expect(editScanPage).not.toHaveBeenCalled();
  });

  it('scrolls while a page is held at the bottom edge, so it can reach the last place', async () => {
    await openLongScan();
    await drag(1, 100, 540, 1500);
    expect(editScanPage).toHaveBeenCalledWith(scan.id, 'p1.jpg', { moveTo: 11 });
  });
});
