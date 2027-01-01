#pragma once

#include <cstdint>
#include <vector>

#include "image.h"

namespace fds {

enum class Tone : std::uint8_t { kColour, kGrayscale };

// A page's paper, artwork and desk, read once and drawn at any size and strength.
class CleanFilter {
 public:
  explicit CleanFilter(const ImageView& page);

  // `source` is the analysed page at any size. Strength is clamped to 0 (Light) through 2 (Strong).
  [[nodiscard]] Image draw(const ImageView& source, double strength, Tone tone) const;
};

}  // namespace fds
