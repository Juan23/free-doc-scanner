#pragma once

#include "clean_grid.h"

namespace fds::clean {

struct PaperColour {
  // Shares of the brightness.
  double red = 0;
  double blue = 0;
  // The sum of the three channels.
  double brightness = 0;
  // The channel level that becomes white on a coloured page.
  int peak = 0;
  // The paper has a colour of its own.
  bool tinted = false;
  // The colour is strong, and the cleaned page keeps it.
  bool coloured = false;

  // How far the pixel's colour is from the paper's, as a multiple of its brightness.
  [[nodiscard]] double chromaGap(const Rgb& pixel) const;
};

[[nodiscard]] PaperColour readPaperColour(const Photo& small);

}  // namespace fds::clean
