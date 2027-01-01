#ifndef FDS_ENGINE_H
#define FDS_ENGINE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

// Pixels are RGBA, 8 bits a channel, opaque, with no padding between rows.
typedef struct {
  const uint8_t* rgba;
  int32_t width;
  int32_t height;
} fds_image;

typedef struct {
  double x;
  double y;
} fds_point;

// Page corners in photo pixels: top left, top right, bottom right, bottom left.
typedef struct {
  fds_point corners[4];
} fds_quad;

typedef enum {
  FDS_OK = 0,
  FDS_INVALID_ARGUMENT = 1,
  FDS_TOO_LARGE = 2,
  FDS_OUT_OF_MEMORY = 3,
  FDS_INTERNAL_ERROR = 4
} fds_status;

// The fixed type lets the engine refuse an unknown number. Without it, reading one is undefined.
typedef enum : int32_t { FDS_COLOUR = 0, FDS_GRAYSCALE = 1 } fds_tone;

typedef struct fds_bitmap fds_bitmap;
typedef struct fds_clean fds_clean;

#if defined(__GNUC__)
#define FDS_CHECKED __attribute__((warn_unused_result, visibility("default")))
#define FDS_EXPORT __attribute__((visibility("default")))
#else
#define FDS_CHECKED
#define FDS_EXPORT
#endif

// Returns the whole photo's corners when no page stands out.
FDS_CHECKED fds_status fds_find_page(const fds_image* photo, fds_quad* corners);

// Straightens the page, trims dark edges and turns it upright when its text is sure.
// `turns` receives the clockwise quarter turns applied. Zero turns on whole-photo corners
// means that the page equals the photo.
FDS_CHECKED fds_status fds_crop_page(const fds_image* photo, const fds_quad* corners, fds_bitmap** page,
                                     int32_t* turns);

FDS_CHECKED fds_status fds_turn(const fds_image* image, int32_t clockwise_quarter_turns, fds_bitmap** turned);

FDS_CHECKED fds_status fds_shrink(const fds_image* image, int32_t width, int32_t height, fds_bitmap** small);

// Analyses a page once for any number of fds_clean_draw calls, which may run on several threads.
FDS_CHECKED fds_status fds_clean_prepare(const fds_image* page, fds_clean** prepared);

// `source` is the analysed page at any size.
// Strength runs from 0 (Light) through 1 (Normal) to 2 (Strong), and a value past an end counts as that end.
FDS_CHECKED fds_status fds_clean_draw(const fds_clean* prepared, const fds_image* source, double strength,
                                      fds_tone tone, fds_bitmap** cleaned);

// The view is valid until the bitmap is released.
FDS_EXPORT fds_image fds_bitmap_view(const fds_bitmap* bitmap);

// Both accept a null pointer.
FDS_EXPORT void fds_bitmap_release(fds_bitmap* bitmap);
FDS_EXPORT void fds_clean_release(fds_clean* prepared);

#ifdef __cplusplus
}
#endif

#endif
