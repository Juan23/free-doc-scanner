# Clean, Grayscale and previews

## Paper and print

`cleancore.ts` reads a copy at most 360 px long into JavaScript to estimate local RGB paper levels, artwork and desk pixels connected to the frame edge. Morphology runs on a Skia raster surface with clamped edges. A Skia RuntimeEffect samples the maps with linear filtering to balance colour, whiten shade and desk, darken ink and protect artwork. Grayscale uses luminance.

Paper-coloured pixels around a picture are cleaned when they connect to the rest of the paper. Enclosed areas of the same colour can belong to the picture and stay protected. A low-colour area can count as shaded paper when it covers at least 2% of the sample, stays close to the local paper level and connects to lit paper through small colour changes. In dark shade, local paper levels help distinguish blurred text from artwork.

A flat grey region with hard edges and brightness 0.43–0.7 of nearby paper can count as print when it is larger than the paper closing footprint. It bypasses artwork closing so white boxes in grey print can remain white. The cast-shadow check compares the ink in the grey region with ink elsewhere on the page. The code in `cleancore.ts` controls the detailed cutoffs.

The strong-colour path requires over 60% of samples at channel peak 90 or more, with a matching non-warm hue at saturation 0.4 or more across over 35% of samples. It uses a single gain and skips the artwork mask and desk removal. The gain uses the stronger of the colour peak and the 95th-percentile white point of less saturated samples to protect pale lines in white boxes. Pale tints use the white balance path, with the paper estimate capped to avoid cyan around bright pictures. Warm light on white paper can have the same hue as orange paper, so warm hues use the paper path.

## Saved filters

`cleanPages` applies the filter to the untouched original. It skips an already recorded choice when the original exists, or when the choice is Original. Clean and Grayscale save at full size. Original restores the original JPEG bytes. Each page stores its last filter in `f<N>.json`. `pageFilter` returns null when the record is missing or unreadable.

Only Use for new scans, in the editor menu and the Filter these pages panel, saves the default to the document folder's `filter` file. A legacy `clean-up-off` file sets Original once and is then removed. With no saved choice the default is Clean at Normal. Apply to all applies the current page's saved filter and strength to the whole scan.

## Rendering and previews

Full-size draws use GPU with raster fallback. Background saves use raster, and a draw interrupted by backgrounding is retried on raster. A three-entry LRU in `clean.ts` shares prepared maps across `cleanPages`, `filterPreviews` and `strengthPreview`. Its key uses the original path, modification time and size. If the file changes during the read, the preparation is left out of the cache. An evicted entry is disposed once its users finish.

The shared `FilterStrip` shows thumbnails at Normal for the current or first picked page. `filterPreviews` uses the original when available and draws Clean and Grayscale at four times thumbnail width before shrinking. Thumbnails persist across closes for the same page and turn count. The last page's thumbnails stay until the next page's are ready. Tapping a different filter applies it at Normal. The editor shows the slider over the page via Strength. Selection always shows the slider for Clean and Grayscale. It snaps to Normal within 0.1.

`strengthPreview` caches its last viewport-sized photo and keeps only the latest pending drag. The editor can request up to three times the viewport size toward a 2048 px long side. A warm request prepares the source without displaying an image. On release, `previewSession.ts` shows the final strength and keeps it visible until the saved page loads in the editor or the selection preview changes.

Filter these pages uses `sharedFilter` for the initial selection. A mixed set has no checked filter. The first picked page shows the live strength or tapped filter thumbnail while `filterPages` applies the change to the picks. The confirmation appears just above the panel.

## Real-photo checks

Read the [dataset safeguards](datasets.md#local-test-photos) before choosing inputs or writing filtered images.

```sh
data="$HOME/Datasets/free-doc-scanner"
CORD="$data/cord-test/images" npx jest colourphotos.test.ts -t "phone shadow"
TRAINING="$data/training-docs" npx jest colourphotos.test.ts -t "keeps the cover"
SMARTDOC_FRAMED="$data/smartdoc-framed" npx jest colourphotos.test.ts -t "faint dotted guides"
```

The receipt check measures bright paper and dark text in the phone shadow. The cover check selects only `book-cover` entries from the training manifest and checks colour, print and pale detail. The SmartDoc check measures faint dotted guides on a form. For batch checks and historical counts, see [local test photos](datasets.md#local-test-photos).
