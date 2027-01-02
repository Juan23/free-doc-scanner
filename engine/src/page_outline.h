#pragma once

#include <optional>
#include <vector>

#include "page_edges.h"

namespace fds {

// The leftmost and rightmost pixel of a region in each row. A row without pixels has left > right.
struct Outline {
  explicit Outline(Size size);
  void add(int y, int first, int last);

  std::vector<int> left;
  std::vector<int> right;
};

// The page whose sides follow the outline of a region of `area` pixels.
// Returns nothing when the region has no page's shape or too few sides with an edge in the photo.
[[nodiscard]] std::optional<Quad> pageOf(const Outline& outline, double area, const Levels& luma, bool edgesOnAllSides);

}  // namespace fds
