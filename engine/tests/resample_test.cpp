#include "resample.h"

#include <doctest.h>

#include <vector>

#include "test_image.h"

namespace {

fds::Image greys(fds::Size size, const std::vector<std::uint8_t>& values) {
  fds::Image image(size);
  for (int i = 0; const std::uint8_t value : values) {
    const int x = i % size.width;
    const int y = i / size.width;
    paint(image, {double(x), double(y)}, {x + 1.0, y + 1.0}, {value, value, value});
    i++;
  }
  return image;
}

}  // namespace

TEST_CASE("fine stripes shrink to an even grey, not to a few of the stripes") {
  std::vector<std::uint8_t> stripes;
  for (int i = 0; i < 64; i++) stripes.push_back(i % 4 == 1 ? 200 : 0);
  const fds::Image image = greys({64, 1}, stripes);
  // The heights stay at 1, so a width shrunk 16 times counts as 4 times overall.
  CHECK(colourAt(fds::resize(image.view(), {4, 1}, fds::Mip::kLinear), 2, 0) == Colour{50, 50, 50});
  CHECK(colourAt(fds::resize(image.view(), {4, 1}, fds::Mip::kNearest), 2, 0) == Colour{50, 50, 50});
  CHECK(colourAt(fds::resize(image.view(), {4, 1}, fds::Mip::kNone), 2, 0) == Colour{0, 0, 0});
}

TEST_CASE("odd and 1 px sides shrink without losing a pixel") {
  // Half size weighs the three columns 1:2:1, and the third row joins in the same way.
  const fds::Image corner = greys({3, 3}, {160, 0, 0, 0, 0, 0, 0, 0, 0});
  CHECK(colourAt(fds::resize(corner.view(), {1, 1}, fds::Mip::kNearest), 0, 0) == Colour{10, 10, 10});

  const fds::Image line = greys({1, 3}, {200, 0, 0});
  // Shrunk by sqrt(3): log2 less Skia's half level leaves 29% of the half-size 50 and 71% of the middle pixel, 0.
  CHECK(colourAt(fds::resize(line.view(), {1, 1}, fds::Mip::kLinear), 0, 0) == Colour{15, 15, 15});

  const fds::Image dot = greys({1, 1}, {77});
  CHECK(colourAt(fds::resize(dot.view(), {1, 1}, fds::Mip::kLinear), 0, 0) == Colour{77, 77, 77});
  CHECK(colourAt(fds::resize(dot.view(), {3, 2}, fds::Mip::kLinear), 2, 1) == Colour{77, 77, 77});
}

TEST_CASE("a part of the image is sampled at its own place and repeats the edge outside it") {
  const fds::Image image = greys({4, 1}, {0, 40, 80, 120});
  const fds::Image part =
      fds::resample(image.view(), {4, 1}, {.stepX = 1, .stepY = 1, .originX = 1.5}, fds::Mip::kNone);
  CHECK(colourAt(part, 0, 0) == Colour{60, 60, 60});
  CHECK(colourAt(part, 1, 0) == Colour{100, 100, 100});
  CHECK(colourAt(part, 3, 0) == Colour{120, 120, 120});
}

TEST_CASE("an image shrunk on several threads equals its halves shrunk on one") {
  const fds::Image image = patterned({64, 3000});
  constexpr fds::Size kHalf{25, 500};
  const fds::Sampling whole{.stepX = 2.56, .stepY = 3};
  const fds::Image shrunk = fds::resample(image.view(), {kHalf.width, 2 * kHalf.height}, whole, fds::Mip::kLinear);
  for (const int first : {0, kHalf.height}) {
    fds::Sampling sampling = whole;
    sampling.originY = first * whole.stepY;
    const fds::Image half = fds::resample(image.view(), kHalf, sampling, fds::Mip::kLinear);
    for (int y = 0; y < kHalf.height; y++) {
      REQUIRE(std::ranges::equal(half.view().row(y), shrunk.view().row(first + y)));
    }
  }
}
