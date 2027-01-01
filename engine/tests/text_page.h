#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <span>
#include <string_view>

#include "image.h"
#include "upright.h"

namespace fds::test {

// Three rows above the lowercase letters, five for the letters and two below the baseline.
inline constexpr int kGlyphHeight = 10;
inline constexpr int kLetterAdvance = 6;
inline constexpr int kStopAdvance = 4;

struct Glyph {
  char letter = ' ';
  std::array<std::string_view, kGlyphHeight> rows;
};

// clang-format off
inline constexpr std::array kFont{
    Glyph{'a', {"", "", "", "#### ", "   ##", "#####", "## ##", "#####", "", ""}},
    Glyph{'b', {"##", "##", "##", "#### ", "## ##", "## ##", "## ##", "#### ", "", ""}},
    Glyph{'c', {"", "", "", "#####", "##", "##", "##", "#####", "", ""}},
    Glyph{'d', {"   ##", "   ##", "   ##", " ####", "## ##", "## ##", "## ##", " ####", "", ""}},
    Glyph{'e', {"", "", "", "#####", "## ##", "#####", "##", "#####", "", ""}},
    Glyph{'f', {" ####", " ##", " ##", "#####", " ##", " ##", " ##", " ##", "", ""}},
    Glyph{'g', {"", "", "", "#####", "## ##", "## ##", "## ##", "#####", "   ##", "#### "}},
    Glyph{'h', {"##", "##", "##", "#####", "## ##", "## ##", "## ##", "## ##", "", ""}},
    Glyph{'i', {"", " ##", "", " ##", " ##", " ##", " ##", " ##", "", ""}},
    Glyph{'l', {" ##", " ##", " ##", " ##", " ##", " ##", " ##", " ##", "", ""}},
    Glyph{'m', {"", "", "", "#####", "#####", "#####", "#####", "#####", "", ""}},
    Glyph{'n', {"", "", "", "#####", "## ##", "## ##", "## ##", "## ##", "", ""}},
    Glyph{'o', {"", "", "", "#####", "## ##", "## ##", "## ##", "#####", "", ""}},
    Glyph{'p', {"", "", "", "#####", "## ##", "## ##", "## ##", "#####", "##", "##"}},
    Glyph{'r', {"", "", "", "#####", "##", "##", "##", "##", "", ""}},
    Glyph{'s', {"", "", "", "#####", "##", "#####", "   ##", "#####", "", ""}},
    Glyph{'t', {"", " ##", " ##", "#####", " ##", " ##", " ##", " ####", "", ""}},
    Glyph{'u', {"", "", "", "## ##", "## ##", "## ##", "## ##", "#####", "", ""}},
    Glyph{'w', {"", "", "", "## ##", "## ##", "#####", "#####", "#####", "", ""}},
    Glyph{'v', {"", "", "", "## ##", "## ##", "## ##", "#####", " ### ", "", ""}},
    Glyph{'y', {"", "", "", "## ##", "## ##", "## ##", "## ##", "#####", "   ##", "#### "}},
    Glyph{'.', {"", "", "", "", "", "", " ##", " ##", "", ""}},
};
// clang-format on

inline constexpr std::array<std::string_view, 5> kLetter{
    "the young man had a dog. he came by on the train.",  "she told him about the apple pie. he had some too.",
    "our roof is old. it lets the rain in. please help.", "my sister cared after the garden. it is in bloom.",
    "some of the paper is yellow. it is in the hall.",
};

// Light paper to draw dark marks on.
class Page {
 public:
  explicit Page(Size size) : image_(size) { fill(0, 0, size, 235); }

  void fill(int left, int top, Size size, std::uint8_t grey) {
    for (int y = top; y < top + size.height; y++) {
      const auto row = image_.row(y);
      for (int x = left; x < left + size.width; x++) {
        for (std::size_t c = 0; c < kChannels; c++)
          row[static_cast<std::size_t>(x) * kChannels + c] = c < 3 ? grey : 255;
      }
    }
  }

  // `dot` is the side of one font pixel. The line drops one pixel in every `slope`, and not at all for 0.
  void write(std::string_view line, int left, int top, int dot, int slope = 0) {
    for (const char letter : line) {
      const int drop = slope == 0 ? 0 : left / slope;
      for (const Glyph& glyph : kFont) {
        if (glyph.letter == letter) draw(glyph, left, top + drop, dot);
      }
      left += (letter == '.' ? kStopAdvance : kLetterAdvance) * dot;
    }
  }

  // Repeats `text` for as many lines as asked.
  void writeLines(std::span<const std::string_view> text, int lines, int left, int top, int dot, int slope = 0) {
    for (int i = 0; i < lines; i++) {
      write(text[static_cast<std::size_t>(i) % text.size()], left, top + i * 14 * dot, dot, slope);
    }
  }

  void turn(int clockwiseQuarterTurns) { image_ = turned(view(), clockwiseQuarterTurns); }

  [[nodiscard]] ImageView view() const { return image_.view(); }

 private:
  void draw(const Glyph& glyph, int left, int top, int dot) {
    for (int row = 0; row < kGlyphHeight; row++) {
      const std::string_view dots = glyph.rows[static_cast<std::size_t>(row)];
      for (std::size_t column = 0; column < dots.size(); column++) {
        if (dots[column] == '#') fill(left + static_cast<int>(column) * dot, top + row * dot, {dot, dot}, 30);
      }
    }
  }

  Image image_;
};

}  // namespace fds::test
