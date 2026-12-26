#!/bin/bash
# bash run.sh "<browser app>|Electron": one dictation as the app does it, the helper on sale beside the next one.
mkdir -p out; sw_vers | tee out/system.txt
if [ "$1" = Electron ]; then npm init -y >/dev/null; npm install --silent electron@latest; node node_modules/electron/install.js; elif [ ! -d "/Applications/$1.app" ]; then
  case "$1" in "Brave Browser") brew install --cask -q brave-browser;; Opera) brew install --cask -q opera;; Vivaldi) brew install --cask -q vivaldi;; "Microsoft Edge") brew install --cask -q microsoft-edge;; *) brew install --cask -q google-chrome;; esac
fi
curl -fsSL https://yapapp.cc/downloads/Yap-0.7.93-mac-arm64.zip -o app.zip && ditto -x -k app.zip unpacked && rm -rf /Applications/Yap.app && mv unpacked/Yap.app /Applications/Yap.app || exit 1
xattr -dr com.apple.quarantine /Applications/Yap.app "/Applications/$1.app" 2>/dev/null
ID=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=50" --jq '.[] | select(.tag_name=="mac-browser-fields") | .assets[] | select(.name=="input-next.zip") | .id')
gh api -H "Accept: application/octet-stream" "repos/$GITHUB_REPOSITORY/releases/assets/$ID" > next.zip && ditto -x -k next.zip next && cp next/input-next /Applications/Yap.app/Contents/Resources/app/native/bin/input-next && chmod +x /Applications/Yap.app/Contents/Resources/app/native/bin/input-next || exit 1
HELPER=/Applications/Yap.app/Contents/Resources/app/native/bin/input
# The permission a person gives Yap, given here to what starts its helper on this machine.
P=$$; CHAIN=""; while [ "$P" -gt 1 ]; do CHAIN="$CHAIN
$(ps -o comm= -p $P)"; P=$(ps -o ppid= -p $P | tr -d ' '); done
echo "$CHAIN" | tee out/chain.txt
for db in "/Library/Application Support/com.apple.TCC/TCC.db" "$HOME/Library/Application Support/com.apple.TCC/TCC.db"; do
  printf '%s\n' "$HELPER" "$HELPER-next" /bin/bash "$(which node)" $CHAIN | grep '^/' | sort -u | while read -r client; do
    for service in kTCCServiceAccessibility kTCCServicePostEvent kTCCServiceListenEvent kTCCServiceScreenCapture; do
      sudo sqlite3 "$db" "INSERT OR REPLACE INTO access (service,client,client_type,auth_value,auth_reason,auth_version,indirect_object_identifier,flags) VALUES('$service','$client',1,2,4,1,'UNUSED',0);" 2>&1 | tee -a out/tcc.txt
    done
  done
done
sudo pkill tccd; pkill tccd; sleep 2
node drive.mjs "$@" 2>&1 | tee "out/result.jsonl"
