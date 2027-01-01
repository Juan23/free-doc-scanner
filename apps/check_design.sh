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

# Finds a string that starts on the line after `Text(`, `text =` or `contentDescription =`.
ban_split_text() {
  local message=$1 pattern=$2 found
  found=$(find android -name '*.kt' -not -path '*/build/*' -not -path '*/test/*' -not -path '*/androidTest/*' -exec awk '
      FNR == 1 { open = 0 }
      open { line = $0; sub(/^[ \t]*/, "", line); print FILENAME ":" FNR ":Text(" line }
      { open = /(^|[^A-Za-z])(Text\(|text *=|contentDescription *=)[ \t]*$/ }' {} + |
    grep -E "$pattern" | grep -vE 'design-ok: .+' || true)
  if [[ -n $found ]]; then
    printf '%s\n%s\n\n' "$message" "$found"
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

# The root file configures no module. Every module file needs the three settings.
check_gradle_warnings() {
  local file setting files
  files=$(find android -mindepth 2 -name build.gradle.kts -not -path '*/build/*')
  for file in ${files:-android/app/build.gradle.kts}; do
    for setting in warningsAsErrors abortOnError allWarningsAsErrors; do
      if ! grep -qsE "^ *$setting(\.set\(true\)| *= *true)" "$file"; then
        printf 'Every warning is an error: set %s = true in %s.\n\n' "$setting" "$file"
        failed=1
      fi
    done
  done
}

# The setting on the project covers every target. A setting on one target leaves the others out.
check_xcode_warnings() {
  local file files missing
  files=$(find ios -name project.pbxproj -not -path '*/build/*')
  for file in ${files:-ios/project.pbxproj}; do
    missing=$(awk '
      / = \{$/ { object = $1 }
      /isa = PBXProject;/ { project = 1 }
      project && /buildConfigurationList = / { list = $3; project = 0 }
      /isa = XCBuildConfiguration;/ { configuration = object }
      /SWIFT_TREAT_WARNINGS_AS_ERRORS = YES;/ { strict[configuration] = 1 }
      /isa = XCConfigurationList;/ { ours = object == list }
      ours && /^[ \t]*[0-9A-Fa-f]+ \/\* .* \*\/,$/ { names[$1] = $3 }
      END {
        for (id in names) { count++; if (!(id in strict)) print names[id] }
        if (!count) print "every configuration"
      }' "$file" 2>/dev/null || echo "every configuration")
    if [[ -n $missing ]]; then
      printf 'Every warning is an error: set SWIFT_TREAT_WARNINGS_AS_ERRORS = YES on the project, not on a target, for: %s. (%s)\n\n' \
        "$(paste -s -d ' ' - <<<"$missing")" "$file"
      failed=1
    fi
  done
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
  # A string with a letter outside its $name and ${expression} parts, also as one branch of an if, a when or a ?:.
  local words='(.*(\)|\belse|\?:|->) *)?"(\$\{[^}"]*\}|\$[A-Za-z_][A-Za-z0-9_]*\b|\\.|[^"$\\A-Za-z])*[A-Za-z]'
  ban "Put the text in strings.xml." "(\bText\(|\btext *= *|contentDescription *= *)$words" - --exclude-dir=test --exclude-dir=androidTest "${kotlin[@]}"
  ban_split_text "Put the text in strings.xml." "^[^:]*:[0-9]+:Text\($words"
  ban "The screen must turn and resize." 'android:screenOrientation' - "${manifest[@]}"
  check_network_permission INTERNET
  check_network_permission ACCESS_NETWORK_STATE
  ban "We have our own camera, which starts in manual." 'mlkit.*document-?scanner' - --include='*.kt' --include='*.kts' --include='*.toml' android
  ban "Every warning is an error." '(warningsAsErrors|abortOnError|allWarningsAsErrors)(\.set\(| *= *)false' - "${gradle[@]}"
  check_gradle_warnings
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
    --include='*.pbxproj' --include='*.xcconfig' ios
  check_xcode_warnings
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
