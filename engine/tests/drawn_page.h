#pragma once

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <span>

#include "image.h"

// Pages made of flat rectangles, with the exact colours a test asks for.
namespace drawn {

using Colour = std::array<int, 3>;

struct Box {
  int left = 0;
  int top = 0;
  int width = 0;
  int height = 0;
};

inline std::span<std::uint8_t> pixelAt(fds::Image& page, int x, int y) {
  return page.row(y).subspan(static_cast<std::size_t>(x) * fds::kChannels, fds::kChannels);
}

inline Colour colourAt(const fds::Image& page, int x, int y) {
  const auto pixel = page.view().row(y).subspan(static_cast<std::size_t>(x) * fds::kChannels, fds::kChannels);
  return {pixel[0], pixel[1], pixel[2]};
}

inline int darkest(const Colour& colour) { return std::ranges::min(colour); }
inline int brightest(const Colour& colour) { return std::ranges::max(colour); }

inline void paint(fds::Image& page, const Box& box, const std::function<Colour(int x, int y)>& colour) {
  for (int y = box.top; y < box.top + box.height; y++) {
    for (int x = box.left; x < box.left + box.width; x++) {
      const Colour wanted = colour(x, y);
      const auto pixel = pixelAt(page, x, y);
      for (std::size_t c = 0; c < wanted.size(); c++) pixel[c] = static_cast<std::uint8_t>(wanted.at(c));
      pixel[3] = 255;
    }
  }
}

inline void fill(fds::Image& page, const Box& box, const Colour& colour) {
  paint(page, box, [&](int, int) { return colour; });
}

// Darkens what is there, as a shadow does.
inline void darken(fds::Image& page, const Box& box, double share) {
  paint(page, box, [&](int x, int y) {
    Colour colour = colourAt(page, x, y);
    for (int& level : colour) level = static_cast<int>(level * share);
    return colour;
  });
}

inline fds::Image sheet(fds::Size size, const Colour& paper) {
  fds::Image page(size);
  fill(page, {0, 0, size.width, size.height}, paper);
  return page;
}

// Rows of short upright strokes, two pixels wide, like lines of print.
inline void print(fds::Image& page, const Box& box, const Colour& ink) {
  for (int y = box.top; y + 10 <= box.top + box.height; y += 24) {
    for (int x = box.left; x + 2 <= box.left + box.width; x += 8) fill(page, {x, y, 2, 10}, ink);
  }
}

}  // namespace drawn
