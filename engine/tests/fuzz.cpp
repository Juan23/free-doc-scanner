// Feeds damaged sizes, corners and pixels to every public function. Only the sanitizers judge the result.
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <span>
#include <vector>

#include "fds/engine.h"

namespace {

struct Header {
  std::uint8_t width = 0;
  std::uint8_t height = 0;
  std::uint8_t turns = 0;
  std::uint8_t tone = 0;
  float strength = 0;
  float corners[8] = {};
};

void release(fds_status status, fds_bitmap* bitmap) {
  if (status == FDS_OK) fds_bitmap_release(bitmap);
}

}  // namespace

extern "C" int LLVMFuzzerTestOneInput(const std::uint8_t* data, std::size_t size) {
  Header header;
  if (size < sizeof header + 1) return 0;
  std::memcpy(&header, data, sizeof header);
  const std::span<const std::uint8_t> body(data + sizeof header, size - sizeof header);

  const std::int32_t width = header.width;
  const std::int32_t height = header.height;
  std::vector<std::uint8_t> rgba(static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * 4 + 1);
  for (std::size_t i = 0; i < rgba.size(); i++) rgba[i] = body[i % body.size()];
  const fds_image image{rgba.data(), width, height};

  fds_quad corners{};
  for (std::size_t i = 0; i < 4; i++) corners.corners[i] = {header.corners[2 * i], header.corners[2 * i + 1]};
  fds_bitmap* bitmap = nullptr;
  std::int32_t turns = 0;
  release(fds_crop_page(&image, &corners, &bitmap, &turns), bitmap);
  if (fds_find_page(&image, &corners) == FDS_OK) release(fds_crop_page(&image, &corners, &bitmap, &turns), bitmap);
  release(fds_turn(&image, static_cast<std::int8_t>(header.turns), &bitmap), bitmap);
  release(fds_shrink(&image, header.turns, header.tone, &bitmap), bitmap);

  fds_clean* prepared = nullptr;
  if (fds_clean_prepare(&image, &prepared) == FDS_OK) {
    const fds_tone tone = header.tone % 2 == 0 ? FDS_COLOUR : FDS_GRAYSCALE;
    release(fds_clean_draw(prepared, &image, header.strength, tone, &bitmap), bitmap);
    fds_clean_release(prepared);
  }
  return 0;
}
