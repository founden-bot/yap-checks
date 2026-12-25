#!/bin/bash
# app.txt: an https address (the public download), or draft:<tag>:<file> (a build kept in a draft of this repository).
set -ex
SOURCE=$(cat app.txt)
case "$SOURCE" in
  draft:*) TAG=$(echo "$SOURCE" | cut -d: -f2); FILE=$(echo "$SOURCE" | cut -d: -f3)
    ID=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=50" --jq ".[] | select(.tag_name==\"$TAG\") | .assets[] | select(.name==\"$FILE\") | .id")
    gh api -H "Accept: application/octet-stream" "repos/$GITHUB_REPOSITORY/releases/assets/$ID" > app.zip ;;
  *) curl -fsSL "$SOURCE" -o app.zip ;;
esac
shasum -a 256 app.zip
ditto -x -k app.zip unpacked
rm -rf /Applications/Yap.app; mv unpacked/Yap.app /Applications/Yap.app
xattr -dr com.apple.quarantine /Applications/Yap.app || true
/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' /Applications/Yap.app/Contents/Info.plist
# overlay.txt: files put over the app's own (draft:<tag>:<file>, a zip of Contents/Resources/app).
if [ -f overlay.txt ]; then
  TAG=$(cut -d: -f2 overlay.txt); FILE=$(cut -d: -f3 overlay.txt)
  ID=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=50" --jq ".[] | select(.tag_name==\"$TAG\") | .assets[] | select(.name==\"$FILE\") | .id")
  gh api -H "Accept: application/octet-stream" "repos/$GITHUB_REPOSITORY/releases/assets/$ID" > overlay.zip
  shasum -a 256 overlay.zip; ls /Applications/Yap.app/Contents/Resources | head; ditto -x -k overlay.zip /Applications/Yap.app/Contents/Resources/app
fi
# agent.txt: the same app, made one that never has a Dock icon (its own signature is replaced by an ad hoc one).
if [ -f agent.txt ]; then
  /usr/libexec/PlistBuddy -c 'Add LSUIElement bool true' /Applications/Yap.app/Contents/Info.plist
  printf '<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/><key>com.apple.security.device.audio-input</key><true/></dict></plist>' > ad-hoc.plist
  codesign -f --deep -s - --entitlements ad-hoc.plist /Applications/Yap.app 2>&1 | tail -2
fi
