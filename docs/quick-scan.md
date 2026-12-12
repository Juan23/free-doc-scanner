# Quick scan trial (#198)

Keep the current review flow. The development prototype saved too few taps to include in the app. The gate accepted 5 of 124 photos. The desktop replay saved one capture tap on the five-page batch and two on the ten-page batch before counting the opt-in tap. Physical timing and on-device correction rates are pending.

## Capture and gate

Quick scan is off when the camera opens. In a development build, the camera's Quick scan toggle enables it for that capture session. Every shot still needs a shutter press. Shots that pass go through the same durable acceptance and crop queue as Next page. The thumbnail stack still opens the page chooser for corner edits and retakes. Uncertain shots, replacement shots and shots that cannot be copied into the draft open corner review. The shutter still waits for the queued crop, and the same draft records support recovery.

The gate reads the same finder pixels, downsampled to at most 300 pixels on the long side. It requires the initial combined-mask fit to survive without a retry or shadow extension, cover at least 35% of the frame and keep each corner at least 12 sample pixels from the frame. On all four sides it requires a brighter interior, with contrast of at least 10 luminance levels at 18 of 24 probes within a shared offset of up to four pixels. It then checks that the contrast holds across the wider page-to-desk step. It proposes exactly the same corners as normal review.

## Real-photo trial

Local arm64 Mac, macOS 27.2.1, Node 26.9.0, Jest with CanvasKit, checkout based on `6466783`. The trial compared the two finder calls on each decoded photo. A miss here means maximum corresponding-corner error strictly above 2% of the photo diagonal. Normal bench has reference corners for six photos. The training trial excludes the private payroll photo and uses a uniform 2% threshold, so the torn receipt at 2.114% counts here.

| Set | Photos | Annotated | Auto-accepted | Finder misses sent to review | Finder misses auto-accepted |
| --- | ---: | ---: | ---: | ---: | ---: |
| SmartDoc framed | 95 | 95 | 2 | 6 | 0 |
| Annotated training | 11 | 11 | 0 | 1 | 0 |
| Normal bench | 18 | 6 | 3 | 0 | 0 |
| Total | 124 | 112 | 5 | 7 | 0 |

Corners matched on all 124 inputs. The two accepted SmartDoc photos had maximum corner errors of 0.470% and 1.231%. The three accepted bench photos had no reference corners. An initial stricter variant (two-pixel offset, 20 probes) accepted two photos overall. A variant that allowed the strict colour-contrast retry and reduced support to 16 probes accepted the same five photos as the selected rule, so the prototype keeps the stricter eligibility and support.

## Replay and physical comparison

The replay uses the first five and first ten filenames from the normal bench in lexical order. Both modes feed the proposed corners into the app's crop pipeline without manual adjustment. The counts exclude entering the camera, which costs the same in both modes. They include Finish scan. Quick scan auto-accepts two pages in each batch. In the five-page batch the last page is auto-accepted, so Finish scan is a separate tap from the live camera.

| Pages | Normal capture taps | Quick scan capture taps | Quick scan taps with opt-in | Annotated batch photos beyond 2%, both modes |
| --- | ---: | ---: | ---: | ---: |
| 5 | 10 | 9 | 10 | 0/2 |
| 10 | 20 | 18 | 19 | 0/4 |

The tap counts come from the observed gate decisions and the capture flow. No operator made corrections in the replay. The last column counts candidates that would trigger a correction under the numeric criterion, with other pages unscored for that criterion.

| Pages | Normal desktop crop elapsed | Quick scan desktop crop elapsed |
| --- | ---: | ---: |
| 5 | 5.779 s | 4.061 s |
| 10 | 15.774 s | 14.046 s |

These elapsed times are from one focused replay. A separate run alongside the crop suite measured 4.673 s and 3.954 s for five pages, and 10.771 s and 9.777 s for ten pages. Both modes perform the same decode and crop, and Quick scan adds the gate. The timing variation makes these runs unsuitable for estimating a speed gain.

The crop pipeline produced byte-identical JPEGs for both modes on 13 distinct photos. That covers the ten replay pages and all five auto-accepted photos, with two overlapping. A visual check of the five accepted originals, corner overlays and saved crops found 0/5 with newly clipped print. Narrow strips of desk remain visible in several crops, including the accepted SmartDoc paper and the creased bench page `du_36_1.jpg`. The count of missed annotated corners cannot predict which margins users would tighten in ordinary review.

A physical comparison still needs paired five- and ten-page runs using the same phones, local development build, pages and settings for both modes. The [physical scan baseline](scan-baseline.md) defines the run setup and scoring. The comparison should include the opt-in tap, start-to-finish capture time, misses, clipped print and actual corner adjustments or retakes, including those made from the stack. The desktop replay covers finder and crop behaviour. Camera latency, durable publication, filtering, phone memory and the quality effect of skipped manual adjustments are pending.

## Reproduce locally

Use the [trial checkout](https://github.com/Juan23/free-doc-scanner/tree/ec1f8d88870a00fae2568d517eb0b7847d3db079) for these commands. The app on main keeps manual corner confirmation.


The first command writes the per-photo decisions, timings and accepted overlays to a temporary directory. The second reads that trial and writes the accepted crops beside it. The focused test filters score only the intended inputs.

```sh
export SMARTDOC_FRAMED="$HOME/Datasets/free-doc-scanner/smartdoc-framed"
export BENCH="$HOME/Datasets/free-doc-scanner/normal-bench"
export TRAINING="$HOME/Datasets/free-doc-scanner/training-docs"
export QUICK_SCAN_OUT="$(mktemp -d /tmp/quick-scan.XXXXXX)/trial.tsv"

npx jest cropcore.test.ts --runInBand -t "trials Quick scan|can skip review|misses a real page edge"
npx jest crop.test.ts --runInBand -t "replays five and ten"
```

In `trial.tsv`, the `Normal bench` rows are in replay order. A batch uses its first five or ten rows. For a batch of *n* pages and *k* accepts, capture takes *2n − k* taps plus one if the final page was auto-accepted. One more tap enables Quick scan for the session. The replay sums each mode's per-page wall times from `reviewPhoto` through crop writing to an in-memory file, alternating which mode goes first on each page. It logs the first-five and first-ten sums. Accepted overlay images show proposed corners in red and available reference corners in green. Accepted crop images use the `.crop.jpg` suffix. The photos and output stay local.
