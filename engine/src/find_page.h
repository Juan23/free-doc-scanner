#pragma once

#include "image.h"

namespace fds {

// Returns the whole photo's corners when no page stands out.
[[nodiscard]] Quad findPage(const ImageView& photo);

}  // namespace fds
