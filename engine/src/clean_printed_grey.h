#pragma once

#include "clean_grid.h"

namespace fds::clean {

struct GreySearch {
  const Photo& small;
  // The local paper estimate.
  const Photo& paper;
  const Mask& shadedPaper;
  // Of the closing that made `paper`.
  int radius = 1;
  // The sum of the paper's three channels.
  double brightness = 0;
};

// Grey panels and bands that were printed, as opposed to shadows.
[[nodiscard]] Mask findPrintedGrey(const GreySearch& search);

}  // namespace fds::clean
