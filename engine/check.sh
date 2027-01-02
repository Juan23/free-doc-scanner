#!/usr/bin/env bash
# Every check that CODING_RULES.md promises. Runs on macOS and Linux.
# Usage: ./check.sh [lint|test|memory|threads|coverage|fuzz]...   With no name, all of them run side by side.
#        ./check.sh photos <datasets folder>   Checks the limits for real photos (docs/datasets.md).
set -euo pipefail
readonly CALLER_FOLDER=$PWD
cd "$(dirname "$0")"

readonly MIN_BRANCH_COVERAGE=90
readonly FUZZ_INPUTS=5000
readonly BANNED_CALLS='\b(hypot|pow|exp|exp2|expm1|log|log2|log10|log1p|a?(sin|cos|tan)h?|atan2|cbrt|lerp|erfc?|[tl]gamma|fma|s?rand|s?random|[dlm]rand48|arc4random[a-z_]*|time|clock|clock_gettime|gettimeofday)[fl]? *\('
readonly BANNED_TYPES='\b(random_device|default_random_engine|[a-z_]*_distribution|minstd_rand0?|mt19937(_64)?|ranlux[a-z0-9_]*|knuth_b|unordered_(multi)?(map|set)|(system|steady|high_resolution)_clock)\b'

readonly SKIPPED=77

llvm_bin() {
  if [[ -x /opt/homebrew/opt/llvm/bin/clang++ ]]; then echo /opt/homebrew/opt/llvm/bin/; fi
}
LLVM="$(llvm_bin)"
readonly LLVM

# Xcode keeps its LLVM tools out of PATH.
llvm_tool() {
  local name=$1
  shift
  if [[ -z $LLVM && $(uname) == Darwin ]]; then xcrun "$name" "$@"; else "$LLVM$name" "$@"; fi
}

build() {
  local name=$1
  shift
  cmake -G Ninja -B "build/$name" -DCMAKE_CXX_COMPILER="${LLVM}clang++" "$@" >"build/$name.log"
  ninja -C "build/$name" >>"build/$name.log" || { cat "build/$name.log"; return 1; }
}

tools() {
  if ! cmp -s requirements-check.txt build/tools/installed.txt; then
    python3 -m venv build/tools
    build/tools/bin/pip install --quiet --requirement requirements-check.txt
    cp requirements-check.txt build/tools/installed.txt
  fi
}

check_lint() {
  local sources=(src/*.cpp tools/*.cpp)
  build/tools/bin/clang-format --dry-run --Werror src/* tools/* tests/*.cpp tests/*.h include/fds/*
  if grep -nE "$BANNED_CALLS|$BANNED_TYPES" src/*; then
    echo "These calls can give different results on different phones."
    return 1
  fi
  if grep -nE '\b(static|thread_local)\b' src/*; then
    echo "A static can hold changeable state: use an unnamed namespace, or constexpr outside the function."
    return 1
  fi
  if grep -nE 'NOLINT' -r src tools include | grep -vE 'NOLINT(NEXTLINE|BEGIN|END)?\([a-z0-9.,-]+\)(: .+)?' ; then
    echo "A NOLINT names its check and gives a reason."
    return 1
  fi
  if grep -nE 'NOLINT(NEXTLINE|BEGIN)?\([a-z0-9.,-]+\)$' -r src tools include; then
    echo "A NOLINT names its check and gives a reason."
    return 1
  fi
  build lint
  local extra=()
  if [[ $(uname) == Darwin ]]; then
    # Lambdas given to std::ranges trigger cert-err58-cpp inside Apple's own headers. Linux checks our code for it.
    extra=(--extra-arg="-isysroot$(xcrun --show-sdk-path)" --checks=-cert-err58-cpp)
  fi
  printf '%s\n' "${sources[@]}" |
    xargs -P 4 -n 1 build/tools/bin/clang-tidy --quiet -p build/lint ${extra[@]+"${extra[@]}"}
}

check_test() {
  build release
  build/release/fds_tests
  build/tools/bin/python -B photos/photos_test.py build/release/fds_cli
}

check_photos() {
  local datasets
  datasets="$(cd "$CALLER_FOLDER" && cd "${1:?Give the datasets folder.}" && pwd)"
  tools
  build release
  build/tools/bin/python -B photos/photos.py build/release/fds_cli "$datasets"
}

check_memory() {
  build memory -DFDS_SANITIZE=address,undefined -DCMAKE_BUILD_TYPE=RelWithDebInfo
  build/memory/fds_tests
}

check_threads() {
  build threads -DFDS_SANITIZE=thread -DCMAKE_BUILD_TYPE=RelWithDebInfo
  build/threads/fds_tests
}

check_coverage() {
  build coverage -DFDS_COVERAGE=ON -DCMAKE_BUILD_TYPE=Release
  LLVM_PROFILE_FILE=build/coverage/tests.profraw build/coverage/fds_tests >/dev/null
  llvm_tool llvm-profdata merge -o build/coverage/tests.profdata build/coverage/tests.profraw
  # Xcode's llvm-cov also counts the tests when it only gets the folder.
  llvm_tool llvm-cov report build/coverage/fds_tests -instr-profile build/coverage/tests.profdata \
    -ignore-filename-regex='engine/tests/' src |
    tee build/coverage/report.txt
  awk -v least="$MIN_BRANCH_COVERAGE" '$1 == "TOTAL" { found = 1; if ($NF + 0 < least) exit 1 } END { if (!found) exit 1 }' \
    build/coverage/report.txt || { echo "The tests reach less than $MIN_BRANCH_COVERAGE% of the branches."; return 1; }
}

check_fuzz() {
  if "${LLVM}clang++" --version | grep -q '^Apple'; then
    echo "Apple's Clang has no fuzzer. Run it on Linux, or install Homebrew's llvm."
    return "$SKIPPED"
  fi
  build fuzz -DFDS_FUZZ=ON -DFDS_SANITIZE=address,undefined -DFDS_DEVELOP=OFF -DCMAKE_BUILD_TYPE=RelWithDebInfo
  mkdir -p build/fuzz/crashes
  build/fuzz/fds_fuzz -seed=1 -runs="$FUZZ_INPUTS" -max_len=4096 -timeout=10 -artifact_prefix=build/fuzz/crashes/ \
    2>build/fuzz/run.log || { tail -40 build/fuzz/run.log; return 1; }
  tail -1 build/fuzz/run.log
}

main() {
  mkdir -p build
  if [[ ${1:-} == photos ]]; then
    shift
    check_photos "$@"
    return
  fi
  local names=("$@")
  if [[ $# -eq 0 ]]; then names=(lint test memory threads coverage fuzz); fi
  # Lint and test share these, so they are installed before the checks run side by side.
  if [[ " ${names[*]} " == *" lint "* || " ${names[*]} " == *" test "* ]]; then tools; fi
  local jobs=()
  for name in "${names[@]}"; do
    "check_$name" >"build/check-$name.txt" 2>&1 &
    jobs+=($!)
  done
  local failed=0
  for i in "${!names[@]}"; do
    local result=0
    wait "${jobs[$i]}" || result=$?
    if [[ $result -eq 0 ]]; then
      echo "pass  ${names[$i]}"
    elif [[ $result -eq $SKIPPED ]]; then
      echo "SKIP  ${names[$i]}: $(cat "build/check-${names[$i]}.txt")"
    else
      failed=1
      echo "FAIL  ${names[$i]}"
      cat "build/check-${names[$i]}.txt"
    fi
  done
  return "$failed"
}

main "$@"
