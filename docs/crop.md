# Page detection and perspective

## Find the corners

`crop.ts` calls `findPageCore` on a copy at most 300 px long. The finder first looks for bright pixels or pixels distinct from the photo border. If a candidate side lacks edge support, it checks a brightness-only outline with four strong edges if the first outline is at most 15% larger. If that check fails, it tries colour contrast with four supported edges. If neither works, it keeps the first candidate.

When the combined mask yields no candidate, it tries brightness, colour contrast and a higher brightness cutoff. It then tries closed Sobel edges and can merge two regions split by a shadow. If a crease encloses only part of a receipt, the edge path can use a neutral paper outline with four supported sides and over 15% more area. The final fallback looks for saturated pixels whose red minus blue is near the median of the saturated pixels. It fills holes and requires four supported edges away from the frame.

The finder fits four sides to the enclosed region. It can pull in a corner dragged out by a tab or similar protrusion and extend a shadow-cut corner along the page edges. It returns the corners in photo pixels. If it finds no page, including when no candidate meets the 15% area minimum, it returns the whole photo.

## Straighten and trim

`cropPage` uses a Skia perspective matrix. The aspect estimate comes from the corners and focal length using Zhang and He's whiteboard method. The focal guess is 0.72 times the photo's long side. The estimate is clamped within a factor of 1.25 of that guess and falls back to it when opposite sides are parallel. The draw aims to preserve the longest sides without exceeding the photo's pixel count.

Catmull-Rom sampling came 21% nearer the reference print than bilinear in the one-off #101 measurement on tilted pages, at about twice the drawing time. The GPU draw has one readback. It uses raster if GPU work fails or the app is in the background, and retries on raster if the app backgrounds during the draw.

The [orientation reader](orientation.md#reader) sees the full straightened page before trimming and encoding. Trimming removes 4 or 8 px where a dark edge gives way to lighter paper, or up to 24 px where a dark strip runs along nearly the whole side. A wide trim stops where the desk starts to give way to paper. A printed footer that stays dark keeps its edge.

Whole-photo corners skip the warp and trim. An upright whole JPEG with no EXIF block can be copied byte for byte. Other captures use the decoded orientation, the detected upright turn and one JPEG 90 encode before filtering.

## Real-photo checks

Read the [dataset safeguards](datasets.md#local-test-photos) before selecting inputs. The [training crop check](datasets.md#training-crop-check) applies to every crop change.

```sh
data="$HOME/Datasets/free-doc-scanner"
BENCH="$data/normal-bench" npx jest cropcore.test.ts
CORD="$data/cord-test/images" npx jest cropcore.test.ts -t shadowed
SMARTDOC_FRAMED="$data/smartdoc-framed" npx jest cropcore.test.ts -t SmartDoc
SMARTDOC="$data/smartdoc-sample" npx jest smartdoc.test.ts
```

The normal bench command checks six annotated photos. In an earlier visual review, all 18 bench crops kept the whole page. Find time was 8–57 ms on this Mac in Jest with CanvasKit, including reading and decoding the JPEG. The CORD command checks five shadowed receipts. The SmartDoc sample command uses annotated corners from 588 frames and checks the estimated A4 aspect. Without the focal clamp, 349 frames were within 2% of A4. See [acceptance gates](../AGENTS.md#test-photos-and-acceptance-gates) for the test floors.
