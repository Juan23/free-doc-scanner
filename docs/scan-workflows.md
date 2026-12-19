# Scan workflows

## Capture and recovery

The manual camera uses a letterboxed 4:3 live view to match the photo. Focus is continuous in Expo Camera 58. The corner finder runs after capture. The camera stays mounted behind corner review for Next page and Retake. The shutter waits for `onCameraReady`. A mount error or five-second timeout offers Retry camera. Review turns off the torch and magnifies the corner being dragged.

The accepted-pages thumbnail opens a chooser to adjust corners or retake a page. It marks failed crops. Capture hands the decoded photo to the crop queue and waits for the crop before enabling the shutter, keeping one full-resolution source at a time.

On 2026-11-04, Apple's VisionKit scanner opened in Auto and provided a toggle to Manual. Google's scanner opened in Auto and ignored both the capture mode and the initial images extras on Play services 26.41.

`expo-camera` is patched (`patches/`, applied by `patch-package` on install) to drop its fake emulator photo from Android `takePicture`, so the emulator's `-camera-back imagefile:` picture is taken. It builds expo-camera from source, since its prebuilt binaries would leave the patched code out. A version bump needs the patch regenerated with `npx patch-package expo-camera`.

`capture-draft/` holds accepted photos, corners and completed crops. Each new manifest is published before obsolete files are removed. At launch the app offers Resume or Discard for drafts with accepted pages. Scan and Add pages ask before resuming an existing draft. Resume keeps the original target and filter settings.

Finish scan attempts every page and reports failed page numbers. A retry uses the same page numbers. Discard keeps published pages and refreshes the screen that was open before capture. Finish scan reads the saved folder once and updates history in memory.

## Page detail and editor

`Root` handles the Delete scan confirmation and owns the picked page URIs. Long-pressing a page enters Select mode with that page picked or adds it to the current picks. In Select mode Cancel clears the selection, All picks every page, and Save or filter stays disabled until a page is picked. The sheet offers Save as PDF, Save as JPEG, Filter these pages and Cancel. Its Cancel closes the sheet and keeps the picks.

The page editor is a full-screen modal. Pages and Done close it. Before is available when a separate untouched original exists. `heldPhoto` in `scans.ts` falls back to the stored page. Rotate turns both the saved page and its original. The saved page's image URI uses `?v=<n>` after edits to reload it and refresh Android's Fresco cache.

## Scan files

`scans.ts` keeps each scan in the app's document folder in a directory named by creation time in milliseconds. It holds `p1.jpg`, `p2.jpg` and so on, with untouched originals in `o1.jpg`, `o2.jpg` and so on. These originals are straightened and upright, before filtering. An older scan gets an original on its first filter change. A renamed scan has `name.json`. An unrenamed scan uses the date and time from the directory name. Page numbers determine the order until a move or deletion records the order and removed pages in `pages-<n>.json`.

The first copy of a page or original uses a `.part` file. Listing discards leftover `.part` files, which may be incomplete. Replacements use a `.tmp` file. Listing recovers it if the move lost the old file and discards it if the old file is still present.

## Export and progress

`pagesToSave` in `save.ts` keeps the picked pages in saved scan order or returns all pages when none are picked. Exports from the sheet and one-page editor wait for the modal to dismiss, using `onDismiss` on iOS. PDF opens the folder picker first. Cancellation returns before PDF creation. Both formats derive filenames from the saved scan name. JPEG suffixes use each page's position in the full saved order.

`save.ts` writes the PDF a page at a time to a cache file and copies it to the selected folder. The writer uses pdf-lib to read each JPEG header. It centres the image on A4 in portrait or landscape and preserves its shape. A page over twice as tall as wide uses A4 width and its own aspect ratio to preserve receipt text size. The writer rounds the 250 dpi width at the chosen PDF size. When the image width exceeds that width by more than 5%, it scales down with Skia without mipmaps and encodes at JPEG quality 90. Other pages use their saved JPEG bytes.

On 2026-11-24 the 250 dpi path reduced six DocUNet scans to 67–83% of their saved size and a full 12 MP photo to 51%. Small Latin and Chinese print remained as sharp as before. At 200 dpi it still read, and at 150 dpi the Chinese strokes softened.

JPEGs are published to Photos or Gallery one page at a time. A partial failure selects the remaining pages for retry. When Android publishes a file and its album lookup fails, the batch continues and the app lists the affected filenames for a Gallery check. Retry skips published files.

Finish scan, filtering and export disable their controls immediately. After one second a centred spinner shows the active stage. Finish scan shows “Preparing pages…” and “Saving page n of N”. Filters show “Processing page n of N”. After picker confirmation, PDF shows “Creating PDF…”, “Creating PDF · page n of N” and “Writing file…”. JPEG shows “Preparing JPEG n of N” and “Saving JPEG n of N”. Tests sit next to each file.
