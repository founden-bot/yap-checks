#!/bin/bash
set -x
mkdir -p out; sw_vers | tee out/system.txt
for f in probe viewer; do swiftc -O $f.swift -o $f-bin || exit 1; done
d="/Applications/Viewer One.app/Contents"; mkdir -p "$d/MacOS"; cp viewer-bin "$d/MacOS/viewer"
printf '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleName</key><string>Viewer One</string><key>CFBundleExecutable</key><string>viewer</string><key>CFBundleIdentifier</key><string>test.viewer.one</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>' > "$d/Info.plist"
codesign -s - -f "/Applications/Viewer One.app"
npm i --no-audit --no-fund electron@44.4.3 electron-window-glass@1.0.0 node-api-headers >/dev/null 2>&1 || exit 1
node node_modules/electron/install.js; ls node_modules/electron/dist
INC=$(node -p "require('node-api-headers').include_dir"); clang++ -O2 -std=c++17 -fobjc-arc -bundle -undefined dynamic_lookup -DNAPI_VERSION=8 -I "$INC" -framework AppKit behavior.mm -o behavior.node || exit 1
for K in regular agent; do cp -R node_modules/electron/dist/Electron.app /Applications/Lab-$K.app; P=/Applications/Lab-$K.app/Contents/Info.plist
  [ $K = agent ] && /usr/libexec/PlistBuddy -c 'Add LSUIElement bool true' $P; /usr/libexec/PlistBuddy -c "Set CFBundleIdentifier test.lab.$K" $P; codesign -s - -f --deep /Applications/Lab-$K.app 2>&1 | tail -1; done
set +x
defaults write com.apple.dock mru-spaces -bool false; killall Dock; sleep 3
desk() { ./probe-bin state | node -p "const s=JSON.parse(require('fs').readFileSync(0));s.space===s.spaces[0].id?'home':'full'"; }
to() { for i in 1 2 3 4; do [ "$(desk)" = $1 ] && return; [ $1 = home ] && ./probe-bin arrow left || ./probe-bin arrow right; sleep 1.5; done; }
look() { echo "   on $(desk): $(./probe-bin lab)"; }
open -a "/Applications/Viewer One.app"; sleep 6
for RUN in "regular as-published" "agent as-published" "agent skip" "regular wait" "regular again" "agent panel" "regular panel" "agent nowindow" "regular nowindow"; do set -- $RUN
  for START in home full; do to $START; export LAB_OUT="$PWD/out/lab.txt" LAB_KIND="$2"; : > "$LAB_OUT"
  /Applications/Lab-$1.app/Contents/MacOS/Electron "$PWD" > out/electron.txt 2>&1 & PID=$!
  for i in $(seq 24); do grep -q ready "$LAB_OUT" && break; sleep 0.5; done
  echo "===== $1 app, $2, started on $START"; cat "$LAB_OUT"; look; to home; look; to full; look
  kill $PID; wait $PID 2>/dev/null; done
done
