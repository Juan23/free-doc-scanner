#pragma once

#include "clean_grid.h"

// Squares of (2 * radius + 1) cells. Positions outside the grid repeat its edge cells.
namespace fds::clean {

// The largest or smallest level of each channel around every cell. The cost grows with the radius.
[[nodiscard]] Photo brightestAround(const Photo& photo, int radius);
[[nodiscard]] Photo darkestAround(const Photo& photo, int radius);

// The cost is the same for every radius.
[[nodiscard]] Mask grown(const Mask& mask, int radius);
[[nodiscard]] Mask shrunk(const Mask& mask, int radius);

}  // namespace fds::clean
