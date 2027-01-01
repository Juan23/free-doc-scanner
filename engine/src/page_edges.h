#pragma once

#include <optional>

#include "geometry.h"
#include "small_photo.h"

namespace fds {

// The points where nx * x + ny * y = distance. For a side of a clockwise quad, the normal points into the quad.
struct Line {
  double nx = 0;
  double ny = 0;
  double distance = 0;
};

[[nodiscard]] double distanceBetween(Point a, Point b);

// Twice the area of the triangle, positive when its corners run clockwise.
[[nodiscard]] double cross(Point a, Point b, Point c);

[[nodiscard]] double quadArea(const Quad& quad);

[[nodiscard]] Line sideLine(Point a, Point b);

// Not finite for parallel lines.
[[nodiscard]] Point intersect(const Line& a, const Line& b);

// Moves a corner just outside the photo onto its border. A corner further out, or not finite, is no corner.
[[nodiscard]] std::optional<Point> clampCorner(Point corner, Size size);

inline constexpr int kSideSamples = 24;
// A side with an edge along at least 90% of its samples.
inline constexpr int kStrongSupport = 22;

struct EdgeSearch {
  int reach = 5;  // pixels to either side
  int sign = 0;   // 1: lighter inside the quad; -1: darker inside; 0: either
  int minSupported = 13;
};

struct SideEdge {
  Line line;
  int supported = 0;  // samples with a clear edge
  int score = 0;
};

// The strongest edge parallel to the side from `a` to `b`.
[[nodiscard]] std::optional<SideEdge> sideEdge(Point a, Point b, const Levels& luma, const EdgeSearch& search = {});

[[nodiscard]] bool everySideHasEdge(const Quad& quad, const Levels& luma, const EdgeSearch& search = {});

}  // namespace fds
