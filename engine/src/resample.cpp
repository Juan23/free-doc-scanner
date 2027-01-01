#include "resample.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <utility>
#include <vector>

#include "parallel.h"

namespace fds {
namespace {

// std::lerp checks for infinities, which costs more than the blend itself.
float mix(float a, float b, float weight) { return a + (b - a) * weight; }

// The source pixels that one destination pixel blends along one axis.
struct Tap {
  std::size_t low = 0;
  std::size_t high = 0;
  float weight = 0;
};

std::vector<Tap> bilinearTaps(int count, int sourceCount, double step, double origin) {
  std::vector<Tap> taps(static_cast<std::size_t>(count));
  const double last = sourceCount - 1;
  for (int i = 0; i < count; i++) {
    const double at = std::clamp((i + 0.5) * step + origin - 0.5, 0.0, last);
    const double low = std::floor(at);
    taps[static_cast<std::size_t>(i)] = {
        static_cast<std::size_t>(low), static_cast<std::size_t>(std::min(low + 1, last)), static_cast<float>(at - low)};
  }
  return taps;
}

Image bilinear(const ImageView& source, Size size, const Sampling& sampling) {
  Image result(size);
  const std::vector<Tap> columns = bilinearTaps(size.width, source.size.width, sampling.stepX, sampling.originX);
  const std::vector<Tap> rows = bilinearTaps(size.height, source.size.height, sampling.stepY, sampling.originY);
  forEachBand(size.height, [&](int first, int last) {
    for (int y = first; y < last; y++) {
      const Tap& row = rows[static_cast<std::size_t>(y)];
      const auto upper = source.row(static_cast<int>(row.low));
      const auto lower = source.row(static_cast<int>(row.high));
      const auto out = result.row(y);
      std::size_t at = 0;
      for (const Tap& column : columns) {
        const std::size_t left = column.low * kChannels;
        const std::size_t right = column.high * kChannels;
        for (std::size_t c = 0; c < kChannels; c++) {
          const float top = mix(upper[left + c], upper[right + c], column.weight);
          const float bottom = mix(lower[left + c], lower[right + c], column.weight);
          out[at++] = roundedByte(mix(top, bottom, row.weight));
        }
      }
    }
  });
  return result;
}

// An odd side blends three pixels as 1:2:1 so that no column is skipped.
struct Kernel {
  std::array<std::size_t, 3> offset{};
  std::array<unsigned, 3> weight{};
};

Kernel halvingKernel(int side) {
  if (side == 1) return {{0, 0, 0}, {4, 0, 0}};
  if (side % 2 == 0) return {{0, 1, 1}, {2, 2, 0}};
  return {{0, 1, 2}, {1, 2, 1}};
}

Image halved(const ImageView& source) {
  const Size size{std::max(1, source.size.width / 2), std::max(1, source.size.height / 2)};
  Image result(size);
  const Kernel across = halvingKernel(source.size.width);
  const Kernel down = halvingKernel(source.size.height);
  const std::size_t stride = static_cast<std::size_t>(source.size.width) * kChannels;
  forEachBand(size.height, [&](int first, int last) {
    for (int y = first; y < last; y++) {
      const auto block = source.rgba.subspan(static_cast<std::size_t>(y) * 2 * stride);
      const auto out = result.row(y);
      for (std::size_t i = 0; i < out.size(); i++) {
        const std::size_t left = (i / kChannels) * 2 * kChannels + i % kChannels;
        unsigned sum = 0;
        for (std::size_t row = 0; row < 3; row++) {
          for (std::size_t column = 0; column < 3; column++) {
            const unsigned weight = down.weight[row] * across.weight[column];
            if (weight != 0)
              sum += weight * block[down.offset[row] * stride + left + across.offset[column] * kChannels];
          }
        }
        out[i] = static_cast<std::uint8_t>(sum / 16);
      }
    }
  });
  return result;
}

// Base-2 logarithm of `shrink`, at least 0. std::log2 may differ in its last bit between phones.
double halvings(double shrink) {
  double whole = 0;
  double rest = std::clamp(shrink, 1.0, double{kMaxSide});
  for (int i = 0; i < 15 && rest >= 2; i++) {
    rest /= 2;
    whole++;
  }
  double fraction = 0;
  double bit = 1;
  for (int i = 0; i < 20; i++) {
    bit /= 2;
    rest *= rest;
    if (rest < 2) continue;
    rest /= 2;
    fraction += bit;
  }
  return whole + fraction;
}

Image atLevel(const ImageView& source, int level) {
  Image result = halved(source);
  for (int i = 1; i < level; i++) result = halved(result.view());
  return result;
}

Image sampleLevel(const ImageView& level, Size full, Size size, const Sampling& sampling) {
  const double x = static_cast<double>(level.size.width) / full.width;
  const double y = static_cast<double>(level.size.height) / full.height;
  return bilinear(level, size, {sampling.stepX * x, sampling.stepY * y, sampling.originX * x, sampling.originY * y});
}

void blendInto(Image& image, const ImageView& other, float weight) {
  for (int y = 0; y < image.size().height; y++) {
    const auto out = image.row(y);
    const auto in = other.row(y);
    for (std::size_t i = 0; i < out.size(); i++) {
      out[i] = roundedByte(mix(out[i], in[i], weight));
    }
  }
}

// Skia samples half a level sharper than the scale asks for, and the thresholds of clean and upright were set on its
// copies.
constexpr double kSharpening = 0.5;

}  // namespace

Image resample(const ImageView& source, Size size, const Sampling& sampling, Mip mip) {
  const double wanted = std::max(0.0, halvings(std::sqrt(sampling.stepX * sampling.stepY)) - kSharpening);
  if (mip == Mip::kNone || wanted == 0) return bilinear(source, size, sampling);

  const int level = static_cast<int>(mip == Mip::kNearest ? std::round(wanted) : std::floor(wanted));
  const float weight = mip == Mip::kNearest ? 0.0F : static_cast<float>(wanted - level);
  const Image base = level > 0 ? atLevel(source, level) : Image();
  const ImageView near = level > 0 ? base.view() : source;
  Image result = sampleLevel(near, source.size, size, sampling);
  if (weight > 0) {
    const Image far = halved(near);
    blendInto(result, sampleLevel(far.view(), source.size, size, sampling).view(), weight);
  }
  return result;
}

Image resize(const ImageView& source, Size size, Mip mip) {
  const double stepX = static_cast<double>(source.size.width) / size.width;
  const double stepY = static_cast<double>(source.size.height) / size.height;
  return resample(source, size, {stepX, stepY, 0, 0}, mip);
}

}  // namespace fds
