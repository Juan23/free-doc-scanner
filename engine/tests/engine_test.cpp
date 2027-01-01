#include "fds/engine.h"

#include <doctest.h>

#include <array>
#include <cstdint>
#include <limits>

TEST_CASE("a photo with no size, too much size or no pixels is refused") {
  const std::array<std::uint8_t, 4> pixel{};
  fds_quad corners{};
  const fds_image empty{pixel.data(), 0, 1};
  const fds_image negative{pixel.data(), 1, -1};
  const fds_image huge{pixel.data(), std::numeric_limits<std::int32_t>::max(),
                       std::numeric_limits<std::int32_t>::max()};
  const fds_image tooManyPixels{pixel.data(), 32'000, 32'000};
  const fds_image missing{nullptr, 1, 1};
  CHECK(fds_find_page(&empty, &corners) == FDS_INVALID_ARGUMENT);
  CHECK(fds_find_page(&negative, &corners) == FDS_INVALID_ARGUMENT);
  CHECK(fds_find_page(&huge, &corners) == FDS_TOO_LARGE);
  CHECK(fds_find_page(&tooManyPixels, &corners) == FDS_TOO_LARGE);
  CHECK(fds_find_page(&missing, &corners) == FDS_INVALID_ARGUMENT);
  CHECK(fds_find_page(nullptr, &corners) == FDS_INVALID_ARGUMENT);
}
