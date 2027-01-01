# Engine coding rules

These rules cover the C++ in `engine/` only. They take the useful parts of NASA's "Power of 10" and adapt them to a phone app. `./check.sh` enforces every rule it can. One failure fails the script, and no pull request that touches the engine merges until it passes.

`check.sh` gives the same answer on every machine: it pins the versions of clang-tidy and clang-format, and the fuzz run has a fixed seed and a fixed number of inputs. On a Mac, `check.sh` turns off one clang-tidy check that fails on Apple's own headers, and Linux covers it.

The fuzz check needs LLVM's own Clang, because Apple's has no fuzzer. On a Mac without Homebrew's llvm, `check.sh` prints SKIP for it, and it must pass on a Linux machine for the same commit. Each crash that the fuzz run finds becomes a normal test, which every machine runs.

## Checked by a tool

clang-tidy reads `src`, `include` and `tools`. The tests get the compiler's warnings, the format and the sanitizers, because test pages need shortcuts that the rules ban.

| Rule | Enforced by |
| --- | --- |
| No `goto`, no recursion | clang-tidy `avoid-goto`, `misc-no-recursion` |
| A function has at most 60 lines | clang-tidy `readability-function-size` |
| No endless loops | clang-tidy `bugprone-infinite-loop`; the fuzz run stops on a hang |
| Few macros | clang-tidy `macro-usage` |
| No `new`, `delete` or `malloc`; `std::vector` and `std::unique_ptr` own memory | clang-tidy `owning-memory`, `no-malloc`, `modernize-make-unique` |
| No pointer arithmetic; `std::span` carries the length | clang-tidy `pro-bounds-pointer-arithmetic` |
| Every variable starts with a value and is `const` unless it changes | clang-tidy `init-variables`, `pro-type-member-init`, `misc-const-correctness` |
| No C-style casts; `reinterpret_cast` only with a written reason | clang-tidy `pro-type-*-cast`, `-Wold-style-cast` |
| No changeable global state | clang-tidy `avoid-non-const-global-variables`; `check.sh` bans `static` and `thread_local` in `src` |
| No value loses size or sign without a cast | `-Wconversion`, `-Wsign-conversion`, clang-tidy `narrowing-conversions` |
| A `switch` on an enum names every case | `-Wswitch-enum` |
| No name hides another | `-Wshadow-all` |
| Every warning is an error, also in `tools` and `tests` | `-Wall -Wextra -Wpedantic -Werror` |
| No result is ignored | clang-tidy `bugprone-unused-return-value` for every function of the engine; `warn_unused_result` on the C interface, with `-Werror` |
| The whole `bugprone`, `cert`, `clang-analyzer`, `concurrency` and `performance` groups pass | clang-tidy; `.clang-tidy` gives the reason for each check that is off |
| A suppressed check names itself and gives a reason | `check.sh` searches for a `NOLINT` without both |
| One format | clang-format |
| The same pixels and settings give the same result on every phone | `-ffp-contract=off`; `check.sh` bans the calls below |
| No memory error or undefined behaviour | the tests and the fuzz run under AddressSanitizer and UndefinedBehaviorSanitizer |
| No data race | the tests under ThreadSanitizer |
| The tests reach at least 90% of our branches | llvm-cov |
| Damaged input never crashes | the fuzz run, 5,000 inputs; each crash found becomes a permanent test |
| Bounds checks, asserts and stack protection stay on in release builds | `_LIBCPP_HARDENING_MODE_FAST`, `-UNDEBUG`, `-fstack-protector-strong` |

### Same result on every phone

Addition, subtraction, multiplication, division and `std::sqrt` round the same way on every processor. Most other maths functions may differ in their last bit, and one bit can move a threshold. The engine therefore does not call `hypot`, `pow`, `exp`, `log`, the trigonometric functions, `cbrt` or `lerp`, and has no random numbers, clocks or unordered containers. `check.sh` searches for them.

The rule starts at the pixels. Android and iOS each decode a JPEG with their own decoder, and two decoders can differ by a grey level. Tests that compare phones therefore start from the same pixels.

## Checked in review

- A loop has a limit that the reader can see: a size, a list or a fixed count.
- A size calculation goes through `pixelCount`, after the C interface has checked the size against `kMaxSide` and `kMaxPixels`. Within those limits no calculation can overflow.
- `assert` guards a value that would cause damage if it were wrong. Input from the app gets a status instead.
- No C++ exception reaches Kotlin or Swift. Every function of `engine.h` that can fail runs inside `guarded`.
- The header says who owns each pointer and which calls may run at the same time.
- A bug fix starts with a test that fails.
- The engine has no library dependency. A new one needs the owner's yes.
