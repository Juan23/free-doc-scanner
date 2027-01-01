#include "strokes.h"

#include <doctest.h>

#include <array>
#include <string_view>
#include <vector>

#include "text_page.h"

namespace {

using fds::test::kLetter;
using fds::test::Page;

std::vector<int> numbers(const fds::Strokes& strokes) {
  std::vector<int> all{strokes.up, strokes.down, strokes.inkTop, strokes.inkBottom, strokes.lines};
  for (const fds::Marks& marks : {strokes.baseline, strokes.xLine}) {
    all.insert(all.end(), {marks.spaceAfter, marks.spaceBefore, marks.inWord, marks.alone});
  }
  return all;
}

std::vector<int> across(const Page& page) { return numbers(fds::countStrokes(fds::findInk(page.view(), {1000}))); }

std::vector<int> along(const Page& page) {
  return numbers(fds::countStrokes(fds::turnedClockwise(fds::findInk(page.view(), {1000}))));
}

}  // namespace

// The gates were set on real photos with the counts of upright.ts, which gives these numbers for the same pages.
TEST_CASE("the counts of a page match the ones its gates were set on") {
  SUBCASE("a crooked letter, half in shadow") {
    Page page({720, 960});
    page.fill(360, 0, {360, 960}, 120);
    page.writeLines(kLetter, 20, 60, 60, 2, 25);
    CHECK(across(page) == std::vector{216, 48, 16568, 16904, 176, 36, 0, 0, 0, 0, 4, 0, 0});
    CHECK(along(page) == std::vector{24, 41, 5096, 4718, 70, 1, 1, 0, 0, 0, 0, 0, 0});
  }
  SUBCASE("stops between two spaces, before a space, after one and inside a word") {
    constexpr std::array<std::string_view, 2> text{"the young man . had a d.og . he .came .by train.",
                                                   "she told him . about the . apple p.ie. he had it."};
    Page page({720, 960});
    page.writeLines(text, 20, 50, 60, 2);
    CHECK(across(page) == std::vector{180, 60, 13790, 14820, 160, 10, 10, 20, 40, 0, 0, 0, 0});
    CHECK(along(page) == std::vector{38, 32, 3951, 3730, 73, 7, 0, 0, 0, 0, 0, 0, 0});
  }
  SUBCASE("stops at the sides of the page") {
    constexpr std::array<std::string_view, 1> text{". we saw a man in ."};
    Page page({240, 480});
    page.writeLines(text, 14, 10, 40, 2);
    CHECK(across(page) == std::vector{0, 0, 3052, 3612, 42, 0, 0, 0, 14, 0, 0, 0, 0});
    CHECK(along(page) == std::vector{0, 0, 2808, 2808, 48, 0, 0, 0, 0, 0, 0, 0, 0});
  }
}
