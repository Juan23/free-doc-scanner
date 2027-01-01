#pragma once

#include <array>

namespace fds {

struct Point {
  double x = 0;
  double y = 0;
};

// Clockwise from the top left.
using Quad = std::array<Point, 4>;

struct Size {
  int width = 0;
  int height = 0;
  bool operator==(const Size&) const = default;
};

[[nodiscard]] constexpr Quad wholePhoto(Size size) {
  const double w = size.width;
  const double h = size.height;
  return {{{0, 0}, {w, 0}, {w, h}, {0, h}}};
}

}  // namespace fds
