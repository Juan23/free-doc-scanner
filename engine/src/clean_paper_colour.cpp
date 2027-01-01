#include "clean_paper_colour.h"

#include <algorithm>
#include <cassert>
#include <cmath>
#include <cstddef>
#include <iterator>
#include <optional>
#include <span>
#include <vector>

namespace fds::clean {
namespace {

// Warm light can exceed 0.4 saturation, so dominantColour also rejects warm hues.
constexpr double kStrongSaturation = 0.4;
// A coloured page's colour reaches only part of the frame once white boxes and pictures sit on it.
constexpr double kStrongShare = 0.35;
// A cover's dotted and solid areas differ a little in hue, so one colour spans both.
constexpr double kStrongHueSpread = 0.08;
constexpr double kPaleHueSpread = 0.05;
constexpr double kPaleLeastTint = 0.075;
// The tint needs to cover most of the frame so a cast on a page surrounded by desk stays correctable.
constexpr double kMajority = 0.6;
// Saturated paper can have two dark channels, so the brightest one decides.
constexpr int kLeastPeak = 90;
constexpr double kWhitePointRank = 0.95;
constexpr std::size_t kColourStep = 4;
constexpr std::size_t kPaperStep = 2;

struct Colour {
  double red = 0;
  double blue = 0;
  double saturation = 0;
  int brightness = 0;
  int peak = 0;
};

template <typename T>
T ranked(std::vector<T> values, std::size_t rank) {
  assert(rank < values.size());
  const auto at = values.begin() + static_cast<std::ptrdiff_t>(rank);
  std::nth_element(values.begin(), at, values.end());
  return *at;
}

template <typename T>
std::vector<T> each(std::span<const Colour> colours, T Colour::* field) {
  std::vector<T> values;
  values.reserve(colours.size());
  std::ranges::transform(colours, std::back_inserter(values), field);
  return values;
}

std::optional<PaperColour> dominantColour(std::span<const Colour> colours, double tolerance, double needed) {
  if (colours.empty()) return std::nullopt;
  const double red = ranked(each(colours, &Colour::red), colours.size() / 2);
  const double blue = ranked(each(colours, &Colour::blue), colours.size() / 2);
  const double green = 1 - red - blue;
  // Warm light on white paper can produce the same hue as orange paper.
  if (red > green && green > blue) return std::nullopt;
  std::vector<Colour> matching;
  std::ranges::copy_if(colours, std::back_inserter(matching),
                       [&](const Colour& c) { return std::abs(c.red - red) + std::abs(c.blue - blue) < tolerance; });
  const auto count = static_cast<double>(matching.size());
  if (count <= needed) return std::nullopt;
  double brightness = 0;
  for (const Colour& c : matching) brightness += c.brightness;
  const int peak = ranked(each<int>(matching, &Colour::peak), matching.size() / 2);
  return PaperColour{red, blue, brightness / count, peak, true, false};
}

int whitePoint(std::span<const Colour> colours) {
  if (colours.empty()) return 0;
  const auto rank = static_cast<std::size_t>(kWhitePointRank * static_cast<double>(colours.size() - 1));
  return ranked(each(colours, &Colour::peak), rank);
}

std::vector<Colour> litColours(const Photo& small) {
  const auto width = static_cast<std::size_t>(small.size.width);
  std::vector<Colour> colours;
  for (std::size_t row = 0; row < small.cells.size(); row += kColourStep * width) {
    for (std::size_t x = 0; x < width; x += kColourStep) {
      const Rgb& pixel = small.cells[row + x];
      const auto [least, peak] = std::minmax({pixel.red, pixel.green, pixel.blue});
      if (peak < kLeastPeak) continue;
      const double brightness = pixel.sum();
      colours.push_back({pixel.red / brightness, pixel.blue / brightness, static_cast<double>(peak - least) / peak,
                         pixel.sum(), peak});
    }
  }
  return colours;
}

std::optional<PaperColour> colouredPaper(const Photo& small) {
  std::vector<Colour> colours = litColours(small);
  const Size size = small.size;
  const auto frame = static_cast<double>(pixelCount({(size.width + 3) / 4, (size.height + 3) / 4}));
  const double majority = kMajority * frame;
  if (static_cast<double>(colours.size()) <= majority) return std::nullopt;
  const auto split =
      std::partition(colours.begin(), colours.end(), [](const Colour& c) { return c.saturation >= kStrongSaturation; });
  const std::span<const Colour> strongColours(colours.begin(), split);
  if (auto strong = dominantColour(strongColours, kStrongHueSpread, kStrongShare * frame)) {
    // Pale lines in the white boxes on a cover clip if the gain comes from the colour alone, so the boxes' own white
    // sets it.
    strong->peak = std::max(strong->peak, whitePoint(std::span<const Colour>(split, colours.end())));
    strong->coloured = true;
    return strong;
  }
  // Pale tints are left to white balance: a pale page and white paper under cool light read the same.
  const auto pale = dominantColour(colours, kPaleHueSpread, majority);
  if (!pale || std::abs(pale->red - 1.0 / 3) + std::abs(pale->blue - 1.0 / 3) <= kPaleLeastTint) return std::nullopt;
  return pale;
}

// The bright part of the page's middle, short of its glare.
PaperColour brightMiddle(const Photo& small) {
  const auto width = static_cast<std::size_t>(small.size.width);
  const auto height = static_cast<std::size_t>(small.size.height);
  std::vector<Rgb> samples;
  for (std::size_t y = height / 5; y < (4 * height + 4) / 5; y += kPaperStep) {
    for (std::size_t x = width / 5; x < (4 * width + 4) / 5; x += kPaperStep) {
      samples.push_back(small.cells[y * width + x]);
    }
  }
  // Stable, so that colours of equal brightness give the same average in every standard library.
  std::ranges::stable_sort(samples, {}, &Rgb::sum);
  const auto count = static_cast<double>(samples.size());
  const auto first = static_cast<std::size_t>(count * 0.7);
  const auto last = static_cast<std::size_t>(std::ceil(count * 0.85));
  double red = 0;
  double blue = 0;
  double sum = 0;
  for (const Rgb& pixel : std::span(samples).subspan(first, last - first)) {
    red += pixel.red;
    blue += pixel.blue;
    sum += pixel.sum();
  }
  const double whole = std::max(1.0, sum);
  return {red / whole, blue / whole, sum / static_cast<double>(last - first), 0, false, false};
}

}  // namespace

double PaperColour::chromaGap(const Rgb& pixel) const {
  const double sum = pixel.sum();
  return std::abs(pixel.red - sum * red) + std::abs(pixel.blue - sum * blue);
}

PaperColour readPaperColour(const Photo& small) {
  if (const auto coloured = colouredPaper(small)) return *coloured;
  return brightMiddle(small);
}

}  // namespace fds::clean
