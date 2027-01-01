#pragma once

#include "geometry.h"
#include "small_photo.h"

namespace fds {

// Moves a side back out to the page's true edge where a shadow cut a corner off the found page.
[[nodiscard]] Quad withShadedCorners(const Quad& page, const SmallPhoto& photo);

}  // namespace fds
