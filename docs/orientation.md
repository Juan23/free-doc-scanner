# Automatic page rotation

## Evaluation result (#188)

History: this trial ran on the Expo app, which is no longer in the repository. The C++ engine holds the reader that was kept.

**Keep the current reader.** The prototype recovered one more flatbed scan and no additional phone photos. Both readers made zero wrong turns under the existing benchmark labels and kept every additional upright control. That gain is too narrow to justify relaxing a script safeguard in the app.

## Reader

The reader is in `engine/src/upright.cpp`. `fds_crop_page` runs it before trimming, regardless of the filter. The reader leaves the page as supplied when unsure. Manual Rotate turns both the stored page and its original by quarter turns.

The reader checks whether stroke shape and baseline punctuation agree about the top of the text. Strong baseline stops can also settle the direction when stroke shape is inconclusive, as on some Chinese, Cyrillic and capital-letter pages. That path requires at least three standard deviations, at most half as much evidence the other way, and passes the stroke lean, bottom weight and script mark checks.

The script checks guard against marks such as Hebrew yod that resemble punctuation after a turn. A space on each side counts as a direction cue only when the larger gap is at least three times the other. The script gate vetoes a turn when it counts at least four marks and their count reaches two thirds of the baseline stops. A stop between closely spaced letters in a form or receipt supports a stroke reading. The punctuation-only path treats it as a possible script mark. Very large stroke lean and heavy letter bottoms can also veto a turn.

The whole-page copy is at most 1000 px long. When it is inconclusive, the reader tries the middle half of the width and height at a scale of up to 2000 px. It skips the closer look when the whole page is at full size or script marks alone vetoed a turn. A weak central turn hint can lead to four quadrant readings. At least one sure quadrant must support the hint, and sure upright or conflicting results veto the turn.

The [acceptance gates](../AGENTS.md#test-photos-and-acceptance-gates) give the floors and wrong-turn constraint. Use the [commands](#score-rotation) below. The DocUNet, training and `smartdoc-framed` photos behind the results on this page are lost.

## Method

This section and the results below are history. The checkout was `120f237` (Expo SDK 58). Jest and CanvasKit ran on an arm64 Mac. Each real photograph went through the app's page finder and crop. The orientation reader saw the straightened pixels before JPEG encoding. DocUNet flatbed scans went directly to the same reader. Each page was read as supplied and after one, two and three clockwise quarter turns.

A **recovery** put a turned page upright. A **miss** left a turned page as supplied. A **wrong turn** changed an upright page or sent a turned page in the wrong direction. **Upright kept** counts only the controls at their supplied upright orientation. The four readings of a page share the same source image.

## DocUNet results

| DocUNet set | Reader | Recovered | Missed | Wrong turns | Upright kept |
| --- | --- | ---: | ---: | ---: | ---: |
| Photos 1–15 | Current | 24/90 | 66 | 0 | 30/30 |
| Photos 1–15 | Prototype | 24/90 | 66 | 0 | 30/30 |
| Photos 16–65 | Current | 149/300 | 151 | 0 | 100/100 |
| Photos 16–65 | Prototype | 149/300 | 151 | 0 | 100/100 |
| Flat scans | Current | 143/195 | 52 | 0 | 65/65 |
| Flat scans | Prototype | 144/195 | 51 | 0 | 65/65 |

The earlier counts were 24, 148 and 143. The current checkout recovered one more in the second group than the recorded floor. The first group recovered 10, 8 and 6 at 90°, 180° and 270°. The second recovered 50, 51 and 48. The flat scans recovered 47, 49 and 47.

For the reported page 64 label concern, a comparison against the paired flat scans used the spatial pattern of local contrast from each app crop and tested both 0° and 180°. Both page 64 matches were weak in both directions. The neighboring pages 63 and 65 matched more strongly at 0° on that measure. The table preserves the existing benchmark labels for comparison. Both readers left all eight readings of the two ambiguous photos alone. Excluding those photos gives 149/294 recoveries, 145 misses, zero wrong turns and 98/98 upright controls kept for both readers in the second group.

## Candidate approaches

**Local OCR.** The installed Apple SDK exposes `VNRecognizeTextRequest`. On the Mac, the request yielded no observations from either encoded image data or a prebuilt BGRA buffer, including a CPU-only attempt. Vision's text-rectangle request reported failure to create a pixel buffer. The installed Android dependencies had Vision support libraries but no text-recognition model, and the host had no Tesseract executable or model. There is no OCR accuracy or cost result from this run.

**Agreement between the whole page and its centre.** This prototype worked from the reader's existing measurements in the Expo app. It considered a turn only on the undecided path when no quadrant settled or vetoed the turn. The whole-page reading had to fail only the maximum stroke lean gate. The centre had to meet `hasStrokeHint` and fail only the stronger stroke deviation or punctuation gates. Each scale had to give one direction, and both had to give the same nonzero turn. The focused `readUpright` test used the 180° copy of DocUNet flat scan 7. It returned zero quarter turns before the change and the expected two after it. The prototype and test ran in memory. The prototype also passed the existing targeted Cyrillic, Hebrew and quadrant-veto checks.

## Additional real photographs

Both versions produced the same outcomes on these controls. The receipts, covers, magazine and letter came from `training-docs`. The form set used its printed table and three tax forms (`background01_tax001.jpg`, `background01_tax002.jpg` and `background01_tax004.jpg`) from `smartdoc-framed`.

| Photos | Recovered | Missed | Wrong turns | Upright kept |
| --- | ---: | ---: | ---: | ---: |
| Six CORD receipts | 0/18 | 18 | 0 | 6/6 |
| Printed table and three tax forms | 2/12 | 10 | 0 | 4/4 |
| Two book covers | 0/6 | 6 | 0 | 2/2 |
| Magazine interior and printed letter | 0/6 | 6 | 0 | 2/2 |

The named book controls are covers. This extra set has no separately labeled interior book photos. Only the named controls were read from the training folder.

## Performance and #183

#183's baseline protocol separates recoveries, misses, wrong turns on rotated inputs and false turns on upright controls. It calls for measurements on physical iPhone and Android devices. The table gives desktop wall time around `readUpright`, excluding crop and the test's deliberate quarter turn. Percentiles use nearest rank. Peak RSS is for the whole Jest process, including fixture images, CanvasKit and the test runner. These runs shared the host with the photo benchmark, so the timing and RSS differences cannot be attributed to the fallback.

| Desktop sample | Reader | Calls | p50 | p95 | Process peak RSS |
| --- | --- | ---: | ---: | ---: | ---: |
| Training photos | Current | 44 | 185 ms | 420 ms | 615,536 KiB |
| Training photos | Prototype | 44 | 254 ms | 661 ms | 387,216 KiB |
| SmartDoc tax forms | Current | 12 | 118 ms | 131 ms | 472,176 KiB |
| SmartDoc tax forms | Prototype | 12 | 111 ms | 136 ms | 473,424 KiB |

Latency, peak memory and release package size remain unmeasured on iOS and Android. The prototype uses the existing pixel readings and adds no model, native module or image asset. The evaluated checkout ships the existing reader and retains manual Rotate.

## Score rotation

```sh
engine/check.sh photos "$HOME/.local/share/private-data/Datasets/free-doc-scanner"
```

The command turns each straightened photo and each flat page by 0, 90, 180 and 270 degrees and gives each copy to the engine's reader. It names each page that the reader left or turned the wrong way.
