#pragma once

#include <functional>

namespace fds {

// Calls `work(first, last)` for bands of rows that together cover [0, rows), on several threads.
// `work` must not throw and must write only to its own rows.
void forEachBand(int rows, const std::function<void(int first, int last)>& work);

}  // namespace fds
