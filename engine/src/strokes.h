#pragma once

#include "ink.h"

namespace fds {

// Small marks between letters, by the blank gaps beside them. At the x-line the page is read
// upside down, so "after" lies to the left.
struct Marks {
  int spaceAfter = 0;   // a space after, and none before or a much narrower one
  int spaceBefore = 0;  // a space before, and none after or a much narrower one
  int inWord = 0;       // no space on either side
  int alone = 0;        // two spaces of about the same width
};

// What the lines of text in an ink picture hold, when the lines run across it.
struct Strokes {
  int up = 0;         // strokes that stick out above the lowercase letters
  int down = 0;       // strokes that hang below the baseline
  int inkTop = 0;     // ink in the top third of the lowercase letters
  int inkBottom = 0;  // ink in their bottom third
  int lines = 0;      // lines of text, counted again in each strip of the picture
  Marks baseline;     // marks where a full stop sits when the text is upright
  Marks xLine;        // marks where a full stop sits when the text is upside down
};

[[nodiscard]] Strokes countStrokes(const Ink& ink);

}  // namespace fds
