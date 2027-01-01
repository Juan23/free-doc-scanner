#pragma once

#include "image.h"

namespace fds {

// Clockwise quarter turns that stand the page's text upright. Returns 0 when unsure, because
// a wrong turn on an upright page is worse than a missed one.
[[nodiscard]] int uprightTurns(const ImageView& page);

[[nodiscard]] Image turned(const ImageView& image, int clockwiseQuarterTurns);

}  // namespace fds
