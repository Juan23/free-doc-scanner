import {
  mockTakePicture, mockExportSound, mockNotification,
  root, scan, find, label, hasText, press, pressText, openCamera, acceptFirstPage,
} from './App.testSupport';
import { act } from 'react';
import App from './App';
import { finishDraft } from './draft';
import { listScans } from './scans';
import { saveJpegs, savePdf } from './save';
import { cleanPages, sharedFilter, strengthPreview } from './clean';
import { Alert, Platform } from 'react-native';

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
