This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Focus: core scanning (owner, 2026-11-30)

This is a scanner app. Its user wants a scan: they put a page, a receipt, a form or a book page in front of the camera on purpose, fill most of the frame with it, and take the photo. All work and all tests are for that user. The core is scan quality (the page found, straightened and turned upright) and filter quality (Clean and Grayscale make the page clean, sharp and readable; Clean keeps the page's colour, and both keep its pictures and pale print).

- Do not build or test for photos that a user who wants a scan does not take: a small page in a corner of the frame, a page partly outside the photo, a striped or checked tablecloth, objects in odd places next to the page. Leave such photos as the code handles them today.
- Do not add grids of synthetic test cases (sizes times angles times backgrounds) for one rule. One test for each behaviour a real user needs.
- Judge a change on real scans of normal pages: SmartDoc and CORD photos, and photos taken with the app. A change that helps only synthetic or odd photos is not worth its code.
- When an edge-case rule costs scan or filter quality, speed or clear code, remove it rather than add another rule around it.
- A review finding that only an odd or synthetic photo shows does not block: list it under "Not filed" in the pull request and move on.

## Expo has changed — check the docs for this SDK

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Read the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`, or the installed source in `node_modules`.

## Commands

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

While working, run the test files of the files you touch (`npx jest clean.test.ts`; there is no `test:changed` script); before a pull request or declaring a task done, run lint, typecheck and the full `npm test`.

## Building

Builds run locally from the project root. Use these two commands:

```bash
export LANG=en_US.UTF-8   # without it `pod install` stops on a Unicode normalization error
npx expo run:ios --device
```

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME="$HOME/Library/Android/sdk"
npx expo run:android --device
```

This Mac has no Java 17, so `/usr/libexec/java_home -v 17` fails; Homebrew's Java 21 builds debug and release (checked 2026-11-12, build 12).

A successful `expo run:ios|android` never exits: it keeps the dev server open after installing. The build is done when the log prints `› Opening <app> on <device>`; a failed build exits with an error. Run it in the background and wait on that line with Monitor.

For a store build, bump `ios.buildNumber` and `android.versionCode` in `app.json`, run `npx expo prebuild --clean`, then `./gradlew bundleRelease` in `android/` and `xcodebuild … archive` and `-exportArchive` in `ios/`. Run `xcodebuild -exportArchive` with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`: Homebrew's `rsync` comes first otherwise, and the export stops with "Copy failed".

The iOS Simulator has no camera, so scanning on iOS needs a real iPhone. An Android emulator runs the camera screen and takes real photos. Start it with `-camera-back imagefile:<a 1200x1600 JPEG of a page> -gpu host`: its camera shows that picture after a few seconds, and the shutter saves it as 960x1280. The emulator reads the file again each time the camera opens, so to shoot a different page, overwrite the file and send the app to the home screen and back. Measured 2026-11-21 on the emulator's Android 16.

## Native apps and the C++ engine

Native apps replace the Expo app. Until both are in the stores, the Expo app stays and can still ship.

- `engine/` holds the scanner's image work in C++ for both native apps. Read [its coding rules](engine/CODING_RULES.md) before a change, and run `engine/check.sh` before a pull request.
- `apps/` holds the native apps. Read [the design rules](apps/DESIGN_RULES.md) before a change to a screen, and run `apps/check_design.sh`.
- [Set up a Linux machine for the Android app](docs/android-linux-setup.md), then build, lint and test it there.
- The Android unit tests load the engine on the computer. Run `apps/android/build_host_engine.sh <folder outside the repository>` first, and set `FDS_HOST_ENGINE` to that folder.
- While both versions exist, a change to `cropcore.ts`, `crop.ts`, `upright.ts` or `cleancore.ts` also goes into the engine. This compares the two, and with `PHOTOS=<folder of JPEGs>` it compares them on real photos too:

```bash
engine/check.sh test && ENGINE=$PWD/engine/build/release/fds_cli npx jest engine/parity
```

- Test the iPhone app from `apps/ios`. All app tests run on an iPhone and an iPad at the same time, in about 8 seconds. Do not split the tests over two simulators: that takes 4 seconds, the same as one simulator with all tests (measured 2027-01-02). For camera photos in the simulator, set `SIMCTL_CHILD_CAMERA_PHOTOS=<folder>` before `xcrun simctl launch`.

```bash
xcodebuild test -project FreeDocScanner.xcodeproj -scheme FreeDocScanner -destination 'platform=iOS Simulator,name=iPhone 17' -destination 'platform=iOS Simulator,name=iPad (A16)'
swift test --package-path Storage
```

**Known limit:** the iPhone camera has never run on a real iPhone, because there is none. Focus, torch, full-size photos and their rotation are not tested. Write "Not tested on a real iPhone" in the release notes until a real iPhone has passed the [phone baseline](docs/scan-baseline.md).

**Known limit:** the iPhone app installs on iOS 17 or later, but it has run only on iOS 27.3. Xcode 27.3 does not offer an iOS 17 simulator. Write "Not tested on iOS 17" in the release notes until it has run there.

## Screen map

`App.tsx` switches screens with state. There is no router. Scans stays mounted, and the other screens slide or fade over it (`scannerMotion.tsx`). Shared colours, corner sizes and button styles are in `scannerUi.ts`.

- **Scans** shows a two-column history grid and a Scan button.
- **Camera** offers a manual shutter, torch and sound toggle. Sound starts off. Turning it on enables the shutter and successful export sounds for that capture. Opening a scan from history starts silent. After each shot, review the corners and choose Retake, Next page or Finish scan.
- **Scan detail** offers Add pages, Select, Save JPEG and Save PDF. More contains Rename, Manage pages (drag to reorder, or delete) and Delete scan. Select mode opens Save or filter for the picked pages.
- **Page editor** supports pinch and double-tap zoom, panning and swiping between pages at fit. Before and After compare the untouched and edited page at the same zoom. Holding the page also shows the untouched photo. One tool row holds Before and After, Rotate, Strength and Apply to all, above the filters. A new one-page scan opens here with Save JPEG and Save PDF in place of Done.

## Topic references

- **Capture, page editing, storage or export.** Read [scan workflows](docs/scan-workflows.md) for camera and draft recovery, editor and selection behavior, scan files, and export naming, progress and retry behavior.
- **Page detection or perspective.** Read [crop and perspective](docs/crop.md) for the finder, straightening, edge trim and real-photo checks.
- **Automatic rotation.** Read [orientation](docs/orientation.md) for the reader's safeguards and rotation commands.
- **Clean, Grayscale or previews.** Read [filters](docs/filters.md) for paper and artwork handling, saved filters, previews and real-photo checks.
- **Test fixtures or scoring.** Read [local test photos](docs/datasets.md#local-test-photos) before selecting inputs or writing outputs. For physical timing or scan quality measurements, follow the [phone baseline](docs/scan-baseline.md).

## Test photos and acceptance gates

No accounts, network, cloud or analytics. Don't add any. Keep private photos and test datasets outside Git and the app bundle. Never open or display payroll-register.jpg.

Local datasets are under `~/.local/share/private-data/Datasets/free-doc-scanner/` on `devbox.local`. See [local test photos](docs/datasets.md#local-test-photos) for the folders. This command checks the limits below, and the receipt and filter limits, on the engine:

```bash
engine/check.sh photos "$HOME/.local/share/private-data/Datasets/free-doc-scanner"
```

Choose realistic documents only, framed as a person who wants a scan frames them.

- Page corners. At least 63 of the 64 `normal-pages` photos within 2% of the photo diagonal. Every crop change must pass this.
- SmartDoc perspective. At least 367 of 588 within 2% of A4 and 561 within 5% (`smartdoc-sample`).
- Rotation. Zero false or wrong turns. Recover at least 61 of 90 turned copies of the 30 sharp photos (`smartdoc-models/03-captured-nexus`) and 72 of 90 of the 30 flat pages (`smartdoc-models/02-edited`).

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally.
- Prefer recommended Expo modules over third-party libraries. Docs: https://docs.expo.dev/versions/latest/index.md
- No accessibility work until the app is fully usable (owner, 2026-11-21): no screen reader runs and no accessibility issues. Keep the labels the code already has.
