#!/usr/bin/env bash
# Proves that check_design.sh passes a good app and refuses each mistake. Runs on macOS and Linux.
set -euo pipefail
cd "$(dirname "$0")"

sample=$(mktemp -d)
trap 'rm -rf "$sample"' EXIT
failed=0

# An app that keeps every rule.
good_app() {
  rm -rf "${sample:?}"/*
  cp check_design.sh find_fixed_text.py "$sample/"
  mkdir -p "$sample/android/app" "$sample/ios/App.xcodeproj"
  printf '%s\n' 'warningsAsErrors = true' 'abortOnError = true' 'allWarningsAsErrors.set(true)' >"$sample/android/app/build.gradle.kts"
  printf '%s\n' '<uses-permission' '  android:name="android.permission.INTERNET"' '  tools:node="remove" />' \
    '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" tools:node="remove" />' >"$sample/android/app/AndroidManifest.xml"
  cat >"$sample/android/app/Scans.kt" <<'KOTLIN'
Text(stringResource(R.string.scans), Modifier.testTag("scans"))
Text("$count")
Text("$page / ${pages.size}")
Text("($count)", Modifier.testTag("count"))
Text(if (mode == "dark") stringResource(R.string.dark) else "$count")
Text(
    when (name) {
        "first", "second" -> stringResource(R.string.first)
        else -> "${names["other"]}"
    },
)
val text = stringResource(R.string.scans)
Text(pages.first { it.id == "cover" }.title)
Text(
    when {
        "dark" == mode && on -> stringResource(R.string.dark)
        mode in "light" && on -> stringResource(R.string.light)
        else -> "$count"
    },
)
Icon(Icons.Default.Close, stringResource(R.string.close), Modifier.testTag("close"))
Image(painter, null, contentScale = ContentScale.Fit)
Intent.createChooser(Intent(Intent.ACTION_SEND).apply { type = "application/pdf" }, null)
Text(stringResource(R.string.scans), Modifier.semantics { testTag = "title" })
Text(text = count, modifier = Modifier.clickable { open("scan") })
Text(String.format("%d / %1\$s", page, pages))
Text(buildString { append(count); append(pages.first { it.id == "cover" }.title) })
log("Not on the screen, text=$count")
// Text("Save")
Text(if (saving) stringResource(R.string.saving) else stringResource(R.string.save), Modifier.testTag("save"))
Text(
    stringResource(R.string.scans),
)
Text("OK") // design-ok: sample
KOTLIN
  : >"$sample/ios/Localizable.xcstrings"
  echo 'Text("Scans")' >"$sample/ios/Scans.swift"
  xcode_project YES YES "" >"$sample/ios/App.xcodeproj/project.pbxproj"
}

# xcode_project <project's Debug> <project's Release> <app target's Debug and Release>
xcode_project() {
  setting() { if [[ -n $1 ]]; then printf '\t\t\t\tSWIFT_TREAT_WARNINGS_AS_ERRORS = %s;\n' "$1"; fi; }
  configuration() { printf '\t\t%s /* %s */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n' "$1" "$2"; setting "$3"; printf '\t\t\t};\n\t\t\tname = %s;\n\t\t};\n' "$2"; }
  list() { printf '\t\t%s /* List */ = {\n\t\t\tisa = XCConfigurationList;\n\t\t\tbuildConfigurations = (\n\t\t\t\t%s /* Debug */,\n\t\t\t\t%s /* Release */,\n\t\t\t);\n\t\t};\n' "$1" "$2" "$3"; }
  printf '\t\tA0 /* App */ = {\n\t\t\tisa = PBXNativeTarget;\n\t\t\tbuildConfigurationList = A1 /* List */;\n\t\t};\n'
  printf '\t\tB0 /* Project object */ = {\n\t\t\tisa = PBXProject;\n\t\t\tbuildConfigurationList = B1 /* List */;\n\t\t};\n'
  configuration A2 Debug "$3"
  configuration A3 Release "$3"
  configuration B2 Debug "$1"
  configuration B3 Release "$2"
  list A1 A2 A3
  list B1 B2 B3
  printf '\t\tC0 /* Model */ = {\n\t\t\tisa = XCVersionGroup;\n\t\t\tchildren = (\n\t\t\t\tC1 /* Model.xcdatamodel */,\n\t\t\t);\n\t\t};\n'
}

expect() {
  local wanted=$1 name=$2 report
  if report=$("$sample/check_design.sh"); then outcome=passes; else outcome=refused; fi
  if [[ $outcome != "$wanted" ]]; then
    printf 'FAIL  %s: expected "%s"\n%s\n' "$name" "$wanted" "$report"
    failed=1
  fi
}

# refuses <file> <line that breaks a rule>
refuses() {
  good_app
  printf '%b\n' "$2" >>"$sample/$1"
  expect refused "$2"
}

good_app
expect passes "a good app"

good_app
mv "$sample/ios/App.xcodeproj" "$sample/ios/Doc Scanner.xcodeproj"
mv "$sample/android/app" "$sample/android/doc scanner"
expect passes "a good app with a space in its folders"

readonly SCREEN=android/app/Scans.kt MANIFEST=android/app/AndroidManifest.xml SWIFT=ios/Scans.swift
refuses $SCREEN 'Text("Save")'
refuses $SCREEN 'Text("$count selected")'
refuses $SCREEN 'Text("${scans.size} selected")'
refuses $SCREEN 'Text(\n    "Save",\n)'
refuses $SCREEN 'Text(if (saving) "Saving" else "Save")'
refuses $SCREEN 'Text(if (saving) stringResource(R.string.saving) else "Save")'
refuses $SCREEN 'Text(\n    if (saving) "Saving" else "Save",\n)'
refuses $SCREEN 'Text("$count ${if (count == 1) "page" else "pages"}")'
refuses $SCREEN 'contentDescription = "${if (flash) "Flash on" else "Flash off"}"'
refuses $SCREEN 'Text(name ?: "Untitled")'
refuses $SCREEN 'Text(\n    name\n        ?: "Untitled",\n)'
refuses $SCREEN 'Text(\n    when (state) {\n        State.Saving -> "Saving"\n        else -> "$count"\n    },\n)'
refuses $SCREEN 'Text(when (state) {\n    State.Saving -> "$count"\n    else -> "Save"\n})'
refuses $SCREEN 'Text(\n    if (saving) {\n        "Saving"\n    } else {\n        "$count"\n    },\n)'
refuses $SCREEN 'Text(text = "Save")'
refuses $SCREEN 'val text =\n    if (saving)\n        "$count"\n    else\n        "Save"'
refuses $SCREEN 'contentDescription = if (flash) "Flash on" else "Flash off"'
refuses $SCREEN 'contentDescription =\n    "Take photo"'
refuses $SCREEN 'Text(name.ifEmpty { "Untitled" })'
refuses $SCREEN 'Text(page?.let { "Page $it" } ?: title)'
refuses $SCREEN 'Text(String.format("%d pages", count))'
refuses $SCREEN 'Text(buildString {\n    append("Page ")\n    append(number)\n})'
refuses $SCREEN 'Icon(Icons.Default.Close, "Close")'
refuses $SCREEN 'Icon(\n    Icons.Default.Close,\n    "Close",\n)'
refuses $SCREEN 'Image(painter, "Scanned page")'
refuses $SCREEN 'Image(painterResource(R.drawable.page), if (front) "Front" else "Back", Modifier)'
refuses $SCREEN 'snackbar.showSnackbar("Saved", actionLabel = undo)'
refuses $SCREEN 'snackbar.showSnackbar(saved, "Undo")'
refuses $SCREEN 'Intent.createChooser(intent, "Share the scan")'
refuses $SCREEN 'Modifier.clickable(onClickLabel = "Open the scan") {}'
refuses $SCREEN 'Color(0xFF000000)'
refuses $SCREEN 'fontSize = 12.sp'
refuses $SCREEN 'import androidx.compose.material.Button'
refuses $SCREEN 'BottomAppBar {}'
refuses $SCREEN 'android.widget.Toast.makeText(context, text, 0)'
refuses $MANIFEST '<activity android:screenOrientation="portrait" />'
refuses $MANIFEST '<uses-permission android:name="android.permission.INTERNET" android:maxSdkVersion="34" />'
refuses android/app/build.gradle.kts 'implementation("com.google.android.gms:play-services-mlkit-document-scanner:16.0.0")'
refuses android/app/build.gradle.kts 'warningsAsErrors = false'
refuses $SWIFT 'Color(red: 1, green: 0, blue: 0)'
refuses $SWIFT 'Text("a").font(.system(size: 12))'
refuses $SWIFT 'NavigationView { }'
refuses $SWIFT 'UIScreen.main.bounds'
refuses $SWIFT 'URLSession.shared'
refuses $SWIFT 'VNDocumentCameraViewController()'

good_app
: >"$sample/$MANIFEST"
expect refused "a manifest that does not remove a library's network permission"

good_app
mkdir "$sample/android/core"
echo 'plugins {}' >"$sample/android/core/build.gradle.kts"
expect refused "a second module without warnings as errors"

good_app
rm "$sample/ios/Localizable.xcstrings"
expect refused "an iPhone app without a string catalog"

good_app
xcode_project YES "" "" >"$sample/ios/App.xcodeproj/project.pbxproj"
expect refused "a Release configuration without warnings as errors"

good_app
xcode_project "" "" YES >"$sample/ios/App.xcodeproj/project.pbxproj"
expect refused "warnings as errors on one target only"

good_app
xcode_project YES YES NO >"$sample/ios/App.xcodeproj/project.pbxproj"
expect refused "a target that turns warnings as errors off"

if [[ $failed -eq 0 ]]; then echo "pass  design test"; fi
exit "$failed"
