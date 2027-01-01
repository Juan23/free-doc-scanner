#pragma once

#include <cstddef>
#include <span>
#include <tuple>
#include <vector>

#include "clean_grid.h"

namespace fds::clean {

// Calls `visit` with each cell that shares a side with cell `i`.
template <typename Visit>
void forNeighbours(std::size_t i, Size size, Visit visit) {
  const auto width = static_cast<std::size_t>(size.width);
  const std::size_t x = i % width;
  if (x > 0) visit(i - 1);
  if (x + 1 < width) visit(i + 1);
  if (i >= width) visit(i - width);
  if (i + width < pixelCount(size)) visit(i + width);
}

// Collects the cells joined to `start`, each once. `joins(from, to)` decides each step to a neighbour.
// `seen` holds the cells that are already taken, and receives the new ones.
template <typename Joins>
std::vector<std::size_t> regionFrom(std::size_t start, Mask& seen, Joins joins) {
  std::vector<std::size_t> region{start};
  seen.cells[start] = 1;
  for (std::size_t head = 0; head < region.size(); head++) {
    const std::size_t from = region[head];
    forNeighbours(from, seen.size, [&](std::size_t to) {
      if (seen.cells[to] != 0 || !joins(from, to)) return;
      seen.cells[to] = 1;
      region.push_back(to);
    });
  }
  return region;
}

// The cells of `candidate` that join a seed through other candidates. Seeds outside `candidate` do not count.
template <typename Crosses>
Mask flood(const Mask& candidate, std::span<const std::size_t> seeds, Crosses crosses) {
  Mask reached(candidate.size);
  const auto joins = [&](std::size_t from, std::size_t to) { return candidate.cells[to] != 0 && crosses(from, to); };
  for (const std::size_t seed : seeds) {
    if (candidate.cells[seed] != 0 && reached.cells[seed] == 0) std::ignore = regionFrom(seed, reached, joins);
  }
  return reached;
}

[[nodiscard]] Mask flood(const Mask& candidate, std::span<const std::size_t> seeds);

// The cells of `candidate` that join the edge of the grid through other candidates.
[[nodiscard]] Mask floodFromEdges(const Mask& candidate);

}  // namespace fds::clean
