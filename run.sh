#!/bin/bash
# bash run.sh <plain|apple>
mkdir -p out; sw_vers | tee out/system.txt; csrutil status | tee -a out/system.txt
ID=$(gh api "repos/$GITHUB_REPOSITORY/releases?per_page=50" --jq ".[] | select(.tag_name==\"mac-screen-sharing-keys\") | .assets[] | select(.name==\"tools.zip\") | .id")
gh api -H "Accept: application/octet-stream" "repos/$GITHUB_REPOSITORY/releases/assets/$ID" > tools.zip && ditto -x -k tools.zip . && chmod +x input-* tap probe || exit 1
P=$$; CHAIN=""; while [ "$P" -gt 1 ]; do CHAIN="$CHAIN
$(ps -o comm= -p $P)"; P=$(ps -o ppid= -p $P | tr -d ' '); done
for db in "/Library/Application Support/com.apple.TCC/TCC.db" "$HOME/Library/Application Support/com.apple.TCC/TCC.db"; do
  printf '%s\n' "$PWD/input-sale" "$PWD/input-next" "$PWD/input-lab" "$PWD/tap" "$PWD/probe" /bin/bash "$(which node)" /usr/sbin/screencapture $CHAIN | grep '^/' | sort -u | while read -r client; do
    for service in kTCCServiceAccessibility kTCCServicePostEvent kTCCServiceListenEvent kTCCServiceScreenCapture; do
      sudo sqlite3 "$db" "INSERT OR REPLACE INTO access (service,client,client_type,auth_value,auth_reason,auth_version,indirect_object_identifier,flags) VALUES('$service','$client',1,2,4,1,'UNUSED',0);" 2>&1 | tee -a out/tcc.txt; done; done
  for client in com.apple.screensharing.agent com.apple.RemoteDesktopAgent com.apple.screensharing; do for service in kTCCServicePostEvent kTCCServiceScreenCapture kTCCServiceAccessibility; do
      sudo sqlite3 "$db" "INSERT OR REPLACE INTO access (service,client,client_type,auth_value,auth_reason,auth_version,indirect_object_identifier,flags) VALUES('$service','$client',0,2,4,1,'UNUSED',0);" 2>&1 | tee -a out/tcc.txt; done; done
done
sudo pkill tccd; pkill tccd; sleep 2
if [ "$1" = apple ]; then
  export WHO=$(whoami) WORD=Test-word-1; sudo dscl . -passwd "/Users/$WHO" "$WORD"
  sudo launchctl enable system/com.apple.screensharing; sudo launchctl load -w /System/Library/LaunchDaemons/com.apple.screensharing.plist
  sudo /System/Library/CoreServices/RemoteManagement/ARDAgent.app/Contents/Resources/kickstart -activate -configure -access -on -users "$WHO" -privs -all -restart -agent 2>&1 | tee out/service.txt
  sleep 3; nc -z 127.0.0.1 5900 && echo "service answers" | tee -a out/service.txt
fi
node drive.mjs "$1" 2>&1 | tee "out/result-$1.jsonl"
