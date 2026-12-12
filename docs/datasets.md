# Drive test set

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
