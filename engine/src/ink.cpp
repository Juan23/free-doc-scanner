#include "ink.h"

#include <algorithm>
#include <cmath>

#include "resample.h"

namespace fds {
namespace {

// Bilinear alone skips pixels when shrinking over 2.5 times.
constexpr double kBilinearMinScale = 0.4;
// The paper's brightness is the brightest pixel in the 3 x 3 blocks of this size around a pixel.
constexpr int kBlock = 8;
constexpr double kMaxInkLumaRatio = 0.75;
constexpr double kMinInkLumaDrop = 25;

// One brightness, 0 through 255, for each pixel or block.
struct Plane {
  explicit Plane(Size planeSize) : size(planeSize), values(pixelCount(planeSize)) {}

  [[nodiscard]] std::uint8_t& at(int x, int y) {
    return values[pixelCount({size.width, y}) + static_cast<std::size_t>(x)];
  }
  [[nodiscard]] std::uint8_t at(int x, int y) const {
    return values[pixelCount({size.width, y}) + static_cast<std::size_t>(x)];
  }

  Size size;
  std::vector<std::uint8_t> values;
};

int scaledSide(int side, double scale) { return std::max(1, static_cast<int>(std::floor(side * scale + 0.5))); }

Plane lumaOf(const ImageView& image) {
  Plane luma(image.size);
  for (std::size_t i = 0; i < luma.values.size(); i++) {
    const auto pixel = image.rgba.subspan(i * kChannels, kChannels);
    luma.values[i] = static_cast<std::uint8_t>((77 * pixel[0] + 150 * pixel[1] + 29 * pixel[2]) >> 8);
  }
  return luma;
}

Plane brightestInBlocks(const Plane& luma) {
  Plane brightest({(luma.size.width + kBlock - 1) / kBlock, (luma.size.height + kBlock - 1) / kBlock});
  for (int y = 0; y < luma.size.height; y++) {
    for (int x = 0; x < luma.size.width; x++) {
      std::uint8_t& block = brightest.at(x / kBlock, y / kBlock);
      block = std::max(block, luma.at(x, y));
    }
  }
  return brightest;
}

std::uint8_t brightestAround(const Plane& blocks, int blockX, int blockY) {
  std::uint8_t paper = 0;
  for (int y = std::max(0, blockY - 1); y <= std::min(blocks.size.height - 1, blockY + 1); y++) {
    for (int x = std::max(0, blockX - 1); x <= std::min(blocks.size.width - 1, blockX + 1); x++) {
      paper = std::max(paper, blocks.at(x, y));
    }
  }
  return paper;
}

// For each block, the brightness below which a pixel is ink.
Plane inkLimits(const Plane& luma) {
  const Plane brightest = brightestInBlocks(luma);
  Plane limits(brightest.size);
  for (int y = 0; y < limits.size.height; y++) {
    for (int x = 0; x < limits.size.width; x++) {
      const double paper = brightestAround(brightest, x, y);
      const double limit = std::min(kMaxInkLumaRatio * paper, paper - kMinInkLumaDrop);
      limits.at(x, y) = static_cast<std::uint8_t>(std::ceil(std::max(0.0, limit)));
    }
  }
  return limits;
}

Plane smallLuma(const ImageView& page, const Look& look) {
  const auto [width, height] = page.size;
  const double scale = std::min(1.0, static_cast<double>(look.longSide) / std::max(width, height));
  const double skipped = 1 - look.part;
  const Sampling sampling{1 / scale, 1 / scale, width * skipped * look.acrossX, height * skipped * look.acrossY};
  const Mip mip = scale < kBilinearMinScale ? Mip::kNearest : Mip::kNone;
  const Size size{scaledSide(width, scale * look.part), scaledSide(height, scale * look.part)};
  return lumaOf(resample(page, size, sampling, mip).view());
}

}  // namespace

Ink findInk(const ImageView& page, const Look& look) {
  const Plane luma = smallLuma(page, look);
  const Plane limits = inkLimits(luma);
  Ink ink(luma.size);
  for (int y = 0; y < ink.size.height; y++) {
    const auto row = ink.row(y);
    for (int x = 0; x < ink.size.width; x++) {
      row[static_cast<std::size_t>(x)] = static_cast<std::uint8_t>(luma.at(x, y) < limits.at(x / kBlock, y / kBlock));
    }
  }
  return ink;
}

Ink turnedClockwise(const Ink& ink) {
  Ink turned({ink.size.height, ink.size.width});
  for (int y = 0; y < ink.size.height; y++) {
    const std::size_t column = static_cast<std::size_t>(ink.size.height - 1 - y);
    int turnedRow = 0;
    for (const std::uint8_t dark : ink.row(y)) turned.row(turnedRow++)[column] = dark;
  }
  return turned;
}

}  // namespace fds
