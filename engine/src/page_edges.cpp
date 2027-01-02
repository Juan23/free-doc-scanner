#include "page_edges.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>

namespace fds {
namespace {

constexpr int kClearContrast = 10;
// One glossy spot must not outweigh the rest of a side.
constexpr int kMaxContrast = 32;

// Rounds half up. A sample on the last pixel's border may round one pixel past it.
std::uint8_t nearestLevel(const Levels& luma, double x, double y) {
  const int column = std::min(static_cast<int>(std::floor(x + 0.5)), luma.width() - 1);
  const int row = std::min(static_cast<int>(std::floor(y + 0.5)), luma.height() - 1);
  return luma.at(column, row);
}

SideEdge edgeAtOffset(Point a, Point b, int offset, const Levels& luma, int sign) {
  const Line side = sideLine(a, b);
  SideEdge edge{{side.nx, side.ny, side.distance + offset}};
  for (int step = 1; step <= kSideSamples; step++) {
    const double t = step / (kSideSamples + 1.0);
    const double x = a.x + (b.x - a.x) * t + side.nx * offset;
    const double y = a.y + (b.y - a.y) * t + side.ny * offset;
    // Two equal corners give NaN, which must fail this test.
    if (!(x >= 2 && x < luma.width() - 2 && y >= 2 && y < luma.height() - 2)) continue;
    const int inside = nearestLevel(luma, x + 1.5 * side.nx, y + 1.5 * side.ny);
    const int outside = nearestLevel(luma, x - 1.5 * side.nx, y - 1.5 * side.ny);
    const int contrast = sign == 0 ? std::abs(inside - outside) : (inside - outside) * sign;
    if (contrast >= kClearContrast) edge.supported++;
    edge.score += std::clamp(contrast, 0, kMaxContrast);
  }
  return edge;
}

}  // namespace

double distanceBetween(Point a, Point b) {
  const double x = b.x - a.x;
  const double y = b.y - a.y;
  return std::sqrt(x * x + y * y);
}

double cross(Point a, Point b, Point c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }

double quadArea(const Quad& quad) { return (cross(quad[0], quad[1], quad[2]) + cross(quad[0], quad[2], quad[3])) / 2; }

Line sideLine(Point a, Point b) {
  const double length = distanceBetween(a, b);
  const double nx = (a.y - b.y) / length;
  const double ny = (b.x - a.x) / length;
  return {nx, ny, nx * a.x + ny * a.y};
}

Point intersect(const Line& a, const Line& b) {
  const double determinant = a.nx * b.ny - a.ny * b.nx;
  return {(a.distance * b.ny - b.distance * a.ny) / determinant, (a.nx * b.distance - b.nx * a.distance) / determinant};
}

std::optional<Point> clampCorner(Point corner, Size size) {
  constexpr double kMargin = 3;
  const double x = std::clamp(corner.x, 0.0, static_cast<double>(size.width));
  const double y = std::clamp(corner.y, 0.0, static_cast<double>(size.height));
  // Written so that NaN fails.
  const bool close = std::abs(corner.x - x) <= kMargin && std::abs(corner.y - y) <= kMargin;
  return close ? std::optional(Point{x, y}) : std::nullopt;
}

std::optional<SideEdge> sideEdge(Point a, Point b, const Levels& luma, const EdgeSearch& search) {
  std::optional<SideEdge> best;
  int bestScore = 0;
  for (int offset = -search.reach; offset <= search.reach; offset++) {
    const SideEdge edge = edgeAtOffset(a, b, offset, luma, search.sign);
    if (edge.supported < search.minSupported || edge.score <= bestScore) continue;
    bestScore = edge.score;
    best = edge;
  }
  return best;
}

bool everySideHasEdge(const Quad& quad, const Levels& luma, const EdgeSearch& search) {
  for (std::size_t i = 0; i < 4; i++) {
    if (!sideEdge(quad[i], quad[(i + 1) % 4], luma, search)) return false;
  }
  return true;
}

}  // namespace fds
