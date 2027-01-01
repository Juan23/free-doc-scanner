#include "find_page.h"

#include <doctest.h>

#include <algorithm>
#include <cmath>

#include "drawing.h"

using drawing::Colour;
using drawing::desk;
using drawing::fill;
using drawing::print;
using drawing::rectangle;
using drawing::shade;
using fds::Quad;
using fds::Size;

namespace {

constexpr Size kPhoto{900, 1200};
constexpr Colour kDarkDesk{28, 26, 25};
constexpr Colour kPaper{246, 245, 242};
constexpr Colour kInk{44, 43, 41};

// The largest distance between a found corner and the drawn one, as a share of the photo's diagonal.
double cornerError(const fds::Image& photo, const Quad& drawn) {
  const Quad found = fds::findPage(photo.view());
  const double w = photo.size().width;
  const double h = photo.size().height;
  double worst = 0;
  for (std::size_t i = 0; i < 4; i++) {
    const double x = found[i].x - drawn[i].x;
    const double y = found[i].y - drawn[i].y;
    worst = std::max(worst, std::sqrt((x * x + y * y) / (w * w + h * h)));
  }
  return worst;
}

constexpr double kClose = 0.01;

}  // namespace

TEST_CASE("finds a printed page on a dark desk") {
  fds::Image photo = desk(kPhoto, kDarkDesk);
  const Quad page = rectangle(110, 130, 790, 1080);
  fill(photo, page, kPaper);
  print(photo, page, kInk, 24);
  CHECK(cornerError(photo, page) < kClose);
}

TEST_CASE("finds a tilted page and starts at its top left corner") {
  fds::Image photo = desk({1200, 900}, {151, 112, 78});
  const Quad page{{{430, 70}, {1020, 410}, {790, 810}, {200, 470}}};
  fill(photo, page, kPaper);
  print(photo, page, kInk, 18);
  CHECK(cornerError(photo, page) < kClose);
}

TEST_CASE("finds a dark cover on a white table") {
  fds::Image photo = desk(kPhoto, {236, 235, 232});
  const Quad cover{{{150, 140}, {760, 120}, {790, 1060}, {130, 1040}}};
  fill(photo, cover, {62, 60, 66});
  CHECK(cornerError(photo, cover) < kClose);
}

TEST_CASE("finds a pale receipt on a light desk") {
  fds::Image photo = desk(kPhoto, {206, 203, 198});
  const Quad receipt{{{300, 90}, {610, 100}, {590, 1110}, {280, 1100}}};
  fill(photo, receipt, {238, 237, 235});
  print(photo, receipt, {150, 149, 148}, 30);
  CHECK(cornerError(photo, receipt) < kClose);
}

TEST_CASE("keeps the corner of a page that lies in a shadow on a plank floor") {
  struct Scene {
    Quad page;
    Quad shadow;
    double light;
    Colour floor;
  };
  const Scene topLeft{
      {{{227, 24}, {696, 7}, {682, 1106}, {213, 1123}}}, rectangle(0, 0, 491, 827), 0.41, {189, 187, 171}};
  const Scene topRight{
      {{{113, 18}, {862, 25}, {872, 981}, {123, 974}}}, rectangle(580, 0, 900, 579), 0.28, {79, 69, 57}};
  const Scene bottomRight{
      {{{211, 85}, {813, 109}, {828, 1175}, {226, 1151}}}, rectangle(409, 852, 900, 1200), 0.36, {202, 179, 185}};
  const Scene bottomLeft{
      {{{87, 82}, {651, 93}, {625, 1091}, {61, 1080}}}, rectangle(0, 403, 290, 1200), 0.63, {169, 152, 157}};
  for (const Scene& scene : {topLeft, topRight, bottomRight, bottomLeft}) {
    fds::Image photo = desk(kPhoto, scene.floor);
    const auto darker = [](std::uint8_t value) { return static_cast<std::uint8_t>(value * 0.72); };
    const Colour gap{darker(scene.floor.r), darker(scene.floor.g), darker(scene.floor.b)};
    for (int y = 25; y < kPhoto.height; y += 90) fill(photo, rectangle(0, y, kPhoto.width, y + 6), gap);
    fill(photo, scene.page, kPaper);
    print(photo, scene.page, kInk, 24);
    shade(photo, scene.shadow, scene.light);
    CHECK(cornerError(photo, scene.page) < kClose);
  }
}

TEST_CASE("leaves out the brown folder under a page that is photographed from a low angle") {
  fds::Image photo = desk(kPhoto, {100, 85, 77});
  const Quad page{{{260, 150}, {640, 150}, {800, 1050}, {100, 1050}}};
  fill(photo, {{{100, 150}, {640, 150}, {800, 1050}, {100, 1050}}}, {140, 125, 117});
  fill(photo, page, kPaper);
  print(photo, page, kInk, 24);
  CHECK(cornerError(photo, page) < kClose);
}

TEST_CASE("finds a white page on a white desk when a shadow splits it in two") {
  fds::Image photo = desk(kPhoto, {231, 231, 231});
  const Quad page = rectangle(150, 120, 750, 1080);
  fill(photo, page, {250, 250, 250});
  shade(photo, rectangle(0, 560, 900, 640), 0.4);
  CHECK(cornerError(photo, page) < kClose);
}

TEST_CASE("finds a green cover with a white title and leaves its red tab out") {
  fds::Image photo = desk(kPhoto, {118, 118, 118});
  // This light on the desk is as bright as the cover, so only colour tells the two apart there.
  fill(photo, rectangle(0, 300, 200, 560), {140, 140, 140});
  const Quad cover = rectangle(160, 180, 740, 1020);
  fill(photo, cover, {60, 172, 60});
  fill(photo, rectangle(300, 320, 600, 420), kPaper);
  fill(photo, rectangle(740, 400, 800, 500), {220, 60, 60});
  CHECK(cornerError(photo, cover) < kClose);
}

TEST_CASE("leaves a patch of bright light next to the page out") {
  fds::Image photo = desk(kPhoto, {70, 62, 55});
  const Quad page = rectangle(200, 250, 700, 1000);
  fill(photo, rectangle(260, 130, 560, 250), {170, 120, 70});
  fill(photo, page, kPaper);
  print(photo, page, kInk, 20);
  CHECK(cornerError(photo, page) < kClose);
}

TEST_CASE("finds a page held by pale or tanned fingers that reach in from the edge of the photo") {
  const Quad page = rectangle(130, 150, 770, 1050);
  for (const Colour skin : {Colour{226, 178, 150}, Colour{190, 125, 88}}) {
    fds::Image photo = desk(kPhoto, {60, 58, 56});
    fill(photo, page, kPaper);
    print(photo, page, kInk, 22, 0.2);
    fill(photo, rectangle(700, 560, 900, 680), skin);
    CHECK(cornerError(photo, page) < kClose);
  }
}

TEST_CASE("pulls a corner back from a clip that sticks far out of it") {
  fds::Image photo = desk(kPhoto, kDarkDesk);
  const Quad page = rectangle(200, 250, 700, 1000);
  fill(photo, page, kPaper);
  fill(photo, {{{110, 170}, {215, 250}, {215, 265}, {200, 265}}}, {200, 200, 200});
  // The corner may keep a little of the clip, because a real page can curl out just as far.
  CHECK(cornerError(photo, page) < 3 * kClose);
}

TEST_CASE("returns the whole photo when it shows no page") {
  const fds::Image blank = desk(kPhoto, {250, 250, 250});
  CHECK(cornerError(blank, fds::wholePhoto(kPhoto)) == 0);

  fds::Image plate = desk(kPhoto, kDarkDesk);
  drawing::paintWhere(
      plate, [](double x, double y) { return (x - 450) * (x - 450) + (y - 600) * (y - 600) < 350 * 350; },
      [](Colour) { return kPaper; });
  CHECK(cornerError(plate, fds::wholePhoto(kPhoto)) == 0);
}

TEST_CASE("returns the whole photo when it is too small or too narrow to hold a page") {
  for (const Size size : {Size{4, 4}, Size{2000, 20}, Size{20, 2000}}) {
    const fds::Image photo = desk(size, kDarkDesk);
    CHECK(cornerError(photo, fds::wholePhoto(size)) == 0);
  }
}
