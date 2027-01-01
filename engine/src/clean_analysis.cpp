#include "clean_analysis.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdlib>
#include <optional>
#include <utility>
#include <vector>

#include "clean_desk.h"
#include "clean_levels.h"
#include "clean_morphology.h"
#include "clean_printed_grey.h"
#include "clean_regions.h"

namespace fds::clean {
namespace {

constexpr double kShadePaperLevel = 0.82;
constexpr double kShadeLeastLevel = 0.23;
constexpr double kShadeChroma = 0.10;
constexpr int kShadeStep = 10;
// Blurred print can also blend into paper, so smaller shaded areas are dropped.
constexpr double kLeastShadeShare = 0.02;
constexpr double kPaperTest = (kPaperBrightnessStart + kPaperBrightnessEnd) / 2;
constexpr double kPaperChromaTest = (kPaperChromaStart + kPaperChromaEnd) / 2;
constexpr double kArtworkChroma = 0.085;
// Opening removes thin print strokes. Closing joins artwork into a solid mask.
constexpr int kStrokeRadius = 2;
constexpr int kJoinRadius = 13;
constexpr int kMarginRadius = 8;

std::uint8_t flag(bool set) { return static_cast<std::uint8_t>(set); }

// The four quarter-pixel samples that the paper estimate was tuned on.
struct QuarterSamples {
  int low = 0;
  int high = 0;
};

std::vector<QuarterSamples> quarterSamples(int length, int smallLength) {
  const double step = static_cast<double>(length) / smallLength;
  const auto at = [&](double position) {
    // Keeps a position that falls exactly between two pixels on the same side whatever its last bit is.
    constexpr double kNudge = 0.0005;
    return std::min(static_cast<int>(position * step + kNudge), length - 1);
  };
  std::vector<QuarterSamples> samples;
  samples.reserve(static_cast<std::size_t>(smallLength));
  for (int i = 0; i < smallLength; i++) samples.push_back({at(i + 0.25), at(i + 0.75)});
  return samples;
}

Photo shrink(const ImageView& page) {
  const auto [width, height] = page.size;
  const double scale = std::min(1.0, static_cast<double>(kLongestSide) / std::max(width, height));
  const auto shrunkSide = [&](int side) { return std::max(1, static_cast<int>(std::lround(side * scale))); };
  Photo small({shrunkSide(width), shrunkSide(height)});
  const auto columns = quarterSamples(width, small.size.width);
  const auto rows = quarterSamples(height, small.size.height);
  auto cell = small.cells.begin();
  for (const auto& [top, bottom] : rows) {
    const auto upper = page.row(top);
    const auto lower = page.row(bottom);
    for (const auto& [left, right] : columns) {
      const std::size_t first = static_cast<std::size_t>(left) * kChannels;
      const std::size_t second = static_cast<std::size_t>(right) * kChannels;
      const auto average = [&](std::size_t c) {
        return static_cast<std::uint8_t>(
            (upper[first + c] + upper[second + c] + lower[first + c] + lower[second + c] + 2) / 4);
      };
      *cell++ = {average(0), average(1), average(2)};
    }
  }
  return small;
}

struct PaperPixels {
  Mask paperish;
  // Pixels close to the local paper, lit or not.
  Mask shade;
  std::vector<std::size_t> lit;
};

PaperPixels paperPixels(const Photo& small, const Photo& paper, const PaperColour& reference) {
  PaperPixels found{Mask(small.size), Mask(small.size), {}};
  const double brightness = reference.brightness;
  for (std::size_t i = 0; i < small.cells.size(); i++) {
    const int sum = small.cells[i].sum();
    const double chroma = reference.chromaGap(small.cells[i]);
    const bool paperish = sum >= brightness * kPaperTest && chroma < sum * kPaperChromaTest;
    found.paperish.cells[i] = flag(paperish);
    found.shade.cells[i] = flag(sum >= brightness * kShadeLeastLevel &&
                                sum >= paper.cells[i].sum() * kShadePaperLevel && chroma < sum * kShadeChroma);
    if (paperish && sum >= brightness * kPaperLevel) found.lit.push_back(i);
  }
  return found;
}

Mask keepBroad(const Mask& shade) {
  Mask broad(shade.size);
  Mask seen(shade.size);
  const double least = static_cast<double>(shade.cells.size()) * kLeastShadeShare;
  for (std::size_t start = 0; start < shade.cells.size(); start++) {
    if (shade.cells[start] == 0 || seen.cells[start] != 0) continue;
    const auto area = regionFrom(start, seen, [&](std::size_t, std::size_t to) { return shade.cells[to] != 0; });
    if (static_cast<double>(area.size()) < least) continue;
    for (const std::size_t i : area) broad.cells[i] = 1;
  }
  return broad;
}

// A cast shadow joins lit paper through small changes in tone.
Mask shadedPaper(const Photo& small, const PaperPixels& pixels, double brightness) {
  Mask shade = flood(pixels.shade, pixels.lit, [&](std::size_t from, std::size_t to) {
    const Rgb& a = small.cells[from];
    const Rgb& b = small.cells[to];
    return std::max({std::abs(a.red - b.red), std::abs(a.green - b.green), std::abs(a.blue - b.blue)}) <= kShadeStep;
  });
  for (std::size_t i = 0; i < shade.cells.size(); i++) {
    if (small.cells[i].sum() >= brightness * kGreyTop) shade.cells[i] = 0;
  }
  return keepBroad(shade);
}

// What the page shows at each place besides open, lit paper.
struct PageParts {
  Mask desk;
  Mask shaded;
  Mask printedGrey;
};

// Near shade dark enough to overlap the ink cutoff, where blurred print would pass for artwork.
Mask nearDarkShade(const Photo& paper, const Mask& shaded, double inkCutoff, int radius) {
  Mask dark(paper.size);
  for (std::size_t i = 0; i < dark.cells.size(); i++) {
    dark.cells[i] = flag(shaded.cells[i] != 0 && paper.cells[i].sum() * kShadePaperLevel < inkCutoff);
  }
  return grown(dark, radius);
}

Mask artworkOf(const Photo& small, const Photo& paper, const PaperColour& reference, const PageParts& parts,
               int radius) {
  const double inkCutoff = reference.brightness * kInkLevel;
  const Mask nearShade = nearDarkShade(paper, parts.shaded, inkCutoff, radius);
  Mask ink(small.size);
  for (std::size_t i = 0; i < ink.cells.size(); i++) {
    if (parts.desk.cells[i] != 0 || parts.shaded.cells[i] != 0) continue;
    const int sum = small.cells[i].sum();
    const double cutoff = nearShade.cells[i] != 0 ? paper.cells[i].sum() * kInkLevel : inkCutoff;
    ink.cells[i] = flag(reference.chromaGap(small.cells[i]) > sum * kArtworkChroma || sum < cutoff);
  }
  Mask artwork = shrunk(grown(shrunk(ink, kStrokeRadius), kJoinRadius), kMarginRadius);
  // Printed grey skips the closing, which would shut in the white boxes of a grey panel.
  const Mask printed = grown(parts.printedGrey, radius);
  for (std::size_t i = 0; i < artwork.cells.size(); i++) artwork.cells[i] |= printed.cells[i];
  return artwork;
}

// Paper the artwork's margin spread over is open to the page; paper-coloured parts of a photo are shut in by the photo.
Mask openPaperOf(const Mask& paperish, const Mask& artwork) {
  std::vector<std::size_t> seeds;
  for (std::size_t i = 0; i < paperish.cells.size(); i++) {
    if (artwork.cells[i] == 0) seeds.push_back(i);
  }
  return flood(paperish, seeds);
}

}  // namespace

PageReading readPage(const ImageView& page) {
  const Photo small = shrink(page);
  const Size size = small.size;
  const PaperColour reference = readPaperColour(small);
  const int radius = std::max(1, static_cast<int>(std::lround(std::max(size.width, size.height) / 115.0)));
  Photo paper = darkestAround(brightestAround(small, radius), radius);
  // Desk removal leaves white flecks on the shaded edges of coloured pages.
  if (reference.coloured) return {reference, std::move(paper), Mask(size), Mask(size), Mask(size), false};

  PaperPixels pixels = paperPixels(small, paper, reference);
  PageParts parts{findDesk(small, reference), shadedPaper(small, pixels, reference.brightness), Mask(size)};
  parts.printedGrey = findPrintedGrey({small, paper, parts.shaded, radius, reference.brightness});
  for (std::size_t i = 0; i < small.cells.size(); i++) {
    if (parts.desk.cells[i] != 0) parts.printedGrey.cells[i] = 0;
    // Grey above kPaperTest would otherwise pass as open paper and be cleaned with it.
    if (parts.printedGrey.cells[i] != 0) pixels.paperish.cells[i] = 0;
  }
  Mask artwork = artworkOf(small, paper, reference, parts, radius);
  Mask open = openPaperOf(pixels.paperish, artwork);
  const bool hasBroadShadow = std::ranges::count(parts.shaded.cells, 1) > 0;
  return {reference, std::move(paper), std::move(artwork), std::move(parts.desk), std::move(open), hasBroadShadow};
}

}  // namespace fds::clean
