#pragma once

#include "clean_grid.h"
#include "clean_paper_colour.h"

namespace fds::clean {

// The longest side of the copy that is analysed.
inline constexpr int kLongestSide = 360;

struct PageReading {
  PaperColour reference;
  // The paper's colour at each place, estimated under the print.
  Photo paper;
  // Pictures and printed grey, with a margin. Empty on a coloured page.
  Mask artwork;
  // Desk around the page. Empty on a coloured page.
  Mask desk;
  // Paper that joins the page's own paper, also inside the artwork's margin. Empty on a coloured page.
  Mask openPaper;
  bool hasBroadShadow = false;
};

[[nodiscard]] PageReading readPage(const ImageView& page);

}  // namespace fds::clean
