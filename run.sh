#!/bin/bash
# A test machine of GitHub's allows this program and the helpers to hear and send keys; nobody's own Mac runs this.
[ -n "$GITHUB_ACTIONS" ] || { echo "only on a test machine"; exit 2; }
sw_vers -productVersion; chmod +x bin/*; xattr -cr bin; swiftc -O keys.swift -o keys 2>&1 | grep error: && exit 1
P=$$; CHAIN=""; while [ "$P" -gt 1 ]; do CHAIN="$CHAIN
$(ps -o comm= -p $P)"; P=$(ps -o ppid= -p $P | tr -d ' '); done
for db in "/Library/Application Support/com.apple.TCC/TCC.db" "$HOME/Library/Application Support/com.apple.TCC/TCC.db"; do
  printf '%s\n' "$PWD/keys" "$PWD/bin/hotkeys" "$PWD/bin/hotkeys-mas" /bin/bash $CHAIN | grep '^/' | sort -u | while read -r client; do
    for service in kTCCServiceAccessibility kTCCServicePostEvent kTCCServiceListenEvent; do
      sudo sqlite3 "$db" "INSERT OR REPLACE INTO access (service,client,client_type,auth_value,auth_reason,auth_version,indirect_object_identifier,flags) VALUES('$service','$client',1,2,4,1,'UNUSED',0);" >/dev/null 2>&1; done; done; done
sudo pkill tccd; pkill tccd; sleep 2
perl -e 'alarm shift; exec @ARGV' 330 "$PWD/keys" run "$PWD/bin/hotkeys" "$PWD/bin/hotkeys-mas"; code=$?
screencapture -x end.png; exit $code
