#include "page_regions.h"

#include <algorithm>
#include <cassert>
#include <utility>
#include <vector>

#include "page_edges.h"
#include "page_outline.h"

namespace fds {
namespace {

constexpr double kMinPageShare = 0.15;

struct Run {
  int y = 0;
  int first = 0;
  int last = 0;
};

struct Region {
  std::vector<Run> runs;
  int size = 0;
  bool touchesBorder = false;
};

// Moves the run of marked pixels around (x, y) from the mask to the region.
void takeRun(Mask& mask, int x, int y, Region& region) {
  Run run{y, x, x};
  while (run.first > 0 && mask.at(run.first - 1, y) != 0) run.first--;
  while (run.last < mask.width() - 1 && mask.at(run.last + 1, y) != 0) run.last++;
  for (int i = run.first; i <= run.last; i++) mask.at(i, y) = 0;
  region.size += run.last - run.first + 1;
  if (run.first == 0 || run.last == mask.width() - 1 || y == 0 || y == mask.height() - 1) region.touchesBorder = true;
  region.runs.push_back(run);
}

Region takeRegion(Mask& mask, int startX, int startY) {
  Region region;
  takeRun(mask, startX, startY, region);
  for (std::size_t read = 0; read < region.runs.size(); read++) {
    const Run run = region.runs[read];
    for (int y = std::max(run.y - 1, 0); y <= std::min(run.y + 1, mask.height() - 1); y++) {
      for (int x = run.first; x <= run.last; x++) {
        if (mask.at(x, y) == 0) continue;
        takeRun(mask, x, y, region);
        x = region.runs.back().last;
      }
    }
  }
  return region;
}

std::vector<Region> innerRegions(Mask mask, double minimumSize) {
  std::vector<Region> regions;
  for (int y = 0; y < mask.height(); y++) {
    for (int x = 0; x < mask.width(); x++) {
      if (mask.at(x, y) == 0) continue;
      Region region = takeRegion(mask, x, y);
      if (!region.touchesBorder && region.size >= minimumSize) regions.push_back(std::move(region));
    }
  }
  return regions;
}

std::optional<Quad> pageOfRegion(const Region& region, const Levels& luma, bool edgesOnAllSides) {
  Outline outline(luma.size());
  for (const Run& run : region.runs) outline.add(run.y, run.first, run.last);
  const auto page = pageOf(outline, region.size, luma, edgesOnAllSides);
  const double minimumArea = kMinPageShare * static_cast<double>(pixelCount(luma.size()));
  return page && quadArea(*page) >= minimumArea ? page : std::nullopt;
}

// The joined region of the two largest.
Region twoLargest(std::vector<Region> regions) {
  assert(regions.size() >= 2);
  std::ranges::stable_sort(regions, std::ranges::greater(), &Region::size);
  Region joined = std::move(regions[0]);
  joined.runs.insert(joined.runs.end(), regions[1].runs.begin(), regions[1].runs.end());
  joined.size += regions[1].size;
  return joined;
}

Mask edgesDilated(const Levels& luma) {
  constexpr int kMinGradient = 40;
  Mask dilated(luma.size());
  for (int y = 1; y < luma.height() - 1; y++) {
    for (int x = 1; x < luma.width() - 1; x++) {
      const auto level = [&](int dx, int dy) { return int{luma.at(x + dx, y + dy)}; };
      const int across = level(1, -1) - level(-1, -1) + 2 * (level(1, 0) - level(-1, 0)) + level(1, 1) - level(-1, 1);
      const int down = level(-1, 1) - level(-1, -1) + 2 * (level(0, 1) - level(0, -1)) + level(1, 1) - level(1, -1);
      if (across * across + down * down < kMinGradient * kMinGradient) continue;
      for (int row = y - 1; row <= y + 1; row++) {
        for (int column = x - 1; column <= x + 1; column++) dilated.at(column, row) = 1;
      }
    }
  }
  return dilated;
}

}  // namespace

std::optional<Quad> largestPage(Mask mask, const Levels& luma, const RegionRules& rules) {
  // Print and edge pixels leave holes, so measure the final area on the fitted quad.
  const double minimumSize = kMinPageShare * static_cast<double>(pixelCount(luma.size())) / 2;
  std::vector<Region> regions = innerRegions(std::move(mask), minimumSize);
  std::optional<Quad> best;
  int bestSize = 0;
  for (const Region& region : regions) {
    if (region.size < bestSize) continue;
    const auto page = pageOfRegion(region, luma, rules.edgesOnAllSides);
    if (!page) continue;
    best = page;
    bestSize = region.size;
  }
  if (!rules.mergeSplit || regions.size() < 2) return best;
  // A shadow across the page can split its edge-enclosed interior into two regions.
  const auto merged = pageOfRegion(twoLargest(std::move(regions)), luma, rules.edgesOnAllSides);
  return merged && (!best || quadArea(*merged) > quadArea(*best) * kAreaGain) ? merged : best;
}

Mask edgeRegions(const Levels& luma) {
  const Mask dilated = edgesDilated(luma);
  Mask regions(luma.size(), 1);
  for (int y = 1; y < luma.height() - 1; y++) {
    for (int x = 1; x < luma.width() - 1; x++) {
      int marked = 0;
      for (int row = y - 1; row <= y + 1; row++) {
        for (int column = x - 1; column <= x + 1; column++) marked += dilated.at(column, row);
      }
      regions.at(x, y) = marked == 9 ? 0 : 1;
    }
  }
  return regions;
}

Mask holesFilled(const Mask& mask) {
  struct Pixel {
    int x = 0;
    int y = 0;
  };
  const int right = mask.width() - 1;
  const int bottom = mask.height() - 1;
  Mask filled(mask.size(), 1);
  std::vector<Pixel> open;
  const auto reach = [&](int x, int y) {
    if (mask.at(x, y) != 0 || filled.at(x, y) == 0) return;
    filled.at(x, y) = 0;
    open.push_back({x, y});
  };
  for (int x = 0; x <= right; x++) {
    reach(x, 0);
    reach(x, bottom);
  }
  for (int y = 0; y <= bottom; y++) {
    reach(0, y);
    reach(right, y);
  }
  while (!open.empty()) {
    const Pixel pixel = open.back();
    open.pop_back();
    reach(std::max(pixel.x - 1, 0), pixel.y);
    reach(std::min(pixel.x + 1, right), pixel.y);
    reach(pixel.x, std::max(pixel.y - 1, 0));
    reach(pixel.x, std::min(pixel.y + 1, bottom));
  }
  return filled;
}

}  // namespace fds
