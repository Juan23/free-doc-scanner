cmake_minimum_required(VERSION 3.22)
project(fds_engine LANGUAGES CXX)
# Dates unpacked files today. CMake 3.24 warns when this is not set, and 3.22 does not know it.
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()

option(FDS_DEVELOP "Build the tests and the command-line tool" ${PROJECT_IS_TOP_LEVEL})
set(FDS_SANITIZE "" CACHE STRING "Sanitizers that stop a run on the first error, such as address,undefined or thread")
option(FDS_COVERAGE "Measure which branches the tests reach" OFF)
option(FDS_FUZZ "Build the fuzz test (needs Clang with libFuzzer)" OFF)

set(CMAKE_EXPORT_COMPILE_COMMANDS ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

find_package(Threads REQUIRED)

add_library(fds_engine STATIC
  src/clean.cpp
  src/clean_analysis.cpp
  src/clean_desk.cpp
  src/clean_draw.cpp
  src/clean_morphology.cpp
  src/clean_paper_colour.cpp
  src/clean_printed_grey.cpp
  src/clean_regions.cpp
  src/engine.cpp
  src/find_page.cpp
  src/ink.cpp
  src/page_edges.cpp
  src/page_outline.cpp
  src/page_regions.cpp
  src/parallel.cpp
  src/reading.cpp
  src/resample.cpp
  src/shaded_corner.cpp
  src/small_photo.cpp
  src/straighten.cpp
  src/strokes.cpp
  src/upright.cpp)
target_include_directories(fds_engine PUBLIC include PRIVATE src)
target_compile_features(fds_engine PUBLIC cxx_std_20)
set_target_properties(fds_engine PROPERTIES CXX_EXTENSIONS OFF CXX_VISIBILITY_PRESET hidden POSITION_INDEPENDENT_CODE ON)
target_link_libraries(fds_engine PUBLIC Threads::Threads)
set(FDS_WARNINGS -Wall -Wextra -Wpedantic -Wshadow-all -Wconversion -Wsign-conversion -Wold-style-cast
  -Wswitch-enum -Werror)
target_compile_options(fds_engine PRIVATE ${FDS_WARNINGS}
  # Fused multiply-add rounds differently, and the same photo must give the same page on every phone.
  -ffp-contract=off
  -fstack-protector-strong
  # Release builds define NDEBUG, which removes every assert.
  -UNDEBUG)
# Threads that share the branch counters slow the tests 20 times, and their number differs between machines.
target_compile_definitions(fds_engine PRIVATE FDS_MAX_THREADS=$<IF:$<BOOL:${FDS_COVERAGE}>,1,8>)
# Bounds checks stay on in release builds: a damaged photo must stop the app, not overwrite memory.
target_compile_definitions(fds_engine PUBLIC
  _LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_FAST _GLIBCXX_ASSERTIONS)

if(FDS_SANITIZE)
  target_compile_options(fds_engine PUBLIC -fsanitize=${FDS_SANITIZE} -fno-sanitize-recover=all -fno-omit-frame-pointer)
  target_link_options(fds_engine PUBLIC -fsanitize=${FDS_SANITIZE})
endif()

if(FDS_COVERAGE)
  target_compile_options(fds_engine PUBLIC -fprofile-instr-generate -fcoverage-mapping)
  target_link_options(fds_engine PUBLIC -fprofile-instr-generate)
endif()

if(FDS_DEVELOP)
  add_executable(fds_cli tools/cli.cpp)
  target_include_directories(fds_cli PRIVATE src)
  target_link_libraries(fds_cli PRIVATE fds_engine)
  target_compile_options(fds_cli PRIVATE ${FDS_WARNINGS})

  include(FetchContent)
  FetchContent_Declare(doctest
    URL https://github.com/doctest/doctest/archive/refs/tags/v2.4.12.tar.gz
    URL_HASH SHA256=73381c7aa4dee704bd935609668cf41880ea7f19fa0504a200e13b74999c2d70
    SOURCE_SUBDIR none)
  FetchContent_MakeAvailable(doctest)

  enable_testing()
  file(GLOB test_sources CONFIGURE_DEPENDS tests/*_test.cpp)
  add_executable(fds_tests tests/main.cpp ${test_sources})
  target_include_directories(fds_tests PRIVATE src)
  target_include_directories(fds_tests SYSTEM PRIVATE ${doctest_SOURCE_DIR}/doctest)
  target_link_libraries(fds_tests PRIVATE fds_engine)
  target_compile_options(fds_tests PRIVATE ${FDS_WARNINGS})
  add_test(NAME engine COMMAND fds_tests)
endif()

if(FDS_FUZZ)
  target_compile_options(fds_engine PUBLIC -fsanitize=fuzzer-no-link)
  add_executable(fds_fuzz tests/fuzz.cpp)
  target_link_libraries(fds_fuzz PRIVATE fds_engine)
  target_compile_options(fds_fuzz PRIVATE ${FDS_WARNINGS})
  target_link_options(fds_fuzz PRIVATE -fsanitize=fuzzer)
endif()
