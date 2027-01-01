#include "straighten.h"
namespace fds {
double pageAspect(const Quad& /*corners*/, Size /*photo*/) { return 1; }
Result<Image> straighten(const ImageView& /*photo*/, const Quad& /*corners*/) { return Error::kInvalidCorners; }
Image trimEdges(Image page) { return page; }
}  // namespace fds
