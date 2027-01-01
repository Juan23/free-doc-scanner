#include "clean_printed_grey.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <iterator>
#include <utility>
#include <vector>

#include "clean_levels.h"
#include "clean_morphology.h"
#include "clean_regions.h"

namespace fds::clean {
namespace {

constexpr double kFlatStep = 0.06;
constexpr double kHardShare = 0.7;
// A shadow darkens the ink under it by the paper's own factor; printed grey leaves it as dark as on paper.
constexpr double kShadowedInk = 1.8;
constexpr int kOutlineReach = 2;

using Levels = std::vector<float>;
using Region = std::vector<std::size_t>;

// What surrounds each pixel, as shares of the paper's brightness.
struct Surroundings {
  Levels darkest;
  Levels brightest;
  // The darkness that ink has on lit paper.
  double paperInk = kInkLevel;
};

struct GreyPixels {
  Levels levels;
  Mask grey;
  // Everything that joins the edge of the frame without crossing grey.
  Mask surround;
};

Levels levelsOf(const Photo& photo, double brightness) {
  Levels levels;
  levels.reserve(photo.cells.size());
  std::ranges::transform(photo.cells, std::back_inserter(levels),
                         [&](const Rgb& pixel) { return static_cast<float>(pixel.sum() / brightness); });
  return levels;
}

double lowerQuartile(std::vector<float>& values) {
  const auto at = values.begin() + static_cast<std::ptrdiff_t>(values.size() / 4);
  std::nth_element(values.begin(), at, values.end());
  return *at;
}

GreyPixels greyPixels(const GreySearch& search) {
  const Size size = search.small.size;
  GreyPixels found{levelsOf(search.small, search.brightness), Mask(size), Mask(size)};
  Mask rest(size);
  for (std::size_t i = 0; i < found.levels.size(); i++) {
    const double level = found.levels[i];
    bool flat = true;
    forNeighbours(i, size, [&](std::size_t j) { flat = flat && std::abs(found.levels[j] - level) < kFlatStep; });
    const bool grey = search.shadedPaper.cells[i] == 0 && flat && level >= kInkLevel && level < kGreyTop;
    found.grey.cells[i] = static_cast<std::uint8_t>(grey);
    rest.cells[i] = static_cast<std::uint8_t>(!grey);
  }
  found.surround = floodFromEdges(rest);
  return found;
}

std::vector<Region> largeAreas(const GreyPixels& pixels, int radius) {
  // The paper estimate follows only grey that covers its closing's footprint; smaller grey keeps its tone anyway.
  const auto side = 2 * static_cast<std::size_t>(radius) + 1;
  Mask seen(pixels.grey.size);
  std::vector<Region> areas;
  // Text and specks inside a grey area belong to it, not to its outline.
  const auto joins = [&](std::size_t, std::size_t to) {
    return pixels.surround.cells[to] == 0 && pixels.levels[to] < kPaperLevel;
  };
  for (std::size_t start = 0; start < seen.cells.size(); start++) {
    if (pixels.grey.cells[start] == 0 || seen.cells[start] != 0) continue;
    Region area = regionFrom(start, seen, joins);
    if (area.size() >= side * side) areas.push_back(std::move(area));
  }
  return areas;
}

Surroundings surroundingsOf(const GreySearch& search, const Levels& levels) {
  Surroundings around{levelsOf(darkestAround(search.small, kOutlineReach), search.brightness),
                      levelsOf(brightestAround(search.small, kOutlineReach), search.brightness)};
  const Levels paper = levelsOf(search.paper, search.brightness);
  std::vector<float> inkOnPaper;
  for (std::size_t i = 0; i < levels.size(); i++) {
    if (levels[i] < kInkLevel && paper[i] >= kPaperLevel) inkOnPaper.push_back(around.darkest[i]);
  }
  if (!inkOnPaper.empty()) around.paperInk = lowerQuartile(inkOnPaper);
  return around;
}

// Printed grey has a hard outline to paper or ink; a soft shadow fades into the paper or comes in over the page's edge.
bool hasHardOutline(const Region& area, const GreyPixels& pixels, const Surroundings& around) {
  int outline = 0;
  int hard = 0;
  for (const std::size_t i : area) {
    int neighbours = 0;
    forNeighbours(i, pixels.grey.size, [&](std::size_t j) {
      neighbours++;
      if (pixels.surround.cells[j] == 0) return;
      outline++;
      if (around.brightest[j] >= kPaperLevel || around.darkest[j] < kInkLevel) hard++;
    });
    const int sidesOnFrameEdge = 4 - neighbours;
    outline += sidesOnFrameEdge;
  }
  return hard >= kHardShare * outline;
}

bool hasShadowedInk(const Region& area, const GreyPixels& pixels, const Surroundings& around) {
  double greyCount = 0;
  double greySum = 0;
  std::vector<float> ink;
  for (const std::size_t i : area) {
    if (pixels.grey.cells[i] != 0) {
      greyCount++;
      greySum += pixels.levels[i];
    }
    if (around.darkest[i] < kInkLevel) ink.push_back(around.darkest[i]);
  }
  return !ink.empty() && lowerQuartile(ink) < greySum / greyCount * around.paperInk * kShadowedInk;
}

}  // namespace

Mask findPrintedGrey(const GreySearch& search) {
  Mask printed(search.small.size);
  const GreyPixels pixels = greyPixels(search);
  const std::vector<Region> areas = largeAreas(pixels, search.radius);
  if (areas.empty()) return printed;
  const Surroundings around = surroundingsOf(search, pixels.levels);
  for (const Region& area : areas) {
    if (!hasHardOutline(area, pixels, around) || hasShadowedInk(area, pixels, around)) continue;
    for (const std::size_t i : area) printed.cells[i] = 1;
  }
  return printed;
}

}  // namespace fds::clean
