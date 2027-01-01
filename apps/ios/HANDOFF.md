# iPhone app handoff, 2027-01-01

Branch: `claude/project-thread-o8md2i`. Delete this file before the pull request.

## Done

- **Storage** (`Storage/`, a Swift package): scans, drafts, draft queue and filter records, ported from `scans.ts`, `draft.ts` and `clean.ts`. All 53 tests pass with `swift test`. Nobody has reviewed it yet. The author's list of differences from the TypeScript was not written.
- **Project** (`FreeDocScanner.xcodeproj`): app and unit test targets, build 26, icon, permissions, privacy manifest. It builds the C++ engine from `../../engine/src`. New Swift files need no project edit.
- **Engine.swift**: wraps every function of `engine.h`.

## Not done

1. `EngineTests.turnsAPhotoClockwise` fails: the pixels after `fds_turn` are not the expected ones. Cause not checked. First see if `fds_turn` is still a stub in `engine/src`. The other engine test passes.
2. Check the Release build for a real device (`generic/platform=iOS`, `CODE_SIGNING_ALLOWED=NO`), the three engine flags in Release (`-ffp-contract=off`, `-fstack-protector-strong`, `_LIBCPP_HARDENING_MODE_FAST`), and that the icon has no alpha channel.
3. Link the Storage package to the app target. It is not in the project.
4. Follow `../DESIGN_RULES.md`: light and dark must follow the phone. `Info.plist` still sets Light, as the old app did.
5. Camera. `CameraDraft/` is an early draft outside every target and has never been built here. Finish `FolderCamera` (frames, photo order, EXIF orientation) with tests, and put the AVFoundation code in one small file behind the same protocol. Do not use a Mac's camera: the owner cancelled that test.
6. Merge the latest `claude/project-thread-b71kxi` for the engine code. This branch has it up to f0ecc36.
7. Independent review of all of it. There is no pull request yet.

## Build and test

```bash
(cd apps/ios/Storage && swift test)
```

```bash
xcodebuild test -project apps/ios/FreeDocScanner.xcodeproj -scheme FreeDocScanner -destination "platform=iOS Simulator,name=<your simulator>" -derivedDataPath <scratch folder>
```

```bash
apps/check_design.sh
```

On the MacBook Pro the last `xcodebuild test` printed its results in time but then did not exit. Stop it once the log shows "Test run with". Signing needs team U4H56WSC88; simulator tests do not.

## Needs the MacBook Pro

- Visual check of every screen before the merge, the merge review and the merge.
- App Store signing and upload.
