#pragma once

#include <cstdint>
#include <memory>

#include "image.h"

namespace fds {

namespace clean {
struct PageMaps;
}

enum class Tone : std::uint8_t { kColour, kGrayscale };

// A page's paper, artwork and desk, read once and drawn at any size and strength.
class CleanFilter {
 public:
  explicit CleanFilter(const ImageView& page);

  // `source` is the analysed page at any size. Strength is clamped to 0 (Light) through 2 (Strong).
  // Several threads may draw at the same time.
  [[nodiscard]] Image draw(const ImageView& source, double strength, Tone tone) const;

 private:
  std::shared_ptr<const clean::PageMaps> maps_;
};

}  // namespace fds
