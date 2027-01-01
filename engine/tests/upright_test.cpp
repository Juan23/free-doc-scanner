#include "upright.h"

#include <doctest.h>

#include <array>
#include <cstddef>
#include <cstdint>
#include <string_view>
#include <vector>

#include "text_page.h"

namespace {

using fds::test::kLetter;
using fds::test::Page;

// The reader's answer for the page lying on each side: as it is, and after 1, 2 and 3 clockwise quarter turns.
std::array<int, 4> answers(const Page& page) {
  std::array<int, 4> found{};
  for (int side = 0; side < 4; side++) {
    found[static_cast<std::size_t>(side)] = fds::uprightTurns(fds::turned(page.view(), side).view());
  }
  return found;
}

constexpr std::array<int, 4> kAllUpright{0, 3, 2, 1};
constexpr std::array<int, 4> kLeftAlone{0, 0, 0, 0};

std::vector<int> reds(const fds::Image& image) {
  std::vector<int> found;
  for (std::size_t i = 0; i < image.view().rgba.size(); i += fds::kChannels) found.push_back(image.view().rgba[i]);
  return found;
}

}  // namespace

TEST_CASE("turning an image moves every pixel to its place") {
  // 0 1 2
  // 3 4 5
  fds::Image image({3, 2});
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 3; x++) {
      image.row(y)[static_cast<std::size_t>(x) * fds::kChannels] = static_cast<std::uint8_t>(y * 3 + x);
    }
  }
  CHECK(reds(fds::turned(image.view(), 0)) == std::vector{0, 1, 2, 3, 4, 5});
  CHECK(reds(fds::turned(image.view(), 1)) == std::vector{3, 0, 4, 1, 5, 2});
  CHECK(reds(fds::turned(image.view(), 2)) == std::vector{5, 4, 3, 2, 1, 0});
  CHECK(reds(fds::turned(image.view(), 3)) == std::vector{2, 5, 1, 4, 0, 3});
  CHECK(fds::turned(image.view(), 1).size() == fds::Size{2, 3});
  CHECK(fds::turned(image.view(), 2).size() == fds::Size{3, 2});
}

TEST_CASE("a page of text is turned upright from each side, and an upright page stays") {
  Page page({720, 960});
  page.writeLines(kLetter, 20, 60, 60, 2);
  CHECK(answers(page) == kAllUpright);
}

TEST_CASE("a page that lies a little crooked and half in shadow is turned upright") {
  Page page({720, 960});
  page.fill(360, 0, {360, 960}, 120);
  page.writeLines(kLetter, 20, 60, 60, 2, 25);
  CHECK(answers(page) == kAllUpright);
}

TEST_CASE("text without tall letters is turned upright by its full stops") {
  constexpr std::array<std::string_view, 2> text{"we saw a cow on a warm summer morn. we ran on.",
                                                 "a mouse saw us. we saw no more cows. some corn."};
  Page page({720, 960});
  page.writeLines(text, 20, 60, 60, 2);
  CHECK(answers(page) == kAllUpright);
}

TEST_CASE("small print on a large page is turned upright") {
  Page page({760, 3000});
  page.writeLines(kLetter, 100, 60, 60, 2);
  CHECK(answers(page) == kAllUpright);
}

TEST_CASE("a page without text stays as it is") {
  CHECK(answers(Page({1, 1})) == kLeftAlone);
  CHECK(answers(Page({700, 900})) == kLeftAlone);

  Page picture({1200, 1500});
  picture.fill(0, 0, {1200, 600}, 190);
  for (int i = 0; i < 12; i++)
    picture.fill(90 * i, 500 + 37 * i, {130, 60 + 40 * i}, static_cast<std::uint8_t>(15 * i));
  CHECK(answers(picture) == kLeftAlone);
}

TEST_CASE("a page with marks that may be another script's letters stays as it is") {
  constexpr std::array<std::string_view, 2> text{"the young man . had a dog . he came . by train.",
                                                 "she told him . about the . apple pie . he had it."};
  Page page({1440, 1920});
  page.writeLines(text, 20, 120, 120, 4);
  CHECK(answers(page) == kLeftAlone);
}

TEST_CASE("a block of text in one quarter of the page settles a line in the middle") {
  Page page({2000, 2000});
  page.writeLines(kLetter, 30, 60, 60, 1);
  page.writeLines(kLetter, 1, 860, 980, 1);
  CHECK(answers(page) == kAllUpright);

  // A second block that stands the other way up leaves no safe answer.
  page.turn(2);
  page.writeLines(kLetter, 30, 60, 60, 1);
  page.turn(2);
  CHECK(answers(page) == kLeftAlone);
}
