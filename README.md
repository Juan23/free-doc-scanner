# Free Doc Scanner

A lightweight, free document scanner for iOS and Android. Scan a document and save it to your phone as a PDF, as JPEG images, or both.

## Features

- Frame the page and tap the shutter when ready. The camera shows when it is opening, capturing or finding corners. Drag a corner to see a magnified view of the edge. Choose Next page or Finish scan. While the previous page is being prepared the shutter is disabled. If saving fails, tap Finish scan to retry.
- Pinch or double-tap a page to zoom. Drag to pan, then zoom out to fit before swiping between pages. Tap **Before** to inspect the original at the same zoom, then **After** to see the edit. You can also hold the page for a quick look at the original.
- Camera access is requested when you scan. If access is denied, choose **Retry** or **Open Settings**. On the resume prompt, tap **Finish scan** to save accepted pages without camera access. Tap **Resume** to take or retake photos. The draft keeps its original scan.
- Sound starts off. Tap the speaker icon in the camera to hear the shutter and a short confirmation after each successful export. Opening a scan from history starts silent.
- A new one-page scan opens with **Save JPEG** and **Save PDF**. Tap **Pages** to return to the grid. In a multi-page scan, **Done** closes the editor.
- Open **More** and tap **Rename** to change the name used in history and exports. An unnamed scan shows its date and time. Save an empty name to restore them.
- Open **More** and choose **Manage pages** to drag a page to a new place or delete it. Exports follow the saved order. Deleting the last page asks you to delete the scan.
- Use **Select** and **Save or filter** to filter just the picked pages or export them.
- New scans start with Clean at Normal strength. Clean brightens shaded paper, darkens text and preserves the colour of pictures. Grayscale cleans to grey, and Original keeps the photos.
- For Clean and Grayscale, tap **Strength** to show or hide the Light-to-Strong slider. The preview updates as you drag, and the slider snaps to Normal near the middle. Original has no strength setting.
- Page edits affect the current scan. **Apply to all** applies the current page's filter and strength to the whole scan. Each edit starts from the untouched photo.
- Open the page editor’s **…** menu and tap **Use for new scans** to save the current filter and strength as the default. The choice survives closing the app. A resumed capture keeps the settings it started with.
- Upright pages: a page of text scanned sideways or upside down is turned upright when the app can tell which way is up, whatever the filter, and Rotate in the page editor turns it by hand.
- History: every scan stays in the app, so you can add pages to it later or save it again.
- No accounts, no sign-up, no ads.
- No cloud sync and no network use.

## Privacy

Scanning and saving happen on your phone. The app makes no network requests. It asks for the camera when you scan. On iPhone it also asks for permission to add photos, never to read them. On Android 13 and later it asks for nothing else; older Android versions show the system storage prompt the first time you save JPEGs. Scans are kept inside the app until you delete them; deleting a scan leaves files you already saved untouched. On Android the app's scans are left out of Google's device backup. On iPhone, the phone's own iCloud Backup, if you have it turned on, includes the app's scans like any other app's data.

## How saving works

- **Save PDF** opens the system folder picker first. Choose a folder to create and save the PDF there. Cancel the picker to leave without creating a PDF.
- A PDF gets its final name when saving finishes. If saving stops, you may see an `Incomplete PDF.part` file. Retry to save a fresh copy. If the folder does not allow renaming, choose another folder.
- **Save JPEG** saves each page to Photos on iPhone or Gallery on Android.
- Both formats export the whole scan from the detail bar. To export specific pages, tap **Select**, pick the pages and choose a format from **Save or filter**. Exports follow the saved page order.
- Filenames use the saved scan name, with file-safe characters. The default name is `Scan YYYY-MM-DD HH.MM`. The PDF uses `<scan name>.pdf`. Each JPEG adds its position in the full scan, such as `<scan name> p3.jpg`.

## Requirements

- The iOS Simulator has no camera, so scanning on iOS needs a real iPhone. An Android emulator runs the camera screen and photographs the scene its camera shows.

## Build and run

You need Node.js for both platforms. iOS builds use Xcode and CocoaPods. Android builds use the Android SDK and a compatible JDK.

Install dependencies:

```bash
npm install
```

Run `npx expo run:ios --device` for iOS or `npx expo run:android --device` for Android once your toolchain is configured. The [local build instructions](AGENTS.md#building) give the commands verified on the project Mac, including the UTF-8 locale for CocoaPods and Homebrew Java 21 for Android.

The `ios/` and `android/` folders are generated by these commands and are git-ignored. Change native settings in `app.json`, not in those folders.

## Release builds

- **Android:** release builds are signed with the upload key when `~/.gradle/gradle.properties` has `FDS_UPLOAD_STORE_FILE`, `FDS_UPLOAD_STORE_PASSWORD`, `FDS_UPLOAD_KEY_ALIAS` and `FDS_UPLOAD_KEY_PASSWORD` (see `plugins/withReleaseSigning.js`); otherwise they use the debug key. Build the bundle with `cd android && ./gradlew bundleRelease`.
- **iOS:** archive with `xcodebuild … -configuration Release archive`, then export and upload with `xcodebuild -exportArchive` and `method` `app-store-connect`. Two things matter on this setup:
  - The Apple Distribution certificate must be in the local keychain.
  - Use the [local export environment](AGENTS.md#building) for the project Mac's `PATH`.
- Bump `android.versionCode` and `ios.buildNumber` in `app.json` for every store upload.

Store images live in `store/`.

## Checks

```bash
npx tsc --noEmit
```

```bash
npx expo lint
```

```bash
npm test
```

## License

MIT. See the `LICENSE` file.
