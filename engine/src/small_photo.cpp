#include "small_photo.h"

namespace fds {

SmallPhoto::SmallPhoto(const ImageView& copy) : luma(copy.size), redMinusBlue(copy.size), saturation(copy.size) {
  for (int y = 0; y < copy.size.height; y++) {
    const auto row = copy.row(y);
    for (int x = 0; x < copy.size.width; x++) {
      const auto pixel = row.subspan(static_cast<std::size_t>(x) * kChannels, 3);
      const int r = pixel[0];
      const int g = pixel[1];
      const int b = pixel[2];
      luma.at(x, y) = static_cast<std::uint8_t>((54 * r + 183 * g + 19 * b) / 256);
      redMinusBlue.at(x, y) = static_cast<std::int16_t>(r - b);
      saturation.at(x, y) = static_cast<std::uint8_t>(std::max({r, g, b}) - std::min({r, g, b}));
    }
  }
}

Histogram histogramOf(const Levels& levels) {
  Histogram histogram{};
  for (const std::uint8_t level : levels.cells()) histogram[level]++;
  return histogram;
}

int otsuThreshold(const Histogram& histogram, int first) {
  const auto levels = std::span(histogram).subspan(static_cast<std::size_t>(first));
  double count = 0;
  double total = 0;
  double level = 0;
  for (const std::uint32_t frequency : levels) {
    count += frequency;
    total += level * frequency;
    level++;
  }
  double best = 0;
  std::size_t threshold = histogram.size() - 1;
  double below = 0;
  double sum = 0;
  for (std::size_t i = 0; i < levels.size(); i++) {
    below += levels[i];
    sum += static_cast<double>(i) * levels[i];
    if (below == 0 || below == count) continue;
    const double gap = sum * count - total * below;
    const double separation = gap * gap / (below * (count - below));
    if (separation > best) {
      best = separation;
      threshold = static_cast<std::size_t>(first) + i;
    }
  }
  return static_cast<int>(threshold);
}

}  // namespace fds
