# Free Doc Scanner

A lightweight, free document scanner for iPhone, iPad and Android. Scan a document and save it to your phone as a PDF, as JPEG images, or both.

## Features

- Frame the page and tap the shutter. The app finds the corners. Drag a corner to see the edge magnified. Then choose Next page or Finish.
- A page of text that was scanned sideways or upside down is turned upright when the app can tell which way is up. **Rotate** turns a page by hand.
- New scans start with Clean at Normal strength. Clean brightens shaded paper, darkens text and keeps the colour of pictures. Grayscale cleans to grey. Original keeps the photo.
- **Strength** opens a slider from Light to Strong. The page changes as you drag.
- **Before** shows the original at the same zoom, and **After** shows the edit. You can also hold the page for a quick look at the original. Pinch or double-tap to zoom.
- **Apply to all** gives the filter and strength of the current page to the whole scan. Each edit starts from the untouched photo.
- **Use for new scans**, in the editor's More menu, saves the filter and strength as the default.
- Every scan stays in the app. You can add pages later or save it again. An unfinished scan stays too, with Resume and Discard.
- **More** in a scan holds Rename, Manage pages (move or delete) and Delete scan. An empty name brings back the date and time.
- **Select** picks pages to filter or save.
- Sound starts off. The speaker icon in the camera turns on the shutter sound and a short sound after each save of that scan.
- No accounts, no sign-up, no ads, no cloud sync and no network use.

## Privacy

Scanning and saving happen on your phone. The app makes no network requests. It asks for the camera when you scan. On iPhone it also asks for permission to add photos, never to read them. Android 9 and older ask for storage access the first time you save JPEGs. Android 10 and later ask for nothing else.

Scans stay inside the app until you delete them. Deleting a scan leaves files that you already saved. On Android the scans are left out of Google's device backup. On iPhone, iCloud Backup includes them if you have it turned on, like any other app's data. See the [privacy policy](PRIVACY.md).

## How saving works

- **Save PDF** lets you choose the place. The file gets the scan name, such as `Scan 2026-11-03 19.42.pdf`.
- **Save JPEG** saves each page to Photos on iPhone or to the gallery on Android. Each file adds its position in the scan, such as `Scan 2026-11-03 19.42 p3.jpg`.
- Exports follow the saved page order. To save only some pages, tap **Select** first.

## Code

| Folder | Contents |
| --- | --- |
| `apps/ios` | The iPhone and iPad app, in Swift and SwiftUI. iOS 17 or later |
| `apps/android` | The Android app, in Kotlin and Compose. Android 7 or later |
| `engine` | The image work of both apps, in C++ |
| `store` | Pictures for the store pages |
| `assets/icon.svg` | The source drawing of the app icon |
| `docs` | How scans, crops, filters and rotation work, and the test photos |

## Build and check

[AGENTS.md](AGENTS.md#commands) gives the build, test and release commands. The iPhone app needs Xcode. The Android app needs Java 21, the Android SDK, the NDK and CMake. [These steps](docs/android-linux-setup.md) set up a Linux machine for the Android app.

The iOS Simulator has no camera, but it can use saved photos instead. An Android emulator runs the camera screen.

## License

MIT. See the `LICENSE` file.
