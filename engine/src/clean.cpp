#include "clean.h"

#include "clean_analysis.h"
#include "clean_draw.h"

namespace fds {

CleanFilter::CleanFilter(const ImageView& page)
    : maps_(std::make_shared<const clean::PageMaps>(clean::mapsOf(clean::readPage(page)))) {}

Image CleanFilter::draw(const ImageView& source, double strength, Tone tone) const {
  return clean::drawClean(*maps_, source, strength, tone);
}

}  // namespace fds
