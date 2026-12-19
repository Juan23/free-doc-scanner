# Scanner test datasets

## Local test photos

Read the [training crop check](#training-crop-check) before using `TRAINING` for crop scoring.

Real document photos for testing `crop.ts` and `cleancore.ts` on the Mac. They stay outside Git and the app bundle because of their size and because DocUNet has no published licence.

- `smartdoc-sample/`: the sample of the [SmartDoc 2015 Challenge 1](https://zenodo.org/records/1230218) set (CC BY 4.0, credit the authors): `.avi` videos of pages on tables in `input_sample/`, and each frame's true page corners as XML in `input_sample_groundtruth/`. Pull frames out of the videos to test with.
- `smartdoc-framed/`: 95 SmartDoc 2015 Challenge 1 frames of flat A4 pages on 4 desks (CC BY 4.0), cropped so the page fills about 58% of the photo, with true corners in `corners.json`; `SMARTDOC_FRAMED=<folder> npx jest cropcore.test.ts -t SmartDoc` scores `findPageCore` on them (89/95 within 2% of the photo's diagonal; `OUT=<file>` writes per-photo TSV and overlays of misses as `<photo>.overlay.jpg` beside it).
- `docunet-original/`: 130 [DocUNet](https://www3.cs.stonybrook.edu/~cvl/docunet.html) photos of bent, creased and folded pages, two per page (`64_1.jpg`, `64_2.jpg`).
- `normal-bench/` holds 18 photos for visual and timing checks of Clean and Grayscale, from DocUNet and [CORD receipts](https://github.com/clovaai/cord) (CC BY 4.0 for CORD).
- `colour-pages/`: coloured pages: a pale blue book cover (a private photo: never put it in Git) and a green [CORD](https://github.com/clovaai/cord) receipt (CC BY 4.0). `COLOUR=<folder> [COLOUR_OUT=<out>] npx jest colourphotos.test.ts` crops each photo of a folder as the app does, runs Clean and Grayscale on the page and fails where flat areas that were even in the photo come out in blocks; `COLOUR_OUT` writes each crop and filtered page. On `normal-bench/`, `cord-test/images/` (100 CORD receipts) and `smartdoc-framed/` it flags 2 of 217 pages: a hand-held photo and a receipt lying on a timesheet under a hand's shadow (36 before the fix for #154, 6 before the fix for #156, 3 on 2026-12-07; checked 2026-12-09).
- `training-docs/`: 12 photos with true corners in `corners.json`: 2 book covers and a payroll page from the owner's own scans, 6 CORD receipts and 3 SmartDoc frames from the owner's test set. `reference/` holds unrelated flat images and PDFs for filter checks; no test reads it yet. `TRAINING=<that folder> npx jest cropcore.test.ts -t training` scores only the page corners: all 12 must be within 2% of the diagonal, except receipt `cord-test-01` (torn edge), allowed 2.2% by the owner. Every crop change must pass it. `payroll-register.jpg` shows real staff names and pay: never open or show it.
- `docunet-scan/`: the 65 flatbed scans of those pages (`64.png`), the right answer for each photo. Others report that the last two photos (page 64) are upside down compared with their scan; check before scoring them.

They are on this Mac (`devbox.local`) in `~/Datasets/free-doc-scanner/`.

### Training crop check

`cropcore.test.ts` reads every image named in `corners.json` when it scores the training folder. If the manifest lists the protected payroll file, the full check is blocked under the privacy rule. A subset provides partial evidence.

## Drive test set

The private scanner test folder on Google Drive contains 37 camera photos and 15 reference files as of 2026-12-12. Use the extracted files only. Skip ZIPs and keep the inputs and rendered scans outside the checkout.

| Folder | Inputs | Use |
| --- | --- | --- |
| 01 | 3 reframed SmartDoc pages and corner labels | Check page edges and perspective. |
| 02 | 6 CORD test receipts with OCR annotations | Check items and totals. Ignore privacy masking. |
| 03 | 5 archival images and 3 IRS PDFs | Check filters on flat pages. |
| 04 / Camera captures | 15 wide SmartDoc frames and 13 CORD validation receipts | Score wide frames separately from complete, page-filling photos. |
| 04 / Clean reference PDFs | 7 IRS PDFs | Render to page images for filter checks. These forms do not match the camera shots. |

Put the JPEGs from 01, 02 and 04 / Camera captures together in an external directory. Keep the original filenames. Set `CAPTURES` to that directory and `OUT` to a separate output directory.

```sh
CAPTURES="$CAPTURES" npx jest cropcore.test.ts -t 'crumpled|patterned fabric'
COLOUR="$CAPTURES" COLOUR_OUT="$OUT" npx jest colourphotos.test.ts --runInBand
```

Compare each source with its crop, Clean and Grayscale outputs. Count each complete, normally framed photo once if lost content, visible desk, skew or a wrong turn requires correction. Record filter defects separately. The automated background test counts abrupt changes in otherwise even areas. It cannot judge text legibility.

The nine original camera subjects overlap `training-docs/`. The files can have different encodings. CORD validation 009 and 010 are crop regression cases. Use fresh photos for an independent estimate of quality.

### Crop results on 2026-12-12

Compared with `2f29a8a`, manual corrections fell from 6 to 4 among 19 complete, normally framed photos. The crop excluded the fabric above CORD validation 009 and recovered both items on 010. The remaining four were CORD test 16 and validation 000, 011 and 012.

Of the other 18 photos, 3 cut off page edges at capture and 11 of 15 wide SmartDoc frames kept the desk. With the same SmartDoc frames reframed around the page using the local frame 85 annotations, all 15 passed the 2% corner check. Keep this separate from scores on the original files.

The background check exits with 10 failures on this set, both before and after the crop change. Nine are wide SmartDoc frames. The other is CORD validation 004, a partial receipt. Compare the flagged filenames as well as the count.
