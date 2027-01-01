#include "page_outline.h"

#include <algorithm>
#include <cassert>
#include <cmath>
#include <ranges>
#include <utility>

namespace fds {
namespace {

std::vector<Point> outlinePoints(const Outline& outline) {
  std::vector<Point> points;
  for (std::size_t y = 0; y < outline.left.size(); y++) {
    if (outline.right[y] < 0) continue;
    const double row = static_cast<double>(y) + 0.5;
    points.push_back({outline.left[y] + 0.5, row});
    if (outline.right[y] > outline.left[y]) points.push_back({outline.right[y] + 0.5, row});
  }
  return points;
}

// One side of the hull, without its last point.
template <typename Points>
void appendChain(std::vector<Point>& hull, const Points& ordered) {
  std::vector<Point> chain;
  for (const Point& point : ordered) {
    while (chain.size() > 1 && cross(chain[chain.size() - 2], chain.back(), point) <= 0) chain.pop_back();
    chain.push_back(point);
  }
  hull.insert(hull.end(), chain.begin(), chain.end() - 1);
}

std::vector<Point> convexHull(std::vector<Point> points) {
  assert(!points.empty());
  std::ranges::sort(points, [](const Point& a, const Point& b) { return a.x != b.x ? a.x < b.x : a.y < b.y; });
  std::vector<Point> hull;
  appendChain(hull, points);
  appendChain(hull, std::views::reverse(points));
  return hull;
}

// The largest quad on the hull's points, unless the hull is too round or ragged for a page.
std::optional<Quad> largestQuad(const std::vector<Point>& hull) {
  constexpr double kMinShareOfHull = 0.78;
  std::optional<Quad> quad;
  double best = 0;
  const std::size_t n = hull.size();
  // Each diagonal splits the quad into two triangles whose areas can be maximized independently.
  for (std::size_t a = 0; a + 3 < n; a++) {
    std::size_t b = a + 1;
    std::size_t d = a + 3;
    for (std::size_t c = a + 2; c + 1 < n; c++) {
      while (b + 1 < c && cross(hull[a], hull[b + 1], hull[c]) >= cross(hull[a], hull[b], hull[c])) b++;
      d = std::max(d, c + 1);
      while (d + 1 < n && cross(hull[a], hull[c], hull[d + 1]) >= cross(hull[a], hull[c], hull[d])) d++;
      const double area = cross(hull[a], hull[b], hull[c]) + cross(hull[a], hull[c], hull[d]);
      if (area <= best) continue;
      best = area;
      quad = Quad{hull[a], hull[b], hull[c], hull[d]};
    }
  }
  double hullArea = 0;
  for (std::size_t i = 1; i < n; i++) hullArea += cross(hull[0], hull[i - 1], hull[i]);
  return best >= kMinShareOfHull * hullArea ? quad : std::nullopt;
}

// A point of the outline, seen from a side of the quad.
struct SideSample {
  double along = 0;
  double offset = 0;
};

std::vector<SideSample> outlineAlongSide(Point a, Point b, const Outline& outline) {
  constexpr int kReach = 30;
  const Line side = sideLine(a, b);
  const double length = distanceBetween(a, b);
  const double rows = static_cast<double>(outline.left.size());
  std::vector<SideSample> samples;
  for (int step = 2; step <= 22; step++) {
    const double t = step / 24.0;
    const double x = a.x + (b.x - a.x) * t;
    const double y = a.y + (b.y - a.y) * t;
    for (int offset = -kReach; offset <= kReach; offset++) {
      const double row = std::floor(y + side.ny * offset);
      const double column = std::floor(x + side.nx * offset);
      if (!(row >= 0 && row < rows)) continue;
      const auto at = static_cast<std::size_t>(row);
      if (column < outline.left[at] || column > outline.right[at]) continue;
      samples.push_back({length * t, static_cast<double>(offset)});
      break;
    }
  }
  return samples;
}

// The line through most of the outline near one side, which ignores a fold or a bite in it.
Line fitSide(Point a, Point b, const Outline& outline) {
  const Line side = sideLine(a, b);
  const std::vector<SideSample> samples = outlineAlongSide(a, b, outline);
  std::vector<double> slopes;
  for (std::size_t i = 0; i < samples.size(); i++) {
    for (std::size_t j = i + 1; j < samples.size(); j++) {
      slopes.push_back((samples[j].offset - samples[i].offset) / (samples[j].along - samples[i].along));
    }
  }
  if (slopes.empty()) return side;
  const double slope = median(std::move(slopes));
  std::vector<double> offsets;
  offsets.reserve(samples.size());
  for (const SideSample& sample : samples) offsets.push_back(sample.offset - slope * sample.along);
  // Fit toward the outside so the crop keeps the paper along slightly curved edges.
  const auto outer = offsets.begin() + static_cast<std::ptrdiff_t>(0.15 * static_cast<double>(offsets.size()));
  std::ranges::nth_element(offsets, outer);
  const double nx = side.nx - slope * side.ny;
  const double ny = side.ny + slope * side.nx;
  return {nx, ny, nx * a.x + ny * a.y + *outer};
}

int edgeSamples(Point a, Point b, const Levels& luma) {
  const auto edge = sideEdge(a, b, luma, {.minSupported = 0});
  return edge ? edge->supported : 0;
}

// Pulls in a corner that lies out on a scrap of desk or a finger joined to the page.
Quad trimCorners(const Quad& quad, const Outline& outline, const Levels& luma) {
  // Require strong edges before pulling in a corner so a ragged page keeps its outline.
  constexpr double kMinTrim = 0.03;
  const Size size = luma.size();
  const double minMove = kMinTrim * distanceBetween({0, 0}, wholePhoto(size)[2]);
  const Point centre{(quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4,
                     (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4};
  std::array<Line, 4> fitted;
  for (std::size_t i = 0; i < 4; i++) fitted[i] = fitSide(quad[i], quad[(i + 1) % 4], outline);

  Quad result = quad;
  for (std::size_t i = 0; i < 4; i++) {
    const Point corner = quad[i];
    const auto moved = clampCorner(intersect(fitted[(i + 3) % 4], fitted[i]), size);
    if (!moved || distanceBetween(*moved, corner) <= minMove) continue;
    if (distanceBetween(*moved, centre) >= distanceBetween(corner, centre)) continue;
    const Point previous = quad[(i + 3) % 4];
    const Point next = quad[(i + 1) % 4];
    const int now = edgeSamples(previous, corner, luma) + edgeSamples(corner, next, luma);
    const int trimmed = edgeSamples(previous, *moved, luma) + edgeSamples(*moved, next, luma);
    if (trimmed > now && trimmed >= 2 * kStrongSupport) result[i] = *moved;
  }
  return result;
}

// Moves a side out to the hull, but not so far that it adds much more than a curl or a tear.
Line coverHull(const Line& side, const Line& base, double maxMove, const std::vector<Point>& hull) {
  const double halfPixel = (std::abs(side.nx) + std::abs(side.ny)) / 2;
  double outer = side.distance;
  for (const Point& p : hull) outer = std::min(outer, side.nx * p.x + side.ny * p.y - halfPixel);
  return {side.nx, side.ny, std::max(std::min(side.distance, base.distance) - maxMove, outer)};
}

std::optional<Quad> cornersBetween(const std::array<Line, 4>& sides, Size size) {
  Quad corners;
  for (std::size_t i = 0; i < 4; i++) {
    const Line& a = sides[(i + 3) % 4];
    const Line& b = sides[i];
    if (a.nx * b.ny - a.ny * b.nx <= 0) return std::nullopt;
    const auto corner = clampCorner(intersect(a, b), size);
    if (!corner) return std::nullopt;
    corners[i] = *corner;
  }
  return corners;
}

// Lays each side of the quad on the page's edge in the photo.
std::optional<Quad> refine(const Quad& quad, const std::vector<Point>& hull, const Outline& outline, const Levels& luma,
                           bool edgesOnAllSides) {
  std::array<std::optional<SideEdge>, 4> edges;
  for (std::size_t i = 0; i < 4; i++) edges[i] = sideEdge(quad[i], quad[(i + 1) % 4], luma);
  const auto supported = std::ranges::count_if(edges, [](const auto& edge) { return edge.has_value(); });
  if (supported < (edgesOnAllSides ? 4 : 1)) return std::nullopt;

  std::array<Line, 4> sides;
  for (std::size_t i = 0; i < 4; i++) {
    const Point a = quad[i];
    const Point b = quad[(i + 1) % 4];
    const std::optional<SideEdge>& edge = edges[i];
    if (supported == 1) {
      // With one confirmed edge, the segmented patch may include the surface under the page.
      sides[i] = edge ? edge->line : fitSide(a, b, outline);
      continue;
    }
    const Line base = sideLine(a, b);
    const double maxMove = 0.03 * quadArea(quad) / distanceBetween(a, b);
    sides[i] = coverHull(edge ? edge->line : base, base, maxMove, hull);
  }
  return cornersBetween(sides, luma.size());
}

}  // namespace

Outline::Outline(Size size)
    : left(static_cast<std::size_t>(size.height), size.width), right(static_cast<std::size_t>(size.height), -1) {}

void Outline::add(int y, int first, int last) {
  const auto row = static_cast<std::size_t>(y);
  left[row] = std::min(left[row], first);
  right[row] = std::max(right[row], last);
}

std::optional<Quad> pageOf(const Outline& outline, double area, const Levels& luma, bool edgesOnAllSides) {
  constexpr double kMinFilled = 0.35;
  const std::vector<Point> hull = convexHull(outlinePoints(outline));
  const std::optional<Quad> largest = largestQuad(hull);
  if (!largest || area < kMinFilled * quadArea(*largest)) return std::nullopt;
  return refine(trimCorners(*largest, outline, luma), hull, outline, luma, edgesOnAllSides);
}

}  // namespace fds
