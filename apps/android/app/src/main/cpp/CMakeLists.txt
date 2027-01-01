cmake_minimum_required(VERSION 3.22)
project(fds_android LANGUAGES CXX)

add_subdirectory(../../../../../../engine engine)

add_library(fds_jni SHARED engine_jni.cpp)
target_link_libraries(fds_jni PRIVATE fds_engine jnigraphics)
target_compile_options(fds_jni PRIVATE
  -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion -Wold-style-cast -Wswitch-enum -Werror
  -fstack-protector-strong)
