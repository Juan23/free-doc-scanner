# Retake warnings at corner review (#197)

**Keep the existing corner review.** The offline trial missed most impaired photos and flagged two usable ones. The measured benefit falls short of the confidence needed to ship a warning.

## Photos and labels

The quality set contains 12 existing SmartDoc 2015 Challenge 1 photographs from the local `smartdoc-framed` set. It includes real blur, local washout, faint print and illustrations. Each photo shows a document filling much of the frame. The harness uses the supplied frames and stores only their IDs. [Dataset reference](datasets.md#local-test-photos)

One visual pass assigned labels before the comparative run. The paired frames show the same printed page. Compare the indicated regions at native pixel size, using the sharper frame to confirm which features were present. `Blur` means visible smearing or softening of strokes. Some smearing is directional, but there is no motion telemetry to distinguish all motion blur from missed focus. `Glare` is a visible local veil that removes detail in a printed illustration. It is labeled visually and does not require the camera to clip a colour channel. `Detail` means content visible in the comparison photo is hard to distinguish. Labels can overlap.

| Impaired photo | Comparison photo | Feature |
| --- | --- | --- |
| `background03_datasheet004` | `background02_datasheet004` | Smeared table values and footnotes. This pair is reported separately because the first frame set the blur cutoff. |
| `background01_datasheet003` | `background02_datasheet003` | Softened description text and table cells. |
| `background01_magazine004` | `background02_magazine004` | The top body columns lose character shapes while lower headings retain contrast. |
| `background04_magazine003` | `background02_magazine003` | A veil hides detail in the large illustration while its nearby headline remains sharp. |
| `background04_magazine005` | `background02_magazine005` | Washout over the small lower illustration and softened nearby print. |

The two extra controls are `background02_datasheet005` (faint diagram labels) and `background03_paper003` (readable low-contrast print). The sharper magazine frames are the illustration controls. The comparisons are limited to those features in the input photos. Saved-page readability and user decisions remain unmeasured.

## Trial check

The test calls the app's `reviewPhoto` and reuses the decoded photo and its detected corners. The check reads a bilinearly sampled copy at up to 640 pixels on the long side. It insets the proposed page and measures only the tiles entirely inside it. The blur proxy is the square root of Laplacian energy divided by central-gradient energy. The glare proxy counts tiles whose RGB channels all reach 250 or higher on at least 90% of their pixels. The detail proxy is the fourth-highest tile luma standard deviation. The trial marks blur below 0.86, glare at two bright tiles and detail below 12. The blur cutoff was calibrated on one visible smear. The other cutoffs were exploratory and were fixed before reviewing aggregate results.

## Quality results

The evaluation set excludes the calibration pair. Two of six usable photos got a warning, both usable illustrated pages. Three of four impaired photos got no warning. The two extra faint-print controls stayed clear. The trial identified blur on the calibration photo and kept its sharper comparison clear.

| Warning | Detected | Missed | False alarms |
| --- | ---: | ---: | ---: |
| Blur | 1/3 | 2/3 | 2/7 |
| Glare | 0/2 | 2/2 | 0/8 |
| Lost detail | 0/4 | 4/4 | 0/6 |

The denominators count photos with or without each label, so an impaired photo can be a negative for an unrelated warning. In this set, lowering the blur cutoff enough to clear both readable illustrated pages still yields only one detection on the three blur cases. Zero tiles met the near-white condition on either washed-out photo. Strong illustration edges and headings kept the page-wide contrast score high even when nearby text or picture detail was lost.

The better frames show that some content could be recovered under better capture conditions. The trial's two unnecessary warnings and sparse coverage provide too little benefit to justify a delay. The data cover one benchmark and a single reviewer. They lack verified physical-phone photos taken with this app, confirmed severe clipped glare, receipt totals, and observed retake choices or outcomes. The warm desktop run is an estimate of in-process cost. It cannot supply physical-phone false alarm rates or show whether a warning would lead to a more readable saved page.

If a later trial establishes confidence, corner review could show one short reason with **Retake** and **Keep**. Keep would continue with the same photo and corner edits. Retake would return to the live camera on a deliberate tap. The current shot would stay available during the choice, and accepting it would use the existing save path.

## Latency against #183

The run used app revision `6466783`, Expo SDK 58, Node 26.9.0 and Jest 30.5.2 with CanvasKit 0.41.0 on arm64 macOS 27.2.1. One warm-up pass over all 12 photos preceded five measured passes in the same order. `reviewPhoto` supplied the baseline time from local read through decode and corner detection. The added time starts at that return and includes the sampling draw, pixel read and scoring of the same photo. The combined time runs from the original read through scoring. The table uses the median and nearest-rank p95 from #183.

| Desktop stage | Calls | Median | p95 |
| --- | ---: | ---: | ---: |
| Existing corner preparation | 60 | 34.28 ms | 109.83 ms |
| Added check | 60 | 37.67 ms | 182.93 ms |
| Combined | 60 | 91.72 ms | 269.68 ms |

#183's provisional goal is under 500 ms from shutter tap to a usable corners screen. The desktop stages omit camera capture, native rendering and touch feedback. Physical-phone baseline measurements are pending, so the effect on the 500 ms goal is unknown. [#183 baseline](scan-baseline.md)

## Reproduce

Run these commands from the repository root with the existing local dataset and installed dependencies.

```sh
export RETAKE_SMARTDOC="$HOME/Datasets/free-doc-scanner/smartdoc-framed"
./node_modules/.bin/jest docs/retake.test.ts --runInBand --no-watchman
./node_modules/.bin/tsc --noEmit
```

Jest prints each fixture's labels, candidate warnings and scores, plus timing percentiles. The suite skips when the dataset variable is absent. It reads only the 12 named JPEGs and writes no images. CanvasKit provides the actual pixel operations. A local file adapter supplies the same JPEG bytes that `reviewPhoto` would get from Expo FileSystem.
