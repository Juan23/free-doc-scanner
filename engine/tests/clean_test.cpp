#include "clean.h"

#include <doctest.h>

#include <algorithm>
#include <array>
#include <cstdlib>
#include <thread>

#include "drawn_page.h"

namespace {

using drawn::Box;
using drawn::brightest;
using drawn::Colour;
using drawn::colourAt;
using drawn::darkest;

constexpr double kLight = 0;
constexpr double kNormal = 1;
constexpr double kStrong = 2;
constexpr Colour kWhite{255, 255, 255};
constexpr Colour kInk{45, 42, 40};

fds::Image clean(const fds::Image& page, double strength = kNormal, fds::Tone tone = fds::Tone::kColour) {
  return fds::CleanFilter(page.view()).draw(page.view(), strength, tone);
}

fds::Image turnedOver(const fds::Image& page) {
  const fds::Size size = page.size();
  fds::Image turned({size.height, size.width});
  drawn::paint(turned, {0, 0, size.height, size.width}, [&](int x, int y) { return colourAt(page, y, x); });
  return turned;
}

int largestGap(const fds::Image& a, const fds::Image& b) {
  REQUIRE(a.size() == b.size());
  int gap = 0;
  for (std::size_t i = 0; i < a.view().rgba.size(); i++)
    gap = std::max(gap, std::abs(a.view().rgba[i] - b.view().rgba[i]));
  return gap;
}

// A page with every kind of content: print, a picture, desk, a shaded edge.
fds::Image busyPage(fds::Size size) {
  fds::Image page = drawn::sheet(size, {90, 60, 40});
  drawn::paint(page, {20, 30, size.width - 40, size.height - 60}, [&](int x, int y) {
    const int level = 240 - 50 * x / size.width - 30 * y / size.height;
    return Colour{level, level - 4, level - 12};
  });
  drawn::print(page, {40, 60, size.width - 80, size.height / 3}, kInk);
  drawn::fill(page, {60, size.height / 2, size.width / 2, size.height / 4}, {50, 120, 180});
  return page;
}

}  // namespace

TEST_CASE("paper in uneven light becomes white and its ink stays dark") {
  fds::Image page({360, 480});
  drawn::paint(page, {0, 0, 360, 480}, [](int x, int y) {
    const int level = 245 - 40 * x / 360 - 45 * y / 480;
    return Colour{level, level - 5, level - 14};
  });
  drawn::print(page, {40, 100, 280, 300}, kInk);
  const fds::Image cleaned = clean(page);
  for (const int y : {50, 250, 460}) {
    CHECK(darkest(colourAt(cleaned, 20, y)) >= 250);
    CHECK(darkest(colourAt(cleaned, 340, y)) >= 250);
  }
  CHECK(brightest(colourAt(cleaned, 40, 105)) < 60);
  CHECK(brightest(colourAt(cleaned, 312, 369)) < 60);
}

TEST_CASE("a picture keeps its colours on paper that becomes white") {
  fds::Image page = drawn::sheet({360, 480}, {236, 232, 226});
  const Colour leaf{60, 110, 70};
  const Colour paperInPicture{205, 201, 196};
  drawn::fill(page, {100, 150, 150, 150}, leaf);
  drawn::fill(page, {168, 218, 14, 14}, paperInPicture);
  const fds::Image cleaned = clean(page);
  CHECK(colourAt(cleaned, 130, 180) == leaf);
  CHECK(colourAt(cleaned, 175, 225) == paperInPicture);
  CHECK(darkest(colourAt(cleaned, 97, 225)) >= 250);
}

TEST_CASE("desk around the page becomes white, also beside a printed band") {
  fds::Image page = drawn::sheet({600, 800}, {54, 49, 47});
  const Colour band{170, 62, 39};
  drawn::fill(page, {40, 45, 520, 710}, {213, 205, 200});
  drawn::fill(page, {180, 240, 100, 4}, {77, 73, 71});
  drawn::fill(page, {40, 685, 520, 70}, band);
  const fds::Image cleaned = clean(page);
  CHECK(colourAt(cleaned, 10, 10) == kWhite);
  CHECK(colourAt(cleaned, 28, 250) == kWhite);
  CHECK(colourAt(cleaned, 300, 765) == kWhite);
  CHECK(colourAt(cleaned, 300, 720) == band);
  CHECK(brightest(colourAt(cleaned, 210, 241)) < 70);
}

TEST_CASE("a picture that fills two corners of the page is not taken for desk") {
  fds::Image page = drawn::sheet({360, 480}, {236, 232, 226});
  const Colour night{40, 50, 90};
  drawn::fill(page, {0, 0, 360, 160}, night);
  CHECK(colourAt(clean(page), 10, 10) == night);
}

TEST_CASE("a printed grey panel keeps its tone and its white boxes become white") {
  fds::Image page = drawn::sheet({600, 800}, {235, 235, 235});
  const Colour panel{118, 118, 118};
  drawn::print(page, {60, 100, 480, 80}, kInk);
  drawn::fill(page, {60, 220, 480, 340}, panel);
  drawn::print(page, {80, 240, 180, 300}, {40, 40, 40});
  drawn::fill(page, {300, 360, 200, 30}, {235, 235, 235});
  const fds::Image cleaned = clean(page);
  CHECK(colourAt(cleaned, 520, 300) == panel);
  CHECK(colourAt(cleaned, 280, 500) == panel);
  CHECK(darkest(colourAt(cleaned, 400, 375)) >= 250);
}

TEST_CASE("a phone's sharp shadow over print becomes white") {
  fds::Image page = drawn::sheet({600, 800}, {236, 233, 229});
  drawn::print(page, {40, 60, 520, 700}, kInk);
  drawn::darken(page, {120, 380, 360, 360}, 0.55);
  const fds::Image cleaned = clean(page);
  CHECK(darkest(colourAt(cleaned, 300, 440)) > 235);
  CHECK(darkest(colourAt(cleaned, 200, 632)) > 235);
  CHECK(brightest(colourAt(cleaned, 200, 544)) < 60);
}

TEST_CASE("a deep soft shadow becomes white and its print is not kept as a picture") {
  fds::Image page = drawn::sheet({360, 480}, {236, 233, 229});
  drawn::print(page, {30, 40, 300, 400}, kInk);
  drawn::fill(page, {270, 130, 60, 40}, {236, 233, 229});
  const Box heading{290, 145, 14, 9};
  drawn::fill(page, heading, {140, 138, 136});
  drawn::paint(page, {0, 0, 360, 480}, [&](int x, int y) {
    Colour colour = colourAt(page, x, y);
    const double light = std::clamp(1.0 - (x - 120) / 130.0, 0.42, 1.0);
    for (int& level : colour) level = static_cast<int>(level * light);
    return colour;
  });
  const fds::Image cleaned = clean(page);
  CHECK(darkest(colourAt(cleaned, 340, 250)) > 235);
  CHECK(darkest(colourAt(cleaned, 200, 30)) > 235);
  CHECK(brightest(colourAt(cleaned, 318, 237)) < 60);
  CHECK(darkest(colourAt(cleaned, heading.left - 2, heading.top + 4)) > 235);
}

TEST_CASE("a strongly coloured cover keeps its colour and the faint lines in its white box") {
  const Colour purple{96, 52, 168};
  fds::Image page = drawn::sheet({360, 480}, purple);
  drawn::fill(page, {60, 200, 240, 120}, {238, 238, 238});
  drawn::fill(page, {80, 260, 200, 3}, {205, 205, 205});
  const fds::Image cleaned = clean(page);
  const Colour cover = colourAt(cleaned, 180, 100);
  CHECK(cover[2] - cover[0] > 60);
  CHECK(cover[0] - cover[1] > 20);
  CHECK(colourAt(cleaned, 10, 470) == cover);
  CHECK(darkest(colourAt(cleaned, 180, 220)) >= 250);
  CHECK(brightest(colourAt(cleaned, 180, 261)) < 245);
}

TEST_CASE("white paper in warm or cool light becomes white") {
  for (const Colour& light : {Colour{236, 200, 160}, Colour{180, 203, 238}, Colour{230, 170, 100}}) {
    fds::Image page = drawn::sheet({360, 480}, light);
    drawn::print(page, {60, 200, 240, 80}, kInk);
    const Colour paper = colourAt(clean(page), 180, 100);
    CHECK(darkest(paper) > 240);
    CHECK(brightest(paper) - darkest(paper) < 5);
  }
}

TEST_CASE("tinted paper between bright pictures turns white without a colour cast") {
  fds::Image page = drawn::sheet({360, 360}, {135, 183, 207});
  for (int y = 90; y <= 180; y += 10) {
    for (int x = 90; x <= 250; x += 10) drawn::fill(page, {x - 3, y - 3, 7, 7}, {245, 231, 218});
  }
  const fds::Image cleaned = clean(page);
  const Colour open = colourAt(cleaned, 180, 300);
  const Colour between = colourAt(cleaned, 185, 135);
  CHECK(darkest(open) > 240);
  for (std::size_t c = 0; c < open.size(); c++) CHECK(std::abs(open.at(c) - between.at(c)) < 10);
}

TEST_CASE("grayscale keeps the brightness of a picture in equal channels") {
  fds::Image page = drawn::sheet({360, 480}, {236, 232, 226});
  drawn::fill(page, {100, 150, 150, 150}, {200, 60, 30});
  const fds::Image cleaned = clean(page, kNormal, fds::Tone::kGrayscale);
  // 0.2126 * 200 + 0.7152 * 60 + 0.0722 * 30 = 87.6
  CHECK(colourAt(cleaned, 175, 225) == Colour{88, 88, 88});
  CHECK(darkest(colourAt(cleaned, 20, 20)) >= 250);
}

TEST_CASE("Light keeps pale print, Strong makes ink darker and drops marks close to the paper") {
  fds::Image page = drawn::sheet({360, 480}, {230, 230, 230});
  drawn::print(page, {40, 100, 280, 40}, {120, 120, 120});
  drawn::print(page, {40, 200, 280, 40}, {207, 207, 207});
  const fds::CleanFilter filter(page.view());
  const auto at = [&](double strength, int y) {
    return colourAt(filter.draw(page.view(), strength, fds::Tone::kColour), 40, y)[0];
  };
  CHECK(at(kStrong, 105) < at(kLight, 105) - 10);
  CHECK(at(kLight, 205) < 235);
  CHECK(at(kStrong, 205) > 247);
  CHECK(at(-5, 105) == at(kLight, 105));
  CHECK(at(9, 105) == at(kStrong, 105));

  CHECK(largestGap(filter.draw(page.view(), -3, fds::Tone::kColour),
                   filter.draw(page.view(), kLight, fds::Tone::kColour)) == 0);
  CHECK(largestGap(filter.draw(page.view(), 5, fds::Tone::kColour),
                   filter.draw(page.view(), kStrong, fds::Tone::kColour)) == 0);
}

TEST_CASE("the smallest page and a black page are drawn") {
  CHECK(colourAt(clean(drawn::sheet({1, 1}, {230, 225, 220})), 0, 0) == kWhite);
  CHECK(colourAt(clean(drawn::sheet({40, 30}, {0, 0, 0})), 20, 15) == Colour{0, 0, 0});
}

TEST_CASE("a page shows no seam where two threads meet") {
  // The page turned on its side has too few rows for a second thread.
  const fds::Image page = busyPage({240, 1400});
  CHECK(largestGap(clean(page), turnedOver(clean(turnedOver(page)))) <= 1);
}

TEST_CASE("one prepared page is drawn on two threads at a time") {
  const fds::Image page = busyPage({300, 400});
  const fds::CleanFilter filter(page.view());
  std::array<fds::Image, 2> drawnTogether;
  {
    std::thread other([&] { drawnTogether[0] = filter.draw(page.view(), kLight, fds::Tone::kColour); });
    drawnTogether[1] = filter.draw(page.view(), kStrong, fds::Tone::kGrayscale);
    other.join();
  }
  CHECK(largestGap(drawnTogether[0], filter.draw(page.view(), kLight, fds::Tone::kColour)) == 0);
  CHECK(largestGap(drawnTogether[1], filter.draw(page.view(), kStrong, fds::Tone::kGrayscale)) == 0);
}

TEST_CASE("a small preview of the analysed page is cleaned like the page") {
  fds::Image page = drawn::sheet({600, 800}, {220, 215, 205});
  drawn::fill(page, {100, 200, 300, 300}, {60, 110, 70});
  fds::Image preview = drawn::sheet({150, 200}, {220, 215, 205});
  drawn::fill(preview, {25, 50, 75, 75}, {60, 110, 70});
  const fds::Image cleaned = fds::CleanFilter(page.view()).draw(preview.view(), kNormal, fds::Tone::kColour);
  CHECK(colourAt(cleaned, 60, 90) == Colour{60, 110, 70});
  CHECK(darkest(colourAt(cleaned, 130, 180)) >= 250);
}
