#!/bin/bash
set -euo pipefail
[[ "$GITHUB_ACTIONS" = true && "$RUNNER_ENVIRONMENT" = github-hosted && "$RUNNER_OS" = macOS ]]
ID=$(node -p "require('./candidate.json').asset")
SHA=$(node -p "require('./candidate.json').sha256")
VERSION=$(node -p "require('./candidate.json').version")
gh api -H 'Accept: application/octet-stream' "repos/$GITHUB_REPOSITORY/releases/assets/$ID" > app.zip
printf '%s  app.zip\n' "$SHA" | shasum -a 256 -c -
ditto -x -k app.zip unpacked
APP=unpacked/Yap.app
test "$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist")" = "$VERSION"
codesign --verify --deep --strict "$APP"
spctl -a -vv --type exec "$APP"
test ! -e /Applications/Yap.app
mv "$APP" /Applications/Yap.app
echo "Verified signed $VERSION $SHA"
