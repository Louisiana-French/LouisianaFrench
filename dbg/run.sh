freeze() {
  adb logcat -c; adb shell input keyevent HOME; sleep 5
  pid=$(adb shell pidof com.google.android.apps.nexuslauncher); echo "launcher pid $pid"
  adb root >/dev/null; sleep 3; adb shell kill -STOP $pid
  adb shell input tap 540 1200; sleep 1; adb shell input tap 540 1300; sleep 1; adb shell input swipe 540 1800 540 700; sleep 20
  adb shell dumpsys window windows | grep -iE "Application Not Responding|mCurrentFocus" | head
  adb shell uiautomator dump /sdcard/w.xml; adb shell cat /sdcard/w.xml | grep -oE 'text="[^"]*respond[^"]*"'
  adb logcat -d | grep -E "ANR in|Killing .*nexuslauncher" | head -4
  echo "launcher pid now $(adb shell pidof com.google.android.apps.nexuslauncher)"
  adb shell kill -CONT $pid; sleep 3; adb shell am force-stop com.google.android.apps.nexuslauncher; sleep 5
}
echo "### default"; freeze
echo "### setting only"; adb shell settings put global hide_error_dialogs 1; freeze
echo "### setting and night mode"; adb shell "cmd uimode night yes; cmd uimode night no"; freeze
exit 0
