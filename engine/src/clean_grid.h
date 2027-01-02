#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

#include "image.h"

namespace fds::clean {

struct Rgb {
  std::uint8_t red = 0;
  std::uint8_t green = 0;
  std::uint8_t blue = 0;

  // Three times the grey level.
  [[nodiscard]] constexpr int sum() const { return red + green + blue; }
};

// One value for each pixel of the small copy of a page, row by row.
template <typename T>
struct Grid {
  Size size;
  std::vector<T> cells;

  explicit Grid(Size gridSize) : size(gridSize), cells(pixelCount(gridSize)) {}
};

using Photo = Grid<Rgb>;
// Each cell is 0 or 1.
using Mask = Grid<std::uint8_t>;

}  // namespace fds::clean
