#!/usr/bin/env bash
# Builds the engine's JNI library for this computer, so that the unit tests can load it.
# Usage: ./build_host_engine.sh <folder outside the repository>   Needs Clang, CMake, Ninja and JAVA_HOME.
set -euo pipefail
: "${1:?Give a folder for the build}"

cmake -G Ninja -S "$(dirname "$0")/app/src/main/cpp" -B "$1" -DCMAKE_CXX_COMPILER=clang++ -DCMAKE_BUILD_TYPE=Release
ninja -C "$1" fds_jni
echo "Run the unit tests with FDS_HOST_ENGINE=$(cd "$1" && pwd)"
