# Scanner test datasets

## Local test photos

Real document photos for testing the scanner on the Mac. They stay outside Git and the app bundle. They are on this Mac (`devbox.local`) in `~/.local/share/private-data/Datasets/free-doc-scanner/`.

The photos come from two sets. Both are CC BY 4.0, so credit the authors:

- [SmartDoc 2015 Challenge 1](https://github.com/jchazalon/smartdoc15-ch1-dataset), J.-C. Burie et al., ICDAR 2015.
- [CORD v2](https://huggingface.co/datasets/naver-clova-ix/cord-v2), by the [CORD](https://github.com/clovaai/cord) authors.

Set `data` first, then run the command of the folder you need:

```sh
data="$HOME/.local/share/private-data/Datasets/free-doc-scanner"
```

- `normal-pages/`: 64 SmartDoc photos of flat A4 pages on 3 desks, framed as a person frames a scan, with true corners in `corners.json`. `SELECTION.txt` gives the rules for the choice. `NORMAL_PAGES="$data/normal-pages" npx jest cropcore.test.ts -t "normal pages"` scores the page corners. `OUT=<file>` writes a line for each photo, and a picture of each miss beside it.
- `normal-receipts/`: 61 CORD receipts, each whole and on a table or plain cloth. `SELECTION.txt` gives the rules. `COLOUR="$data/normal-receipts" npx jest colourphotos.test.ts -t "cropped background"` crops each photo as the app does, runs Clean and Grayscale, and fails where flat areas that were even in the photo come out in blocks. `COLOUR_OUT=<folder>` writes each crop and filtered page. It flags 1 of the 61 photos (2027-01-01). It works with any folder of photos.
- `smartdoc-models/03-captured-nexus/`: 30 sharp SmartDoc photos of pages. `SHARP_PHOTOS="$data/smartdoc-models/03-captured-nexus" npx jest uprightphotos.test.ts` scores rotation after the app's crop.
- `smartdoc-models/02-edited/`: the same 30 SmartDoc pages as flat images. `FLAT_PAGES="$data/smartdoc-models/02-edited" npx jest uprightphotos.test.ts` scores rotation.
- `smartdoc-sample/`: 588 SmartDoc video frames with true corners. `SMARTDOC="$data/smartdoc-sample" npx jest smartdoc.test.ts` scores the page shape.
- `smartdoc-frames/`: the SmartDoc frames that `normal-pages` comes from.
- `cord-test/images/` and `cord-validation/images/`: 100 CORD receipts each, the source of `normal-receipts`. `CORD="$data/cord-test/images" npx jest cropcore.test.ts colourphotos.test.ts -t "phone shadow|shadowed"` checks the receipts with a phone shadow. Receipt `058` fails the corner check on this copy (2027-01-01).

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
