cmake_minimum_required(VERSION 3.22)
project(fds_jni LANGUAGES CXX)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

add_subdirectory(../../../../../../engine fds_engine)

add_library(fds_jni SHARED jni.cpp)
set_target_properties(fds_jni PROPERTIES CXX_EXTENSIONS OFF CXX_VISIBILITY_PRESET hidden)
target_link_libraries(fds_jni PRIVATE fds_engine)
target_compile_options(fds_jni PRIVATE
  -Wall -Wextra -Wpedantic -Wshadow-all -Wconversion -Wsign-conversion -Wold-style-cast -Wswitch-enum -Werror
  -fstack-protector-strong
  # Release builds define NDEBUG, which removes every assert.
  -UNDEBUG)
if(ANDROID)
  # NDK r27 aligns to 4 KB, and phones with 16 KB pages refuse such a library.
  target_link_options(fds_jni PRIVATE -Wl,-z,max-page-size=16384 -Wl,-z,common-page-size=16384)
else()
  # The unit tests load the library in the computer's own JDK.
  find_path(JNI_FOLDER jni.h HINTS $ENV{JAVA_HOME}/include REQUIRED)
  find_path(JNI_SYSTEM_FOLDER jni_md.h HINTS ${JNI_FOLDER}/linux ${JNI_FOLDER}/darwin REQUIRED)
  target_include_directories(fds_jni SYSTEM PRIVATE ${JNI_FOLDER} ${JNI_SYSTEM_FOLDER})
endif()
