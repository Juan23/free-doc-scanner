# Scan workflows

This describes both native apps. The Android code is in `apps/android`: `scan/` holds the files and the capture flow, and `app/` holds the screens. The iPhone code is in `apps/ios`: `Storage/` holds the files, and `FreeDocScanner/` holds the screens. For the parts of each screen, see the [design rules](../apps/DESIGN_RULES.md#screens).

## History

Both apps read the newest scans first and show them while older ones load. Reading a scan folder also finishes interrupted writes. Android therefore waits while other work changes files or the camera is open.

A scan that cannot finish a rotation hides that page. History then shows one warning with Retry.

## Capture and recovery

The camera starts in manual, and only the user presses the shutter. The live view shows the whole picture and is not cropped. The corner finder runs after each photo. Corner review offers Retake, Next page and Finish. The thumbnail in the camera opens the accepted pages, to move corners or retake a page.

One page is cropped at a time, and the shutter waits for it. Each crop also gets the draft's filter.

The folder `capture-draft/` holds one unfinished scan:

- `<name>-shot.jpg` is a photo in review or an accepted photo.
- `<name>-p1.jpg`, `<name>-o1.jpg` and `<name>-f1.json` are its crop, the crop before the filter, and its filter record.
- `<revision>.json` holds the corners, the filter and the target scan. A new revision is published before the old one and unused files go away.

The draft keeps the photo in corner review and the position of any page it will replace. After a restart, Resume opens that photo and finds its corners again, even if you moved them before the restart. The photo becomes a page only when you accept it.

An accepted photo is saved before it is cropped. Scans shows an unfinished scan with Resume and Discard. An unreadable newest record is never replaced by an older one, because the older one can lack accepted pages. It can only be discarded, or read again with Retry. If the target scan was deleted, only Discard remains.

Finish crops what is left, then copies each page into the scan: first the original, then the page, then the filter record. Page numbers are fixed in the draft, so a failed save can run again. A failure names the pages. Once the copy has started, no photo can be added, and the camera screen says so after a failure. Discard keeps pages that were already added.

Pages of a scan cannot be moved or deleted while an unfinished scan adds to it, because its page numbers are reserved.

## Page detail and editor

A new scan of one page opens in the page editor with Save JPEG and Save PDF. A long press on a page in scan detail starts Select mode.

Before shows the untouched photo at the same zoom. Holding the page does the same.

- **Android.** A tapped filter or a released slider is saved at once, also in the filter sheet for several pages.
- **iPhone.** A chosen filter is drawn at once. It is saved when the user turns the page, leaves the editor or leaves the app. In the filter sheet for several pages, Done saves it.

Rotate turns the page and its original. Turns in a row start from the same first JPEG, so quality drops once and four turns restore the bytes. A filter or another page ends the row.

## Scan files

**Do not change these names or contents.** The Expo versions of the app (1.0.0) wrote the same files, and an update must open them. `ExpoFilesTest.kt` and `ExpoDataTests.swift` hold examples.

Each scan is a folder in `scans/`. Its name is the creation time in milliseconds.

| File | Contents |
| --- | --- |
| `p<n>.jpg` | The page as shown and exported |
| `o<n>.jpg` | The untouched page: straightened and upright, before any filter |
| `f<n>.json` | The last filter of the page |
| `name.json` | The name. Without it, the scan shows its date and time |
| `name.previous.json` | The name before, which the iPhone app keeps. Both apps read it when `name.json` is missing |
| `pages-<revision>.json` | The page order and the removed page numbers. Without it, the numbers give the order |

The app's files folder (Documents on the iPhone) also holds `filter`, the filter for new scans. An old `clean-up-off` file means Original when there is no valid `filter`.

A write goes to a staged file in the same folder and is then renamed. Only the iPhone app writes `f<n>.json` and `filter` directly, and an incomplete one counts as missing.

The staged files are:

- `.part` is a first copy, which can be incomplete. Reading the folder deletes it.
- `.tmp` is a complete replacement. Reading the folder publishes it when the old file is gone, and deletes it otherwise.
- `p<n>.jpg.rotate` marks that both turned files are complete. Reading the folder publishes both before it removes the marker.

Page numbers of deleted and hidden pages are not used again.

## Export

Exports follow the saved page order. File names come from the scan name, and characters that file systems reserve become `-`. Each JPEG adds its position in the full scan, such as `Bills p3.jpg`.

**PDF on Android.** The system's "Save to" screen opens first. The app makes the whole PDF in its own storage and only then writes the chosen file. If that write fails, the app puts back the old contents of the file, or says that they are lost or uncertain.

**PDF on the iPhone.** The app makes the PDF first. Then the system asks where to save it.

**JPEG.** Pages go to the Gallery album "Free Doc Scanner" or to Photos, one at a time. After a failure, Retry saves only the pages that are left.

Both PDF writers centre each page on A4, in portrait or landscape. A page more than twice as tall as wide gets A4 width and its own height, so that receipts stay readable. A page more than 5% wider than 250 dpi is made smaller and saved at JPEG quality 90. Other pages keep their JPEG bytes.

On 2026-11-24, with the Expo app, the 250 dpi limit reduced six DocUNet scans to 67–83% of their size and a 12 MP photo to 51%. Small Latin and Chinese print stayed as sharp as before. At 150 dpi the Chinese strokes became soft.
