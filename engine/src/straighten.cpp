#include "straighten.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <optional>
#include <span>

#include "parallel.h"

namespace fds {
namespace {

// The long side survives cropping and gives the focal estimate for 24-28 mm equivalent phone cameras.
constexpr double kFocalPerLongSide = 0.72;
// How far the focal length read from the corners may stray from that: it is noisy on a page seen nearly flat.
constexpr double kFocalSpread = 1.25;
// Sides this close to parallel leave the focal length unknown.
constexpr double kParallel = 0.01;

// The sine of the angle between two sides, and the nearest corner's depth against the farthest. Less is a flat line.
constexpr double kMinAngle = 1e-9;
constexpr double kMinDepthRatio = 1e-6;

// A damaged draft can hold any number. Within this limit no calculation overflows.
constexpr double kFarthestCorner = 1e9;
// In pixels. No page has a side this short, and the square of a much shorter one is zero.
constexpr double kShortestSide = 1e-3;

struct Vec {
  double x = 0;
  double y = 0;
  double z = 0;
};

Vec cross(const Vec& a, const Vec& b) { return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x}; }

double dot(const Vec& a, const Vec& b) { return a.x * b.x + a.y * b.y + a.z * b.z; }

Vec scaledDifference(double scale, const Vec& a, const Vec& b) {
  return {scale * a.x - b.x, scale * a.y - b.y, scale * a.z - b.z};
}

Vec divided(const Vec& a, double by) { return {a.x / by, a.y / by, a.z / by}; }

// Moves a point of the flat page onto the photo: x = (across.x * u + down.x * v + origin.x) / (across.z * u + down.z *
// v + 1).
struct Projection {
  Vec across;
  Vec down;
  Point origin;
};

double distance(const Point& a, const Point& b) {
  const double x = a.x - b.x;
  const double y = a.y - b.y;
  return std::sqrt(x * x + y * y);
}

// Solves the projection that moves a square of side 1 onto the corners. Returns nothing for corners that enclose no
// page.
std::optional<Projection> projectionOnto(const Quad& corners) {
  const auto isNear = [](const Point& p) {
    return std::abs(p.x) <= kFarthestCorner && std::abs(p.y) <= kFarthestCorner;
  };
  if (!std::ranges::all_of(corners, isNear)) return std::nullopt;
  const auto& [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const Point right{topRight.x - bottomRight.x, topRight.y - bottomRight.y};
  const Point bottom{bottomLeft.x - bottomRight.x, bottomLeft.y - bottomRight.y};
  const Point skew{topLeft.x - topRight.x - bottom.x, topLeft.y - topRight.y - bottom.y};
  if (distance(topRight, bottomRight) < kShortestSide || distance(bottomLeft, bottomRight) < kShortestSide)
    return std::nullopt;
  const double area = right.x * bottom.y - bottom.x * right.y;
  const double sides = (right.x * right.x + right.y * right.y) * (bottom.x * bottom.x + bottom.y * bottom.y);
  if (area * area <= kMinAngle * kMinAngle * sides) return std::nullopt;

  const double g = (skew.x * bottom.y - bottom.x * skew.y) / area;
  const double h = (right.x * skew.y - skew.x * right.y) / area;
  // Each corner of an outline that bulges outwards everywhere has a depth above zero.
  const std::array<double, 4> depths{1, 1 + g, 1 + g + h, 1 + h};
  if (std::ranges::min(depths) < std::ranges::max(depths) * kMinDepthRatio) return std::nullopt;
  return Projection{{topRight.x - topLeft.x + g * topRight.x, topRight.y - topLeft.y + g * topRight.y, g},
                    {bottomLeft.x - topLeft.x + h * bottomLeft.x, bottomLeft.y - topLeft.y + h * bottomLeft.y, h},
                    topLeft};
}

// Keeps the page's longest sides, limited to about the photo's pixel count.
Size flatSize(const Quad& corners, Size photo) {
  const auto& [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const double across = std::max(distance(topLeft, topRight), distance(bottomLeft, bottomRight));
  const double down = std::max(distance(topLeft, bottomLeft), distance(topRight, bottomRight));
  const double found = pageAspect(corners, photo);
  const double aspect = found > 0 && std::isfinite(found) ? found : across / down;
  const auto pixels = static_cast<double>(pixelCount(photo));
  const double tall = std::min(std::max(down, across / aspect), std::sqrt(pixels / aspect));
  // A page under one pixel thick would otherwise stretch without limit.
  const double longest = std::min(pixels, double{kMaxSide});
  const auto side = [&](double length) { return static_cast<int>(std::clamp(std::floor(length + 0.5), 1.0, longest)); };
  return {side(tall * aspect), side(tall)};
}

constexpr int kTaps = 4;
constexpr std::size_t kBlockRow = std::size_t{kTaps} * kChannels;

// The four photo pixels in a line that one output pixel blends. `first` may lie outside the photo.
struct Taps {
  int first = 0;
  std::array<float, kTaps> weight{};
};

// Catmull-Rom comes 21% closer to the true print than bilinear on enlarged tilted crops (#101).
Taps cubicTaps(double at, int size) {
  // Two pixels outside the photo every tap already reads its edge.
  const double low = -2;
  const double high = size + 2.0;
  const double inside = std::clamp(at, low, high);
  // The cast rounds towards zero, so the shift keeps the value positive. std::floor is a library call here.
  constexpr int kShift = 4;
  const double shifted = inside - 0.5 + kShift;
  const int whole = static_cast<int>(shifted);
  const auto t = static_cast<float>(shifted - whole);
  const float t2 = t * t;
  const float t3 = t2 * t;
  return {whole - kShift - 1,
          {-0.5F * t + t2 - 0.5F * t3, 1 - 2.5F * t2 + 1.5F * t3, 0.5F * t + 2 * t2 - 1.5F * t3, 0.5F * (t3 - t2)}};
}

using TapRow = std::span<const std::uint8_t, kBlockRow>;

// The tapped pixels of one photo row. Only a row that crosses the photo's edge needs `edge` to hold repeated pixels.
TapRow tapRow(const ImageView& photo, int firstX, int y, std::array<std::uint8_t, kBlockRow>& edge) {
  const auto row = photo.row(std::clamp(y, 0, photo.size.height - 1));
  if (firstX >= 0 && firstX + kTaps <= photo.size.width) {
    return row.subspan(static_cast<std::size_t>(firstX) * kChannels).first<kBlockRow>();
  }
  for (std::size_t i = 0; i < kBlockRow; i++) {
    const int x = std::clamp(firstX + static_cast<int>(i / kChannels), 0, photo.size.width - 1);
    edge[i] = row[static_cast<std::size_t>(x) * kChannels + i % kChannels];
  }
  return edge;
}

void blend(const ImageView& photo, const Taps& across, const Taps& down, std::span<std::uint8_t, kChannels> out) {
  std::array<float, kBlockRow> columns{};
  std::array<std::uint8_t, kBlockRow> edge{};
  for (int r = 0; r < kTaps; r++) {
    const TapRow row = tapRow(photo, across.first, down.first + r, edge);
    const float weight = down.weight[static_cast<std::size_t>(r)];
    for (std::size_t i = 0; i < kBlockRow; i++) columns[i] += weight * static_cast<float>(row[i]);
  }
  std::array<float, kChannels> sum{};
  for (std::size_t c = 0; c < kTaps; c++) {
    for (std::size_t i = 0; i < kChannels; i++) sum[i] += across.weight[c] * columns[c * kChannels + i];
  }
  for (std::size_t i = 0; i < kChannels; i++) out[i] = roundedByte(std::clamp(sum[i], 0.0F, 255.0F));
}

void drawRow(const ImageView& photo, const Projection& onto, int y, std::span<std::uint8_t> out) {
  const double v = y + 0.5;
  const Vec start{onto.down.x * v + onto.origin.x, onto.down.y * v + onto.origin.y, onto.down.z * v + 1};
  const std::size_t width = out.size() / kChannels;
  for (std::size_t x = 0; x < width; x++) {
    const double u = static_cast<double>(x) + 0.5;
    const double scale = 1 / (onto.across.z * u + start.z);
    const Taps across = cubicTaps((onto.across.x * u + start.x) * scale, photo.size.width);
    const Taps down = cubicTaps((onto.across.y * u + start.y) * scale, photo.size.height);
    blend(photo, across, down, out.subspan(x * kChannels).first<kChannels>());
  }
}

constexpr int kDeepestTrim = 24;
constexpr int kShallowestSearch = 8;
// Pixels past the deepest trim that show how light the paper is.
constexpr int kPaperPixels = 4;
constexpr double kDarkerThanPaper = 20;

struct Side {
  bool vertical = false;
  bool rightOrBottom = false;
};

// How many of the sampled lines across one side are darker than the paper, by distance from the edge.
struct DarkCounts {
  std::array<int, kDeepestTrim + kPaperPixels - 1> at{};
  int limit = 0;
  int samples = 0;

  [[nodiscard]] double share(int depth) const {
    const auto d = static_cast<std::size_t>(depth);
    return (at[d] + at[d + 1] + at[d + 2]) / (3.0 * samples);
  }
};

double lightAt(const ImageView& page, Side side, int along, int depth) {
  const int length = side.vertical ? page.size.width : page.size.height;
  const int across = side.rightOrBottom ? length - 1 - depth : depth;
  const auto row = page.row(side.vertical ? along : across);
  const auto pixel = row.subspan(static_cast<std::size_t>(side.vertical ? across : along) * kChannels, kChannels);
  return (pixel[0] + pixel[1] + pixel[2]) / 3.0;
}

// Returns no samples when the page is too shallow behind the side to judge it.
DarkCounts countDark(const ImageView& page, Side side) {
  const int along = side.vertical ? page.size.height : page.size.width;
  const int across = side.vertical ? page.size.width : page.size.height;
  const int start = static_cast<int>(std::ceil(along * 0.05));
  const int end = static_cast<int>(std::floor(along * 0.95));
  DarkCounts dark;
  dark.limit = std::min(kDeepestTrim, across / 4 - kPaperPixels);
  if (dark.limit < kShallowestSearch) return dark;
  for (int a = start; a < end; a += 2) {
    double paper = 0;
    for (int i = 0; i < kPaperPixels; i++) paper += lightAt(page, side, a, dark.limit + i) / kPaperPixels;
    for (int d = 0; d < dark.limit + kPaperPixels - 1; d++) {
      if (lightAt(page, side, a, d) < paper - kDarkerThanPaper) dark.at[static_cast<std::size_t>(d)]++;
    }
    dark.samples++;
  }
  return dark;
}

// Returns 0 unless a strip of desk runs along nearly the whole side and gives way to paper.
int stripDepth(const DarkCounts& dark) {
  if (dark.share(0) < 0.85) return 0;
  for (int d = 4; d <= dark.limit; d++) {
    if (dark.share(d) >= 0.04) continue;
    // A tilted or curled page can begin before the last of the desk drops away.
    const double paperBegins = dark.at[0] - 0.02 * dark.samples;
    const auto first = std::ranges::find_if(dark.at, [&](int count) { return count < paperBegins; });
    return static_cast<int>(first - dark.at.begin());
  }
  return 0;
}

int trimDepth(const ImageView& page, Side side) {
  const DarkCounts dark = countDark(page, side);
  if (dark.samples == 0) return 0;
  if (const int strip = stripDepth(dark); strip > 0) return strip;
  const double shallow = dark.share(4);
  const double deep = dark.share(8);
  if (dark.share(0) - std::min(shallow, deep) < 0.10) return 0;
  return shallow <= deep + 0.04 ? 4 : 8;
}

}  // namespace

// Zhang and He, "Whiteboard scanning and image enhancement" (2007).
double pageAspect(const Quad& corners, Size photo) {
  const auto fromMiddle = [&](const Point& p) { return Vec{p.x - photo.width / 2.0, p.y - photo.height / 2.0, 1}; };
  const Vec topLeft = fromMiddle(corners[0]);
  const Vec topRight = fromMiddle(corners[1]);
  const Vec bottomRight = fromMiddle(corners[2]);
  const Vec bottomLeft = fromMiddle(corners[3]);
  const Vec diagonal = cross(topLeft, bottomRight);
  const double acrossDepth = dot(diagonal, bottomLeft) / dot(cross(topRight, bottomRight), bottomLeft);
  const double downDepth = dot(diagonal, topRight) / dot(cross(bottomLeft, bottomRight), topRight);
  const Vec across = scaledDifference(acrossDepth, topRight, topLeft);
  const Vec down = scaledDifference(downDepth, bottomLeft, topLeft);

  const double usual = kFocalPerLongSide * std::max(photo.width, photo.height);
  const bool parallel = std::abs(acrossDepth - 1) < kParallel || std::abs(downDepth - 1) < kParallel;
  const double focalSquared = -(across.x * down.x + across.y * down.y) / (across.z * down.z);
  const double focal = !parallel && focalSquared > 0
                           ? std::clamp(std::sqrt(focalSquared), usual / kFocalSpread, usual * kFocalSpread)
                           : usual;
  const auto lengthSquared = [&](const Vec& side) {
    return (side.x * side.x + side.y * side.y) / (focal * focal) + side.z * side.z;
  };
  return std::sqrt(lengthSquared(across) / lengthSquared(down));
}

Result<Image> straighten(const ImageView& photo, const Quad& corners) {
  const std::optional<Projection> square = projectionOnto(corners);
  if (!square) return Error::kInvalidCorners;
  const Size size = flatSize(corners, photo.size);
  const Projection onto{divided(square->across, size.width), divided(square->down, size.height), square->origin};
  Image page(size);
  forEachBand(size.height, [&](int first, int last) {
    for (int y = first; y < last; y++) drawRow(photo, onto, y, page.row(y));
  });
  return page;
}

Image trimEdges(Image page) {
  const ImageView view = page.view();
  const int top = trimDepth(view, {.vertical = false, .rightOrBottom = false});
  const int right = trimDepth(view, {.vertical = true, .rightOrBottom = true});
  const int bottom = trimDepth(view, {.vertical = false, .rightOrBottom = true});
  const int left = trimDepth(view, {.vertical = true, .rightOrBottom = false});
  if (top + right + bottom + left == 0) return page;
  Image trimmed({view.size.width - left - right, view.size.height - top - bottom});
  for (int y = 0; y < trimmed.size().height; y++) {
    const auto out = trimmed.row(y);
    std::ranges::copy(view.row(y + top).subspan(static_cast<std::size_t>(left) * kChannels, out.size()), out.begin());
  }
  return trimmed;
}

}  // namespace fds
