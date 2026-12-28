#!/usr/bin/env bash
# ios-open.sh <app> <out dir> <times>: closes and opens the app many times, and times each one.
# Before Home is drawn the screen is one plain color, so its picture is a small file.
set -u
app=$1; out=$2; times=$3
udid=$(xcrun simctl create open 'iPhone 17' || xcrun simctl create open 'iPhone 16')
xcrun simctl boot "$udid" && xcrun simctl bootstatus "$udid" -b > /dev/null
xcrun simctl install "$udid" "$app"
data=$(xcrun simctl get_app_container "$udid" "$BUNDLE" data)
store="$data/Library/Application Support/$BUNDLE/RCTAsyncLocalStorage_V1"; mkdir -p "$store"
now=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
cat > "$store/manifest.json" <<J
{"lf_default_language":"kreole","lf_has_selected_language":"true","lf_lesson_progress":"{\"kreole:kreole_u01_l01\":{\"completed\":true,\"completedAt\":\"$now\"}}","lf_profile_kreole":"{\"username\":\"Player\",\"xp\":150,\"streak\":1,\"lastStudyDate\":\"$now\"}"}
J
slow=0
for n in $(seq 1 "$times"); do
  xcrun simctl terminate "$udid" "$BUNDLE" 2> /dev/null
  sleep "$(python3 -c 'import random; print(round(random.uniform(0, 1.5), 2))')"
  t0=$(python3 -c 'import time; print(time.time())')
  pid=$(xcrun simctl launch "$udid" "$BUNDLE" | awk '{print $NF}')
  drawn=no
  while :; do
    xcrun simctl io "$udid" screenshot "$out/now.png" > /dev/null 2>&1
    size=$(stat -f %z "$out/now.png"); s=$(python3 -c "import time; print(round(time.time() - $t0, 1))")
    [ "$size" -gt 250000 ] && { drawn=yes; break; }
    python3 -c "import sys; sys.exit(0 if $s > 25 else 1)" && break
  done
  echo "open $n: drawn=$drawn after ${s}s (picture ${size} bytes, load $(sysctl -n vm.loadavg))" | tee -a "$out/result.txt"
  [ "$n" = 1 ] && cp "$out/now.png" "$out/first.png"
  if [ "$drawn" = no ]; then
    slow=$((slow + 1)); cp "$out/now.png" "$out/stuck-$n.png"
    sample "$pid" 3 -file "$out/stuck-$n-sample.txt" > /dev/null 2>&1
    xcrun simctl spawn "$udid" log show --last 40s --style compact --predicate "processID == $pid" 2> /dev/null | tail -300 > "$out/stuck-$n-log.txt"
    sleep 30; xcrun simctl io "$udid" screenshot "$out/stuck-$n-30s-later.png" > /dev/null 2>&1
  fi
done
rm -f "$out/now.png"
echo "stuck $slow of $times" | tee -a "$out/result.txt"
