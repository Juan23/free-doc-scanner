#pragma once

#include <cstdint>
#include <utility>
#include <variant>

namespace fds {

enum class Error : std::uint8_t {
  kInvalidCorners,  // the corners enclose no page, for example because three of them lie in a line
};

// A value or the reason there is none. std::expected needs C++23, which Clang 18 lacks with libstdc++.
template <typename T>
class [[nodiscard]] Result {
 public:
  Result(T value) : content_(std::in_place_index<0>, std::move(value)) {}
  Result(Error error) : content_(std::in_place_index<1>, error) {}

  [[nodiscard]] const T* value() const { return std::get_if<0>(&content_); }
  [[nodiscard]] T* value() { return std::get_if<0>(&content_); }
  [[nodiscard]] const Error* error() const { return std::get_if<1>(&content_); }

 private:
  std::variant<T, Error> content_;
};

}  // namespace fds
