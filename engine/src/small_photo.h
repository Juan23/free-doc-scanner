#pragma once

#include <algorithm>
#include <array>
#include <cstdint>
#include <span>
#include <utility>
#include <vector>

#include "image.h"

namespace fds {

template <typename T>
class Grid {
 public:
  explicit Grid(Size size, T value = T{}) : size_(size), cells_(pixelCount(size), value) {}

  [[nodiscard]] Size size() const { return size_; }
  [[nodiscard]] int width() const { return size_.width; }
  [[nodiscard]] int height() const { return size_.height; }
  [[nodiscard]] std::span<const T> cells() const { return cells_; }
  [[nodiscard]] T& at(int x, int y) { return cells_[index(x, y)]; }
  [[nodiscard]] const T& at(int x, int y) const { return cells_[index(x, y)]; }

 private:
  [[nodiscard]] std::size_t index(int x, int y) const {
    return static_cast<std::size_t>(y) * static_cast<std::size_t>(size_.width) + static_cast<std::size_t>(x);
  }

  Size size_;
  std::vector<T> cells_;
};

using Levels = Grid<std::uint8_t>;
using Mask = Grid<std::uint8_t>;

// Marks the pixels where `belongs(x, y)` holds.
template <typename Belongs>
[[nodiscard]] Mask maskWhere(Size size, const Belongs& belongs) {
  Mask mask(size);
  for (int y = 0; y < size.height; y++) {
    for (int x = 0; x < size.width; x++) mask.at(x, y) = belongs(x, y) ? 1 : 0;
  }
  return mask;
}

// What the page finder reads from each pixel of its small copy.
struct SmallPhoto {
  explicit SmallPhoto(const ImageView& copy);

  [[nodiscard]] Size size() const { return luma.size(); }

  Levels luma;
  Grid<std::int16_t> chroma;  // red minus blue
  Levels saturation;
};

// The upper of the two middle values of an even count. Returns 0 when there are no values.
template <typename T>
[[nodiscard]] T median(std::vector<T> values) {
  if (values.empty()) return T{};
  const auto middle = values.begin() + static_cast<std::ptrdiff_t>(values.size() / 2);
  std::ranges::nth_element(values, middle);
  return *middle;
}

using Histogram = std::array<std::uint32_t, 256>;

[[nodiscard]] Histogram histogramOf(const Levels& levels);

// The level that best splits the levels from `first` up into a dark and a light group.
// Returns 255 when they hold fewer than two different levels.
[[nodiscard]] int otsuThreshold(const Histogram& histogram, int first = 0);

}  // namespace fds
