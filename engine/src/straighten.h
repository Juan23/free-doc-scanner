#pragma once

#include "image.h"
#include "result.h"

namespace fds {

// Width-to-height ratio of the real page behind the corners. Returns NaN when the corners lie exactly on one line.
[[nodiscard]] double pageAspect(const Quad& corners, Size photo);

[[nodiscard]] Result<Image> straighten(const ImageView& photo, const Quad& corners);

// Removes the strip of desk or shadow that the corners left along each side.
[[nodiscard]] Image trimEdges(Image page);

}  // namespace fds
