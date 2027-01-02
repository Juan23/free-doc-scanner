Free Doc Scanner is two native apps, for iPhone and Android, that share one C++ engine. Put the phone user first: speed, small memory use, and the normal behaviour of each system.

## Focus: core scanning (owner, 2026-11-30)

This is a scanner app. Its user wants a scan: they put a page, a receipt, a form or a book page in front of the camera on purpose, fill most of the frame with it, and take the photo. All work and all tests are for that user. The core is scan quality (the page found, straightened and turned upright) and filter quality (Clean and Grayscale make the page clean, sharp and readable; Clean keeps the page's colour, and both keep its pictures and pale print).

- Do not build or test for photos that a user who wants a scan does not take: a small page in a corner of the frame, a page partly outside the photo, a striped or checked tablecloth, objects in odd places next to the page. Leave such photos as the code handles them today.
- Do not add grids of synthetic test cases (sizes times angles times backgrounds) for one rule. One test for each behaviour a real user needs.
- Judge a change on real scans of normal pages: SmartDoc and CORD photos, and photos taken with the app. A change that helps only synthetic or odd photos is not worth its code.
- When an edge-case rule costs scan or filter quality, speed or clear code, remove it rather than add another rule around it.
- A review finding that only an odd or synthetic photo shows does not block: list it under "Not filed" in the pull request and move on.

## Layout

- `apps/ios` is the iPhone and iPad app in SwiftUI. Its `Storage` package holds the scan files, filters and exports.
- `apps/android` is the Android app in Compose. `scan/` holds the scan files, the capture flow and exports. `app/` holds the screens, the camera and the engine bridge.
- `engine/` holds the image work of both apps. Read [its coding rules](engine/CODING_RULES.md) before a change.
- `apps/DESIGN_RULES.md` holds [the design rules](apps/DESIGN_RULES.md). Read them before a change to a screen. They also list [the screens](apps/DESIGN_RULES.md#screens) of both apps.
- `store/` holds the store pictures. `assets/icon.svg` is the source drawing of the app icon.

The Expo app that came first is no longer in the repository. Its saved scans still open: do not change the names or contents of [the scan files](docs/scan-workflows.md#scan-files).

## Commands

While working, run the tests of the files you touch. Before a pull request or declaring a task done, run all checks of each part that changed. An engine change affects both apps.

### Engine

```bash
engine/check.sh                  # every check; engine/check.sh test runs only the tests
engine/check.sh photos "$HOME/.local/share/private-data/Datasets/free-doc-scanner"
```

### Design rules

```bash
apps/check_design.sh             # after a change to this script, also run apps/check_design_test.sh
```

### iPhone

Run these in `apps/ios`. All app tests run on an iPhone and an iPad at the same time, in about 8 seconds. Do not split the tests over two simulators: that takes 4 seconds, the same as one simulator with all tests (measured 2027-01-02).

```bash
xcodebuild test -project FreeDocScanner.xcodeproj -scheme FreeDocScanner -destination 'platform=iOS Simulator,name=iPhone 17' -destination 'platform=iOS Simulator,name=iPad (A16)'
swift test --package-path Storage
```

The simulator has no camera. To use photos instead, set `SIMCTL_CHILD_CAMERA_PHOTOS=<folder>` before `xcrun simctl launch`.

### Android

Run these in `apps/android`. The unit tests load the engine on the computer, so build it first, in a folder outside the repository.

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME="$HOME/Library/Android/sdk"
./build_host_engine.sh <folder outside the repository>
export FDS_HOST_ENGINE=<that folder>
./gradlew :app:assembleDebug lint :scan:test :app:testDebugUnitTest
./gradlew :app:installDebug      # puts the app on the connected phone or emulator
```

The paths are for the project Mac, which has no Java 17; use Homebrew's Java 21. For Linux, see [the setup steps](docs/android-linux-setup.md).

An Android emulator runs the camera screen and takes real photos. Start it with `-camera-back imagefile:<a 1200x1600 JPEG of a page> -gpu host`. The emulator reads the file again each time the camera opens. To shoot a different page, overwrite the file and send the app to the home screen and back (measured 2026-11-21 on Android 16).

## Store builds

Raise the build number for every upload. A store refuses a number that it already has.

- **Android.** Raise `versionCode` in `apps/android/app/build.gradle.kts`. Run `./gradlew :app:bundleRelease` in `apps/android`. The bundle is signed when `~/.gradle/gradle.properties` has `FDS_UPLOAD_STORE_FILE`, `FDS_UPLOAD_STORE_PASSWORD`, `FDS_UPLOAD_KEY_ALIAS` and `FDS_UPLOAD_KEY_PASSWORD`. Without them it is unsigned.
- **iPhone.** Raise `CURRENT_PROJECT_VERSION` in both build configurations of `apps/ios/FreeDocScanner.xcodeproj`. Run `xcodebuild … -configuration Release archive`, then `xcodebuild -exportArchive` with the method `app-store-connect`. The Apple Distribution certificate must be in the keychain. Run the export with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`: Homebrew's `rsync` comes first otherwise, and the export stops with "Copy failed".

**Known limit:** the iPhone camera has never run on a real iPhone, because there is none. Focus, torch, full-size photos and their rotation are not tested. Write "Not tested on a real iPhone" in the release notes until a real iPhone has passed the [phone baseline](docs/scan-baseline.md).

**Known limit:** the iPhone app installs on iOS 17 or later, but it has run only on iOS 27.3. Xcode 27.3 does not offer an iOS 17 simulator. Write "Not tested on iOS 17" in the release notes until it has run there.

## Topic references

- **Capture, page editing, storage or export.** Read [scan workflows](docs/scan-workflows.md) for draft recovery, editor behaviour, scan files and exports.
- **Page detection or perspective.** Read [crop and perspective](docs/crop.md) for the finder, straightening, edge trim and real-photo checks.
- **Automatic rotation.** Read [orientation](docs/orientation.md#reader) for the reader's safeguards and rotation commands.
- **Clean, Grayscale or previews.** Read [filters](docs/filters.md) for paper and artwork handling, saved filters, previews and real-photo checks.
- **Test photos or scoring.** Read [local test photos](docs/datasets.md#local-test-photos) before selecting inputs or writing outputs. For physical timing or scan quality measurements, follow the [phone baseline](docs/scan-baseline.md).
- **History.** The [quick scan](docs/quick-scan.md) and [retake warning](docs/retake.md) trials ran on the Expo app. Neither feature was kept.

## Test photos and acceptance gates

No accounts, network, cloud or analytics. Don't add any. Keep private photos and test datasets outside Git and the app bundle. Never open or display payroll-register.jpg.

Local datasets are under `~/.local/share/private-data/Datasets/free-doc-scanner/` on the m5pro. See [local test photos](docs/datasets.md#local-test-photos) for the folders. This command checks the limits below, and the receipt and filter limits, on the engine:

```bash
engine/check.sh photos "$HOME/.local/share/private-data/Datasets/free-doc-scanner"
```

Choose realistic documents only, framed as a person who wants a scan frames them.

- Page corners. At least 63 of the 64 `normal-pages` photos within 2% of the photo diagonal. Every crop change must pass this.
- SmartDoc perspective. At least 367 of 588 within 2% of A4 and 561 within 5% (`smartdoc-sample`).
- Rotation. Zero false or wrong turns. Recover at least 61 of 90 turned copies of the 30 sharp photos (`smartdoc-models/03-captured-nexus`) and 72 of 90 of the 30 flat pages (`smartdoc-models/02-edited`).

## Rules

- No accessibility work until the app is fully usable (owner, 2026-11-21): no screen reader runs and no accessibility issues. Keep the labels the code already has.
