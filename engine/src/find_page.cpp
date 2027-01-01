#include "find_page.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <optional>
#include <vector>

#include "page_edges.h"
#include "page_regions.h"
#include "resample.h"
#include "shaded_corner.h"
#include "small_photo.h"

namespace fds {
namespace {

constexpr double kCopySide = 300;
constexpr int kMinCopySide = 5;

Size copySize(Size photo) {
  const double scale = std::min(1.0, kCopySide / std::max(photo.width, photo.height));
  const auto scaled = [&](int side) { return static_cast<int>(std::floor(side * scale + 0.5)); };
  return {scaled(photo.width), scaled(photo.height)};
}

// The luma of pixels that are not strongly coloured, and 0 for the others.
Levels paperLuma(const SmallPhoto& photo) {
  constexpr int kMaxPaperSaturation = 80;
  Levels paper(photo.size());
  for (int y = 0; y < paper.height(); y++) {
    for (int x = 0; x < paper.width(); x++) {
      if (photo.saturation.at(x, y) <= kMaxPaperSaturation) paper.at(x, y) = photo.luma.at(x, y);
    }
  }
  return paper;
}

template <typename T>
int borderMedian(const Grid<T>& grid) {
  std::vector<int> values;
  for (int x = 0; x < grid.width(); x++) {
    values.push_back(grid.at(x, 0));
    values.push_back(grid.at(x, grid.height() - 1));
  }
  for (int y = 1; y < grid.height() - 1; y++) {
    values.push_back(grid.at(0, y));
    values.push_back(grid.at(grid.width() - 1, y));
  }
  return median(std::move(values));
}

// How much each pixel differs from the desk, which the photo's border shows.
Levels deskDistance(const SmallPhoto& photo) {
  const int deskLuma = borderMedian(photo.luma);
  const int deskChroma = borderMedian(photo.redMinusBlue);
  Levels distance(photo.size());
  for (int y = 0; y < distance.height(); y++) {
    for (int x = 0; x < distance.width(); x++) {
      const int luma = std::abs(photo.luma.at(x, y) - deskLuma);
      const int chroma = std::abs(photo.redMinusBlue.at(x, y) - deskChroma);
      distance.at(x, y) = static_cast<std::uint8_t>(std::min(255, luma / 2 + 2 * chroma));
    }
  }
  return distance;
}

// Tries one way after another to tell the page from the desk.
class PageFinder {
 public:
  explicit PageFinder(const ImageView& copy)
      : photo_(copy),
        paper_(paperLuma(photo_)),
        distance_(deskDistance(photo_)),
        histogram_(histogramOf(photo_.luma)),
        paperLumaCutoff_(otsuThreshold(histogram_)),
        deskDistanceCutoff_(otsuThreshold(histogramOf(distance_))) {}

  [[nodiscard]] std::optional<Quad> find() const {
    const auto page = segmentedPage();
    return page ? std::optional(withShadedCorners(*page, photo_)) : std::nullopt;
  }

 private:
  [[nodiscard]] std::optional<Quad> segmentedPage() const {
    if (const auto page = combinedPage()) return page;
    if (const auto page = brightPage(paperLumaCutoff_)) return page;
    if (const auto page = distantPage()) return page;
    if (const auto page = brightPage((paperLumaCutoff_ + otsuThreshold(histogram_, paperLumaCutoff_ + 1)) / 2))
      return page;
    if (const auto page = edgePage()) return page;
    return colouredPage();
  }

  [[nodiscard]] std::optional<Quad> brightPage(int threshold) const {
    return largestPage(maskWhere(photo_.size(), [&](int x, int y) { return paper_.at(x, y) > threshold; }),
                       photo_.luma);
  }

  [[nodiscard]] std::optional<Quad> distantPage(const RegionRules& rules = {}) const {
    return largestPage(maskWhere(photo_.size(), [&](int x, int y) { return distance_.at(x, y) > deskDistanceCutoff_; }),
                       photo_.luma, rules);
  }

  [[nodiscard]] std::optional<Quad> combinedPage() const {
    const auto isPage = [&](int x, int y) {
      return paper_.at(x, y) > paperLumaCutoff_ || distance_.at(x, y) > deskDistanceCutoff_;
    };
    const auto page = largestPage(maskWhere(photo_.size(), isPage), photo_.luma);
    if (!page || everySideHasEdge(*page, photo_.luma)) return page;
    // A bright desk patch can join the page in the combined mask and leave a side without an edge.
    const auto bright = brightPage(paperLumaCutoff_);
    if (bright && quadArea(*bright) * kAreaGain >= quadArea(*page) &&
        everySideHasEdge(*bright, photo_.luma, {.minSupported = kStrongSupport})) {
      return bright;
    }
    const auto distant = distantPage({.edgesOnAllSides = true});
    return distant ? distant : page;
  }

  // Fingers can join bright paper to the frame and leave only a crease as an enclosed edge.
  [[nodiscard]] std::optional<Quad> edgePage() const {
    constexpr int kNeutralSaturation = 15;
    const auto enclosed = largestPage(edgeRegions(photo_.luma), photo_.luma, {.mergeSplit = true});
    if (!enclosed) return std::nullopt;
    const auto isPage = [&](int x, int y) {
      return paper_.at(x, y) > paperLumaCutoff_ && photo_.saturation.at(x, y) <= kNeutralSaturation;
    };
    const auto neutral = largestPage(maskWhere(photo_.size(), isPage), photo_.luma, {.edgesOnAllSides = true});
    return neutral && quadArea(*neutral) > quadArea(*enclosed) * kAreaGain ? neutral : enclosed;
  }

  // A coloured cover on a neutral desk: its saturated margin outlines the page, and a tab of another colour is left
  // out.
  [[nodiscard]] std::optional<Quad> colouredPage() const {
    constexpr int kMaxRedBlueGap = 40;
    constexpr double kMinDeskMargin = 0.02;
    const int cutoff = otsuThreshold(histogramOf(photo_.saturation));
    std::vector<int> chromas;
    for (std::size_t i = 0; i < photo_.saturation.cells().size(); i++) {
      if (photo_.saturation.cells()[i] > cutoff) chromas.push_back(photo_.redMinusBlue.cells()[i]);
    }
    const int dominant = median(std::move(chromas));
    const auto isCover = [&](int x, int y) {
      return photo_.saturation.at(x, y) > cutoff && std::abs(photo_.redMinusBlue.at(x, y) - dominant) <= kMaxRedBlueGap;
    };
    const auto page =
        largestPage(holesFilled(maskWhere(photo_.size(), isCover)), photo_.luma, {.edgesOnAllSides = true});
    // A coloured area that reaches the frame's edge is part of something larger than a page.
    const Size size = photo_.size();
    const double margin = kMinDeskMargin * std::max(size.width, size.height);
    const auto onDesk = [&](const Point& p) {
      return std::min({p.x, size.width - p.x, p.y, size.height - p.y}) >= margin;
    };
    return page && std::ranges::all_of(*page, onDesk) ? page : std::nullopt;
  }

  SmallPhoto photo_;
  Levels paper_;
  Levels distance_;
  Histogram histogram_;
  int paperLumaCutoff_;
  int deskDistanceCutoff_;
};

// Scales the page up to the photo and starts it at the corner nearest the top left.
Quad onPhoto(Quad page, Size copy, Size photo) {
  const auto first = std::ranges::min_element(page, {}, [](const Point& p) { return p.x + p.y; });
  std::ranges::rotate(page, first);
  for (Point& p : page) p = {p.x * photo.width / copy.width, p.y * photo.height / copy.height};
  return page;
}

}  // namespace

Quad findPage(const ImageView& photo) {
  const Size size = copySize(photo.size);
  if (size.width < kMinCopySide || size.height < kMinCopySide) return wholePhoto(photo.size);
  const Image copy = resize(photo, size, Mip::kNone);
  const auto page = PageFinder(copy.view()).find();
  return page ? onPhoto(*page, size, photo.size) : wholePhoto(photo.size);
}

}  // namespace fds
