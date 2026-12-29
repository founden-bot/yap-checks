#!/bin/bash
mkdir -p out; sw_vers | tee out/system.txt; swiftc -O keys.swift -o keys 2>&1 | grep error
P=$$; CHAIN=""; while [ "$P" -gt 1 ]; do CHAIN="$CHAIN
$(ps -o comm= -p $P)"; P=$(ps -o ppid= -p $P | tr -d ' '); done
for db in "/Library/Application Support/com.apple.TCC/TCC.db" "$HOME/Library/Application Support/com.apple.TCC/TCC.db"; do
  printf '%s\n' "$PWD/keys" /bin/bash /usr/bin/osascript $CHAIN | grep '^/' | sort -u | while read -r client; do
    for service in kTCCServiceAccessibility kTCCServicePostEvent kTCCServiceListenEvent kTCCServiceScreenCapture; do
      sudo sqlite3 "$db" "INSERT OR REPLACE INTO access (service,client,client_type,auth_value,auth_reason,auth_version,indirect_object_identifier,flags) VALUES('$service','$client',1,2,4,1,'UNUSED',0);" >/dev/null 2>&1; done; done; done
sudo pkill tccd; pkill tccd; sleep 2
exec > >(tee out/result.txt) 2>&1
CMD=55:100000; CTL=59:40000; OPT=58:80000; SH=56:20000
seen() { ./keys windows; screencapture -x "out/$1.png"; }
echo "== 1 nobody listens: what each macOS shortcut does"; ./keys windows
./keys press $CMD 49; sleep 2; seen spotlight-free; ./keys press - 53; ./keys press - 53; sleep 1
./keys press $CTL 126; sleep 2; seen mission-free; ./keys press $CTL 126; sleep 2
echo "== 2 a listener that keeps them: does it get them, does macOS still act"
./keys tap 49,126,103,48,50,21,120,99 & T=$!; sleep 1
for what in "$CMD 49 spotlight" "$CTL 126 mission" "- 103 desktop" "$CMD 48 switcher" "$CMD 50 nextwindow" "$CMD,$SH 21 screenshot" "$CTL 120 menubar" "- 99 f3"; do set -- $what; echo "-- $3"; ./keys press $1 $2; sleep 1.5; seen "kept-$3"; ./keys press - 53; sleep .5; done
kill $T; sleep 1
echo "== 3 another app's own shortcut (Control + Option + K)"
./keys owner 40 6144 & O=$!; sleep 1; ./keys press $CTL,$OPT 40; sleep 1
echo "-- with a listener that keeps K"; ./keys tap 40 & T=$!; sleep 1; ./keys press $CTL,$OPT 40; sleep 1; kill $T; sleep .5
echo "-- does a second registration notice"; ./keys probe 40 6144; kill $O; sleep .5
./keys owner 40 6144 exclusive & O=$!; sleep 1; echo "-- first one exclusive"; ./keys probe 40 6144; kill $O; sleep .5
echo "== 4 a listener that came later keeps F6: does the first hear it, does the keyboard state show it"
./keys tap 999 & A=$!; sleep 1; ./keys tap 97 & B=$!; sleep 1; ./keys press - 97 400; sleep .5; ./keys taps; kill $A $B; sleep .5
echo "== 5 a key kept until it is let go and then given back"
./keys text & W=$!; sleep 2; ./keys tap 999 50 & T=$!; sleep 1; ./keys press - 50; sleep .3; ./keys press - 0; sleep .3; ./keys press $SH 50; sleep .3; ./keys press - 1; sleep 1; kill $T
echo "== 6 protected typing (secure input)"
./keys secure & S=$!; sleep 1; ./keys holder; ./keys tap 999 & T=$!; sleep 1; ./keys press - 0 300; ./keys press $CTL 40 300; sleep .5; kill $T $S $W; sleep .5
echo "== 7 where System Settings opens"
for link in "com.apple.Keyboard-Settings.extension?Shortcuts" "com.apple.Keyboard-Settings.extension?ShortcutsTab" "com.apple.preference.keyboard?Shortcuts"; do
  open "x-apple.systempreferences:$link"; sleep 5; screencapture -x "out/settings-$(echo "$link" | tr -c 'A-Za-z\n' '-').png"; osascript -e 'tell application "System Settings" to get name of anchors of current pane' 2>&1 | head -c 1500; echo; osascript -e 'tell application "System Settings" to quit'; sleep 2; done
osascript -e 'tell application "System Settings"' -e 'reveal anchor "Shortcuts" of pane id "com.apple.Keyboard-Settings.extension"' -e 'activate' -e 'end tell'; sleep 5; screencapture -x out/settings-reveal.png
echo "== 8 stored shortcuts"; defaults read com.apple.symbolichotkeys | head -30
pkill keys; exit 0
