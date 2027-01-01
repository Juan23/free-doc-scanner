#include "fds/engine.h"

#include <doctest.h>

#include <array>
#include <cstdint>
#include <functional>
#include <limits>
#include <memory>

#include "test_image.h"

namespace {

using Bitmap = std::unique_ptr<fds_bitmap, decltype(&fds_bitmap_release)>;
using Prepared = std::unique_ptr<fds_clean, decltype(&fds_clean_release)>;

fds_image viewOf(const fds::Image& image) {
  return {image.view().rgba.data(), image.size().width, image.size().height};
}

fds_quad wholePage(const fds_image& photo) {
  const double right = photo.width;
  const double bottom = photo.height;
  return {{{0, 0}, {right, 0}, {right, bottom}, {0, bottom}}};
}

Bitmap made(const std::function<fds_status(fds_bitmap**)>& call) {
  fds_bitmap* bitmap = nullptr;
  REQUIRE(call(&bitmap) == FDS_OK);
  return {bitmap, &fds_bitmap_release};
}

Prepared prepared(const fds_image& page) {
  fds_clean* clean = nullptr;
  REQUIRE(fds_clean_prepare(&page, &clean) == FDS_OK);
  return {clean, &fds_clean_release};
}

Colour pixelOf(const Bitmap& bitmap, int x, int y) {
  const fds_image view = fds_bitmap_view(bitmap.get());
  const fds::Size size{view.width, view.height};
  const fds::ImageView pixels{std::span(view.rgba, fds::pixelCount(size) * 4), size};
  const auto pixel = pixels.row(y).subspan(static_cast<std::size_t>(x) * 4).first<4>();
  return {pixel[0], pixel[1], pixel[2]};
}

constexpr Colour kRed{200, 20, 20};
constexpr Colour kPaper{240, 240, 240};
constexpr double kNotANumber = std::numeric_limits<double>::quiet_NaN();

}  // namespace

TEST_CASE("every function refuses a photo with no size, too much size or no pixels") {
  const std::array<std::uint8_t, 4> pixel{};
  constexpr std::int32_t kLargest = std::numeric_limits<std::int32_t>::max();
  const auto refusedBy = [](const fds_image* photo) {
    fds_quad corners{};
    fds_bitmap* bitmap = nullptr;
    fds_clean* clean = nullptr;
    std::int32_t turns = 0;
    const fds_status status = fds_find_page(photo, &corners);
    CHECK(fds_crop_page(photo, &corners, &bitmap, &turns) == status);
    CHECK(fds_turn(photo, 1, &bitmap) == status);
    CHECK(fds_shrink(photo, 1, 1, &bitmap) == status);
    CHECK(fds_clean_prepare(photo, &clean) == status);
    CHECK(fds_clean_draw(clean, photo, 1, FDS_COLOUR, &bitmap) == status);
    return status;
  };
  const fds_image noWidth{pixel.data(), 0, 1};
  const fds_image negative{pixel.data(), 1, -1};
  const fds_image tooWide{pixel.data(), kLargest, 1};
  const fds_image tooHigh{pixel.data(), 1, kLargest};
  const fds_image tooManyPixels{pixel.data(), 32'000, 32'000};
  const fds_image missing{nullptr, 1, 1};
  CHECK(refusedBy(&noWidth) == FDS_INVALID_ARGUMENT);
  CHECK(refusedBy(&negative) == FDS_INVALID_ARGUMENT);
  CHECK(refusedBy(&tooWide) == FDS_TOO_LARGE);
  CHECK(refusedBy(&tooHigh) == FDS_TOO_LARGE);
  CHECK(refusedBy(&tooManyPixels) == FDS_TOO_LARGE);
  CHECK(refusedBy(&missing) == FDS_INVALID_ARGUMENT);
  CHECK(refusedBy(nullptr) == FDS_INVALID_ARGUMENT);
}

TEST_CASE("a missing place for the result is refused") {
  const fds::Image image = filled({8, 8}, kPaper);
  const fds_image photo = viewOf(image);
  const fds_quad corners = wholePage(photo);
  const Prepared clean = prepared(photo);
  fds_bitmap* bitmap = nullptr;
  std::int32_t turns = 0;
  CHECK(fds_find_page(&photo, nullptr) == FDS_INVALID_ARGUMENT);
  CHECK(fds_crop_page(&photo, &corners, nullptr, &turns) == FDS_INVALID_ARGUMENT);
  CHECK(fds_crop_page(&photo, &corners, &bitmap, nullptr) == FDS_INVALID_ARGUMENT);
  CHECK(fds_turn(&photo, 1, nullptr) == FDS_INVALID_ARGUMENT);
  CHECK(fds_shrink(&photo, 4, 4, nullptr) == FDS_INVALID_ARGUMENT);
  CHECK(fds_clean_prepare(&photo, nullptr) == FDS_INVALID_ARGUMENT);
  CHECK(fds_clean_draw(clean.get(), &photo, 1, FDS_COLOUR, nullptr) == FDS_INVALID_ARGUMENT);
  CHECK(bitmap == nullptr);
}

TEST_CASE("corners that are missing, not numbers or in one line are refused") {
  const fds::Image image = filled({40, 40}, kPaper);
  const fds_image photo = viewOf(image);
  fds_bitmap* bitmap = nullptr;
  std::int32_t turns = 0;
  fds_quad badX = wholePage(photo);
  badX.corners[1].x = kNotANumber;
  fds_quad badY = wholePage(photo);
  badY.corners[2].y = std::numeric_limits<double>::infinity();
  const fds_quad line{{{0, 0}, {10, 10}, {20, 20}, {30, 30}}};
  const fds_quad noHeight{{{0, 1e-170}, {1e9, 1e-170}, {1e9, 0}, {0, 0}}};
  CHECK(fds_crop_page(&photo, nullptr, &bitmap, &turns) == FDS_INVALID_ARGUMENT);
  CHECK(fds_crop_page(&photo, &badX, &bitmap, &turns) == FDS_INVALID_ARGUMENT);
  CHECK(fds_crop_page(&photo, &badY, &bitmap, &turns) == FDS_INVALID_ARGUMENT);
  CHECK(fds_crop_page(&photo, &line, &bitmap, &turns) == FDS_INVALID_ARGUMENT);
  CHECK(fds_crop_page(&photo, &noHeight, &bitmap, &turns) == FDS_INVALID_ARGUMENT);
  CHECK(bitmap == nullptr);
}

TEST_CASE("a photo with no page keeps the whole photo") {
  const fds::Image image = filled({300, 400}, kPaper);
  const fds_image photo = viewOf(image);
  fds_quad corners{};
  REQUIRE(fds_find_page(&photo, &corners) == FDS_OK);
  CHECK(corners.corners[0].x == 0);
  CHECK(corners.corners[0].y == 0);
  CHECK(corners.corners[2].x == 300);
  CHECK(corners.corners[2].y == 400);
}

TEST_CASE("a crop keeps what is inside the corners") {
  fds::Image image = filled({300, 400}, kRed);
  paint(image, {50, 60}, {250, 340}, kPaper);
  const fds_image photo = viewOf(image);
  const fds_quad corners{{{50, 60}, {250, 60}, {250, 340}, {50, 340}}};
  std::int32_t turns = -1;
  const Bitmap page = made([&](fds_bitmap** out) { return fds_crop_page(&photo, &corners, out, &turns); });
  CHECK(turns == 0);
  CHECK(pixelOf(page, 20, 20) == kPaper);
  CHECK(pixelOf(page, fds_bitmap_view(page.get()).width / 2, 20) == kPaper);

  const fds_quad whole = wholePage(photo);
  const Bitmap same = made([&](fds_bitmap** out) { return fds_crop_page(&photo, &whole, out, &turns); });
  CHECK(turns == 0);
  CHECK(fds_bitmap_view(same.get()).width == 300);
  CHECK(pixelOf(same, 0, 0) == kRed);
}

TEST_CASE("quarter turns run clockwise and wrap around") {
  fds::Image image = filled({30, 20}, kPaper);
  paint(image, {0, 0}, {5, 5}, kRed);
  const fds_image photo = viewOf(image);
  const auto turned = [&](std::int32_t turns) {
    return made([&](fds_bitmap** out) { return fds_turn(&photo, turns, out); });
  };
  CHECK(pixelOf(turned(0), 0, 0) == kRed);
  CHECK(pixelOf(turned(1), 19, 0) == kRed);
  CHECK(pixelOf(turned(2), 29, 19) == kRed);
  CHECK(pixelOf(turned(3), 0, 29) == kRed);
  CHECK(pixelOf(turned(-1), 0, 29) == kRed);
  CHECK(pixelOf(turned(5), 19, 0) == kRed);
}

TEST_CASE("a smaller copy has the size that was asked for") {
  const fds::Image image = filled({300, 400}, kRed);
  const fds_image photo = viewOf(image);
  const Bitmap small = made([&](fds_bitmap** out) { return fds_shrink(&photo, 30, 40, out); });
  CHECK(fds_bitmap_view(small.get()).width == 30);
  CHECK(fds_bitmap_view(small.get()).height == 40);
  CHECK(pixelOf(small, 15, 20) == kRed);
  fds_bitmap* none = nullptr;
  CHECK(fds_shrink(&photo, 0, 40, &none) == FDS_INVALID_ARGUMENT);
  CHECK(fds_shrink(&photo, 30, 1'000'000, &none) == FDS_TOO_LARGE);
}

TEST_CASE("the filter refuses a wrong setting and draws in both tones") {
  const fds::Image image = filled({60, 80}, kPaper);
  const fds_image page = viewOf(image);
  const Prepared clean = prepared(page);
  fds_bitmap* none = nullptr;
  CHECK(fds_clean_draw(nullptr, &page, 1, FDS_COLOUR, &none) == FDS_INVALID_ARGUMENT);
  CHECK(fds_clean_draw(clean.get(), &page, kNotANumber, FDS_COLOUR, &none) == FDS_INVALID_ARGUMENT);
  // Kotlin and Swift can send any number.
  CHECK(fds_clean_draw(clean.get(), &page, 1, static_cast<fds_tone>(3), &none) == FDS_INVALID_ARGUMENT);
  for (const double pastTheEnd : {-std::numeric_limits<double>::infinity(), std::numeric_limits<double>::infinity()}) {
    made([&](fds_bitmap** out) { return fds_clean_draw(clean.get(), &page, pastTheEnd, FDS_COLOUR, out); });
  }
  for (const fds_tone tone : {FDS_COLOUR, FDS_GRAYSCALE}) {
    const Bitmap cleaned = made([&](fds_bitmap** out) { return fds_clean_draw(clean.get(), &page, 1, tone, out); });
    CHECK(fds_bitmap_view(cleaned.get()).width == 60);
    CHECK(fds_bitmap_view(cleaned.get()).height == 80);
  }
}

TEST_CASE("a missing bitmap has an empty view and can be released") {
  CHECK(fds_bitmap_view(nullptr).rgba == nullptr);
  CHECK(fds_bitmap_view(nullptr).width == 0);
  fds_bitmap_release(nullptr);
  fds_clean_release(nullptr);
}
