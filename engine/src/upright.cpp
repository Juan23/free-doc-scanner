#include "upright.h"

#include <algorithm>
#include <array>
#include <cassert>
#include <cstddef>
#include <optional>

#include "ink.h"
#include "parallel.h"
#include "reading.h"

namespace fds {
namespace {

// Text is looked for on a copy this long, where body text is still 5-10 px high.
constexpr int kSmallLongSide = 1000;
// The closer look resolves small print and avoids desk edges on whole-photo crops.
constexpr int kCloseLongSide = 2000;
constexpr double kClosePart = 0.5;

constexpr Look kWholePage{.longSide = kSmallLongSide};
constexpr Look kMiddle{kCloseLongSide, kClosePart, 0.5, 0.5};
constexpr std::array<Look, 4> kQuadrants{{{kCloseLongSide, kClosePart, 0, 0},
                                          {kCloseLongSide, kClosePart, 1, 0},
                                          {kCloseLongSide, kClosePart, 0, 1},
                                          {kCloseLongSide, kClosePart, 1, 1}}};

Reading look(const ImageView& page, const Look& at) { return readInk(findInk(page, at)); }

// A block of text among photos can have enough punctuation to settle a weak reading of the middle.
// One sure quadrant that says otherwise leaves the page as it is.
int turnsOfQuadrants(const ImageView& page, const Reading& middle) {
  int turns = 0;
  for (const Look& quadrant : kQuadrants) {
    const std::optional<int> found = look(page, quadrant).turns;
    if (!found) continue;
    const bool hinted = std::ranges::find(middle.hints, found) != middle.hints.end();
    const bool agrees = turns == 0 || turns == *found;
    if (*found == 0 || !hinted || !agrees) return 0;
    turns = *found;
  }
  return turns;
}

}  // namespace

int uprightTurns(const ImageView& page) {
  const Reading whole = look(page, kWholePage);
  if (whole.turns) return *whole.turns;
  // Held back by another script's marks alone, the page is not looked at again: its middle may hold too few of them.
  if (whole.heldByScriptOnly) return 0;
  // A page this small is read at full size already, so a closer look sees nothing new.
  if (std::max(page.size.width, page.size.height) <= kSmallLongSide) return 0;

  const Reading middle = look(page, kMiddle);
  if (middle.turns) return *middle.turns;
  const bool turnHinted = std::ranges::any_of(middle.hints, [](const auto& hint) { return hint.value_or(0) != 0; });
  return turnHinted ? turnsOfQuadrants(page, middle) : 0;
}

Image turned(const ImageView& image, int clockwiseQuarterTurns) {
  assert(clockwiseQuarterTurns >= 0 && clockwiseQuarterTurns < 4);
  // The source pixel of the result's top left corner, and the way through the source for each step right and down.
  struct Walk {
    std::ptrdiff_t start;
    std::ptrdiff_t right;
    std::ptrdiff_t down;
  };
  const std::ptrdiff_t width = image.size.width;
  const std::ptrdiff_t height = image.size.height;
  const std::array<Walk, 4> walks{
      {{0, 1, width}, {(height - 1) * width, -width, 1}, {height * width - 1, -1, -width}, {width - 1, width, -1}}};
  const Walk& walk = walks[static_cast<std::size_t>(clockwiseQuarterTurns)];
  const bool sideways = clockwiseQuarterTurns % 2 == 1;
  Image result(sideways ? Size{image.size.height, image.size.width} : image.size);
  forEachBand(result.size().height, [&](int first, int last) {
    for (int y = first; y < last; y++) {
      const auto out = result.row(y);
      std::ptrdiff_t from = walk.start + y * walk.down;
      for (std::size_t at = 0; at < out.size(); at += kChannels) {
        const auto pixel = image.rgba.subspan(static_cast<std::size_t>(from) * kChannels, kChannels);
        std::ranges::copy(pixel, out.subspan(at, kChannels).begin());
        from += walk.right;
      }
    }
  });
  return result;
}

}  // namespace fds
