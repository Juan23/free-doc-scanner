#pragma once

#include <array>
#include <optional>

#include "ink.h"

namespace fds {

// What one look at a page says about its text. A turn is a number of clockwise quarter turns.
struct Reading {
  std::optional<int> turns;  // the turn that stands the text upright, when sure
  // Nothing but marks of another script kept some check from being sure.
  bool heldByScriptOnly = false;
  // Weaker signs of a turn, from lines that run across the page and from lines that run along it.
  std::array<std::optional<int>, 2> hints;
};

[[nodiscard]] Reading readInk(const Ink& ink);

}  // namespace fds
