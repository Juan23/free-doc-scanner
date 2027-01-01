#include "clean_regions.h"

namespace fds::clean {

Mask flood(const Mask& candidate, std::span<const std::size_t> seeds) {
  return flood(candidate, seeds, [](std::size_t, std::size_t) { return true; });
}

Mask floodFromEdges(const Mask& candidate) {
  const auto width = static_cast<std::size_t>(candidate.size.width);
  const auto height = static_cast<std::size_t>(candidate.size.height);
  std::vector<std::size_t> edge;
  edge.reserve(2 * (width + height));
  for (std::size_t x = 0; x < width; x++) {
    edge.push_back(x);
    edge.push_back((height - 1) * width + x);
  }
  for (std::size_t y = 0; y < height; y++) {
    edge.push_back(y * width);
    edge.push_back(y * width + width - 1);
  }
  return flood(candidate, edge);
}

}  // namespace fds::clean
