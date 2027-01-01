#include "upright.h"
namespace fds {
int uprightTurns(const ImageView& /*page*/) { return 0; }
Image turned(const ImageView& image, int /*clockwiseQuarterTurns*/) { return Image(image.size); }
}  // namespace fds
