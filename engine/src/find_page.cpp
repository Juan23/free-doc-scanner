#include "find_page.h"
namespace fds {
Quad findPage(const ImageView& photo) { return wholePhoto(photo.size); }
}  // namespace fds
