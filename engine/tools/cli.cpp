// Runs the engine on raw photos for the checks in engine/photos and the comparison in engine/parity.
// A raw file holds the width and the height as 32-bit little-endian integers, then RGBA pixels.
#include <algorithm>
#include <array>
#include <charconv>
#include <chrono>
#include <cstdint>
#include <exception>
#include <fstream>
#include <iostream>
#include <iterator>
#include <memory>
#include <span>
#include <stdexcept>
#include <string>
#include <vector>

#include "fds/engine.h"
#include "resample.h"
#include "straighten.h"

namespace {

struct Photo {
  std::array<std::int32_t, 2> size{};
  std::vector<std::uint8_t> rgba;

  [[nodiscard]] fds_image view() const { return {rgba.data(), size[0], size[1]}; }
};

struct Release {
  void operator()(fds_bitmap* bitmap) const { fds_bitmap_release(bitmap); }
  void operator()(fds_clean* prepared) const { fds_clean_release(prepared); }
};
using Bitmap = std::unique_ptr<fds_bitmap, Release>;
using Clean = std::unique_ptr<fds_clean, Release>;

void require(fds_status status) {
  if (status != FDS_OK) throw std::runtime_error("engine status " + std::to_string(status));
}

double number(const std::string& text) {
  std::size_t used = 0;
  const double value = std::stod(text, &used);
  if (used != text.size()) throw std::invalid_argument("not a number: " + text);
  return value;
}

std::size_t byteCount(const fds_image& image) {
  return static_cast<std::size_t>(image.width) * static_cast<std::size_t>(image.height) * 4;
}

// NOLINTBEGIN(cppcoreguidelines-pro-type-reinterpret-cast): streams read and write raw bytes only as char.
template <typename T>
void readInto(std::ifstream& file, std::span<T> values) {
  file.read(reinterpret_cast<char*>(values.data()), static_cast<std::streamsize>(values.size_bytes()));
}

template <typename T>
void writeFrom(std::ofstream& file, std::span<const T> values) {
  file.write(reinterpret_cast<const char*>(values.data()), static_cast<std::streamsize>(values.size_bytes()));
}
// NOLINTEND(cppcoreguidelines-pro-type-reinterpret-cast)

Photo readRaw(const std::string& path) {
  std::ifstream file(path, std::ios::binary);
  Photo photo;
  readInto(file, std::span<std::int32_t>(photo.size));
  if (!file || photo.size[0] < 1 || photo.size[1] < 1) throw std::runtime_error("unreadable photo " + path);
  photo.rgba.resize(byteCount(photo.view()));
  readInto(file, std::span<std::uint8_t>(photo.rgba));
  if (!file) throw std::runtime_error("short photo " + path);
  return photo;
}

void writeRaw(const std::string& path, const fds_image& image) {
  std::ofstream file(path, std::ios::binary);
  const std::array<std::int32_t, 2> size{image.width, image.height};
  writeFrom(file, std::span<const std::int32_t>(size));
  writeFrom(file, std::span(image.rgba, byteCount(image)));
  if (!file.flush()) throw std::runtime_error("could not write " + path);
}

fds::ImageView imageView(const fds_image& image) {
  return {std::span(image.rgba, byteCount(image)), {image.width, image.height}};
}

void find(const fds_image& photo) {
  fds_quad found{};
  require(fds_find_page(&photo, &found));
  std::cout.precision(17);
  for (const fds_point& p : found.corners) std::cout << p.x << ' ' << p.y << ' ';
}

fds::Quad quadFrom(std::span<const std::string> args) {
  fds::Quad corners;
  std::size_t at = 0;
  for (fds::Point& p : corners) {
    p = {number(args[at]), number(args[at + 1])};
    at += 2;
  }
  return corners;
}

void aspect(std::span<const std::string> args) {
  const fds::Size photo{std::stoi(args[0]), std::stoi(args[1])};
  std::cout.precision(17);
  std::cout << fds::pageAspect(quadFrom(args.subspan(2)), photo) << '\n';
}

// The page as the upright reader gets it, before the trim and the turn.
void straighten(const fds_image& photo, std::span<const std::string> args) {
  const fds::Result<fds::Image> straight = fds::straighten(imageView(photo), quadFrom(args.subspan(1)));
  const fds::Image* const page = straight.value();
  if (page == nullptr) throw std::runtime_error("the corners enclose no page");
  const fds::ImageView view = page->view();
  writeRaw(args[0], {view.rgba.data(), view.size.width, view.size.height});
}

void crop(const fds_image& photo, std::span<const std::string> args) {
  fds_quad corners{};
  std::ranges::transform(quadFrom(args.subspan(1)), std::begin(corners.corners),
                         [](const fds::Point& p) { return fds_point{p.x, p.y}; });
  fds_bitmap* page = nullptr;
  std::int32_t turns = 0;
  require(fds_crop_page(&photo, &corners, &page, &turns));
  const Bitmap owned(page);
  writeRaw(args[0], fds_bitmap_view(page));
  std::cout << turns << ' ';
}

void clean(const fds_image& page, std::span<const std::string> args) {
  fds_clean* prepared = nullptr;
  require(fds_clean_prepare(&page, &prepared));
  const Clean ownedFilter(prepared);
  fds_bitmap* cleaned = nullptr;
  require(fds_clean_draw(prepared, &page, number(args[1]), args[2] == "gray" ? FDS_GRAYSCALE : FDS_COLOUR, &cleaned));
  const Bitmap owned(cleaned);
  writeRaw(args[0], fds_bitmap_view(cleaned));
}

// The C interface always blends two levels. The other modes serve the upright reader and the page finder.
void shrink(const fds_image& image, std::span<const std::string> args) {
  const fds::Size size{std::stoi(args[1]), std::stoi(args[2])};
  if (args.size() == 4) {
    const fds::Image small =
        fds::resize(imageView(image), size, args[3] == "nearest" ? fds::Mip::kNearest : fds::Mip::kNone);
    writeRaw(args[0], {small.view().rgba.data(), size.width, size.height});
    return;
  }
  fds_bitmap* small = nullptr;
  require(fds_shrink(&image, size.width, size.height, &small));
  const Bitmap owned(small);
  writeRaw(args[0], fds_bitmap_view(small));
}

// Whole-photo corners run the reader alone.
void upright(const fds_image& page) {
  const double w = page.width;
  const double h = page.height;
  const fds_quad whole{{{0, 0}, {w, 0}, {w, h}, {0, h}}};
  fds_bitmap* turned = nullptr;
  std::int32_t turns = 0;
  require(fds_crop_page(&page, &whole, &turned, &turns));
  const Bitmap owned(turned);
  std::cout << turns << ' ';
}

void run(const std::vector<std::string>& args) {
  const std::string command = args.size() > 1 ? args[0] : "";
  if (command == "aspect" && args.size() == 11) {
    aspect(std::span(args).subspan(1));
    return;
  }
  const Photo photo = command.empty() ? Photo{} : readRaw(args[1]);
  const fds_image view = photo.view();
  const auto start = std::chrono::steady_clock::now();
  if (command == "find") {
    find(view);
  } else if (command == "crop" && args.size() == 11) {
    crop(view, std::span(args).subspan(2));
  } else if (command == "straighten" && args.size() == 11) {
    straighten(view, std::span(args).subspan(2));
  } else if (command == "clean" && args.size() == 5) {
    clean(view, std::span(args).subspan(2));
  } else if (command == "shrink" && (args.size() == 5 || args.size() == 6)) {
    shrink(view, std::span(args).subspan(2));
  } else if (command == "upright") {
    upright(view);
  } else {
    throw std::invalid_argument(
        "find PHOTO | crop PHOTO OUT X Y X Y X Y X Y | straighten PHOTO OUT X Y X Y X Y X Y | "
        "clean PAGE OUT STRENGTH colour|gray | shrink PHOTO OUT WIDTH HEIGHT [none|nearest] | upright PAGE | "
        "aspect WIDTH HEIGHT X Y X Y X Y X Y");
  }
  const std::chrono::duration<double, std::milli> elapsed = std::chrono::steady_clock::now() - start;
  std::cout << '\n';
  std::cerr << elapsed.count() << " ms\n";
}

}  // namespace

int main(int argc, char** argv) {
  try {
    const std::span arguments(argv, static_cast<std::size_t>(argc));
    run({arguments.begin() + 1, arguments.end()});
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
