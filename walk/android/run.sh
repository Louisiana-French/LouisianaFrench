#!/usr/bin/env bash
# Each flow runs on its own, so one that fails does not hide the others.
set -u
mkdir -p "$LFV_EVIDENCE"
adb install -r "$LFV_APK" || exit 1
adb shell settings put secure show_ime_with_hard_keyboard 1
adb shell getprop ro.build.version.release > "$LFV_EVIDENCE/result.txt"; adb shell wm size >> "$LFV_EVIDENCE/result.txt"
failed=0
for flow in "$RUNNER_TEMP"/walker/walk/android/[0-9]*.yaml; do
  name=$(basename "$flow" .yaml)
  for try in 1 2; do
  adb reconnect offline >/dev/null 2>&1; adb wait-for-device; sleep 3
  if (cd "$LFV_EVIDENCE" && maestro test --test-output-dir "$LFV_EVIDENCE/$name-log" "$flow") > "$LFV_EVIDENCE/$name.log" 2>&1; then r=passed; else r=FAILED; adb exec-out screencap -p > "$LFV_EVIDENCE/$name-stopped-here.png"; fi
  # The emulator drops off adb now and then. That says nothing about the app.
  if [ $r = passed ] || ! grep -rqsE 'device offline|not found$|DeviceServerDied' "$LFV_EVIDENCE/$name.log" "$LFV_EVIDENCE/$name-log" --include='*.log'; then break; fi
  [ $try = 1 ] && { echo "$name lost the emulator, again" | tee -a "$LFV_EVIDENCE/result.txt"; rm -rf "$LFV_EVIDENCE/$name-log"; }
  done
  echo "$name $r" | tee -a "$LFV_EVIDENCE/result.txt"; [ $r = passed ] || failed=1; [ $r = passed ] || tail -25 "$LFV_EVIDENCE/$name.log"
  if [ "$name" = 5-week ]; then adb shell uiautomator dump /sdcard/w.xml >/dev/null; adb shell cat /sdcard/w.xml | grep -o 'WEEK PROOF[^"]*' | tr -s '&#10;' '\n' >> "$LFV_EVIDENCE/result.txt" || true; fi
done
exit $failed
