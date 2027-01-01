#include "fds/engine.h"

#include <algorithm>
#include <cmath>
#include <memory>
#include <new>
#include <optional>
#include <span>
#include <utility>

#include "clean.h"
#include "find_page.h"
#include "resample.h"
#include "straighten.h"
#include "upright.h"

struct fds_bitmap {
  fds::Image image;
};

struct fds_clean {
  fds::CleanFilter filter;
};

namespace {

fds_status checkSize(int32_t width, int32_t height) {
  if (width < 1 || height < 1) return FDS_INVALID_ARGUMENT;
  if (width > fds::kMaxSide || height > fds::kMaxSide) return FDS_TOO_LARGE;
  return fds::pixelCount({width, height}) > fds::kMaxPixels ? FDS_TOO_LARGE : FDS_OK;
}

fds_status checkImage(const fds_image* image) {
  if (image == nullptr || image->rgba == nullptr) return FDS_INVALID_ARGUMENT;
  return checkSize(image->width, image->height);
}

fds::ImageView viewOf(const fds_image& image) {
  const fds::Size size{image.width, image.height};
  return {std::span(image.rgba, fds::pixelCount(size) * fds::kChannels), size};
}

std::optional<fds::Quad> quadOf(const fds_quad* corners) {
  if (corners == nullptr) return std::nullopt;
  fds::Quad quad;
  std::ranges::transform(corners->corners, quad.begin(), [](const fds_point& p) { return fds::Point{p.x, p.y}; });
  const bool finite =
      std::ranges::all_of(quad, [](const fds::Point& p) { return std::isfinite(p.x) && std::isfinite(p.y); });
  return finite ? std::optional(quad) : std::nullopt;
}

bool isWhole(const fds::Quad& corners, fds::Size size) {
  return std::ranges::equal(corners, fds::wholePhoto(size),
                            [](const fds::Point& a, const fds::Point& b) { return a.x == b.x && a.y == b.y; });
}

// The app keeps the handle and gives it back to fds_bitmap_release.
void handOver(fds::Image image, fds_bitmap** out) { *out = std::make_unique<fds_bitmap>(std::move(image)).release(); }

// No C++ exception may reach Kotlin or Swift.
template <typename Work>
fds_status guarded(const Work& work) noexcept {
  try {
    return work();
  } catch (const std::bad_alloc&) {
    return FDS_OUT_OF_MEMORY;
  } catch (...) {
    return FDS_INTERNAL_ERROR;
  }
}

}  // namespace

fds_status fds_find_page(const fds_image* photo, fds_quad* corners) {
  if (const fds_status status = checkImage(photo); status != FDS_OK) return status;
  if (corners == nullptr) return FDS_INVALID_ARGUMENT;
  return guarded([&] {
    const fds::Quad quad = fds::findPage(viewOf(*photo));
    std::ranges::transform(quad, std::begin(corners->corners), [](const fds::Point& p) { return fds_point{p.x, p.y}; });
    return FDS_OK;
  });
}

fds_status fds_crop_page(const fds_image* photo, const fds_quad* corners, fds_bitmap** page, int32_t* turns) {
  if (const fds_status status = checkImage(photo); status != FDS_OK) return status;
  const std::optional<fds::Quad> quad = quadOf(corners);
  if (!quad || page == nullptr || turns == nullptr) return FDS_INVALID_ARGUMENT;
  return guarded([&] {
    const fds::ImageView view = viewOf(*photo);
    if (isWhole(*quad, view.size)) {
      const int found = fds::uprightTurns(view);
      handOver(fds::turned(view, found), page);
      *turns = found;
      return FDS_OK;
    }
    fds::Result<fds::Image> straight = fds::straighten(view, *quad);
    fds::Image* const flat = straight.value();
    if (flat == nullptr) return FDS_INVALID_ARGUMENT;
    // The reader's small copies depend on the size of the page before the trim.
    const int found = fds::uprightTurns(flat->view());
    fds::Image trimmed = fds::trimEdges(std::move(*flat));
    handOver(found == 0 ? std::move(trimmed) : fds::turned(trimmed.view(), found), page);
    *turns = found;
    return FDS_OK;
  });
}

fds_status fds_turn(const fds_image* image, int32_t clockwise_quarter_turns, fds_bitmap** turned) {
  if (const fds_status status = checkImage(image); status != FDS_OK) return status;
  if (turned == nullptr) return FDS_INVALID_ARGUMENT;
  return guarded([&] {
    handOver(fds::turned(viewOf(*image), ((clockwise_quarter_turns % 4) + 4) % 4), turned);
    return FDS_OK;
  });
}

fds_status fds_shrink(const fds_image* image, int32_t width, int32_t height, fds_bitmap** small) {
  if (const fds_status status = checkImage(image); status != FDS_OK) return status;
  if (const fds_status status = checkSize(width, height); status != FDS_OK) return status;
  if (small == nullptr) return FDS_INVALID_ARGUMENT;
  return guarded([&] {
    handOver(fds::resize(viewOf(*image), {width, height}, fds::Mip::kLinear), small);
    return FDS_OK;
  });
}

fds_status fds_clean_prepare(const fds_image* page, fds_clean** prepared) {
  if (const fds_status status = checkImage(page); status != FDS_OK) return status;
  if (prepared == nullptr) return FDS_INVALID_ARGUMENT;
  return guarded([&] {
    *prepared = std::make_unique<fds_clean>(fds::CleanFilter(viewOf(*page))).release();
    return FDS_OK;
  });
}

fds_status fds_clean_draw(const fds_clean* prepared, const fds_image* source, double strength, fds_tone tone,
                          fds_bitmap** cleaned) {
  if (const fds_status status = checkImage(source); status != FDS_OK) return status;
  if (prepared == nullptr || cleaned == nullptr || !std::isfinite(strength)) return FDS_INVALID_ARGUMENT;
  if (tone != FDS_COLOUR && tone != FDS_GRAYSCALE) return FDS_INVALID_ARGUMENT;
  return guarded([&] {
    const fds::Tone wanted = tone == FDS_GRAYSCALE ? fds::Tone::kGrayscale : fds::Tone::kColour;
    handOver(prepared->filter.draw(viewOf(*source), strength, wanted), cleaned);
    return FDS_OK;
  });
}

fds_image fds_bitmap_view(const fds_bitmap* bitmap) {
  if (bitmap == nullptr) return {nullptr, 0, 0};
  const fds::ImageView view = bitmap->image.view();
  return {view.rgba.data(), view.size.width, view.size.height};
}

void fds_bitmap_release(fds_bitmap* bitmap) { const std::unique_ptr<fds_bitmap> owned(bitmap); }

void fds_clean_release(fds_clean* prepared) { const std::unique_ptr<fds_clean> owned(prepared); }
