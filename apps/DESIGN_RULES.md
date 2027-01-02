# Design rules for the two apps

Android follows Google's Material Design 3. The iPhone app follows Apple's Human Interface Guidelines (HIG). The two apps have the same features and may look different. Neither copies the layout of the old Expo app.

`./check_design.sh` enforces the rules in the first table. One failure fails the script, and no pull request that touches `apps/` merges until it passes. The engine has its own rules in [CODING_RULES.md](../engine/CODING_RULES.md).

Both guides change several times a year. Before you build or change a screen, open the current page of each part that the screen uses. The addresses are at the end. If this file and a guide disagree, follow the guide and correct this file.

## Checked by a tool

| Rule | Android | iPhone |
| --- | --- | --- |
| Colours come from the system theme. Fixed colours live in one theme file, for the page outline and the camera only. | `Color(0x…)` and named colours only in a `theme` folder | `Color(red:…)`, `UIColor(red:…)` and colour literals only in `Theme.swift` |
| Text sizes come from the system styles, so they follow the user's text size. | No `fontSize =` or `.sp` outside the `theme` folder | No `.system(size:)` or `UIFont(…size:)` outside `Theme.swift` |
| Only the current design system | No Material 2. No parts that Material 3 replaced: segmented buttons, bottom app bar | No `NavigationView`, `ActionSheet` or `Alert` types, which SwiftUI replaced |
| No layout depends on one screen size | No fixed orientation in the manifest | No `UIScreen.main` |
| Short messages use the design system | No Android `Toast`; use a snackbar | |
| Text can be translated | No text literal in a `Text(…)`, a content description, a snackbar or a share title. The script sees text given directly, in `String.format`, and in `append` directly in `buildString`. It can miss text in a loop, a lambda or another call, so the reviewer checks those. | A string catalog, which SwiftUI fills from `Text("…")` |
| The camera is ours and starts in manual | No Google document scanner | No `VNDocumentCameraViewController` |
| Scans stay on the phone | `INTERNET` and `ACCESS_NETWORK_STATE` removed in the manifest with `tools:node="remove"`, also when a library adds them | No `URLSession`, no `import Network` |
| Every warning is an error | Android Lint with the Compose checks: `warningsAsErrors = true`, `abortOnError = true`, without the news of newer versions (`android/lint.xml`); Kotlin `allWarningsAsErrors` | `SWIFT_TREAT_WARNINGS_AS_ERRORS = YES` |

A line that must break a rule ends with `design-ok:` and the reason.

After a change to `check_design.sh`, run `check_design_test.sh`. It gives the script one good app and one app for each mistake.

## Checked in review

Both apps:

- Use the system part when there is one. We draw only what no system part does: the shutter, the corner handles, the magnifier, page zoom and the filter thumbnails.
- One main action on a screen, and only that action gets the strong colour. A delete action never does.
- Every touch target is at least 48 dp on Android and 44 pt on the iPhone.
- Light and dark follow the phone's setting. Camera, corner review and the page editor are always dark, because the photo is the content.
- Ask for the camera the first time the user opens it, never when the app starts. After a refusal, show one line and an Open Settings button.
- Ask before a delete, because a delete has no undo. The button names the action: Delete, not OK. Do not ask before an action that the user can reverse.
- Show progress after one second. Show the page count when it is known. Use the same kind of indicator for the same job.
- A slider changes the page while the finger moves.
- No helper text that repeats a label.

Android only:

- Draw behind the system bars. Keep buttons and drag targets out of the bar, cutout and back-gesture areas. The photo in corner review stays inside the gesture insets, and its corner handles exclude the system gestures, so that a corner drag never starts a back gesture.
- Support predictive back. Use the built-in transitions.
- Colours come from the wallpaper on Android 12 and later, and from our own scheme on older phones.
- A top bar has at most two icon buttons. More page actions go in a toolbar at the bottom.
- Snackbars report small results. Dialogs are for decisions.
- Grids fill the width with adaptive columns, so that tablets, foldables and landscape work.

iPhone only:

- Use the standard bars, sheets and menus with no custom background. They get the current look of each iOS version without extra code.
- Put the main actions in the bottom half of the screen. Keep swipe-back working on every pushed screen.
- Use SF Symbols without circles around them. Use the standard symbol for Back, Close, Share, Delete and More.
- Camera and page editor are full-screen covers. Short choices are sheets. Never open a sheet on a sheet.
- A choice that follows an action is a confirmation dialog. A delete is at the top in the destructive style. An alert is for a problem.
- Never show an alert when the app starts.
- Titles have fewer than 15 characters where we choose the text.
- Use system haptics for their documented meaning only.

## Screens

Manual capture is the default on both phones.

| Screen | Android parts | iPhone parts |
| --- | --- | --- |
| **Scans** | Large flexible top app bar, adaptive grid of cards, extended floating button "Scan" that shrinks on scroll. On a turned phone: small top app bar | Navigation stack with a large title, adaptive grid, prominent "Scan" button in the bottom toolbar; `ContentUnavailableView` when empty |
| **Unfinished scan** | Card above the grid with Resume and Discard, beside the text in a wide window | Row above the grid with Resume and Discard |
| **Camera** | CameraX preview, our shutter, icon toggle buttons for torch and sound, close icon, page thumbnail, "Finish" text button | AVFoundation preview in a full-screen cover, our shutter, system buttons for torch and sound, Close, page thumbnail, "Finish" button |
| **Corner review** | Top app bar, our corner handles and magnifier, button row: Retake, Next page, Finish (filled). In a window that is wider than tall: no bar, back before the photo, title and buttons after it | Our corner handles and magnifier, bottom toolbar: Retake, Next Page, Finish (prominent) |
| **Scan detail** | Top app bar with Back, Select and More (dropdown menu: Rename, Manage pages, Delete scan); adaptive grid with an Add pages tile at the end; docked toolbar: Save JPEG, Save PDF (filled) | Navigation bar with Back, Select and More (menu: Rename, Manage Pages, Delete Scan last in red); adaptive grid with an Add Pages tile at the end; bottom toolbar: Save JPEG, Save PDF (prominent) |
| **Select pages** | Top app bar becomes Close, "3 selected", Select all; docked toolbar: Filter, Save JPEG, Save PDF | Navigation bar becomes Cancel, "3 Selected", Select All; bottom toolbar: Filter, Save JPEG, Save PDF |
| **Filter several pages** | Modal bottom sheet with a drag handle, filter thumbnails and slider, live page above it. In a wide window: modal side sheet, live page beside it | Sheet at medium height with a grabber, filter thumbnails and slider, live page above it |
| **Page editor** | Full-screen dark page, top app bar with Close and More, `HorizontalPager` with our zoom, connected button group Before / After, icon buttons for Rotate, Strength and Apply to all, filter thumbnails, slider | Full-screen cover, paged scroll view with our zoom, segmented control Before / After, bottom toolbar: Rotate, Strength, More with Use for New Scans, Apply to All; filter thumbnails, slider, Done (prominent) at the top right, because large text moves it into an overflow menu at the bottom |
| **Manage pages** | List with drag handles and a delete icon on each row | `List` in edit mode: drag to move, our own minus button to delete, with a confirmation |
| **Rename** | Dialog with one text field, Cancel and Save. On a turned phone the buttons are beside the field. A tap beside the dialog keeps it open, so a typed name is not lost | Alert with one text field, Cancel and Save |
| **Delete a page or a scan** | Dialog: "Delete this scan?", Cancel, Delete | Confirmation dialog with a destructive Delete and Cancel |
| **Save PDF** | System "Save to" screen (`CreateDocument`) | System file exporter |
| **Save JPEG** | Gallery through `MediaStore` | Photos with add-only access |
| **Progress** | Linear indicator with "Page 2 of 5" | `ProgressView` with "Page 2 of 5" |
| **Saved** | Snackbar and the confirm haptic | One line above the toolbar and the success haptic |
| **Could not save** | Dialog that says what failed, with Retry | Alert that says what failed, with Retry |

A new one-page scan opens in the page editor with Save JPEG and Save PDF there, in place of Done.

### Choices where a guide leaves room

- Material prefers no overflow menu in a top app bar. Scan detail has one, because Rename, Manage pages and Delete scan are rare and a bottom toolbar with all of them would hide the two save buttons.
- Material warns against a toolbar beside other floating parts. Only Scans has a floating button, and it has no toolbar.
- Both guides prefer that the app follows the light or dark setting. Both allow a dark screen for photos, which is why only the photo screens are dark.
- Apple asks for the iPhone's Camera Control button and for Undo. The old app has neither. They come after the first release.

## Pages to open

Add `.md` to an Apple address, or `.md.txt` to a `developer.android.com` address, for plain text. `m3.material.io` needs a browser. All of these were read on 2027-01-01.

Apple, under `https://developer.apple.com/design/human-interface-guidelines/`: `designing-for-ios`, `layout`, `toolbars`, `collections`, `buttons`, `menus`, `sheets`, `action-sheets`, `alerts`, `sliders`, `segmented-controls`, `progress-indicators`, `loading`, `feedback`, `playing-haptics`, `privacy`, `camera-control`, `dark-mode`, `color`, `typography`, `text-fields`, `drag-and-drop`, `gestures`, `undo-and-redo`.

Material 3, under `https://m3.material.io/components/`, each with `/guidelines`: `app-bars`, `toolbars`, `extended-fab`, `cards`, `button-groups`, `icon-buttons`, `sliders`, `bottom-sheets`, `side-sheets`, `menus`, `dialogs`, `snackbar`, `progress-indicators`.

Android, under `https://developer.android.com/design/ui/mobile/guides/`: `layout-and-content/edge-to-edge`, `layout-and-content/adapt-layout`, `patterns/predictive-back`, `styles/color`, `styles/themes`, `foundations/translate-designs`. Compose lint: `https://developer.android.com/develop/ui/compose/tooling/lint`.
