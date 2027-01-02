# Scanner test datasets

## Local test photos

Real document photos for testing the scanner on the Mac. They stay outside Git and the app bundle. They are on the m5pro (`Juans-MacBook-Pro.local`) in `~/.local/share/private-data/Datasets/free-doc-scanner/`.

The photos come from two sets. Both are CC BY 4.0, so credit the authors:

- [SmartDoc 2015 Challenge 1](https://github.com/jchazalon/smartdoc15-ch1-dataset), J.-C. Burie et al., ICDAR 2015.
- [CORD v2](https://huggingface.co/datasets/naver-clova-ix/cord-v2), by the [CORD](https://github.com/clovaai/cord) authors.

This command checks the engine on all of these folders except `smartdoc-frames/`. It prints the score and the limit of each check, and names each photo that missed. It fails on a missed limit, a missing folder or a wrong number of photos.

```sh
engine/check.sh photos "$HOME/.local/share/private-data/Datasets/free-doc-scanner"
```

- `normal-pages/`: 64 SmartDoc photos of flat A4 pages on 3 desks, framed as a person frames a scan, with true corners in `corners.json`. `SELECTION.txt` gives the rules for the choice. The check scores the page corners. It also measures the faint dotted guides on `background03-tax001.jpg`.
- `normal-receipts/`: 61 CORD receipts, each whole and on a table or plain cloth. `SELECTION.txt` gives the rules. The check crops each photo as the app does, runs Clean and Grayscale, and counts the photos where flat areas that were even come out in blocks. 1 of the 61 photos did (2027-01-01), so 1 is the limit.
- `smartdoc-models/03-captured-nexus/`: 30 sharp SmartDoc photos of pages. The check scores rotation on the straightened page.
- `smartdoc-models/02-edited/`: the same 30 SmartDoc pages as flat images. The check scores rotation.
- `smartdoc-sample/`: 588 SmartDoc video frames with true corners. The check scores the page shape.
- `smartdoc-frames/`: the SmartDoc frames that `normal-pages` comes from.
- `cord-test/images/` and `cord-validation/images/`: 100 CORD receipts each, the source of `normal-receipts`. The check finds the corners of 5 `cord-test` receipts with a phone shadow, filters `032`, and finds the corners of `009` and `010` of `cord-validation`. Receipt `058` fails the corner check on this copy (2027-01-01), so only `058` may miss.

The owner's training photos and the `smartdoc-framed`, `normal-bench`, `colour-pages` and DocUNet sets are lost, so results on them in these documents are history.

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

Nine of the camera subjects were also in the lost training set. CORD validation 009 and 010 are crop regression cases. Use fresh photos for an independent estimate of quality.

### Crop results on 2026-12-12

Compared with `2f29a8a`, manual corrections fell from 6 to 4 among 19 complete, normally framed photos. The crop excluded the fabric above CORD validation 009 and recovered both items on 010. The remaining four were CORD test 16 and validation 000, 011 and 012.

Of the other 18 photos, 3 cut off page edges at capture and 11 of 15 wide SmartDoc frames kept the desk. With the same SmartDoc frames reframed around the page using the local frame 85 annotations, all 15 passed the 2% corner check. Keep this separate from scores on the original files.

The background check exits with 10 failures on this set, both before and after the crop change. Nine are wide SmartDoc frames. The other is CORD validation 004, a partial receipt. Compare the flagged filenames as well as the count.
