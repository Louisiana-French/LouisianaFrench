L="node .agents/skills/verify-app/scripts/lfv.mjs"; A=com.louisianalanguages.app
$L up; $L tap 'desc:French, Louisiana French'; $L wait id:home-scroll 30
adb root >/dev/null; sleep 4; adb shell kill -STOP $(adb shell pidof $A)
adb shell input tap 540 1200; sleep 1; adb shell input tap 540 1300
$L wait id:home-plan-cta 30; echo "own app frozen, wait exit $?"
sleep 5; adb logcat -d | grep -E "ANR in $A|Killing .*$A" | head -4; echo "app pid now: $(adb shell pidof $A)"
$L open; echo "open exit $?"
exit 0
