# Set up a Linux machine for the Android app

These steps build `apps/android` on a new Linux machine, such as a cloud machine. They need Java 21 and 8 GB of free disk. The unit tests also need Clang, CMake and Ninja. Checked 2027-01-01 on Ubuntu (x86_64) with 15 GB of memory.

## The licence comes first

The owner must accept [Google's Android SDK licence](https://developer.android.com/studio/terms) for each new machine before you install anything. Google's installer does not ask: it accepts the licence when it runs. The packages below have only the standard licence, `android-sdk-license`. If you need another package, find its `uses-license` line in [Google's package list](https://dl.google.com/android/repository/repository2-3.xml) first, and ask the owner if the licence is a different one.

## Install the SDK

Keep the SDK outside the repository.

```bash
export ANDROID_HOME=/opt/android-sdk
mkdir -p "$ANDROID_HOME/cmdline-tools" && cd "$(mktemp -d)"
curl -fsSO https://dl.google.com/android/repository/commandlinetools-linux-17093898_latest.zip
echo "004febf4fc1c08a429c3a8bb9811ce5b48c69652  commandlinetools-linux-17093898_latest.zip" | sha1sum -c
unzip -q commandlinetools-linux-17093898_latest.zip
mv cmdline-tools "$ANDROID_HOME/cmdline-tools/latest"
"$ANDROID_HOME/cmdline-tools/latest/bin/android" --sdk="$ANDROID_HOME" --no-metrics sdk install \
  "platforms/android-37.2" "build-tools/36.0.0" "ndk/27.1.12297006" "cmake/3.22.1"
```

The versions come from `app/build.gradle.kts`. Build tools 36.0.0 is the default of the Android Gradle plugin 9.5.3. The build warns that `platform-tools` is missing. Only a phone or an emulator needs that package.

## Build and check

Run this in `apps/android`. `sdkDownload=false` stops Gradle from installing other packages without a licence check.

```bash
./build_host_engine.sh <folder outside the repository>
export FDS_HOST_ENGINE=<that folder>
./gradlew -Pandroid.builder.sdkDownload=false :app:assembleDebug :app:assembleRelease lint :scan:test :app:testDebugUnitTest
```

The app files are in `app/build/outputs/apk/`. The release file is unsigned, because the upload key is never on this machine or in the repository.

If Maven Central answers 429, point Gradle to Google's copy, `https://maven-central.storage-download.googleapis.com/maven2`, in an init script in `~/.gradle/init.d/`. Do not change the repository for this.
