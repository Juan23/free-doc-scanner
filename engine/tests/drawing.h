#pragma once

#include <algorithm>
#include <array>
#include <cstdint>

#include "image.h"

namespace drawing {

struct Colour {
  std::uint8_t r = 0;
  std::uint8_t g = 0;
  std::uint8_t b = 0;
};

// `inside` decides from a pixel's centre; `paint` changes its colour.
template <typename Inside, typename Paint>
void paintWhere(fds::Image& image, const Inside& inside, const Paint& paint) {
  for (int y = 0; y < image.size().height; y++) {
    const auto row = image.row(y);
    for (int x = 0; x < image.size().width; x++) {
      if (!inside(x + 0.5, y + 0.5)) continue;
      const auto pixel = row.subspan(static_cast<std::size_t>(x) * 4, 4);
      const Colour colour = paint(Colour{pixel[0], pixel[1], pixel[2]});
      std::ranges::copy(std::to_array<std::uint8_t>({colour.r, colour.g, colour.b, 255}), pixel.begin());
    }
  }
}

inline fds::Image desk(fds::Size size, Colour colour) {
  fds::Image image(size);
  paintWhere(image, [](double, double) { return true; }, [&](Colour) { return colour; });
  return image;
}

inline auto insideQuad(const fds::Quad& quad) {
  return [quad](double x, double y) {
    for (std::size_t i = 0; i < 4; i++) {
      const fds::Point a = quad[i];
      const fds::Point b = quad[(i + 1) % 4];
      if ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x) < 0) return false;
    }
    return true;
  };
}

inline void fill(fds::Image& image, const fds::Quad& quad, Colour colour) {
  paintWhere(image, insideQuad(quad), [&](Colour) { return colour; });
}

// Keeps `light` of 1 of the brightness inside the quad.
inline void shade(fds::Image& image, const fds::Quad& quad, double light) {
  const auto dim = [&](std::uint8_t value) { return static_cast<std::uint8_t>(value * light); };
  paintWhere(image, insideQuad(quad), [&](Colour c) { return Colour{dim(c.r), dim(c.g), dim(c.b)}; });
}

inline fds::Quad rectangle(double left, double top, double right, double bottom) {
  return {{{left, top}, {right, top}, {right, bottom}, {left, bottom}}};
}

// Lines of print across the page, `margin` of 1 in from its sides.
inline void print(fds::Image& image, const fds::Quad& page, Colour ink, int lines, double margin = 0.1) {
  const auto at = [&](double u, double v) {
    const auto mix = [](double a, double b, double t) { return a + (b - a) * t; };
    return fds::Point{mix(mix(page[0].x, page[1].x, u), mix(page[3].x, page[2].x, u), v),
                      mix(mix(page[0].y, page[1].y, u), mix(page[3].y, page[2].y, u), v)};
  };
  for (int line = 0; line < lines; line++) {
    const double top = margin + (1 - 2 * margin) * line / lines;
    const double bottom = top + (1 - 2 * margin) * 0.35 / lines;
    fill(image, {at(margin, top), at(1 - margin, top), at(1 - margin, bottom), at(margin, bottom)}, ink);
  }
}

}  // namespace drawing
