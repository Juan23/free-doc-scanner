#include "clean_desk.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <vector>

#include "clean_regions.h"

namespace fds::clean {
namespace {

constexpr double kDarkLevel = 0.45;
constexpr double kUnlitLevel = 0.90;
constexpr double kOtherChroma = 0.065;
constexpr double kDeskChroma = 0.075;
constexpr double kCornerShare = 0.05;
constexpr double kCornerFilled = 0.7;
// Three corners protect photos and bands printed to the page edge.
constexpr std::size_t kLeastCorners = 3;
// The colour of a pixel this dark is noise.
constexpr int kBlackSum = 60;

// Darker than the paper, or another colour.
Mask notPaper(const Photo& small, const PaperColour& reference) {
  Mask found(small.size);
  for (std::size_t i = 0; i < found.cells.size(); i++) {
    const int sum = small.cells[i].sum();
    const bool dark = sum < reference.brightness * kDarkLevel;
    const bool otherColour =
        sum < reference.brightness * kUnlitLevel && reference.chromaGap(small.cells[i]) > sum * kOtherChroma;
    found.cells[i] = static_cast<std::uint8_t>(dark || otherColour);
  }
  return found;
}

// The average colour of each corner that `candidate` fills.
std::vector<PaperColour> cornerColours(const Photo& small, const Mask& candidate) {
  const auto width = static_cast<std::size_t>(small.size.width);
  const auto height = static_cast<std::size_t>(small.size.height);
  const double shortSide = std::min(small.size.width, small.size.height);
  const std::size_t side = static_cast<std::size_t>(std::max(1L, std::lround(shortSide * kCornerShare)));
  std::vector<PaperColour> colours;
  for (const std::size_t left : {std::size_t{0}, width - side}) {
    for (const std::size_t top : {std::size_t{0}, height - side}) {
      std::size_t count = 0;
      double red = 0;
      double blue = 0;
      double sum = 0;
      for (std::size_t i = 0; i < side * side; i++) {
        const std::size_t cell = (top + i / side) * width + left + i % side;
        if (candidate.cells[cell] == 0) continue;
        count++;
        red += small.cells[cell].red;
        blue += small.cells[cell].blue;
        sum += small.cells[cell].sum();
      }
      if (static_cast<double>(count) <= kCornerFilled * static_cast<double>(side * side)) continue;
      const double whole = std::max(1.0, sum);
      colours.push_back({red / whole, blue / whole, sum / static_cast<double>(count), 0, false, false});
    }
  }
  return colours;
}

}  // namespace

Mask findDesk(const Photo& small, const PaperColour& reference) {
  Mask candidate = notPaper(small, reference);
  const std::vector<PaperColour> corners = cornerColours(small, candidate);
  if (corners.size() < kLeastCorners) return Mask(small.size);
  for (std::size_t i = 0; i < candidate.cells.size(); i++) {
    if (candidate.cells[i] == 0) continue;
    const Rgb& pixel = small.cells[i];
    const int sum = pixel.sum();
    const bool desk =
        sum < kBlackSum ||
        std::ranges::any_of(
            corners, [&](const PaperColour& corner) { return corner.chromaGap(pixel) < sum * kDeskChroma; });
    candidate.cells[i] = static_cast<std::uint8_t>(desk);
  }
  return floodFromEdges(candidate);
}

}  // namespace fds::clean
