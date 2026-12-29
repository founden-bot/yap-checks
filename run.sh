#!/bin/bash
# Only in an isolated hosted Mac job. Never interact with a working desktop.
set -o pipefail
[[ "$GITHUB_ACTIONS" = true && "$RUNNER_ENVIRONMENT" = github-hosted && "$RUNNER_OS" = macOS ]] || exit 1
mkdir -p out; sw_vers | tee out/system.txt
if [ "$1" = Electron ]; then npm init -y >/dev/null; npm install --silent electron@latest; node node_modules/electron/install.js; elif [ ! -d "/Applications/$1.app" ]; then
  case "$1" in "Brave Browser") brew install --cask -q brave-browser;; Opera) brew install --cask -q opera;; Vivaldi) brew install --cask -q vivaldi;; "Microsoft Edge") brew install --cask -q microsoft-edge;; *) brew install --cask -q google-chrome;; esac
fi
HELPER=/Applications/Yap.app/Contents/Resources/app/native/bin/input
# The permission a person gives Yap, given here to what starts its helper on this machine.
P=$$; CHAIN=""; while [ "$P" -gt 1 ]; do CHAIN="$CHAIN
$(ps -o comm= -p $P)"; P=$(ps -o ppid= -p $P | tr -d ' '); done
echo "$CHAIN" | tee out/chain.txt
for db in "/Library/Application Support/com.apple.TCC/TCC.db" "$HOME/Library/Application Support/com.apple.TCC/TCC.db"; do
  printf '%s\n' "$HELPER" /bin/bash "$(which node)" $CHAIN | grep '^/' | sort -u | while read -r client; do
    for service in kTCCServiceAccessibility kTCCServicePostEvent kTCCServiceListenEvent kTCCServiceScreenCapture; do
      sudo sqlite3 "$db" "INSERT OR REPLACE INTO access (service,client,client_type,auth_value,auth_reason,auth_version,indirect_object_identifier,flags) VALUES('$service','$client',1,2,4,1,'UNUSED',0);" 2>&1 | tee -a out/tcc.txt
    done
  done
done
sudo pkill tccd; pkill tccd; sleep 2
test -x "$HELPER" || exit 1
node drive.mjs "$@" 2>&1 | tee "out/result.jsonl"
