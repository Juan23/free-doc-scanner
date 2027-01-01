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

**Done and pushed**

- The Xcode project, with the engine inside, and its Swift wrapper.
- Saved scans, drafts, filters and rotation in `apps/ios/Storage`.
- The image work between storage and the engine: crop, filter, turn and small copies.
- The Scans, Scan detail, Select pages and Manage Pages screens, with Rename and Delete, and the text catalog.
- The code that makes PDFs and saves pages to Photos. Its buttons are still disabled.
- The camera and corner review screens, with the page chooser, Finish, Resume and Discard.
- The camera in `PhoneCamera.swift`, behind the `Camera` protocol. The simulator uses `SavedPhotosCamera.swift`. The phone camera is only compiled, never run.

**In work on the m1air**

- The export buttons and the filter sheet.
- After these: the page editor. Filter, Save and a tap on a page do nothing before then.

**Astra checks that can start now.** Each in the normal and the largest text size. The camera is always dark.

- Camera: Scan from the list and Add Pages from a scan, shutter, torch and sound buttons, Close with Keep and with Discard.
- Corner review: drag each corner with the magnifier, Retake, Next Page, Finish.
- Page chooser: tap the small picture next to the shutter, change the corners of a page, retake a page, Cancel.
- Resume: stop the app with pages in the camera, open it again, then Resume and Discard from the card on Scans.
- Scans: a long name at the largest text size shows in full.

Checked at `aa97ad0`: Scans, Scan detail, Select pages and Manage Pages. Still open there: iPad, a small iPhone, smooth movement, and light mode with large text.

**Not tested yet**

- A real save to Photos and the file exporter.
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
