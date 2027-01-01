#include "clean_draw.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <span>
#include <utility>

#include "clean_levels.h"
#include "parallel.h"

namespace fds::clean {
namespace {

constexpr double kMinPaperLevel = 24;
constexpr double kHighlightHeadroom = 0.015;
constexpr double kLeastTintedArtwork = 0.1;
// On tinted paper the closing fills gaps between bright pictures with their colour, which turns the paper there cyan.
constexpr double kTintedPaperCap = 1.05;
constexpr float kFull = 255;

// Two neighbours on a map and the second one's share between them.
struct Tap {
  std::size_t first = 0;
  std::size_t second = 0;
  float share = 0;
};

float between(float a, float b, float share) { return a + (b - a) * share; }

// Places `length` output pixels over `mapLength` map cells. Positions past the ends repeat the end cells.
std::vector<Tap> tapsOver(int mapLength, int length) {
  const double step = static_cast<double>(mapLength) / length;
  const double last = mapLength - 1;
  std::vector<Tap> taps;
  taps.reserve(static_cast<std::size_t>(length));
  for (int i = 0; i < length; i++) {
    const double position = std::clamp((i + 0.5) * step - 0.5, 0.0, last);
    const auto first = static_cast<std::size_t>(position);
    const std::size_t second = std::min(first + 1, static_cast<std::size_t>(mapLength - 1));
    taps.push_back({first, second, static_cast<float>(position - static_cast<double>(first))});
  }
  return taps;
}

// The maps at the height of one output row. Fixed arrays, because a band must not throw and so cannot allocate.
struct MapRow {
  template <typename T>
  using Cells = std::array<T, kLongestSide>;

  Cells<Lanes> gains{};
  Cells<float> artwork{};
  Cells<float> desk{};
  Cells<float> openPaper{};
  bool hasArtwork = false;
  bool hasDesk = false;
};

// Returns whether any cell of the row is set.
bool blendRow(const Mask& mask, const Tap& row, MapRow::Cells<float>& out) {
  const auto width = static_cast<std::size_t>(mask.size.width);
  const auto upper = std::span(mask.cells).subspan(row.first * width, width);
  const auto lower = std::span(mask.cells).subspan(row.second * width, width);
  int set = 0;
  for (std::size_t x = 0; x < width; x++) {
    out.at(x) = between(upper[x], lower[x], row.share);
    set |= upper[x] | lower[x];
  }
  return set != 0;
}

Lanes blend(const Lanes& a, const Lanes& b, float share) {
  Lanes mixed{};
  for (std::size_t c = 0; c < mixed.size(); c++) mixed[c] = between(a[c], b[c], share);
  return mixed;
}

float at(const MapRow::Cells<float>& cells, const Tap& tap) {
  return between(cells[tap.first], cells[tap.second], tap.share);
}

void readMaps(const PageMaps& maps, const Tap& row, MapRow& out) {
  const auto width = static_cast<std::size_t>(maps.artwork.size.width);
  const auto upper = std::span(maps.gains).subspan(row.first * width, width);
  const auto lower = std::span(maps.gains).subspan(row.second * width, width);
  for (std::size_t x = 0; x < width; x++) out.gains.at(x) = blend(upper[x], lower[x], row.share);
  out.hasArtwork = blendRow(maps.artwork, row, out.artwork);
  out.hasDesk = blendRow(maps.desk, row, out.desk);
  if (out.hasArtwork) std::ignore = blendRow(maps.openPaper, row, out.openPaper);
}

struct Curve {
  float black = 0;
  float inverseRange = 0;
};

Curve curveFor(double strength, double highlightHeadroom) {
  const double amount = std::clamp(strength, 0.0, 2.0);
  const double black = 0.13 + 0.09 * amount;
  const double aboveNormal = std::max(0.0, amount - 1);
  const double white = 0.98 - 0.01 * std::min(amount, 1.0) - 0.11 * aboveNormal + highlightHeadroom * (1 - aboveNormal);
  return {static_cast<float>(black), static_cast<float>(1 / (white - black))};
}

float smoothstep(double start, double end, float value) {
  const auto from = static_cast<float>(start);
  // max comes first and takes 0 when the value is not a number: a black page has no paper to compare with.
  const float t = std::min(1.0F, std::max(0.0F, (value - from) / (static_cast<float>(end) - from)));
  return t * t * (3 - 2 * t);
}

class RowPainter {
 public:
  RowPainter(const PaperColour& reference, const Curve& curve, Tone tone)
      : red_(static_cast<float>(reference.red)),
        blue_(static_cast<float>(reference.blue)),
        brightness_(static_cast<float>(reference.brightness)),
        curve_(curve),
        tone_(tone) {}

  void paint(std::span<const std::uint8_t> source, std::span<const Tap> columns, const MapRow& maps,
             std::span<std::uint8_t> out) const {
    for (std::size_t x = 0; x < columns.size(); x++) {
      const Tap& tap = columns[x];
      const auto pixel = source.subspan(x * kChannels).first<kChannels>();
      Lanes levels = cleaned(pixel, blend(maps.gains[tap.first], maps.gains[tap.second], tap.share));
      if (maps.hasArtwork) keepArtwork(pixel, at(maps.artwork, tap), at(maps.openPaper, tap), levels);
      if (tone_ == Tone::kGrayscale) {
        const float luma = levels[0] * 0.2126F + levels[1] * 0.7152F + levels[2] * 0.0722F;
        levels = {luma, luma, luma, 1};
      }
      if (maps.hasDesk && at(maps.desk, tap) >= 0.5F) levels = {1, 1, 1, 1};
      const auto target = out.subspan(x * kChannels).first<kChannels>();
      for (std::size_t c = 0; c < levels.size(); c++) target[c] = roundedByte(levels[c] * kFull);
    }
  }

 private:
  using Pixel = std::span<const std::uint8_t, kChannels>;

  [[nodiscard]] Lanes cleaned(Pixel pixel, const Lanes& gain) const {
    Lanes levels{};
    for (std::size_t c = 0; c < levels.size(); c++) {
      const float raw = (static_cast<float>(pixel[c]) * gain[c] - curve_.black) * curve_.inverseRange;
      const float level = std::min(1.0F, std::max(0.0F, raw));
      levels[c] = level * (0.68F + 0.32F * level);
    }
    return levels;
  }

  // An artwork mask spreads over the paper around it; that paper is cleaned with the rest so it leaves no block.
  void keepArtwork(Pixel pixel, float artwork, float openPaper, Lanes& levels) const {
    if (artwork <= 0) return;
    const float kept = artwork * (1 - openPaper * paperLikeness(pixel));
    for (std::size_t c = 0; c < 3; c++) levels[c] = between(levels[c], static_cast<float>(pixel[c]) / kFull, kept);
  }

  // Measured against the page's paper, as the local estimate inside a picture follows the picture.
  [[nodiscard]] float paperLikeness(Pixel pixel) const {
    const auto red = static_cast<float>(pixel[0]);
    const auto blue = static_cast<float>(pixel[2]);
    const float sum = red + static_cast<float>(pixel[1]) + blue;
    const float whole = std::max(sum, 1.0F);
    const float chroma = std::abs(red / whole - red_) + std::abs(blue / whole - blue_);
    return (1 - smoothstep(kPaperChromaStart, kPaperChromaEnd, chroma)) *
           smoothstep(kPaperBrightnessStart, kPaperBrightnessEnd, sum / brightness_);
  }

  float red_;
  float blue_;
  float brightness_;
  Curve curve_;
  Tone tone_;
};

// Keeps paper near artwork on tinted pages, where the paper estimate is capped.
bool isTintedWithArtwork(const PageReading& reading) {
  const auto artwork = static_cast<double>(std::ranges::count(reading.artwork.cells, 1));
  return reading.reference.tinted && artwork >= kLeastTintedArtwork * static_cast<double>(reading.artwork.cells.size());
}

float gainFor(double paperLevel) { return static_cast<float>(1 / std::max(kMinPaperLevel, paperLevel)); }

std::vector<Lanes> gainsOf(const PageReading& reading) {
  const PaperColour& reference = reading.reference;
  std::vector<Lanes> gains;
  gains.reserve(reading.paper.cells.size());
  if (reference.coloured) {
    // One gain for the whole coloured page: a local paper estimate takes bright pictures for paper and rings them.
    const float gain = gainFor(reference.peak);
    gains.assign(reading.paper.cells.size(), {gain, gain, gain, 1});
    return gains;
  }
  const auto cap = [&](double share) {
    return reference.tinted ? std::floor(share * reference.brightness * kTintedPaperCap + 0.5) : kFull;
  };
  const double red = cap(reference.red);
  const double green = cap(1 - reference.red - reference.blue);
  const double blue = cap(reference.blue);
  for (const Rgb& paper : reading.paper.cells) {
    gains.push_back({gainFor(std::min<double>(paper.red, red)), gainFor(std::min<double>(paper.green, green)),
                     gainFor(std::min<double>(paper.blue, blue)), 1});
  }
  return gains;
}

}  // namespace

PageMaps mapsOf(PageReading reading) {
  const bool fullContrast = reading.reference.coloured || isTintedWithArtwork(reading) || reading.hasBroadShadow;
  return {reading.reference,
          gainsOf(reading),
          std::move(reading.artwork),
          std::move(reading.desk),
          std::move(reading.openPaper),
          fullContrast ? 0 : kHighlightHeadroom};
}

Image drawClean(const PageMaps& maps, const ImageView& source, double strength, Tone tone) {
  const Size mapSize = maps.artwork.size;
  const std::vector<Tap> columns = tapsOver(mapSize.width, source.size.width);
  const std::vector<Tap> rows = tapsOver(mapSize.height, source.size.height);
  const RowPainter painter(maps.reference, curveFor(strength, maps.highlightHeadroom), tone);
  Image page(source.size);
  forEachBand(source.size.height, [&](int first, int last) {
    MapRow mapRow;
    for (int y = first; y < last; y++) {
      readMaps(maps, rows[static_cast<std::size_t>(y)], mapRow);
      painter.paint(source.row(y), columns, mapRow, page.row(y));
    }
  });
  return page;
}

}  // namespace fds::clean
