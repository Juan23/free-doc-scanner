# Scan workflows

## History

History reads the newest folders first, six per batch. The first cards work while older scans load. Until a card is ready or the search finishes, the app shows a spinner and disables Scan. Opening a scan or starting a capture pauses the remaining reads because listing a folder can also recover interrupted writes.

An Add pages draft checks its own folder directly. Deleting a scan updates the list in memory. If deletion fails partway through, the app rereads just that folder to show surviving pages.

## Capture and recovery

The manual camera uses a letterboxed 4:3 live view to match the photo. Focus is continuous in Expo Camera 58. The corner finder runs after capture. The camera stays mounted behind corner review for Next page and Retake. The shutter waits for `onCameraReady`. A mount error or five-second timeout offers Retry camera. Review turns off the torch and magnifies the corner being dragged.

The accepted-pages thumbnail opens a chooser to adjust corners or retake a page. It marks failed crops. Capture hands the decoded photo to the crop queue. The queue crops the page and applies the draft's filter before the shutter is enabled, keeping one full-resolution source at a time.

On 2026-11-04, Apple's VisionKit scanner opened in Auto and provided a toggle to Manual. Google's scanner opened in Auto and ignored both the capture mode and the initial images extras on Play services 26.41.

`expo-camera` is patched (`patches/`, applied by `patch-package` on install) to drop its fake emulator photo from Android `takePicture`, so the emulator's `-camera-back imagefile:` picture is taken. It builds expo-camera from source, since its prebuilt binaries would leave the patched code out. A version bump needs the patch regenerated with `npx patch-package expo-camera`.

`capture-draft/` holds accepted photos, corners and completed crops, with each crop's untouched original and filter record. Finish scan publishes the original first, then the page, then the record. It filters any page that has no record. Crops and draft manifests are written to a temporary file and renamed in the same folder. A stopped write leaves the crop pending or keeps the previous manifest readable. Each new manifest is published before obsolete files are removed. At launch, Scan and Add pages, an unreadable manifest offers Retry, Discard and Cancel. Only an explicit discard may replace an unreadable draft. A saved draft keeps its original target and filter. Resume opens the camera for further shots or retakes. Finish scan saves accepted pages without asking for camera access. If a crop fails, the prompt returns with the affected page numbers so Resume can lead to a retake. Once publication starts, Resume returns directly to the save retry. A deleted target allows only Discard.

Finish scan attempts every page and reports failed page numbers. A retry uses the same page numbers. Discard keeps published pages. Discarding from the camera returns to the refreshed Add pages target, or to Scans for a new capture or a missing target. Finish scan reads the saved folder once and updates history in memory.

## Page detail and editor

`Root` handles the Delete scan confirmation and owns the picked page URIs. Long-pressing a page enters Select mode with that page picked or adds it to the current picks. In Select mode Cancel clears the selection, All picks every page, and Save or filter stays disabled until a page is picked. The sheet offers Save as PDF, Save as JPEG, Filter these pages and Cancel. Its Cancel closes the sheet and keeps the picks.

The page editor is a full-screen modal. Pages and Done close it once the current edit finishes. Before is available when a separate untouched original exists. `heldPhoto` in `scans.ts` falls back to the stored page. The saved page's image URI uses `?v=<n>` after edits to reload it and refresh Android's Fresco cache.

Rotate saves both the page and its original at the new angle after every tap. For consecutive turns the editor keeps the starting JPEG bytes for one page and its original. Each tap uses those bytes at the accumulated angle. Four taps restore them exactly. Closing the editor, changing pages or applying a filter ends the sequence.

## Scan files

`scans.ts` keeps each scan in the app's document folder in a directory named by creation time in milliseconds. It holds `p1.jpg`, `p2.jpg` and so on, with untouched originals in `o1.jpg`, `o2.jpg` and so on. These originals are straightened and upright, before filtering. An older scan gets an original on its first filter change. A renamed scan has `name.json`. An unrenamed scan uses the date and time from the directory name. Screens show it as a short date (`scanTitle`), and exports keep the full name. Page numbers determine the order until a move or deletion records the order and removed pages in `pages-<n>.json`.

The first copy of a page or original uses a `.part` file. Listing discards leftover `.part` files, which may be incomplete. Replacements use a `.tmp` file. Listing recovers it if the old file is gone and discards it if the old file is still present. Both paths publish with a rename in the same folder. The Android `expo-file-system` patch makes local file renames fail if the filesystem cannot rename the file. A copy fallback could leave an incomplete JPEG under the final name.

When a page has an original, rotation finishes both `.tmp` files before creating `pN.jpg.rotate`. Retrying Rotate with that marker finishes the pending turn and starts a new sequence on the following tap. Applying a filter also finishes the pending turn before reading the original.

Listing completes both replacements before removing the marker. If recovery fails, the page stays out of history and its number stays reserved. History shows one warning and still loads the other pages and scans. The next listing retries recovery, including when the app reopens. Deleted pages stay deleted.

## Export and progress

`pagesToSave` in `save.ts` keeps the picked pages in saved scan order or returns all pages when none are picked. Exports from the sheet and one-page editor wait for the modal to dismiss, using `onDismiss` on iOS. PDF opens the folder picker first. Cancellation returns before PDF creation. Both formats derive filenames from the saved scan name. JPEG suffixes use each page's position in the full saved order.

The copy in the picked folder starts as `Incomplete PDF.part`. Once both handles close, the app renames it to the scan name with a `.pdf` extension. It adds a number when the name is taken. A failed rename prompts the user to choose another folder. Cleanup tries to remove only this export's temporary file. A process exit can leave a partial file under its temporary name.

The Android `expo-file-system` patch enables rename for files in the picked directory. It checks display names through the Storage Access Framework because document IDs can be opaque. The patch disables the prebuilt library so the app uses the changed source. After upgrading the SDK, regenerate the patch with `npx patch-package expo-file-system`, rebuild Android and check interruption and retry with an existing document.

`save.ts` writes the PDF a page at a time to a cache file and copies it to the selected folder. The writer uses pdf-lib to read each JPEG header. It centres the image on A4 in portrait or landscape and preserves its shape. A page over twice as tall as wide uses A4 width and its own aspect ratio to preserve receipt text size. The writer rounds the 250 dpi width at the chosen PDF size. When the image width exceeds that width by more than 5%, it scales down with Skia without mipmaps and encodes at JPEG quality 90. Other pages use their saved JPEG bytes.

On 2026-11-24 the 250 dpi path reduced six DocUNet scans to 67–83% of their saved size and a full 12 MP photo to 51%. Small Latin and Chinese print remained as sharp as before. At 200 dpi it still read, and at 150 dpi the Chinese strokes softened.

JPEGs are published to Photos or Gallery one page at a time. A partial failure selects the remaining pages for retry. When Android publishes a file and its album lookup fails, the batch continues and the app lists the affected filenames for a Gallery check. Retry skips published files.

Finish scan, filtering and export disable their controls immediately. After one second a centred spinner shows the active stage. Finish scan shows “Preparing pages…” and “Saving page n of N”. Filters show “Processing page n of N”. After picker confirmation, PDF shows “Creating PDF…”, “Creating PDF · page n of N” and “Writing file…”. JPEG shows “Preparing JPEG n of N” and “Saving JPEG n of N”. App tests share fixtures and cover [capture recovery](../Capture.test.tsx), [page editing](../PageEditor.test.tsx) and [export sequencing](../App.export.test.tsx).
