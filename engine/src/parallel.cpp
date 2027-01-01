#include "parallel.h"

#include <algorithm>
#include <system_error>
#include <thread>
#include <vector>

namespace fds {
namespace {

constexpr int kMaxThreads = FDS_MAX_THREADS;
// A smaller band costs more to start than it saves.
constexpr int kMinRowsPerBand = 256;

class JoinedThreads {
 public:
  JoinedThreads() = default;
  JoinedThreads(const JoinedThreads&) = delete;
  JoinedThreads& operator=(const JoinedThreads&) = delete;
  JoinedThreads(JoinedThreads&&) = delete;
  JoinedThreads& operator=(JoinedThreads&&) = delete;
  ~JoinedThreads() {
    for (std::thread& thread : threads_) thread.join();
  }

  // Returns false when the system has no thread to give.
  [[nodiscard]] bool start(const std::function<void(int, int)>& work, int first, int last) {
    try {
      threads_.emplace_back(work, first, last);
      return true;
    } catch (const std::system_error&) {
      return false;
    }
  }

 private:
  std::vector<std::thread> threads_;
};

}  // namespace

void forEachBand(int rows, const std::function<void(int first, int last)>& work) {
  const int cores = static_cast<int>(std::thread::hardware_concurrency());
  const int bands = std::clamp(std::min(cores, rows / kMinRowsPerBand), 1, kMaxThreads);
  const auto start = [&](int band) { return static_cast<int>(static_cast<long long>(rows) * band / bands); };
  JoinedThreads threads;
  for (int band = 1; band < bands; band++) {
    if (!threads.start(work, start(band), start(band + 1))) work(start(band), start(band + 1));
  }
  work(0, start(1));
}

}  // namespace fds
