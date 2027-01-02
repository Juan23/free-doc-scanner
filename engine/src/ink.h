#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

#include "image.h"

namespace fds {

// 1 for each pixel much darker than the paper around it, 0 for the rest.
struct Ink {
  explicit Ink(Size inkSize) : size(inkSize), dark(pixelCount(inkSize)) {}

  [[nodiscard]] std::span<const std::uint8_t> row(int y) const {
    return std::span(dark).subspan(pixelCount({size.width, y}), static_cast<std::size_t>(size.width));
  }
  [[nodiscard]] std::span<std::uint8_t> row(int y) {
    return std::span(dark).subspan(pixelCount({size.width, y}), static_cast<std::size_t>(size.width));
  }
  [[nodiscard]] bool at(int x, int y) const { return row(y)[static_cast<std::size_t>(x)] != 0; }

  Size size;
  std::vector<std::uint8_t> dark;
};

// The part of a page to read, and how large to read it.
struct Look {
  int longSide = 0;    // the whole page shrinks to at most this many pixels on its longest side
  double part = 1;     // share of the page's width and height to read
  double acrossX = 0;  // where that part lies: 0 is the left or top end, 1 the right or bottom end
  double acrossY = 0;
};

[[nodiscard]] Ink findInk(const ImageView& page, const Look& look);

[[nodiscard]] Ink turnedClockwise(const Ink& ink);

}  // namespace fds
