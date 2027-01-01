#pragma once

#include <cstddef>
#include <cstdint>
#include <span>
#include <vector>

#include "geometry.h"

namespace fds {

inline constexpr int kChannels = 4;
// A 200 MP phone photo fits. Larger input is a damaged header.
inline constexpr std::size_t kMaxPixels = 210'000'000;
inline constexpr int kMaxSide = 32'768;

[[nodiscard]] constexpr std::size_t pixelCount(Size size) {
  return static_cast<std::size_t>(size.width) * static_cast<std::size_t>(size.height);
}

// Rounds half up. `value` must lie in 0 through 255. std::lround costs a library call for each channel.
[[nodiscard]] inline std::uint8_t roundedByte(float value) {
  // NOLINTNEXTLINE(bugprone-incorrect-roundings): the value is never negative and never near the limit of float.
  return static_cast<std::uint8_t>(value + 0.5F);
}

// Opaque RGBA pixels owned by someone else.
struct ImageView {
  std::span<const std::uint8_t> rgba;
  Size size;

  [[nodiscard]] std::span<const std::uint8_t> row(int y) const {
    const std::size_t length = static_cast<std::size_t>(size.width) * kChannels;
    return rgba.subspan(static_cast<std::size_t>(y) * length, length);
  }
};

class Image {
 public:
  Image() = default;
  explicit Image(Size size) : size_(size), rgba_(pixelCount(size) * kChannels) {}

  [[nodiscard]] Size size() const { return size_; }
  [[nodiscard]] ImageView view() const { return {rgba_, size_}; }
  [[nodiscard]] std::span<std::uint8_t> row(int y) {
    const std::size_t length = static_cast<std::size_t>(size_.width) * kChannels;
    return std::span(rgba_).subspan(static_cast<std::size_t>(y) * length, length);
  }

 private:
  Size size_;
  std::vector<std::uint8_t> rgba_;
};

}  // namespace fds
