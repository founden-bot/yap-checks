#!/bin/bash
# Choosing a dictation key in the whole Mac app, by hand: setup's key step and Settings, real key events, what the panel
# then says, what is saved, whether the app hears it when asked to check, and whether it dictates. Hands and eyes:
# .attachments/live-path/mac/hands.swift. Only on a test machine of GitHub's.
[ -n "$GITHUB_ACTIONS" ] || { echo "only on a test machine"; exit 2; }
set -uo pipefail
cd "$(dirname "$0")"; here="$PWD"; mkdir -p results; hands="$here/hands"; ID=co.founden.verba.desktop; data="$HOME/Library/Application Support/Yap"; bad=0
say() { echo "$(date -u +%H:%M:%S) $*"; }
shot() { screencapture -x "results/$1.png"; }
json() { python3 -c 'import json,sys
try: d=json.load(open(sys.argv[1]))
except Exception: d={}
print(eval(sys.argv[2]))' "$1" "$2" 2>/dev/null; }
verdict() { if [ "$2" = 1 ]; then say "PASS $1 | $3"; else bad=$((bad+1)); shot "failed-$bad"; say "FAIL $1 | $3"; fi; }
sed -i '' 's/seen.count > 80/seen.count > 500/' hands.swift; swiftc -O hands.swift -o hands || exit 1   # Settings shows more than 80 texts
HOMEBREW_NO_AUTO_UPDATE=1 brew install --cask blackhole-2ch >/dev/null 2>&1; sudo killall coreaudiod; sleep 4; "$hands" sound 'BlackHole 2ch' || say 'note: no sound cable'
ditto -x -k app.zip /Applications; app=/Applications/Yap.app; xattr -cr "$app"; say "macOS $(sw_vers -productVersion), $(codesign -dv "$app" 2>&1 | grep Signature)"
req=$(codesign -d -r- "$app" 2>&1 | sed -n 's/^.*designated => //p'); csreq -r="$req" -b req.bin; hex=$(xxd -p req.bin | tr -d '\n'); row="'$ID',0,2,3,1,X'$hex',NULL,NULL,'UNUSED',NULL,0"
cols='service,client,client_type,auth_value,auth_reason,auth_version,csreq,policy_id,indirect_object_identifier_type,indirect_object_identifier,indirect_object_code_identity,flags'
sudo sqlite3 '/Library/Application Support/com.apple.TCC/TCC.db' "insert or replace into access ($cols) values ('kTCCServiceAccessibility',$row);"
sqlite3 "$HOME/Library/Application Support/com.apple.TCC/TCC.db" "insert or replace into access ($cols) values ('kTCCServiceMicrophone',$row);"
sudo killall tccd 2>/dev/null; killall tccd 2>/dev/null; sleep 2
mkdir -p "$data"; printf '{"install":"%s"}' "$(uuidgen | tr 'A-F' 'a-f' | sed 's/^./f/')" > "$data/app-steps.json"
open "$app"
# What the panel shows: the texts and buttons between two texts that are always there.
between() { "$hands" texts Yap 2>/dev/null | python3 -c 'import sys
t=sys.stdin.read().strip().split(" | "); a,b=sys.argv[1:3]; on=False; out=[]
for x in t:
    if x.startswith(b): on=False
    if on: out.append(x)
    if x.startswith(a): on=True
print(" | ".join(out))' "$1" "$2"; }
settings() { between 'Press it while you hold the dictation key' 'Check my key'; }
setup() { between 'Hold this key when you want to talk' 'Speech model'; }
until_says() { local look=$1 want=$2 end=$((SECONDS+${3:-6})) t; while :; do t=$($look); echo "$t" | grep -qE "$want" && ! echo "$t" | grep -qE 'Checking|One moment' && break; [ $SECONDS -ge $end ] && break; sleep 0.25; done; echo "$t"; }
key() { json "$data/overlay-preferences.json" 'd.get("shortcut","Fn")'; }
stops() { grep -o '"input-stop"' "$data/health/events.json" 2>/dev/null | wc -l | tr -d ' '; }
dictates() { local try before; for try in 1 2; do before=$(stops); "$hands" press "$1" "$2" 1300; for i in $(seq 1 25); do [ "$(stops)" -gt "$before" ] && { sleep 2; return 0; }; sleep 0.2; done; sleep 4; done; return 1; }
for i in $(seq 1 90); do "$hands" has Yap 'Choose other keys' 1 >/dev/null && break; [ $((i % 15)) = 0 ] && { "$hands" dump Yap > "results/seen-$i.txt" 2>&1; "$hands" rebuild Yap; }; done; shot 1-setup; s=$(setup); echo "$s" | grep -q 'Choose other keys'; verdict 'setup asks for the key and offers another' $((1-$?)) "$s"
"$hands" click Yap 'Choose other keys' 3 >/dev/null; until_says setup 'Press the key or keys' >/dev/null
"$hands" press - 0 80; s=$(until_says setup 'you type with'); shot 2-setup-refused; echo "$s" | grep -q 'is a key you type with'; verdict 'setup refuses a letter alone, with what to do instead' $((1-$?)) "$s"
"$hands" press - 50,6 100; s=$(until_says setup 'Press it once'); shot 3-setup-saved; [ "$(key)" = 'Backquote+Z' ]; verdict 'in setup, the key left of 1 with Z is saved at the next try' $((1-$?)) "saved: $(key) | $s"
"$hands" press - 50,6 100; sleep 1.5; shot 4-setup-next
for i in $(seq 1 200); do [ "$(json "$data/app-steps.json" '"speech_ready" in d.get("steps",{})')" = True ] && break; sleep 2; done; say "speech model: $(json "$data/app-steps.json" '"speech_ready" in d.get("steps",{})')"
"$hands" click Yap Settings 15 >/dev/null; "$hands" has Yap 'Change dictation key' 15 >/dev/null || { shot x-failure; "$hands" dump Yap > results/seen-settings.txt 2>&1; say 'FAIL no key button in Settings'; exit 1; }
printf 'pressed\tsaved as\theard\tdictates\twhat it says\n' > results/keys.tsv
choose() { # name, modifiers, keys, expected value or "" , words of the refusal, first
  local name=$1 mods=$2 keys=$3 want=$4 words=$5 was now says heard=- works=-
  "$hands" click Yap 'Reset keys' 4 >/dev/null; until_says settings 'Press it once|It works' 4 >/dev/null; for b in Skip Cancel Done; do "$hands" click Yap $b 0 >/dev/null 2>&1 && break; done; sleep 0.3
  was=$(key); "$hands" click Yap 'Change dictation key' 4 >/dev/null; until_says settings 'Press the key or keys' 40 >/dev/null   # a dictation still being written on this slow machine: the panel says so and goes on by itself
  "$hands" press "$mods" "$keys" 100 ${6:-}
  if [ -z "$want" ]; then says=$(until_says settings "$words" 5); now=$(key); { echo "$says" | grep -qE "$words" && [ "$now" = "$was" ]; }; verdict "$name" $((1-$?)) "saved: $([ "$now" = "$was" ] && echo - || echo "$now") | says: $says"; "$hands" click Yap Cancel 1 >/dev/null 2>&1
  else says=$(until_says settings 'Press it once' 5); now=$(key); "$hands" press "$mods" "$keys" 100 ${6:-}; heard=no; until_says settings 'It works' 4 | grep -q 'It works' && heard=yes; "$hands" click Yap Done 1 >/dev/null 2>&1; sleep 0.4
    works=no; dictates "$mods" "$keys" && works=yes; [ "$now" = "$want" ] && [ $heard = yes ] && [ $works = yes ]; verdict "$name" $((1-$?)) "saved: $now | heard: $heard | dictates: $works | says: $says"; fi
  printf '%s\t%s\t%s\t%s\t%s\n' "$name" "$now" $heard $works "$says" >> results/keys.tsv; }
choose 'the key left of 1, US keyboard' - 50 Backquote ''
choose 'the key left of 1 with Z' - 50,6 Backquote+Z ''
choose 'the key left of 1 with Z, Z a moment earlier' - 6,50 Backquote+Z ''
choose 'the key left of 1, European keyboard' - 10 IntlBackslash ''
choose 'Control + the key left of 1' 59 50 Control+Backquote ''
choose 'Option + the key left of 1' 58 50 Alt+Backquote ''
choose 'Control + K' 59 40 Control+K ''
choose 'Control + Option' 59,58 - Control+Alt ''
choose 'Control + Option + K, Control let go first' 59,58 40 Control+Alt+K '' first
choose 'Shift + Command + minus' 56,55 27 Shift+Command+Minus ''
choose 'Control + comma' 59 43 Control+Comma ''
choose 'F5' - 96 F5 ''
choose 'F13' - 105 F13 ''
choose 'Fn + F6' 63 97 Fn+F6 ''
choose 'Fn' 63 - Fn ''
choose 'Control + number pad 5' 59 87 Control+Keypad5 ''
choose 'a letter alone' - 40 '' 'is a key you type with'
choose 'two letters' - 38,40 '' 'while you type'
choose 'Command + C' 55 8 '' 'copies everywhere'
choose 'Command + Space' 55 49 '' 'hands-free key|macOS uses'
choose 'Control + Right arrow (macOS: next desktop)' 59 124 '' 'macOS uses'
choose 'Shift + Command + 4 (macOS: screenshot)' 56,55 21 '' 'macOS uses'
"$hands" own 38 6144 & other=$!; sleep 1.5; choose 'Control + Option + J, registered by an app that names it nowhere: Yap hears it first' 59,58 38 Control+Alt+J ''; kill $other 2>/dev/null
"$hands" click Yap 'Change dictation key' 4 >/dev/null; until_says settings 'Press the key or keys' 5 >/dev/null; "$hands" press 59 124 100; s=$(until_says settings 'macOS uses' 5); shot 5-taken
"$hands" click Yap 'Use it for Yap anyway' 3 >/dev/null; s2=$(until_says settings 'Press it once' 5); shot 6-anyway; { [ "$(key)" = Control+Right ] && dictates 59 124; }; verdict 'a key of macOS, used for Yap anyway, dictates' $((1-$?)) "saved: $(key) | before: $s | after: $s2"
column -t -s "$(printf '\t')" results/keys.tsv | cut -c1-200; [ $bad = 0 ] && say 'ALL PASS' || say "$bad FAILED"; exit $((bad>0))
