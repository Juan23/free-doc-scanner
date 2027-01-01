#include <jni.h>

#include <array>
#include <bit>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <new>
#include <utility>

#include "fds/engine.h"

// The native half of NativeEngine.kt. Kotlin holds each object by its address and frees it once.
namespace {

constexpr std::size_t kChannels = 4;
constexpr jsize kCornerNumbers = 8;

struct ReleaseBitmap {
  void operator()(fds_bitmap* bitmap) const { fds_bitmap_release(bitmap); }
};
using Bitmap = std::unique_ptr<fds_bitmap, ReleaseBitmap>;

// A picture that Kotlin fills, or a result of the engine.
class Pixels {
 public:
  Pixels(std::int32_t width, std::int32_t height)
      : filled_(std::make_unique_for_overwrite<std::uint8_t[]>(byteCount(width, height))),
        view_{filled_.get(), width, height} {}
  explicit Pixels(Bitmap result) : result_(std::move(result)), view_(fds_bitmap_view(result_.get())) {}

  [[nodiscard]] const fds_image& view() const { return view_; }
  [[nodiscard]] std::size_t byteCount() const { return byteCount(view_.width, view_.height); }

 private:
  static std::size_t byteCount(std::int32_t width, std::int32_t height) {
    return static_cast<std::size_t>(width) * static_cast<std::size_t>(height) * kChannels;
  }

  std::unique_ptr<std::uint8_t[]> filled_;
  Bitmap result_;
  fds_image view_{};
};

template <typename Object>
jlong handleTo(Object* object) {
  return static_cast<jlong>(std::bit_cast<std::uintptr_t>(object));
}

template <typename Object>
Object* objectAt(jlong handle) {
  return std::bit_cast<Object*>(static_cast<std::uintptr_t>(handle));
}

const fds_image& viewAt(jlong pixels) { return objectAt<const Pixels>(pixels)->view(); }

void raise(JNIEnv* env, const char* exception, const char* message) {
  const jclass type = env->FindClass(exception);
  // FindClass raises its own exception when it fails.
  if (type != nullptr) env->ThrowNew(type, message);
}

void raise(JNIEnv* env, fds_status status) {
  switch (status) {
    case FDS_OK:
      return;
    case FDS_INVALID_ARGUMENT:
      return raise(env, "java/lang/IllegalArgumentException", "The engine refused the picture or its corners");
    case FDS_TOO_LARGE:
      return raise(env, "java/lang/IllegalArgumentException", "The picture is too large for the engine");
    case FDS_OUT_OF_MEMORY:
      return raise(env, "java/lang/OutOfMemoryError", "The engine ran out of memory");
    case FDS_INTERNAL_ERROR:
      return raise(env, "java/lang/IllegalStateException", "The engine failed");
  }
  raise(env, "java/lang/IllegalStateException", "The engine gave an unknown status");
}

// Turns a failure of `work` into a Java exception. Kotlin never sees the handle that comes with it.
template <typename Work>
jlong guarded(JNIEnv* env, const Work& work) noexcept {
  try {
    jlong handle = 0;
    raise(env, work(handle));
    return handle;
  } catch (const std::bad_alloc&) {
    raise(env, FDS_OUT_OF_MEMORY);
  } catch (...) {
    raise(env, FDS_INTERNAL_ERROR);
  }
  return 0;
}

template <typename Draw>
jlong drawn(JNIEnv* env, const Draw& draw) noexcept {
  return guarded(env, [&](jlong& handle) {
    fds_bitmap* result = nullptr;
    const fds_status status = draw(&result);
    Bitmap owned(result);
    if (status == FDS_OK) handle = handleTo(std::make_unique<Pixels>(std::move(owned)).release());
    return status;
  });
}

}  // namespace

extern "C" {

JNIEXPORT jlong JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_newPixels(JNIEnv* env, jobject, jint width,
                                                                                     jint height) {
  return guarded(env, [&](jlong& handle) {
    handle = handleTo(std::make_unique<Pixels>(width, height).release());
    return FDS_OK;
  });
}

JNIEXPORT void JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_freePixels(JNIEnv*, jobject, jlong pixels) {
  const std::unique_ptr<Pixels> owned(objectAt<Pixels>(pixels));
}

JNIEXPORT jint JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_width(JNIEnv*, jobject, jlong pixels) {
  return viewAt(pixels).width;
}

JNIEXPORT jint JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_height(JNIEnv*, jobject, jlong pixels) {
  return viewAt(pixels).height;
}

JNIEXPORT jobject JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_bytes(JNIEnv* env, jobject, jlong pixels) {
  const auto* const picture = objectAt<const Pixels>(pixels);
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-const-cast): JNI has no read-only buffer, and Kotlin only fills its own.
  return env->NewDirectByteBuffer(const_cast<std::uint8_t*>(picture->view().rgba),
                                  static_cast<jlong>(picture->byteCount()));
}

JNIEXPORT void JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_findPage(JNIEnv* env, jobject, jlong photo,
                                                                                   jdoubleArray corners) {
  fds_quad found{};
  const fds_status status = fds_find_page(&viewAt(photo), &found);
  if (status != FDS_OK) return raise(env, status);
  const auto numbers = std::bit_cast<std::array<jdouble, kCornerNumbers>>(found);
  env->SetDoubleArrayRegion(corners, 0, kCornerNumbers, numbers.data());
}

JNIEXPORT jlong JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_cropPage(JNIEnv* env, jobject, jlong photo,
                                                                                    jdoubleArray corners,
                                                                                    jintArray turns) {
  std::array<jdouble, kCornerNumbers> numbers{};
  env->GetDoubleArrayRegion(corners, 0, kCornerNumbers, numbers.data());
  if (env->ExceptionCheck() == JNI_TRUE) return 0;
  const auto quad = std::bit_cast<fds_quad>(numbers);
  jint applied = 0;
  const jlong page =
      drawn(env, [&](fds_bitmap** result) { return fds_crop_page(&viewAt(photo), &quad, result, &applied); });
  if (page != 0) env->SetIntArrayRegion(turns, 0, 1, &applied);
  return page;
}

JNIEXPORT jlong JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_turn(JNIEnv* env, jobject, jlong pixels,
                                                                                jint clockwiseQuarterTurns) {
  return drawn(env, [&](fds_bitmap** result) { return fds_turn(&viewAt(pixels), clockwiseQuarterTurns, result); });
}

JNIEXPORT jlong JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_shrink(JNIEnv* env, jobject, jlong pixels,
                                                                                  jint width, jint height) {
  return drawn(env, [&](fds_bitmap** result) { return fds_shrink(&viewAt(pixels), width, height, result); });
}

JNIEXPORT jlong JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_prepareClean(JNIEnv* env, jobject,
                                                                                        jlong page) {
  return guarded(env, [&](jlong& handle) {
    fds_clean* prepared = nullptr;
    const fds_status status = fds_clean_prepare(&viewAt(page), &prepared);
    handle = handleTo(prepared);
    return status;
  });
}

JNIEXPORT void JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_freeClean(JNIEnv*, jobject, jlong prepared) {
  fds_clean_release(objectAt<fds_clean>(prepared));
}

JNIEXPORT jlong JNICALL Java_com_juan23_freedocscanner_engine_NativeEngine_drawClean(JNIEnv* env, jobject,
                                                                                     jlong prepared, jlong source,
                                                                                     jdouble strength,
                                                                                     jboolean isGrayscale) {
  const fds_tone tone = isGrayscale == JNI_TRUE ? FDS_GRAYSCALE : FDS_COLOUR;
  return drawn(env, [&](fds_bitmap** result) {
    return fds_clean_draw(objectAt<const fds_clean>(prepared), &viewAt(source), strength, tone, result);
  });
}

}  // extern "C"
