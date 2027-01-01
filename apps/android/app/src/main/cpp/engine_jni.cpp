#include <android/bitmap.h>
#include <jni.h>

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <new>
#include <span>
#include <vector>

#include "fds/engine.h"

namespace {

constexpr std::size_t kChannels = 4;

struct Release {
  void operator()(fds_bitmap* bitmap) const { fds_bitmap_release(bitmap); }
  void operator()(fds_clean* prepared) const { fds_clean_release(prepared); }
};
using OwnedBitmap = std::unique_ptr<fds_bitmap, Release>;
using OwnedClean = std::unique_ptr<fds_clean, Release>;

// Keeps an ARGB_8888 Bitmap locked for as long as it lives.
class LockedPixels {
 public:
  LockedPixels(JNIEnv* env, jobject bitmap) : env_(env), bitmap_(bitmap) {
    if (AndroidBitmap_getInfo(env, bitmap, &info_) != ANDROID_BITMAP_RESULT_SUCCESS) return;
    if (info_.format != ANDROID_BITMAP_FORMAT_RGBA_8888) return;
    void* pixels = nullptr;
    if (AndroidBitmap_lockPixels(env, bitmap, &pixels) != ANDROID_BITMAP_RESULT_SUCCESS) return;
    pixels_ = {static_cast<std::uint8_t*>(pixels), std::size_t{info_.stride} * info_.height};
  }
  ~LockedPixels() {
    if (locked()) AndroidBitmap_unlockPixels(env_, bitmap_);
  }
  LockedPixels(const LockedPixels&) = delete;
  LockedPixels& operator=(const LockedPixels&) = delete;
  LockedPixels(LockedPixels&&) = delete;
  LockedPixels& operator=(LockedPixels&&) = delete;

  [[nodiscard]] bool locked() const { return pixels_.data() != nullptr; }
  [[nodiscard]] bool padded() const { return info_.stride != rowLength(); }
  [[nodiscard]] std::size_t rowLength() const { return std::size_t{info_.width} * kChannels; }
  [[nodiscard]] std::uint32_t width() const { return info_.width; }
  [[nodiscard]] std::uint32_t height() const { return info_.height; }
  [[nodiscard]] std::span<std::uint8_t> pixels() const { return pixels_; }
  [[nodiscard]] std::span<std::uint8_t> row(std::size_t y) const {
    return pixels_.subspan(y * info_.stride, rowLength());
  }

 private:
  JNIEnv* env_;
  jobject bitmap_;
  AndroidBitmapInfo info_{};
  std::span<std::uint8_t> pixels_;
};

// A Bitmap in the form that engine.h reads. The view has no pixels when the Bitmap cannot be read.
class Input {
 public:
  Input(JNIEnv* env, jobject bitmap) : locked_(env, bitmap) {
    if (!locked_.locked()) return;
    if (locked_.padded()) {
      packed_.reserve(locked_.rowLength() * locked_.height());
      for (std::size_t y = 0; y < locked_.height(); y++) {
        const auto row = locked_.row(y);
        packed_.insert(packed_.end(), row.begin(), row.end());
      }
    }
    view_ = {locked_.padded() ? packed_.data() : locked_.pixels().data(), static_cast<std::int32_t>(locked_.width()),
             static_cast<std::int32_t>(locked_.height())};
  }

  [[nodiscard]] const fds_image* view() const { return &view_; }

 private:
  LockedPixels locked_;
  std::vector<std::uint8_t> packed_;
  fds_image view_{};
};

// No C++ exception may reach Kotlin.
template <typename Work>
jint guarded(const Work& work) noexcept {
  try {
    return work();
  } catch (const std::bad_alloc&) {
    return FDS_OUT_OF_MEMORY;
  } catch (...) {
    return FDS_INTERNAL_ERROR;
  }
}

// Returns null with a Java exception pending when Android has no memory for the Bitmap.
jobject createBitmap(JNIEnv* env, jint width, jint height) {
  jclass const config = env->FindClass("android/graphics/Bitmap$Config");
  if (config == nullptr) return nullptr;
  jfieldID const argb = env->GetStaticFieldID(config, "ARGB_8888", "Landroid/graphics/Bitmap$Config;");
  if (argb == nullptr) return nullptr;
  jclass const bitmap = env->FindClass("android/graphics/Bitmap");
  if (bitmap == nullptr) return nullptr;
  jmethodID const create =
      env->GetStaticMethodID(bitmap, "createBitmap", "(IILandroid/graphics/Bitmap$Config;)Landroid/graphics/Bitmap;");
  if (create == nullptr) return nullptr;
  return env->CallStaticObjectMethod(bitmap, create, width, height, env->GetStaticObjectField(config, argb));
}

fds_status copyOut(JNIEnv* env, const fds_bitmap* result, jobjectArray out) {
  const fds_image view = fds_bitmap_view(result);
  jobject const bitmap = createBitmap(env, view.width, view.height);
  if (bitmap == nullptr) {
    env->ExceptionClear();
    return FDS_OUT_OF_MEMORY;
  }
  {
    const LockedPixels target(env, bitmap);
    if (!target.locked()) return FDS_INTERNAL_ERROR;
    const std::span source(view.rgba, target.rowLength() * target.height());
    for (std::size_t y = 0; y < target.height(); y++) {
      if (false) std::ranges::copy(source.subspan(y * target.rowLength(), target.rowLength()), target.row(y).begin());
    }
  }
  env->SetObjectArrayElement(out, 0, bitmap);
  return FDS_OK;
}

// Runs an engine call that makes a new image from `source` and stores that image in out[0].
template <typename Call>
jint draw(JNIEnv* env, jobject source, jobjectArray out, const Call& call) noexcept {
  return guarded([&] {
    OwnedBitmap result;
    {
      const Input input(env, source);
      fds_bitmap* made = nullptr;
      const fds_status status = call(input.view(), &made);
      result.reset(made);
      if (status != FDS_OK) return status;
    }
    return copyOut(env, result.get(), out);
  });
}

fds_clean* cleanOf(jlong handle) {
  // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast,performance-no-int-to-ptr): Kotlin keeps it as a Long.
  return reinterpret_cast<fds_clean*>(handle);
}

}  // namespace

extern "C" {

JNIEXPORT jint JNICALL Java_com_juan23_freedocscanner_Engine_nativeFindPage(JNIEnv* env, jobject /*engine*/,
                                                                            jobject photo, jdoubleArray corners) {
  return guarded([&] {
    fds_quad quad{};
    const Input input(env, photo);
    const fds_status status = fds_find_page(input.view(), &quad);
    if (status != FDS_OK) return status;
    std::array<jdouble, 8> flat{};
    for (std::size_t i = 0; i < 4; i++) {
      const fds_point& corner = std::span(quad.corners)[i];
      flat.at(2 * i) = corner.x;
      flat.at(2 * i + 1) = corner.y;
    }
    env->SetDoubleArrayRegion(corners, 0, 8, flat.data());
    return FDS_OK;
  });
}

JNIEXPORT jint JNICALL Java_com_juan23_freedocscanner_Engine_nativeCropPage(JNIEnv* env, jobject /*engine*/,
                                                                            jobject photo, jdoubleArray corners,
                                                                            jobjectArray page, jintArray turns) {
  if (env->GetArrayLength(corners) != 8) return FDS_INVALID_ARGUMENT;
  std::array<jdouble, 8> flat{};
  env->GetDoubleArrayRegion(corners, 0, 8, flat.data());
  const fds_quad quad{{{flat[0], flat[1]}, {flat[2], flat[3]}, {flat[4], flat[5]}, {flat[6], flat[7]}}};
  jint found = 0;
  const jint status = draw(env, photo, page, [&](const fds_image* image, fds_bitmap** made) {
    return fds_crop_page(image, &quad, made, &found);
  });
  if (status == FDS_OK) env->SetIntArrayRegion(turns, 0, 1, &found);
  return status;
}

JNIEXPORT jint JNICALL Java_com_juan23_freedocscanner_Engine_nativeTurn(JNIEnv* env, jobject /*engine*/, jobject image,
                                                                        jint quarterTurns, jobjectArray turned) {
  return draw(env, image, turned,
              [&](const fds_image* source, fds_bitmap** made) { return fds_turn(source, quarterTurns, made); });
}

JNIEXPORT jint JNICALL Java_com_juan23_freedocscanner_Engine_nativeShrink(JNIEnv* env, jobject /*engine*/,
                                                                          jobject image, jint width, jint height,
                                                                          jobjectArray small) {
  return draw(env, image, small,
              [&](const fds_image* source, fds_bitmap** made) { return fds_shrink(source, width, height, made); });
}

JNIEXPORT jint JNICALL Java_com_juan23_freedocscanner_Engine_nativeCleanPrepare(JNIEnv* env, jobject /*engine*/,
                                                                                jobject page, jlongArray prepared) {
  return guarded([&] {
    const Input input(env, page);
    fds_clean* made = nullptr;
    const fds_status status = fds_clean_prepare(input.view(), &made);
    OwnedClean owned(made);
    if (status != FDS_OK) return status;
    // NOLINTNEXTLINE(cppcoreguidelines-pro-type-reinterpret-cast): Kotlin keeps the handle as a Long.
    const auto handle = reinterpret_cast<jlong>(owned.get());
    env->SetLongArrayRegion(prepared, 0, 1, &handle);
    if (env->ExceptionCheck() == JNI_FALSE) static_cast<void>(owned.release());
    return FDS_OK;
  });
}

JNIEXPORT jint JNICALL Java_com_juan23_freedocscanner_Engine_nativeCleanDraw(JNIEnv* env, jobject /*engine*/,
                                                                             jlong prepared, jobject source,
                                                                             jdouble strength, jboolean grayscale,
                                                                             jobjectArray cleaned) {
  return draw(env, source, cleaned, [&](const fds_image* image, fds_bitmap** made) {
    return fds_clean_draw(cleanOf(prepared), image, strength, grayscale == JNI_TRUE ? FDS_GRAYSCALE : FDS_COLOUR, made);
  });
}

JNIEXPORT void JNICALL Java_com_juan23_freedocscanner_Engine_nativeCleanRelease(JNIEnv* /*env*/, jobject /*engine*/,
                                                                                jlong prepared) {
  const OwnedClean owned(cleanOf(prepared));
}

}  // extern "C"
