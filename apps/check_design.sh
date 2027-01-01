#!/usr/bin/env bash
# The design rules of DESIGN_RULES.md that a search can check. Runs on macOS and Linux.
set -euo pipefail
cd "$(dirname "$0")"

failed=0

# ban <message> <pattern> <pattern of a path or a line that is allowed, or -> <grep options and folder>...
ban() {
  local message=$1 pattern=$2 exempt=$3
  shift 3
  local found
  found=$(grep -rnE --exclude-dir=build --exclude-dir=.build --exclude-dir=DerivedData "$pattern" "$@" |
    grep -vE 'design-ok: .+' || true)
  if [[ $exempt != - ]]; then found=$(grep -vE "^[^:]*$exempt" <<<"$found" || true); fi
  if [[ -n $found ]]; then
    printf '%s\n%s\n\n' "$message" "$found"
    failed=1
  fi
}

# Finds a Text( call whose string starts on the next line.
ban_split_text() {
  local message=$1 pattern=$2 found
  found=$(find android -name '*.kt' -not -path '*/build/*' -not -path '*/test/*' -not -path '*/androidTest/*' -exec awk '
      FNR == 1 { open = 0 }
      open { line = $0; sub(/^[ \t]*/, "", line); print FILENAME ":" FNR ":Text(" line }
      { open = /(^|[^A-Za-z])Text\([ \t]*$/ }' {} + |
    grep -E "$pattern" | grep -vE 'design-ok: .+' || true)
  if [[ -n $found ]]; then
    printf '%s\n%s\n\n' "$message" "$found"
    failed=1
  fi
}

# need <message> <pattern> <grep options and folder>...
need() {
  local message=$1 pattern=$2
  shift 2
  if ! grep -rqE "$pattern" "$@"; then
    printf '%s\n\n' "$message"
    failed=1
  fi
}

# A library's manifest can add a permission, and only a removal in ours takes it out of the app.
check_network_permission() {
  local permission=$1 tags
  tags=$(find android -name AndroidManifest.xml -not -path '*/build/*' -exec cat {} + | tr '\n' ' ' |
    grep -oE "<uses-permission[^>]*android\.permission\.$permission\"[^>]*>" || true)
  if [[ -z $tags ]] || grep -qv 'tools:node="remove"' <<<"$tags"; then
    printf 'Scans stay on the phone: remove %s with tools:node="remove" in the manifest.\n\n' "$permission"
    failed=1
  fi
}

check_android() {
  local kotlin=(--include='*.kt' android) manifest=(--include=AndroidManifest.xml android) gradle=(--include='*.kts' android)
  local theme='/theme/'
  ban "Take colours from MaterialTheme.colorScheme." \
    '\bColor\((0x|red|[0-9])|\bColor\.(Black|White|Red|Green|Blue|Gray|LightGray|DarkGray|Yellow|Cyan|Magenta)\b' "$theme" "${kotlin[@]}"
  ban "Take text sizes from MaterialTheme.typography." 'fontSize *=|[0-9]\.sp\b' "$theme" "${kotlin[@]}"
  ban "Use Material 3, not Material 2." 'import androidx\.compose\.material\.[A-Z*]' - "${kotlin[@]}"
  ban "Material 3 replaced this part: use a connected button group or a toolbar." \
    '\b(SegmentedButton|SingleChoiceSegmentedButtonRow|MultiChoiceSegmentedButtonRow|BottomAppBar)\b' - "${kotlin[@]}"
  ban "Use a snackbar." 'android\.widget\.Toast' - "${kotlin[@]}"
  # A string with a letter outside its $name and ${expression} parts.
  local words='"(\$\{[^}"]*\}|\$[A-Za-z_][A-Za-z0-9_]*\b|\\.|[^"$\\A-Za-z])*[A-Za-z]'
  ban "Put the text in strings.xml." "(\bText\(|\btext *= *|contentDescription *= *)$words" - --exclude-dir=test --exclude-dir=androidTest "${kotlin[@]}"
  ban_split_text "Put the text in strings.xml." "^[^:]*:[0-9]+:Text\($words"
  ban "The screen must turn and resize." 'android:screenOrientation' - "${manifest[@]}"
  check_network_permission INTERNET
  check_network_permission ACCESS_NETWORK_STATE
  ban "We have our own camera, which starts in manual." 'mlkit.*document-?scanner' - --include='*.kt' --include='*.kts' --include='*.toml' android
  ban "Every warning is an error." '(warningsAsErrors|abortOnError|allWarningsAsErrors)(\.set\(| *= *)false' - "${gradle[@]}"
  need "Set warningsAsErrors = true in the lint block." '^ *warningsAsErrors *= *true' "${gradle[@]}"
  need "Set abortOnError = true in the lint block." '^ *abortOnError *= *true' "${gradle[@]}"
  need "Set allWarningsAsErrors = true for Kotlin." '^ *allWarningsAsErrors(\.set\(true\)| *= *true)' "${gradle[@]}"
}

check_ios() {
  local swift=(--include='*.swift' ios)
  local theme='/Theme\.swift:'
  ban "Take colours from the system." \
    '\b(Color|UIColor)\((red|white|hue|displayP3|\.sRGB|\.displayP3)|#colorLiteral' "$theme" "${swift[@]}"
  ban "Take text sizes from the system text styles." '\.system\(size:|UIFont\(.*size:|systemFont\(ofSize:' "$theme" "${swift[@]}"
  ban "SwiftUI replaced this part: use NavigationStack, confirmationDialog or alert." \
    '\b(NavigationView|ActionSheet|Alert)\b *[({]|\.actionSheet\(' - "${swift[@]}"
  ban "The screen must turn and resize." 'UIScreen\.main' - "${swift[@]}"
  ban "Scans stay on the phone." '\bURLSession\b|^ *import Network\b' - "${swift[@]}"
  ban "We have our own camera, which starts in manual." 'VNDocumentCameraViewController' - "${swift[@]}"
  if [[ -z $(find ios -name '*.xcstrings' -not -path '*/build/*' -not -path '*/DerivedData/*') ]]; then
    printf 'Put the text in a string catalog (.xcstrings).\n\n'
    failed=1
  fi
  ban "Every warning is an error." 'SWIFT_TREAT_WARNINGS_AS_ERRORS"?[ :=]+"?NO' - \
    --include='*.pbxproj' --include='*.xcconfig' --include='*.yml' ios
  need "Set SWIFT_TREAT_WARNINGS_AS_ERRORS to YES." 'SWIFT_TREAT_WARNINGS_AS_ERRORS"?[ :=]+"?YES' \
    --include='*.pbxproj' --include='*.xcconfig' --include='*.yml' ios
}

for platform in android ios; do
  if [[ -d $platform ]]; then
    "check_$platform"
  else
    echo "skip  $platform: no apps/$platform folder"
  fi
done

if [[ $failed -eq 0 ]]; then echo "pass  design"; fi
exit "$failed"
