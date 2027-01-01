#pragma once

// Shares of the paper's brightness and colour that the analysis and the drawing agree on.
namespace fds::clean {

inline constexpr double kPaperBrightnessStart = 0.5;
inline constexpr double kPaperBrightnessEnd = 0.7;
inline constexpr double kPaperChromaStart = 0.06;
inline constexpr double kPaperChromaEnd = 0.12;

inline constexpr double kInkLevel = 0.43;
inline constexpr double kPaperLevel = 0.8;
// Grey stays a clear step under paper, so a gently shaded page has no hard outline.
inline constexpr double kGreyTop = 0.7;

}  // namespace fds::clean
