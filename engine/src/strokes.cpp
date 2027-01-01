#include "strokes.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <optional>

namespace fds {
namespace {

// Lines are read in upright strips this wide, narrow enough that a skewed or curled line is nearly
// straight within one.
constexpr int kStrip = 60;
constexpr int kStripCentre = kStrip / 2;
constexpr int kMinInkedColumns = kStrip / 3;
// With fewer inked columns than this in one half of a strip, a slope is noise.
constexpr double kMinSlopeColumns = kStrip / 8.0;
// A row is part of a line's lowercase letters when it holds at least half the ink of the inkiest
// row this near.
constexpr int kNearby = 15;
constexpr float kMinRowInk = 3;
// Below this x-height (the height of lowercase letters) ascenders can't be told from noise.
constexpr double kMinXHeight = 4;
constexpr double kMaxXHeightInBands = 3;
// In a line of text, most columns start at the x-line and end at the baseline, within this share
// of the x-height. Not so for pictures, or for the ragged line ends of a text column seen sideways.
constexpr double kAligned = 0.2;
constexpr double kMinAlignedShare = 0.4;
constexpr double kStickOutInXHeights = 0.3;
constexpr double kMaxMarkInXHeights = 0.6;
// A full stop's centre lies this far down from the x-line (0) towards the baseline (1).
constexpr double kStopFrom = 0.65;
constexpr double kStopTo = 1.25;
// Gaps narrower than kMinSpace can look like ordinary letter spacing.
constexpr double kSpaceInXHeights = 0.45;
constexpr double kMinSpace = 3;
constexpr double kGapSearchInSpaces = 4;
// A typewriter full stop can have wide gaps on both sides, with the larger gap after it.
constexpr double kWider = 3;
// From this many times up to kWider, a mark with spaces on both sides tells nothing: a comma after a y
// has a 4 px gap before it and 11 after, in 36 px type on a 3024 px photo, as another script's mark can.
constexpr double kNeutral = 2;

// The first and last inked rows of one column or mark within a line.
struct InkSpan {
  int top = -1;
  int bottom = -1;

  [[nodiscard]] bool inked() const { return top >= 0; }
};
using Columns = std::array<InkSpan, kStrip>;

// Rows from `top` up to but not including `bottom`.
struct LineBand {
  int top = 0;
  int bottom = 0;
};

// A straight line fitted to one side of the lowercase letters.
struct EdgeFit {
  double middle = 0;  // row at the strip's centre
  double slope = 0;   // rows per column

  [[nodiscard]] double at(double x) const { return middle + slope * (x - kStripCentre); }
};

struct Line {
  Columns columns;
  EdgeFit xLine;
  EdgeFit baseline;
  double xHeight = 0;
};

struct Mark {
  int left = 0;
  int right = 0;
  InkSpan rows;

  [[nodiscard]] bool fits(double largest) const {
    return right - left + 1 <= largest && rows.bottom - rows.top + 1 <= largest;
  }
};

// One strip of the picture, `left` pixels from its left side.
struct Strip {
  const Ink& ink;
  int left = 0;
};

std::size_t at(int index) { return static_cast<std::size_t>(index); }

int roundedHalfUp(double value) { return static_cast<int>(std::floor(value + 0.5)); }

// The ink in each row of the strip, blended 1:2:1 with the rows above and below.
std::vector<float> inkPerRow(const Strip& strip) {
  const int height = strip.ink.size.height;
  std::vector<float> rows;
  rows.reserve(at(height));
  for (int y = 0; y < height; y++) {
    int sum = 0;
    for (const std::uint8_t dark : strip.ink.row(y).subspan(at(strip.left), kStrip)) sum += dark;
    rows.push_back(static_cast<float>(sum));
  }
  std::vector<float> smooth(at(height));
  for (int y = 1; y + 1 < height; y++) {
    smooth[at(y)] = (rows[at(y - 1)] + 2 * rows[at(y)] + rows[at(y + 1)]) / 4;
  }
  return smooth;
}

bool isLowercaseRow(const std::vector<float>& inkRows, int y) {
  const int first = std::max(0, y - kNearby);
  const int last = std::min(static_cast<int>(inkRows.size()) - 1, y + kNearby);
  const float most = std::ranges::max(std::span(inkRows).subspan(at(first), at(last - first + 1)));
  return most > kMinRowInk && most <= 2 * inkRows[at(y)];
}

std::vector<LineBand> lineBands(const std::vector<float>& inkRows) {
  std::vector<LineBand> bands;
  bool inBand = false;
  for (int y = 0; y < static_cast<int>(inkRows.size()); y++) {
    const bool lowercase = isLowercaseRow(inkRows, y);
    if (lowercase && !inBand) bands.push_back({y, y});
    if (lowercase) bands.back().bottom = y + 1;
    inBand = lowercase;
  }
  return bands;
}

// From the emptiest row above the line to the emptiest row below it, so that ascenders and descenders are inside.
InkSpan reachOf(const std::vector<LineBand>& bands, std::size_t index, const std::vector<float>& inkRows) {
  const LineBand& band = bands[index];
  InkSpan reach{index > 0 ? bands[index - 1].bottom : 0,
                index + 1 < bands.size() ? bands[index + 1].top - 1 : static_cast<int>(inkRows.size()) - 1};
  for (int y = reach.top; y < band.top; y++) {
    if (inkRows[at(y)] <= inkRows[at(reach.top)]) reach.top = y;
  }
  for (int y = reach.bottom; y >= band.bottom; y--) {
    if (inkRows[at(y)] <= inkRows[at(reach.bottom)]) reach.bottom = y;
  }
  return reach;
}

Columns columnsIn(const Strip& strip, const InkSpan& reach) {
  Columns columns;
  for (int y = reach.top; y <= reach.bottom; y++) {
    const auto row = strip.ink.row(y).subspan(at(strip.left), kStrip);
    for (std::size_t x = 0; x < columns.size(); x++) {
      if (row[x] == 0) continue;
      if (!columns[x].inked()) columns[x].top = y;
      columns[x].bottom = y;
    }
  }
  return columns;
}

double medianOfSorted(std::span<const int> sorted) {
  const std::size_t half = sorted.size() / 2;
  // Taking either middle value of an even count would lean every edge one way.
  return sorted.size() % 2 == 1 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2.0;
}

double median(std::span<const int> values) {
  std::vector<int> sorted(values.begin(), values.end());
  std::ranges::sort(sorted);
  return medianOfSorted(sorted);
}

// `rows[i]` is where the edge lies in column `xs[i]`. The slope joins the medians of the strip's two halves.
EdgeFit fitEdge(std::span<const int> xs, std::span<const int> rows) {
  const auto split = static_cast<std::size_t>(std::ranges::lower_bound(xs, kStripCentre) - xs.begin());
  const double middle = median(rows);
  if (static_cast<double>(std::min(split, xs.size() - split)) < kMinSlopeColumns) return {middle, 0};
  const double rise = median(rows.subspan(split)) - median(rows.first(split));
  const double run = medianOfSorted(xs.subspan(split)) - medianOfSorted(xs.first(split));
  return {middle, rise / run};
}

// Whether the letters start at the x-line and end at the baseline, as in text.
bool isAligned(const Line& line, std::size_t inkedColumns) {
  const double near = std::max(1.0, kAligned * line.xHeight);
  int onXLine = 0;
  int onBaseline = 0;
  for (int x = 0; x < kStrip; x++) {
    const InkSpan& column = line.columns[at(x)];
    if (!column.inked()) continue;
    onXLine += static_cast<int>(std::abs(column.top - line.xLine.at(x)) <= near);
    onBaseline += static_cast<int>(std::abs(column.bottom - line.baseline.at(x)) <= near);
  }
  return std::min(onXLine, onBaseline) >= kMinAlignedShare * static_cast<double>(inkedColumns);
}

std::optional<Line> fitLine(const Columns& columns, const LineBand& band) {
  std::vector<int> xs;
  std::vector<int> tops;
  std::vector<int> bottoms;
  for (int x = 0; x < kStrip; x++) {
    const InkSpan& column = columns[at(x)];
    if (!column.inked()) continue;
    xs.push_back(x);
    tops.push_back(column.top);
    bottoms.push_back(column.bottom);
  }
  if (xs.size() < kMinInkedColumns) return std::nullopt;
  Line line{columns, fitEdge(xs, tops), fitEdge(xs, bottoms)};
  line.xHeight = line.baseline.middle - line.xLine.middle;
  if (line.xHeight < kMinXHeight || line.xHeight > kMaxXHeightInBands * (band.bottom - band.top)) return std::nullopt;
  return isAligned(line, xs.size()) ? std::optional(line) : std::nullopt;
}

void countInkBalance(const Strip& strip, const Line& line, Strokes& counts) {
  for (int x = 0; x < kStrip; x++) {
    const double upper = line.xLine.at(x);
    const double lower = line.baseline.at(x);
    const double third = (lower - upper) / 3;
    const int last = std::min(strip.ink.size.height - 1, roundedHalfUp(lower));
    for (int y = std::max(0, roundedHalfUp(upper)); y <= last; y++) {
      if (!strip.ink.at(strip.left + x, y)) continue;
      counts.inkTop += static_cast<int>(y < upper + third);
      counts.inkBottom += static_cast<int>(y > lower - third);
    }
  }
}

// Neighbouring columns that stick out are one stroke.
void countLongStrokes(const Line& line, Strokes& counts) {
  const double reach = std::max(1.5, kStickOutInXHeights * line.xHeight);
  bool wasUp = false;
  bool wasDown = false;
  for (int x = 0; x < kStrip; x++) {
    const InkSpan& column = line.columns[at(x)];
    const bool isUp = column.inked() && column.top < line.xLine.at(x) - reach;
    const bool isDown = column.inked() && column.bottom > line.baseline.at(x) + reach;
    counts.up += static_cast<int>(isUp && !wasUp);
    counts.down += static_cast<int>(isDown && !wasDown);
    wasUp = isUp;
    wasDown = isDown;
  }
}

// Each run of inked columns that has a blank column on both sides within the strip.
std::vector<Mark> separateMarks(const Columns& columns) {
  std::vector<Mark> marks;
  for (int left = 1; left < kStrip; left++) {
    if (!columns[at(left)].inked() || columns[at(left - 1)].inked()) continue;
    Mark mark{left, left, columns[at(left)]};
    for (int x = left + 1; x < kStrip && columns[at(x)].inked(); x++) {
      mark.right = x;
      mark.rows = {std::min(mark.rows.top, columns[at(x)].top), std::max(mark.rows.bottom, columns[at(x)].bottom)};
    }
    if (mark.right < kStrip - 1) marks.push_back(mark);
  }
  return marks;
}

// The number of columns from `x` on, going `step` at a time, without ink in `rows`. It ends at `most`, which
// is also the answer at the side of the picture.
double blankColumns(const Ink& ink, int x, int step, const InkSpan& rows, double most) {
  int count = 0;
  for (; count < most; count++) {
    if (x < 0 || x >= ink.size.width) return most;
    for (int y = rows.top; y <= rows.bottom; y++) {
      if (ink.at(x, y)) return count;
    }
    x += step;
  }
  return count;
}

void addMark(Marks& marks, double after, double before, double space) {
  const bool spaceAfter = after >= space;
  const bool spaceBefore = before >= space;
  if (spaceAfter && (!spaceBefore || after >= kWider * before)) {
    marks.spaceAfter++;
  } else if (spaceBefore && (!spaceAfter || before >= kWider * after)) {
    marks.spaceBefore++;
  } else if (!spaceAfter) {
    marks.inWord++;
  } else if (std::max(after, before) < kNeutral * std::min(after, before)) {
    marks.alone++;
  }
}

void countMarks(const Strip& strip, const Line& line, Strokes& counts) {
  const double largest = std::max(2.0, kMaxMarkInXHeights * line.xHeight);
  const double space = std::max(kMinSpace, kSpaceInXHeights * line.xHeight);
  for (const Mark& mark : separateMarks(line.columns)) {
    if (!mark.fits(largest)) continue;
    const double centre = (mark.left + mark.right) / 2.0;
    const double xLine = line.xLine.at(centre);
    const double height = ((mark.rows.top + mark.rows.bottom) / 2.0 - xLine) / line.xHeight;
    const bool onBaseline = height >= kStopFrom && height <= kStopTo;
    const bool onXLine = height >= 1 - kStopTo && height <= 1 - kStopFrom;
    if (!onBaseline && !onXLine) continue;
    const InkSpan letters{std::max(0, roundedHalfUp(xLine)),
                          std::min(strip.ink.size.height - 1, roundedHalfUp(line.baseline.at(centre)))};
    const double most = kGapSearchInSpaces * space;
    const double right = blankColumns(strip.ink, strip.left + mark.right + 1, 1, letters, most);
    const double left = blankColumns(strip.ink, strip.left + mark.left - 1, -1, letters, most);
    if (onBaseline) {
      addMark(counts.baseline, right, left, space);
    } else {
      addMark(counts.xLine, left, right, space);
    }
  }
}

}  // namespace

Strokes countStrokes(const Ink& ink) {
  Strokes counts;
  for (int left = 0; left + kStrip <= ink.size.width; left += kStrip) {
    const Strip strip{ink, left};
    const std::vector<float> inkRows = inkPerRow(strip);
    const std::vector<LineBand> bands = lineBands(inkRows);
    for (std::size_t i = 0; i < bands.size(); i++) {
      const std::optional<Line> line = fitLine(columnsIn(strip, reachOf(bands, i, inkRows)), bands[i]);
      if (!line) continue;
      counts.lines++;
      countInkBalance(strip, *line, counts);
      countLongStrokes(*line, counts);
      countMarks(strip, *line, counts);
    }
  }
  return counts;
}

}  // namespace fds
