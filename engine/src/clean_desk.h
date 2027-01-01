#pragma once

#include "clean_grid.h"
#include "clean_paper_colour.h"

namespace fds::clean {

// The desk or table that shows around the page, joined to the edges of the frame.
[[nodiscard]] Mask findDesk(const Photo& small, const PaperColour& reference);

}  // namespace fds::clean
