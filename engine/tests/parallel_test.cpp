#include "parallel.h"

#include <doctest.h>

#include <algorithm>
#include <cstddef>
#include <vector>

#if defined(__GLIBC__)
#include <pthread.h>

// Only glibc lets a test ask for threads too large to start.
TEST_CASE("every row is still drawn once when the phone has no thread to give") {
  pthread_attr_t usual{};
  pthread_attr_t impossible{};
  REQUIRE(pthread_getattr_default_np(&usual) == 0);
  REQUIRE(pthread_attr_init(&impossible) == 0);
  REQUIRE(pthread_attr_setstacksize(&impossible, std::size_t{1} << 50) == 0);
  REQUIRE(pthread_setattr_default_np(&impossible) == 0);
  std::vector<int> drawn(2000);
  const pthread_t caller = pthread_self();
  bool onCaller = true;
  fds::forEachBand(2000, [&](int first, int last) {
    onCaller = onCaller && pthread_equal(pthread_self(), caller) != 0;
    for (int y = first; y < last; y++) drawn[static_cast<std::size_t>(y)]++;
  });
  CHECK(pthread_setattr_default_np(&usual) == 0);
  CHECK(onCaller);
  CHECK(std::ranges::all_of(drawn, [](int times) { return times == 1; }));
}
#endif
