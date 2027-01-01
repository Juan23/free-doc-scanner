#include "shaded_corner.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <optional>
#include <vector>

#include "page_edges.h"

namespace fds {
namespace {

// Opposite sides have opposing normals, so dot products near -1 are nearly parallel.
constexpr double kParallelDot = -0.98;
constexpr double kCloseDot = -0.96;
constexpr double kNearParallelDot = -0.95;
constexpr double kMinDotGain = 0.02;
constexpr int kMinSideSupport = 15;

struct Side {
  Point a;
  Point b;
};

double dot(const Line& a, const Line& b) { return a.nx * b.nx + a.ny * b.ny; }

double roundHalfUp(double value) { return std::floor(value + 0.5); }

bool inQuad(const Quad& quad, double x, double y) {
  for (std::size_t i = 0; i < 4; i++) {
    if (cross(quad[i], quad[(i + 1) % 4], {x, y}) < 0) return false;
  }
  return true;
}

// Calls `visit` for each pixel of a grid of `step` pixels that lies in the quad.
template <typename Visit>
void forEachPixelIn(const Quad& quad, Size size, int step, const Visit& visit) {
  const auto [left, right] = std::ranges::minmax(quad, {}, &Point::x);
  const auto [top, bottom] = std::ranges::minmax(quad, {}, &Point::y);
  const int lastX = std::min(size.width - 1, static_cast<int>(roundHalfUp(right.x)));
  const int lastY = std::min(size.height - 1, static_cast<int>(roundHalfUp(bottom.y)));
  for (int y = static_cast<int>(top.y); y <= lastY; y += step) {
    for (int x = static_cast<int>(left.x); x <= lastX; x += step) {
      if (inQuad(quad, x, y)) visit(x, y);
    }
  }
}

int pageChroma(const Quad& page, const SmallPhoto& photo) {
  std::vector<int> values;
  forEachPixelIn(page, photo.size(), 3, [&](int x, int y) { values.push_back(photo.redMinusBlue.at(x, y)); });
  return median(std::move(values));
}

// Whether the area that `updated` adds to `current` looks like shaded paper of the same colour.
bool addsEvenPaper(const Quad& current, const Quad& updated, const SmallPhoto& photo, int chroma) {
  constexpr int kMaxLumaSpread = 15;
  constexpr int kMaxChromaGap = 16;
  std::vector<int> addedLuma;
  std::vector<int> addedChroma;
  forEachPixelIn(updated, photo.size(), 2, [&](int x, int y) {
    if (inQuad(current, x, y)) return;
    addedLuma.push_back(photo.luma.at(x, y));
    addedChroma.push_back(photo.redMinusBlue.at(x, y));
  });
  if (addedLuma.size() < 12) return false;
  const int middle = median(addedLuma);
  for (int& value : addedLuma) value = std::abs(value - middle);
  return median(std::move(addedLuma)) <= kMaxLumaSpread &&
         std::abs(median(std::move(addedChroma)) - chroma) <= kMaxChromaGap;
}

// Whether paper and desk differ on the two sides of the edge, and not only right at it.
bool hasSurfaceStep(const Side& side, const Line& edge, const Levels& luma, int sign) {
  constexpr int kInside = 5;
  constexpr int kNear = 6;
  constexpr int kFar = 10;
  constexpr int kMinStep = 10;
  constexpr std::size_t kMinSamples = 8;
  const double offset = edge.distance - sideLine(side.a, side.b).distance;
  std::vector<int> inside;
  std::vector<int> near;
  std::vector<int> far;
  for (int step = 2; step <= 23; step++) {
    const double t = step / 25.0;
    const auto sample = [&](int depth) -> std::optional<int> {
      const double x = roundHalfUp(side.a.x + (side.b.x - side.a.x) * t + edge.nx * offset + depth * edge.nx);
      const double y = roundHalfUp(side.a.y + (side.b.y - side.a.y) * t + edge.ny * offset + depth * edge.ny);
      if (x != std::clamp(x, 0.0, luma.width() - 1.0) || y != std::clamp(y, 0.0, luma.height() - 1.0))
        return std::nullopt;
      return luma.at(static_cast<int>(x), static_cast<int>(y));
    };
    const auto inner = sample(kInside);
    const auto outer = sample(-kNear);
    if (!inner || !outer) continue;
    inside.push_back(*inner);
    near.push_back(*outer);
    if (const auto farther = sample(-kFar)) far.push_back(*farther);
  }
  if (inside.size() < kMinSamples) return false;
  const int paper = median(std::move(inside));
  if ((paper - median(std::move(near))) * sign < kMinStep) return false;
  // A thin dark crack (a plank gap) lies between two like surfaces, so the step must hold further out too.
  return far.size() < kMinSamples || (paper - median(std::move(far))) * sign >= kMinStep;
}

// 1 when the page is lighter than the desk, otherwise -1.
int paperSign(const Quad& page, const Levels& luma) {
  int lighter = 0;
  int darker = 0;
  for (std::size_t i = 0; i < 4; i++) {
    const Point a = page[i];
    const Point b = page[(i + 1) % 4];
    if (const auto edge = sideEdge(a, b, luma, {2, 1, kMinSideSupport})) lighter += edge->score;
    if (const auto edge = sideEdge(a, b, luma, {2, -1, kMinSideSupport})) darker += edge->score;
  }
  return lighter >= darker ? 1 : -1;
}

// A score of 0 means that no extension was found.
struct Extension {
  Quad page;
  double score = 0;
};

// Slides one corner outward along one of its sides. The corner's other side, the closing side, moves with it.
class CornerSlide {
 public:
  // `forward` slides away from the previous corner and moves the side to the next one; otherwise the reverse.
  CornerSlide(const Quad& page, std::size_t corner, bool forward, const SmallPhoto& photo, int sign)
      : page_(page),
        corner_(corner),
        neighbour_((corner + (forward ? 1 : 3)) % 4),
        forward_(forward),
        photo_(photo),
        sign_(sign),
        anchor_(page[(corner + (forward ? 3 : 1)) % 4]) {
    const Point opposite = page[(corner + 2) % 4];
    opposite_ = forward ? sideLine(opposite, anchor_) : sideLine(anchor_, opposite);
    beyond_ = forward ? sideLine(page[neighbour_], opposite) : sideLine(opposite, page[neighbour_]);
    const Side closing = clockwise(page[corner], page[neighbour_]);
    oldDot_ = dot(sideLine(closing.a, closing.b), opposite_);
    const auto edge = sideEdge(closing.a, closing.b, photo.luma, {5, sign, kMinSideSupport});
    hasEdge_ = edge.has_value();
    oldScore_ = edge ? edge->score : 0;
  }

  [[nodiscard]] Extension best(int chroma) const {
    Extension best{page_};
    const Point corner = page_[corner_];
    const double length = distanceBetween(anchor_, corner);
    if (length < 10 || (oldDot_ <= kParallelDot && hasEdge_)) return best;
    const Size size = photo_.size();
    const double diagonal = distanceBetween({0, 0}, wholePhoto(size)[2]);
    for (int s = static_cast<int>(roundHalfUp(0.04 * diagonal)); s <= diagonal * 0.5; s += 3) {
      const Point slid{corner.x + (corner.x - anchor_.x) / length * s, corner.y + (corner.y - anchor_.y) / length * s};
      if (slid.x < 1 || slid.x >= size.width - 1 || slid.y < 1 || slid.y >= size.height - 1) break;
      const auto extension = at(slid, best.score);
      if (extension && addsEvenPaper(page_, extension->page, photo_, chroma)) best = *extension;
    }
    return best;
  }

 private:
  // The two points in the order that keeps the quad clockwise.
  [[nodiscard]] Side clockwise(Point corner, Point after) const {
    return forward_ ? Side{corner, after} : Side{after, corner};
  }

  [[nodiscard]] bool improvesShape(const Side& closing) const {
    const double newDot = dot(sideLine(closing.a, closing.b), opposite_);
    if (oldDot_ <= kParallelDot) return newDot < oldDot_;
    return newDot <= kCloseDot && newDot < oldDot_ - kMinDotGain;
  }

  // The page with its corner near `slid`, if real edges support it better than `scoreToBeat`.
  [[nodiscard]] std::optional<Extension> at(Point slid, double scoreToBeat) const {
    const Side closing = clockwise(slid, page_[neighbour_]);
    if (!improvesShape(closing)) return std::nullopt;
    const auto close = sideEdge(closing.a, closing.b, photo_.luma, {12, sign_, kMinSideSupport});
    if (!close || (oldDot_ <= kNearParallelDot && close->score <= oldScore_)) return std::nullopt;
    if (!hasSurfaceStep(closing, close->line, photo_.luma, sign_)) return std::nullopt;
    const Side added = clockwise(page_[corner_], slid);
    const auto along = sideEdge(added.a, added.b, photo_.luma, {12, sign_, 10});
    if (!along) return std::nullopt;
    const double score = close->score + 0.5 * along->score;
    if (score <= scoreToBeat) return std::nullopt;

    const auto corner = clampCorner(intersect(along->line, close->line), photo_.size());
    const auto neighbour = clampCorner(intersect(close->line, beyond_), photo_.size());
    if (!corner || !neighbour) return std::nullopt;
    Quad updated = page_;
    updated[corner_] = *corner;
    updated[neighbour_] = *neighbour;
    if (quadArea(updated) <= quadArea(page_) * 1.01) return std::nullopt;
    return Extension{updated, score};
  }

  Quad page_;
  std::size_t corner_;
  std::size_t neighbour_;
  bool forward_;
  const SmallPhoto& photo_;
  int sign_;
  Point anchor_;
  Line opposite_;  // the side across from the closing side
  Line beyond_;    // the side that the neighbour corner slides on
  double oldDot_ = 0;
  bool hasEdge_ = false;
  int oldScore_ = 0;
};

}  // namespace

Quad withShadedCorners(const Quad& page, const SmallPhoto& photo) {
  const int sign = paperSign(page, photo.luma);
  Quad current = page;
  for (std::size_t corner = 0; corner < 4; corner++) {
    const int chroma = pageChroma(current, photo);
    const Extension onward = CornerSlide(current, corner, true, photo, sign).best(chroma);
    const Extension backward = CornerSlide(current, corner, false, photo, sign).best(chroma);
    current = backward.score > onward.score ? backward.page : onward.page;
  }
  return current;
}

}  // namespace fds
