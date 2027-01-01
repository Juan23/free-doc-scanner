#pragma once

#include <array>
#include <vector>

#include "clean.h"
#include "clean_analysis.h"

namespace fds::clean {

// One value for each channel of a pixel, in the order of the image.
using Lanes = std::array<float, kChannels>;

// What the drawing needs of a page, at the size of the analysed copy.
struct PageMaps {
  PaperColour reference;
  // Multiplies a channel level, 0 through 255, so that paper becomes 1. Opacity stays at 1 or more.
  std::vector<Lanes> gains;
  Mask artwork;
  Mask desk;
  Mask openPaper;
  // A higher white point gives faint tones more room below white.
  double highlightHeadroom = 0;
};

[[nodiscard]] PageMaps mapsOf(PageReading reading);

[[nodiscard]] Image drawClean(const PageMaps& maps, const ImageView& source, double strength, Tone tone);

}  // namespace fds::clean
