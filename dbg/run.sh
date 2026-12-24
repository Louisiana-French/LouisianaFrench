adb shell dumpsys activity | grep -i "mShowDialogs\|mShowing"
node .agents/skills/verify-app/scripts/lfv.mjs up
adb shell dumpsys activity | grep -i "mShowDialogs"
adb shell settings get global hide_error_dialogs
for f in a b c; do maestro test dbg/$f.yaml 2>&1 | grep -v "^$" | tail -30; echo "=== $f"; adb shell uiautomator dump /sdcard/w.xml >/dev/null; adb shell cat /sdcard/w.xml | grep -oE '(text|resource-id|content-desc)="[^"]+"' | head -40; adb logcat -d | grep -c "ANR in"; done
exit 1
