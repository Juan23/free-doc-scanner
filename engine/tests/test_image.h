#pragma once

#include <doctest.h>

#include <algorithm>
#include <array>
#include <cstdint>

#include "image.h"

using Colour = std::array<std::uint8_t, 3>;

inline void paint(fds::Image& image, fds::Point from, fds::Point to, const Colour& colour) {
  for (int y = static_cast<int>(from.y); y < static_cast<int>(to.y); y++) {
    const auto row = image.row(y);
    for (int x = static_cast<int>(from.x); x < static_cast<int>(to.x); x++) {
      const auto pixel = row.subspan(static_cast<std::size_t>(x) * 4).first<4>();
      std::ranges::copy(colour, pixel.begin());
      pixel[3] = 255;
    }
  }
}

inline fds::Image filled(fds::Size size, const Colour& colour) {
  fds::Image image(size);
  paint(image, {0, 0}, {static_cast<double>(size.width), static_cast<double>(size.height)}, colour);
  return image;
}

// No two neighbours are equal, so a row or a column in the wrong place shows.
inline fds::Image patterned(fds::Size size) {
  fds::Image image(size);
  for (int y = 0; y < size.height; y++) {
    const auto row = image.row(y);
    for (int x = 0; x < size.width; x++) {
      const auto pixel = row.subspan(static_cast<std::size_t>(x) * 4).first<4>();
      pixel[0] = static_cast<std::uint8_t>(x * 7 + y * 13);
      pixel[1] = static_cast<std::uint8_t>(y);
      pixel[2] = static_cast<std::uint8_t>(y / 256 + x);
      pixel[3] = 255;
    }
  }
  return image;
}

inline Colour colourAt(const fds::Image& image, int x, int y) {
  const auto pixel = image.view().row(y).subspan(static_cast<std::size_t>(x) * 4).first<4>();
  CHECK(pixel[3] == 255);
  return {pixel[0], pixel[1], pixel[2]};
}

inline bool sameBytes(const fds::Image& a, const fds::Image& b) {
  return a.size() == b.size() && std::ranges::equal(a.view().rgba, b.view().rgba);
}
