# Clean, Grayscale and previews

## Paper and print

The engine analyses a copy at most 360 px long (`engine/src/clean_analysis.cpp`). It estimates local RGB paper levels, artwork and desk pixels connected to the frame edge. The drawing (`engine/src/clean_draw.cpp`) samples these maps with linear filtering to balance colour, whiten shade and desk, darken ink and protect artwork. Grayscale uses luminance.

Paper-coloured pixels around a picture are cleaned when they connect to the rest of the paper. Enclosed areas of the same colour can belong to the picture and stay protected. A low-colour area can count as shaded paper when it covers at least 2% of the sample, stays close to the local paper level and connects to lit paper through small colour changes. In dark shade, local paper levels help distinguish blurred text from artwork.

A flat grey region with hard edges and brightness 0.43–0.7 of nearby paper can count as print when it is larger than the paper closing footprint. It bypasses artwork closing so white boxes in grey print can remain white. The cast-shadow check compares the ink in the grey region with ink elsewhere on the page. The `engine/src/clean*` files hold the detailed cutoffs.

The strong-colour path requires over 60% of samples at channel peak 90 or more, with a matching non-warm hue at saturation 0.4 or more across over 35% of samples. It uses a single gain and skips the artwork mask and desk removal. The gain uses the stronger of the colour peak and the 95th-percentile white point of less saturated samples to protect pale lines in white boxes. Pale tints use the white balance path, with the paper estimate capped to avoid cyan around bright pictures. Warm light on white paper can have the same hue as orange paper, so warm hues use the paper path.

## Saved filters

A filter always starts from the untouched original, so filters never add up. A page that already has the chosen filter is skipped. Clean and Grayscale save at full size. Original restores the original JPEG bytes. Each page stores its last filter in `f<n>.json`. A missing or unreadable record counts as unknown.

Use for new scans saves the default to the `filter` file. With no saved choice the default is Clean at Normal. Apply to all gives the filter and strength of the current page to the whole scan. See [scan files](scan-workflows.md#scan-files) for the files.

## Previews

Previews use the same engine as the saved page. The app analyses the full-size original once and then draws a smaller copy for each choice. During a drag, only the newest strength is drawn. The slider runs from Light through Normal to Strong and snaps to Normal within 0.1.

The thumbnails show Original, Clean and Grayscale at Normal. Tapping a different filter applies it at Normal. The live picture stays until the saved page is ready.

For several picked pages, the first page shows the live result. A mixed set starts with no checked filter.

## Real-photo checks

Read the [dataset safeguards](datasets.md#local-test-photos) before choosing inputs or writing filtered images.

```sh
engine/check.sh photos "$HOME/.local/share/private-data/Datasets/free-doc-scanner"
```

The phone shadow check measures bright paper and dark text in the shadow. The receipt backgrounds check counts the photos where even areas come out in blocks. The faint guides check measures the dotted guides on a form. For the folders, see [local test photos](datasets.md#local-test-photos).
