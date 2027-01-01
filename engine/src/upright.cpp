#include "upright.h"

#include <algorithm>
#include <array>
#include <cassert>
#include <cstddef>

#include "parallel.h"

namespace fds {

int uprightTurns(const ImageView& /*page*/) { return 0; }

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
