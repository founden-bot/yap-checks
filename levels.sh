#!/bin/bash
# What lies under the windows on an ordinary desktop and on a full-screen one, on this macOS.
set -x
mkdir -p out; sw_vers | tee out/system.txt
for f in probe viewer; do swiftc -O $f.swift -o $f-bin || exit 1; done
d="/Applications/Viewer One.app/Contents"; mkdir -p "$d/MacOS"; cp viewer-bin "$d/MacOS/viewer"
printf '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleName</key><string>Viewer One</string><key>CFBundleExecutable</key><string>viewer</string><key>CFBundleIdentifier</key><string>test.viewer.one</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>' > "$d/Info.plist"
codesign -s - -f "/Applications/Viewer One.app"
sleep 3; echo HOME; ./probe-bin onscreen | tee out/home.txt
open -a "/Applications/Viewer One.app"; sleep 7; echo FULL; ./probe-bin state; ./probe-bin onscreen | tee out/full.txt
