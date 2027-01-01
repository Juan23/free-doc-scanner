#include "clean.h"
namespace fds {
CleanFilter::CleanFilter(const ImageView& /*page*/) {}
Image CleanFilter::draw(const ImageView& source, double /*strength*/, Tone /*tone*/) const {
  return Image(source.size);
}
}  // namespace fds
