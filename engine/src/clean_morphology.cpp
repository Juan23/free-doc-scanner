#include "clean_morphology.h"

#include <algorithm>
#include <cstddef>

namespace fds::clean {
namespace {

// A row or a column of a grid.
struct Line {
  std::size_t start = 0;
  std::size_t step = 1;
  std::size_t length = 0;

  [[nodiscard]] std::size_t cell(std::size_t i) const { return start + step * i; }
};

// A square window equals a row window followed by a column window.
template <typename T, typename Pass>
Grid<T> alongRowsThenColumns(const Grid<T>& grid, Pass pass) {
  const auto width = static_cast<std::size_t>(grid.size.width);
  const auto height = static_cast<std::size_t>(grid.size.height);
  Grid<T> rows(grid.size);
  for (std::size_t y = 0; y < height; y++) pass(grid, rows, Line{y * width, 1, width});
  Grid<T> both(grid.size);
  for (std::size_t x = 0; x < width; x++) pass(rows, both, Line{x, width, height});
  return both;
}

template <typename Pick>
Photo extremeAround(const Photo& photo, int radius, Pick pick) {
  const auto r = static_cast<std::size_t>(radius);
  return alongRowsThenColumns(photo, [&](const Photo& in, Photo& out, const Line& line) {
    for (std::size_t i = 0; i < line.length; i++) {
      const std::size_t last = std::min(i + r, line.length - 1);
      Rgb extreme = in.cells[line.cell(i)];
      for (std::size_t j = std::max(i, r) - r; j <= last; j++) {
        const Rgb& other = in.cells[line.cell(j)];
        extreme = {pick(extreme.red, other.red), pick(extreme.green, other.green), pick(extreme.blue, other.blue)};
      }
      out.cells[line.cell(i)] = extreme;
    }
  });
}

// Sets the cells whose window along each line holds at least `needed` set cells.
Mask whereWindowHolds(const Mask& mask, int radius, int needed) {
  const auto r = static_cast<std::size_t>(radius);
  return alongRowsThenColumns(mask, [&](const Mask& in, Mask& out, const Line& line) {
    const std::size_t last = line.length - 1;
    int count = in.cells[line.start] * (radius + 1);
    for (std::size_t i = 1; i <= r; i++) count += in.cells[line.cell(std::min(i, last))];
    for (std::size_t i = 0; i < line.length; i++) {
      out.cells[line.cell(i)] = static_cast<std::uint8_t>(count >= needed);
      count += in.cells[line.cell(std::min(i + r + 1, last))];
      count -= in.cells[line.cell(std::max(i, r) - r)];
    }
  });
}

}  // namespace

Photo brightestAround(const Photo& photo, int radius) {
  return extremeAround(photo, radius, [](std::uint8_t a, std::uint8_t b) { return std::max(a, b); });
}

Photo darkestAround(const Photo& photo, int radius) {
  return extremeAround(photo, radius, [](std::uint8_t a, std::uint8_t b) { return std::min(a, b); });
}

Mask grown(const Mask& mask, int radius) { return whereWindowHolds(mask, radius, 1); }

Mask shrunk(const Mask& mask, int radius) { return whereWindowHolds(mask, radius, 2 * radius + 1); }

}  // namespace fds::clean
