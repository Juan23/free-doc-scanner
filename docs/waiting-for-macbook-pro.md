# Waiting for the MacBook Pro

The native rewrite continues in the cloud, on the fx505 (Android) and on the m1air (iOS). These steps need the MacBook Pro. Do them in this order. Delete each line when it is done, and delete this file when it is empty.

1. **Astra checks** of each pull request that changes what a user sees or hears. Each pull request lists its screens, movements and sounds.
2. **Merge review, tests and merge** of the Android and iOS pull requests.
3. **Update test.** Install each new app over the current app and check that every saved scan and unfinished draft opens.
4. **Releases**, Android first. Then delete the Expo app, after both new apps are live in the stores.

## iOS handoff

The iOS work is on `claude/project-thread-5i1o8o`. It continues `975bfee`, the last push from the MacBook Pro.

**Done and pushed**

- The Xcode project, with the engine inside, and its Swift wrapper.
- Saved scans, drafts, filters and rotation in `apps/ios/Storage`.
- The image work between storage and the engine: crop, filter, turn and small copies.
- The Scans, Scan detail, Select pages and Manage Pages screens, with Rename and Delete, and the text catalog.
- Save PDF with the system file exporter, Save JPEG to Photos, and the sheet that filters several pages.
- The page editor: zoom, Before and After, filters, Strength, Rotate, Apply to All, and the save buttons for a new one-page scan.
- The camera and corner review screens, with the page chooser, Finish, Resume and Discard.
- The camera in `PhoneCamera.swift`, behind the `Camera` protocol. The simulator uses `SavedPhotosCamera.swift`. The phone camera is only compiled, never run.

**Astra checks that can start now.** Each in light, dark and the largest text size.

- Page editor from a tap on a page: swipe between pages, double tap to zoom, pan, Before and After, each filter, Strength, Rotate four times, Apply to All, Close and Done.
- Page editor after a new one-page scan: Save JPEG and Save PDF close it, and the save then starts in the scan.

Checked at `42b3581`: Save PDF, Save JPEG and the filter sheet, in light and dark. Checked at `aa97ad0` and `d07accc`: Scans, Scan detail, Select pages, Manage Pages, the camera, corner review, Resume and Discard. Still open there: iPad.

**Not tested yet**

- The filter sheet on an iPad, where it can cover the live page.
- An error inside the system file exporter: iOS does not report it to the app.
- Peak memory and smooth scrolling.
- iPad, and iOS versions before 27.

**Early camera draft.** `7e14d3d` on `claude/project-thread-o8md2i` holds an early camera draft and a handoff note. The code here replaces both. Do not merge them.

**Review closely.** Nobody has compared `apps/ios/Storage` line by line with `scans.ts`, `draft.ts` and `clean.ts`.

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
