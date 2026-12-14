# Physical phone scan baseline (#183)

This procedure measures normal one-, five- and ten-page scans before tuning. Physical-phone results are pending. The goals below are provisional.

## Set up

1. Use one iPhone and one representative Android phone. Use a locally installed release build from the same source revision on both. Record the run date, build number or version code, source revision, build type, phone model, OS version, display refresh mode, power mode and profiler or recording settings. Keep debug runs in their own groups.
2. Use a fixed stack of ten ordinary pages on a plain desk, with all four corners visible and the page filling most of the frame. Include a text page, a receipt or form with pale print, and a page with a colour picture. Record the page order, lighting, framing and torch setting. Use page 1 for the one-page run and pages 1–5 for the five-page run. Keep the same stack and conditions for both phones and later builds.
3. Grant camera and Photos/Gallery permissions before measured runs. Use the same local PDF folder each time. Keep scans, exports, recordings, traces and raw notes in local storage with sync off. Use the local dataset folders described in `AGENTS.md`. Exclude `payroll-register.jpg` and keep all photos and datasets out of Git.
4. Do one practice scan per phone. Then attempt ten runs per page count per phone. Alternate the order of the page counts between rounds. Start each run by closing the app process, reopening to Scans and waiting for it to settle. Resolve any leftover draft before starting a new attempt. This makes each first camera open process-cold. Record interruptions, errors and retakes against the original attempt. Keep their counts even when a duration is unavailable. Ten observations give a p95 equal to the largest value for once-per-run metrics. Use the same sample plan for comparisons and collect more runs if finer tail resolution is needed.

## Time the scan and edit

Film the finger and screen together with a fixed external camera, preferably at 240 fps. Use the source capture timebase and frame-step the original footage. Use touch-up as the tap marker for press actions and first movement for a drag. Take the first frame that shows each milestone. Record the frame interval and mark overlapping uncertainty at a goal as inconclusive. Keep one timing row per event, with the attempt and page number. Record every shutter and every Next page. Use Finish scan on the last page's corners screen, with the same route on both phones.

| Metric | Start → end | Initial goal |
| --- | --- | --- |
| `button_feedback` | Tap → first visible acknowledgement, such as the shutter spinner, a dimmed control or a screen transition. Label the button and capture this for Scan, shutter, Next page, Finish scan and both save buttons. | <50 ms |
| `cold_camera` | Scan tap → live image with enabled shutter. | |
| `corners` | Shutter tap → photo and corner handles visible with review controls enabled. | <500 ms |
| `next_ready` | Next page tap → live image with shutter ready. Wait until the busy indicator and Preparing pages message clear. The live image can appear earlier. | <1 s |
| `finish_review` | Final Finish scan tap → populated review with usable controls. Use the auto-opened page editor for one page and the scan detail for five or ten. | |
| `filter_thumbnails` | Open page 1 in the editor → all three thumbnail images visible. For the one-page auto-open, use the first editor frame as the start and label the entry as automatic. Time the first opening and one reopen as separate groups. | |
| `filter_tap` | Tap Grayscale from Clean → first visible change to the main page image. | <100 ms |
| `filter_drag` | First clear slider movement toward Strong → first visible change to the main page image. | <100 ms |
| `pdf_open` | Save PDF tap → folder picker ready for input. Use the detail bar for a consistent path across sizes. | |
| `pdf_picker` | Picker ready → release on the folder confirmation button. | |
| `pdf_after_confirm` | Folder confirmation → **PDF saved** toast. This includes picker dismissal and the write. | |
| `jpeg_save` | Save JPEG tap → **JPEGs saved to Photos** toast with permission already granted. | |

Keep each timed scan at Clean/Normal before capture and for both exports. Export from the detail bar before the filter tests. On one page, use the editor's Pages control to reach detail. The auto-opened editor's first thumbnail fill still belongs to the first review. In the filter test, select Grayscale, tap Strength, begin the drag one second after the slider appears, and move from Normal toward Strong over about one second. Use a page with visible pale print and shading so a change is easy to see. Restore the page to Clean/Normal after the edit. Use for new scans changes the default explicitly. Record any unexpected permission dialog, cancellation or save failure. Time an unexpected system prompt separately from prompt-ready to confirmation and label the affected sample. Check the expected page count and order in each export outside the timing interval.

## Measure frames and memory

Run three separate profiled repeats per phone for each batch size of five and ten pages. Keep profiler overhead out of the filmed timing groups.

- **Drag frames.** Trace one steady corner drag and one steady strength drag per repeat, with each continuous motion about one second. Use Instruments' Animation Hitches on iOS and FrameTimeline in a local Android system trace on supported devices. Record the actual motion interval, display refresh and the tool's missed or dropped frame count for the app surface, with its denominator if provided. When the trace only exposes hitches or janky frames, report that count and the longest stall under its own name. Mark dropped frames unavailable if the trace cannot count them. Use the film to corroborate visible stalls.
- **Batch memory.** Record an idle sample on Scans and the highest sampled value from Scan tap through usable review. Use the app's physical footprint in Instruments on iOS and app-process RSS from process counters in a local Android trace. Record the counter, units, sampling interval, idle value and peak for each run. Compare like counters on the same phone and label the peak as sampled. A short spike can fall between samples.

## Score quality

Use a separate pass on each phone with the same fixed stack. Before capture, mark which text, picture features and colour swatches to inspect on each applicable page. Record the intended upright direction and take a few normal sideways or upside-down shots of text pages, alongside upright controls.

- **Crop.** In the quality pass, take a local screenshot of the corners screen before any hand adjustment. Mark the centres of the proposed handles and the reference page corners on that screenshot. Divide the largest of the four corresponding-corner distances by the diagonal of the displayed photo, in percent. Report how many are within 2%. Also record whether any page content was clipped, desk remains or a hand correction was required. Keep visual-only reviews identifiable when a numeric error cannot be measured.
- **Turn.** Inspect the saved page before Rotate. Report correct turns, no turn when needed, and wrong turns on the turned inputs. Report false turns separately on the upright controls. Use the intended page top as truth and count pages in each input group.
- **Filters and exports.** Review Clean and Grayscale at Normal. Compare with Original and the paper reference at fixed zoom and lighting. Inspect the thumbnail at its displayed size (only score visible features), the large editor preview, and the saved PDF and JPEG for each filter. Use **Apply to all N** for each multi-page filter pass, then make fresh exports and verify the page count and order. Score whether faint text is still readable, preselected picture detail remains distinct, and reference colours remain recognisable in Clean. In Grayscale, check that adjoining colours that conveyed information still have distinguishable tones. Record the affected region and symptom by private page ID. Record unscorable features separately and report failures over the number actually scored.
- **Real-photo pipeline evidence.** Attach the separate local evaluation for the same revision. Use DocUNet originals with flat scans as orientation references and SmartDoc framed photos with annotated corners. Keep its denominators and reference criteria with the results. The existing entry points are `uprightphotos.test.ts` for DocUNet turns, the `SmartDoc framed` case in `cropcore.test.ts` for corner error, and `colourphotos.test.ts` for filter outputs. Use desktop results alongside the phone checks. Desktop outputs do not measure phone latency, editor rendering or export quality.

## Page detection reference

When a side of the first candidate lacks edge support, the finder first tries brightness alone. It accepts that outline if all four sides have strong edges and the first candidate is at most 15% larger. Otherwise it tries colour contrast alone, requiring support on all four sides. If that fails, it keeps the first candidate.

When a crease splits a handheld receipt, the edge detector can enclose only part of the page. The finder prefers a neutral paper outline with four supported edges if its area exceeds the edge result by more than 15%. See the [Drive test set](datasets.md) for the two receipt checks.

The earlier colour contrast change was measured separately. On SmartDoc framed, 89 of 95 photos met the 2% limit, up from 88. The pale letter retained its footer and margins. Its maximum corner error dropped from 4.09% to 0.78%. The remaining misses included five crops with extra desk and one full frame. The desktop median finder time held at 8 ms. On the 18-photo DocUNet and receipt set, no corner moved by more than 0.12 pixels. Two archived Android camera inputs returned the same corners as before.

## Record and report locally

Keep a metadata record per device/build and a local timing sheet with these columns. Use the run ID to link failures, exports and profiler notes.

```text
device_build,run_id,pages,page,metric,variant,start_frame,end_frame,frame_ms,value_ms,status,note
```

For constant-rate footage, `value_ms = (end_frame - start_frame) × frame_ms`. For variable-rate footage use the difference in source timestamps. Group successful values offline by device/build, page count, metric and variant. In a local spreadsheet, filter to one group and use the numeric values in a contiguous range `r`. Use `COUNT(r)` for sample count, `MEDIAN(r)` for the median and `SMALL(r, ROUNDUP(0.95 * COUNT(r), 0))` for nearest-rank p95. Leave an empty group blank. Report failed attempts and missing samples alongside successful timings. Compare the goals with both median and p95, and give the count of definite misses and inconclusive readings. For batch times that include many page events, show both the number of scans and the number of events.

Copy these rows into the local aggregate report for each device and build. Use the same grouping for later runs.

| Device / build / OS | Pages | Metric / variant | Successful n / attempted n | Median | p95 | Goal / misses | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | |

Add frame and memory rows with the profiler counter, sample count, median, p95 and largest observed value. Add quality rows with source, filter and view or export type, then show crop error and clipping, turn outcomes and feature failures with denominators. Rank the largest app-visible timing delays by p95 within each phone and page count, and show differences from the goals where available. Show picker dwell on its own. Rank quality losses by effect on use (lost content or unreadable print first), then by failure rate, with the source and denominator. The report contains only aggregates and anonymised notes. Raw measurements, images and traces stay local.
