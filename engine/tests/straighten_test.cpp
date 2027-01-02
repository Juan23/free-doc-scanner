#include "straighten.h"

#include <doctest.h>

#include <array>
#include <cmath>
#include <limits>
#include <utility>

#include "test_image.h"

namespace {

constexpr fds::Size kPhoto{900, 1200};
constexpr double kA4 = 210.0 / 297.0;

// Where a camera aimed at the page's middle sees its corners.
fds::Quad seen(double ratio, double focalPx, double pitchRadians, double yawRadians) {
  constexpr std::array<fds::Point, 4> kSides{{{-0.5, -0.5}, {0.5, -0.5}, {0.5, 0.5}, {-0.5, 0.5}}};
  fds::Quad corners;
  for (std::size_t i = 0; i < 4; i++) {
    const double x = kSides[i].x * ratio * std::cos(yawRadians);
    const double depth = kSides[i].x * ratio * std::sin(yawRadians);
    const double y = kSides[i].y * std::cos(pitchRadians) - depth * std::sin(pitchRadians);
    const double z = kSides[i].y * std::sin(pitchRadians) + depth * std::cos(pitchRadians) + 2;
    corners[i] = {kPhoto.width / 2.0 + focalPx * x / z, kPhoto.height / 2.0 + focalPx * y / z};
  }
  return corners;
}

constexpr Colour kWhite{255, 255, 255};
constexpr Colour kInk{20, 20, 20};
constexpr Colour kDesk{60, 50, 40};
constexpr Colour kRed{200, 0, 0};
constexpr Colour kBlue{0, 0, 200};

}  // namespace

TEST_CASE("a page seen at an angle keeps its true shape") {
  CHECK(fds::pageAspect(seen(kA4, 1000, 0.6, 0.3), kPhoto) == doctest::Approx(kA4).epsilon(0.001));
  // Parallel sides hide the focal length, so the camera's usual one decides.
  CHECK(fds::pageAspect(seen(1 / kA4, 864, 0.55, 0), kPhoto) == doctest::Approx(1 / kA4).epsilon(0.001));
}

TEST_CASE("2 px of corner noise on a nearly flat page does not distort its shape") {
  fds::Quad corners = seen(kA4, 864, 0.4, 0);
  constexpr std::array<double, 4> kShift{-2, 2, -2, 2};
  for (std::size_t i = 0; i < 4; i++) {
    corners[i].x += kShift[i];
    corners[i].y -= kShift[(i + 1) % 4];
  }
  CHECK(fds::pageAspect(corners, kPhoto) == doctest::Approx(kA4).epsilon(0.02));
}

TEST_CASE("corners in a line have no shape") {
  CHECK(std::isnan(fds::pageAspect({{{0, 0}, {100, 100}, {200, 200}, {300, 300}}}, kPhoto)));
}

TEST_CASE("a level page is cut out pixel for pixel") {
  // Half the photo's sides, so the page keeps its aspect and its size.
  fds::Image photo = filled({80, 120}, kDesk);
  paint(photo, {20, 30}, {60, 90}, kWhite);
  paint(photo, {20, 30}, {23, 32}, kRed);
  paint(photo, {59, 89}, {60, 90}, kBlue);

  const auto result = fds::straighten(photo.view(), {{{20, 30}, {60, 30}, {60, 90}, {20, 90}}});

  const fds::Image* page = result.value();
  REQUIRE(page != nullptr);
  CHECK(page->size() == fds::Size{40, 60});
  CHECK(colourAt(*page, 2, 1) == kRed);
  CHECK(colourAt(*page, 3, 1) == kWhite);
  CHECK(colourAt(*page, 2, 2) == kWhite);
  CHECK(colourAt(*page, 39, 59) == kBlue);
  CHECK(colourAt(*page, 38, 59) == kWhite);
}

TEST_CASE("a page drawn on several threads has every row in its place") {
  constexpr fds::Size kPage{30, 1500};
  const fds::Image photo = patterned({60, 2000});
  const auto result = fds::straighten(photo.view(), {{{10, 200}, {40, 200}, {40, 1700}, {10, 1700}}});
  const fds::Image* page = result.value();
  REQUIRE(page != nullptr);
  REQUIRE(page->size() == kPage);
  for (int y = 0; y < kPage.height; y++) {
    REQUIRE(std::ranges::equal(page->view().row(y), photo.view().row(y + 200).subspan(40, 120)));
  }
}

TEST_CASE("an edge between two pixels is sharpened as Catmull-Rom does") {
  // Shifted by half a pixel, each output pixel lies midway between two photo pixels: -1/16, 9/16, 9/16, -1/16.
  fds::Image photo = filled({8, 8}, {100, 100, 100});
  paint(photo, {4, 0}, {8, 8}, {200, 200, 200});

  const auto result = fds::straighten(photo.view(), {{{1.5, 2}, {5.5, 2}, {5.5, 6}, {1.5, 6}}});

  const fds::Image* page = result.value();
  REQUIRE(page != nullptr);
  REQUIRE(page->size() == fds::Size{4, 4});
  CHECK(colourAt(*page, 0, 1) == Colour{100, 100, 100});
  CHECK(colourAt(*page, 1, 1) == Colour{94, 94, 94});
  CHECK(colourAt(*page, 2, 1) == Colour{150, 150, 150});
  CHECK(colourAt(*page, 3, 1) == Colour{206, 206, 206});
}

TEST_CASE("corners past the photo repeat its edge") {
  const fds::Image photo = filled({40, 40}, kRed);
  const auto result = fds::straighten(photo.view(), {{{-1e6, -1e6}, {1e6, -1e6}, {1e6, 1e6}, {-1e6, 1e6}}});
  const fds::Image* page = result.value();
  REQUIRE(page != nullptr);
  CHECK(page->size() == fds::Size{40, 40});
  CHECK(colourAt(*page, 0, 0) == kRed);
  CHECK(colourAt(*page, 39, 39) == kRed);
}

TEST_CASE("corners that enclose no page are refused") {
  const fds::Image photo = filled({100, 100}, kWhite);
  const auto refused = [&](const fds::Quad& corners) {
    const auto result = fds::straighten(photo.view(), corners);
    return result.error() != nullptr && *result.error() == fds::Error::kInvalidCorners;
  };
  constexpr double kHuge = std::numeric_limits<double>::max();
  CHECK(refused({{{10, 10}, {50, 10}, {90, 10}, {10, 90}}}));          // three in a line
  CHECK(refused({{{0.1, 0.1}, {0.3, 0.3}, {0.7, 0.7}, {0.9, 0.9}}}));  // all in a line
  CHECK(refused({{{10, 10}, {90, 10}, {10, 90}, {90, 90}}}));          // crossing sides
  CHECK(refused({{{10, 10}, {90, 10}, {30, 30}, {10, 90}}}));          // a corner dragged inwards
  CHECK(refused({{{10, 10}, {10, 10}, {90, 90}, {10, 90}}}));          // two on one spot
  CHECK(refused({{{5, 5}, {5, 5}, {5, 5}, {5, 5}}}));
  CHECK(refused({{{-kHuge, -kHuge}, {kHuge, -kHuge}, {kHuge, kHuge}, {-kHuge, kHuge}}}));
}

TEST_CASE("a page of extreme shape stays within the largest side and the photo's pixel count") {
  const fds::Image photo = filled({400, 400}, kWhite);
  const auto wide = fds::straighten(photo.view(), {{{0, 10}, {1e9, 10}, {1e9, 11}, {0, 11}}});
  REQUIRE(wide.value() != nullptr);
  CHECK(wide.value()->size() == fds::Size{fds::kMaxSide, 1});

  const fds::Image small = filled({4, 4}, kWhite);
  const auto tall = fds::straighten(small.view(), {{{1, 0}, {2, 0}, {2, 1e9}, {1, 1e9}}});
  REQUIRE(tall.value() != nullptr);
  CHECK(tall.value()->size() == fds::Size{1, 16});
}

TEST_CASE("strips of desk are trimmed from every side and a rule near the edge stays") {
  fds::Image page = filled({400, 600}, kDesk);
  paint(page, {3, 18}, {397, 594}, kWhite);
  paint(page, {9, 150}, {12, 500}, kInk);

  const fds::Image trimmed = fds::trimEdges(page);

  CHECK(trimmed.size() == fds::Size{394, 576});
  CHECK(colourAt(trimmed, 0, 0) == kWhite);
  CHECK(colourAt(trimmed, 393, 575) == kWhite);
  CHECK(colourAt(trimmed, 6, 300) == kInk);
}

TEST_CASE("a printed footer that reaches the edge of the page stays") {
  fds::Image page = filled({400, 600}, kWhite);
  paint(page, {0, 560}, {400, 600}, kInk);
  CHECK(sameBytes(fds::trimEdges(page), page));
}

TEST_CASE("desk along part of a side costs the page at most 8 px") {
  fds::Image thin = filled({400, 600}, kWhite);
  paint(thin, {0, 0}, {3, 300}, kDesk);
  CHECK(fds::trimEdges(thin).size() == fds::Size{396, 600});

  fds::Image thick = filled({400, 600}, kWhite);
  paint(thick, {0, 0}, {7, 300}, kDesk);
  CHECK(fds::trimEdges(thick).size() == fds::Size{392, 600});
}

TEST_CASE("a dark margin that never gives way to paper costs the page at most 8 px") {
  // Text columns beside the strip keep the side from ever reading as clear paper.
  fds::Image page = filled({400, 600}, kWhite);
  paint(page, {0, 0}, {5, 600}, kDesk);
  paint(page, {5, 100}, {26, 200}, kInk);
  CHECK(fds::trimEdges(page).size() == fds::Size{392, 600});
}

TEST_CASE("a page too small to judge is not trimmed") {
  fds::Image page = filled({47, 47}, kWhite);
  paint(page, {0, 0}, {3, 47}, kDesk);
  CHECK(sameBytes(fds::trimEdges(page), page));
}
