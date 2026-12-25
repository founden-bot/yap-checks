#!/bin/bash
set -x
mkdir -p out; sw_vers | tee out/system.txt; csrutil status | tee -a out/system.txt
for f in probe viewer; do swiftc -O $f.swift -o $f-bin 2>>out/build.log || { cat out/build.log; exit 1; }; done
make_app() { # name, bundle id
  local d="/Applications/$1.app/Contents"; mkdir -p "$d/MacOS"; cp viewer-bin "$d/MacOS/viewer"
  printf '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleName</key><string>%s</string><key>CFBundleExecutable</key><string>viewer</string><key>CFBundleIdentifier</key><string>%s</string><key>CFBundlePackageType</key><string>APPL</string><key>NSHighResolutionCapable</key><true/></dict></plist>' "$1" "$2" > "$d/Info.plist"
  codesign -s - -f "/Applications/$1.app"
}
make_app "Viewer One" test.viewer.one; make_app "Viewer Two" test.viewer.two; make_app "Other App" test.other.app; make_app "Plain App" test.plain.app
BUNDLE=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' /Applications/Yap.app/Contents/Info.plist)
# The two permissions a person gives Yap, given here as they would be.
for db in "/Library/Application Support/com.apple.TCC/TCC.db" "$HOME/Library/Application Support/com.apple.TCC/TCC.db"; do
  for service in kTCCServiceAccessibility kTCCServiceMicrophone kTCCServicePostEvent kTCCServiceListenEvent; do
    sudo sqlite3 "$db" "INSERT OR REPLACE INTO access (service,client,client_type,auth_value,auth_reason,auth_version,indirect_object_identifier,flags) VALUES('$service','$BUNDLE',0,2,4,1,'UNUSED',0);" 2>&1 | tee -a out/tcc.txt
  done
done
sudo pkill tccd; pkill tccd
defaults write com.apple.dock mru-spaces -bool false; killall Dock; sleep 4
# No test machine counts as an install.
launchctl setenv YAP_APP_STEPS off
(log stream --style compact --predicate '(process == "Dock" AND eventMessage CONTAINS[c] "space") OR (process == "WindowServer" AND eventMessage CONTAINS[c] "front")' > out/system-log.txt 2>&1 &)
node drive.mjs 2>&1 | tee out/drive.txt
CODE=${PIPESTATUS[0]}
cp -R "$HOME/Library/Application Support/Yap/health"* out/ 2>/dev/null; ls "$HOME/Library/Application Support/Yap" > out/yap-folder.txt
exit $CODE
