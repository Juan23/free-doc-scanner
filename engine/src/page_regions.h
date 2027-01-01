#pragma once

#include <optional>

#include "geometry.h"
#include "small_photo.h"

namespace fds {

// A larger page replaces an earlier one only when it gains more than this factor in area.
inline constexpr double kAreaGain = 1.15;

struct RegionRules {
  bool mergeSplit = false;       // also try the two largest regions as one page
  bool edgesOnAllSides = false;  // each side needs an edge in the photo
};

// The page under the largest marked region that has a page's shape and does not touch the photo's border.
[[nodiscard]] std::optional<Quad> largestPage(Mask mask, const Levels& luma, const RegionRules& rules = {});

// Marks the areas that edges enclose, without the edges themselves.
[[nodiscard]] Mask edgeRegions(const Levels& luma);

// Marks the unmarked areas that do not reach the border, so print does not reduce the measured page area.
[[nodiscard]] Mask holesFilled(const Mask& mask);

}  // namespace fds
