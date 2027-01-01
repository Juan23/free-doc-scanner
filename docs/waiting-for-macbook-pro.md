# Waiting for the MacBook Pro

The native rewrite continues in the cloud, on the fx505 (Android) and on the m1air (iOS). These steps need the MacBook Pro. Do them in this order. Delete each line when it is done, and delete this file when it is empty.

1. **Engine quality limits.** The test photos are only in `~/Datasets/free-doc-scanner/` there. Run the engine against every limit in `AGENTS.md`, section "Test photos and acceptance gates": the training corner check, SmartDoc corners, SmartDoc perspective and DocUNet orientation. Also run `PHOTOS=<folder> ENGINE=$PWD/engine/build/release/fds_cli npx jest engine/parity`, which compares the engine with the current app on real photos. Never open or display `payroll-register.jpg`.
2. **Merge review, tests and merge** of the engine pull request. The engine has no screen, so it needs no Astra check.
3. **Astra checks** of each pull request that changes what a user sees or hears. Each pull request lists its screens, movements and sounds.
4. **Merge review, tests and merge** of the Android and iOS pull requests.
5. **Update test.** Install each new app over the current app and check that every saved scan and unfinished draft opens.
6. **Releases**, Android first. Then delete the Expo app, after both new apps are live in the stores.

## iOS handoff

The iOS work is on `claude/project-thread-5i1o8o`. It continues `975bfee`, the last push from the MacBook Pro.

**Done**

- The Xcode project, with the engine inside. The Swift wrapper passes its simulator tests.
- Saved scans, drafts, filters and rotation in `apps/ios/Storage`.
- The camera in `PhoneCamera.swift`, behind the `Camera` protocol. The simulator uses `SavedPhotosCamera.swift`. The phone camera is only compiled, never run.

**Left**

- The image work between storage and the engine (in progress).
- All screens, the theme file, the text catalog, and the PDF and Photos export.

**Compare with the MacBook Pro.** These parts were written again on the m1air, because they were not in `975bfee`. If the MacBook Pro has its own copy, compare the two and keep the better one.

- The camera protocol and its two versions.
- Page rotation in `apps/ios/Storage`, and the trim rule for scan names.

**Only an iPhone can prove**

- The permission prompt and a refusal, the live preview, 4:3 framing, photo orientation, focus, torch and the silent shutter.
- The five-second start limit, and recovery after a call or after the app was in the background.

On iOS 17, and in countries that do not allow it, the shutter sound stays on when the user turns sound off.

**Build and test**, from `apps/ios`:

```sh
xcodebuild test -project FreeDocScanner.xcodeproj -scheme FreeDocScanner -destination 'platform=iOS Simulator,name=iPhone 17'
swift test --package-path Storage
```

To give the simulator camera photos, set `SIMCTL_CHILD_CAMERA_PHOTOS=<folder>` before `xcrun simctl launch`.
