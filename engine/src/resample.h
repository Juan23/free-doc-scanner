#pragma once

#include "image.h"

namespace fds {

// How a shrunken copy avoids skipping source pixels.
enum class Mip : std::uint8_t {
  kNone,     // plain bilinear on the full image
  kNearest,  // bilinear on the closest half-size level
  kLinear,   // blend of the two closest half-size levels
};

// Source position = (destination position + 0.5) * step + origin, in pixels from the top left.
struct Sampling {
  double stepX = 1;
  double stepY = 1;
  double originX = 0;
  double originY = 0;
};

// Positions outside the source repeat its edge pixels.
[[nodiscard]] Image resample(const ImageView& source, Size size, const Sampling& sampling, Mip mip);

// Scales the whole source to `size`.
[[nodiscard]] Image resize(const ImageView& source, Size size, Mip mip);

}  // namespace fds
