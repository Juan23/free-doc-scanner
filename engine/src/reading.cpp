#include "reading.h"

#include <algorithm>
#include <cmath>
#include <functional>
#include <span>

#include "strokes.h"

namespace fds {
namespace {

// Correct DocUNet turns lean 0.28-0.58, while a handful of sideways strokes can reach 1.0.
constexpr double kSureLean = 0.2;
// About a third of Latin letters stick up and some hang down, so it never leans past about 0.7.
// Further, the strokes are something else: vowel points under every letter, a script's long tails.
constexpr double kMaxLean = 0.7;
// On DocUNet, sideways readings that pass the other gates reach 3.7 standard deviations, while correct turns start
// at 5.2.
constexpr double kSureDeviations = 4.5;
// Lowercase text has an ascender or capital in nearly every word: at least this many per line in a strip.
// Text in capitals sticks out only at stray marks (commas, Q), which don't show reliably which way is up.
constexpr double kSurePerLine = 0.8;
// Punctuation confirms the stroke reading because upright Cyrillic can lean like upside-down Latin.
constexpr double kSureStops = 1.5;
// Inverted Hebrew yods and isolated marks in typewriter fonts can resemble stops. Right-to-left stops space the
// opposite way.
constexpr double kMaxScriptMarks = 2.0 / 3;
// A few such marks tell nothing: on a short page, two broken letters reach two thirds of its three full stops.
constexpr int kMinScriptMarks = 4;
// Inverted Hebrew puts its heavy top bars at the bottom, unlike typical upright Latin text.
constexpr double kMinBalance = 0.95;
// Without stroke agreement, stops alone need twice kSureStops (at least 9 net marks) to rule out chance.
constexpr double kSureStopsAlone = 3;
// Below this many stroke standard deviations, a middle reading is too noisy to hint a turn.
constexpr double kHintDeviations = 1.5;
// Baseline stops must lean with the strokes by at least this much to avoid searching quadrants on other scripts.
constexpr double kHintStops = 1;

// One sign of which way is up, and the checks that guard it.
struct Evidence {
  double deviations = 0;  // standard deviations from chance; negative when the text looks upside down
  double balance = 0;     // ink at the letters' top for each ink pixel at their bottom, with that way up
  bool otherScript = false;
};

// The signs in the lines of text that run one way.
struct LineEvidence {
  double lean = 0;     // from -1 when every stroke hangs down to 1 when every stroke sticks up
  double perLine = 0;  // strokes on the side with more of them
  double stops = 0;    // how surely the full stops agree with the strokes, in standard deviations
  Evidence strokes;
  Evidence stopsAlone;
};

// What the checks say about one kind of evidence.
enum class Verdict : std::uint8_t { kUnsure, kHeldByScript, kSure };

double deviationsFromChance(int forIt, int against) {
  return (forIt - against) / std::sqrt(std::max(1, forIt + against));
}

double balanceOf(const Strokes& strokes, bool upright) {
  const auto [top, bottom] =
      upright ? std::pair(strokes.inkTop, strokes.inkBottom) : std::pair(strokes.inkBottom, strokes.inkTop);
  return static_cast<double>(top) / std::max(1, bottom);
}

bool looksLikeOtherScript(int scriptMarks, const Marks& stops) {
  return scriptMarks >= kMinScriptMarks && scriptMarks >= kMaxScriptMarks * stops.spaceAfter;
}

LineEvidence evidenceOf(const Strokes& strokes) {
  const bool strokesUp = strokes.up >= strokes.down;
  const Marks& stops = strokesUp ? strokes.baseline : strokes.xLine;
  const Marks& hanging = strokesUp ? strokes.xLine : strokes.baseline;
  // A full stop comes tight against digits and initials (1.234), with no space after to count.
  const int agreeing = stops.spaceAfter + stops.inWord;

  const bool stopsUp = strokes.baseline.spaceAfter >= strokes.xLine.spaceAfter;
  const Marks& mostStops = stopsUp ? strokes.baseline : strokes.xLine;
  const Marks& fewestStops = stopsUp ? strokes.xLine : strokes.baseline;

  return {
      .lean = static_cast<double>(strokes.up - strokes.down) / std::max(1, strokes.up + strokes.down),
      .perLine = static_cast<double>(std::max(strokes.up, strokes.down)) / std::max(1, strokes.lines),
      .stops = deviationsFromChance(agreeing, hanging.spaceAfter),
      // A mark with letters close on both sides is a full stop (1.234, J. Smith), not another script's letter.
      .strokes = {deviationsFromChance(strokes.up, strokes.down), balanceOf(strokes, strokesUp),
                  looksLikeOtherScript(stops.alone + hanging.spaceBefore, stops)},
      // Without the strokes' support, such a mark may be another script's letter after all.
      .stopsAlone = {deviationsFromChance(strokes.baseline.spaceAfter, strokes.xLine.spaceAfter),
                     balanceOf(strokes, stopsUp),
                     looksLikeOtherScript(mostStops.inWord + mostStops.alone + fewestStops.spaceBefore, mostStops)},
  };
}

// Text lines run one way only, so read the other way the page must lean far less surely.
bool outweighs(const Evidence& evidence, const Evidence& otherWay) {
  return std::abs(otherWay.deviations) <= std::abs(evidence.deviations) / 2;
}

Verdict verdictOf(std::span<const bool> gates, bool otherScript) {
  if (!std::ranges::all_of(gates, std::identity{})) return Verdict::kUnsure;
  return otherScript ? Verdict::kHeldByScript : Verdict::kSure;
}

Verdict judgeStrokes(const LineEvidence& lines, const LineEvidence& otherWay) {
  const bool leans = std::abs(lines.lean) >= kSureLean;
  const bool leansLikeLatin = std::abs(lines.lean) <= kMaxLean;
  const bool beyondChance = std::abs(lines.strokes.deviations) >= kSureDeviations;
  const bool enoughStrokes = lines.perLine >= kSurePerLine;
  const bool balanced = lines.strokes.balance >= kMinBalance;
  const bool stopsAgree = lines.stops >= kSureStops;
  const bool oneWay = outweighs(lines.strokes, otherWay.strokes);
  return verdictOf(std::array{leans, leansLikeLatin, beyondChance, enoughStrokes, balanced, stopsAgree, oneWay},
                   lines.strokes.otherScript);
}

Verdict judgeStopsAlone(const LineEvidence& lines, const LineEvidence& otherWay) {
  const bool beyondChance = std::abs(lines.stopsAlone.deviations) >= kSureStopsAlone;
  const bool leansLikeLatin = std::abs(lines.lean) <= kMaxLean;
  const bool balanced = lines.stopsAlone.balance >= kMinBalance;
  const bool oneWay = outweighs(lines.stopsAlone, otherWay.stopsAlone);
  return verdictOf(std::array{beyondChance, leansLikeLatin, balanced, oneWay}, lines.stopsAlone.otherScript);
}

// `quarter` is the turn that makes the lines run across the page: 0 or 1.
int turnFor(const Evidence& evidence, int quarter) { return evidence.deviations > 0 ? quarter : quarter + 2; }

std::optional<int> hintOf(const LineEvidence& lines, int quarter) {
  const bool enoughStrokes = lines.perLine >= kSurePerLine;
  const bool leansLikeLatin = std::abs(lines.lean) <= kMaxLean;
  const bool beyondNoise = std::abs(lines.strokes.deviations) >= kHintDeviations;
  const bool stopsAgree = lines.stops >= kHintStops;
  const Verdict verdict =
      verdictOf(std::array{enoughStrokes, leansLikeLatin, beyondNoise, stopsAgree}, lines.strokes.otherScript);
  return verdict == Verdict::kSure ? std::optional(turnFor(lines.strokes, quarter)) : std::nullopt;
}

}  // namespace

Reading readInk(const Ink& ink) {
  const LineEvidence across = evidenceOf(countStrokes(ink));
  const LineEvidence along = evidenceOf(countStrokes(turnedClockwise(ink)));

  struct Candidate {
    Verdict verdict;
    int turns;
  };
  // The first sure one decides.
  const std::array candidates{
      Candidate{judgeStrokes(across, along), turnFor(across.strokes, 0)},
      Candidate{judgeStrokes(along, across), turnFor(along.strokes, 1)},
      Candidate{judgeStopsAlone(across, along), turnFor(across.stopsAlone, 0)},
      Candidate{judgeStopsAlone(along, across), turnFor(along.stopsAlone, 1)},
  };
  const auto sure = std::ranges::find(candidates, Verdict::kSure, &Candidate::verdict);
  return {
      .turns = sure != candidates.end() ? std::optional(sure->turns) : std::nullopt,
      .heldByScriptOnly =
          std::ranges::find(candidates, Verdict::kHeldByScript, &Candidate::verdict) != candidates.end(),
      .hints = {hintOf(across, 0), hintOf(along, 1)},
  };
}

}  // namespace fds
