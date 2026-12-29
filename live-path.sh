#!/bin/bash
# The whole way of a new Mac visitor on the live site, in one run on a fresh machine: the app by a click on the live
# download page in Safari, macOS's own first-open question, dictations into TextEdit with the Fn key until the free try
# is used up by speech alone, the stop, the account made with the emailed code, the live Stripe checkout the app opens,
# and dictation afterwards. Nothing is paid. The app is the released one, unchanged. Two things a person does are set
# for it: the Microphone and Accessibility switches (this machine has no admin at its screen), and the microphone is a
# sound cable that carries a recorded sentence. The live site leaves Mac virtual machines out of its counts.
set -uo pipefail
cd "$(dirname "$0")"; here="$PWD"; mkdir -p results; T0=$(date +%s)
hands="$here/hands"; ID=co.founden.verba.desktop; data="$HOME/Library/Application Support/Yap"; note="$HOME/Desktop/note.txt"
say() { echo "$(date -u +%H:%M:%S) $*"; }
shot() { screencapture -x "results/$1.png" 2>/dev/null || true; }
fact() { printf '%s\t%s\n' "$1" "$2" >> results/report.tsv; }
json() { python3 -c 'import json,sys
try: d=json.load(open(sys.argv[1]))
except Exception: d={}
print(eval(sys.argv[2]))' "$1" "$2" 2>/dev/null; }
used() { json "$data/try.json" 'int(d.get("usedMs",0))'; }
finish() { sleep 8; say "steps the live site recorded: $(json "$data/app-steps.json" '", ".join(k+("" if v.get("sent",0)>0 else " (not confirmed)") for k,v in d.get("steps",{}).items())')"; }
die() { say "FAIL: $*"; fact failure "$*"; shot x-failure; "$hands" texts Yap 2>/dev/null | cut -c1-1500; tail -c 1500 "$data/health/events.json" 2>/dev/null; finish; exit 1; }

swiftc -O hands.swift -o hands || exit 1
defaults write com.apple.TextEdit NSQuitAlwaysKeepsWindows -bool false
say "macOS $(sw_vers -productVersion), $(sysctl -n hw.model), network $(curl -s --max-time 10 https://ipinfo.io/org)"
( while sleep 15; do screencapture -x "results/at-$(date -u +%H%M%S).png"; done ) 2>/dev/null & eyes=$!; trap 'kill $eyes 2>/dev/null' EXIT
# The microphone: a virtual sound cable that carries the recorded sentence.
HOMEBREW_NO_AUTO_UPDATE=1 brew install --cask blackhole-2ch >/dev/null 2>&1; sudo killall coreaudiod; sleep 5
"$hands" sound 'BlackHole 2ch' || die 'no sound cable'
python3 - <<'P'
import wave
r=wave.open('fixtures/sandbox-dictation.wav'); p=r.getparams(); f=r.readframes(r.getnframes())
for name,n in (('one',2),('long',20)):
    w=wave.open(f'{name}.wav','wb'); w.setparams(p); w.writeframes(f*n); w.close()
P
say "this shell may use the screen: $("$hands" trusted)"

# 1. The download, by a click in Safari on the live page.
open -a Safari https://yapapp.cc/download; sleep 12; shot 1-download-page
link=$("$hands" click Safari 'Get Yap for Mac*' 60) || { "$hands" texts Safari | cut -c1-1500; die 'the live download page shows no Mac download in Safari'; }
say "download page: $link (browser at $("$hands" pages Safari | sort -u | tr '\n' ' '))"; sleep 3; shot 2-clicked
"$hands" click Safari Allow 8 && say 'Safari asked whether yapapp.cc may download; allowed'
app=''; zip=''; for i in $(seq 1 90); do
  app=$(ls -d "$HOME"/Downloads/Yap*.app 2>/dev/null | head -1); zip=$(ls "$HOME"/Downloads/Yap*.zip 2>/dev/null | head -1)
  ls "$HOME"/Downloads/*.download >/dev/null 2>&1 || { [ -n "$app$zip" ] && break; }; sleep 2; done
shot 3-downloaded; ls -la "$HOME/Downloads" | tail -5
[ -z "$app$zip" ] && die 'the click left no Yap in Downloads'
if [ -z "$app" ]; then say "Safari left the zip closed; sha256 $(shasum -a 256 "$zip" | cut -c1-64)"; open "$zip"; for i in $(seq 1 30); do app=$(ls -d "$HOME"/Downloads/Yap*.app 2>/dev/null | head -1); [ -n "$app" ] && break; sleep 1; done; fi
[ -d "$app" ] || die 'the zip did not open'
sleep 3; version=$(defaults read "$app/Contents/Info" CFBundleShortVersionString)
say "downloaded Yap $version, $(codesign -dvvv "$app" 2>&1 | grep '^CDHash='), $(spctl -a -vv "$app" 2>&1 | tr '\n' ' ' | sed "s#$HOME##"), quarantined by: $(xattr -p com.apple.quarantine "$app" 2>/dev/null | cut -d';' -f3)"
fact version "$version"

# 2. The two switches of System Settings, and an install number we can look up afterwards.
req=$(codesign -d -r- "$app" 2>/dev/null | sed -n 's/^.*designated => //p'); csreq -r="$req" -b req.bin; hex=$(xxd -p req.bin | tr -d '\n')
row="'$ID',0,2,3,1,X'$hex',NULL,NULL,'UNUSED',NULL,0"
cols='service,client,client_type,auth_value,auth_reason,auth_version,csreq,policy_id,indirect_object_identifier_type,indirect_object_identifier,indirect_object_code_identity,flags'
sudo sqlite3 '/Library/Application Support/com.apple.TCC/TCC.db' "insert or replace into access ($cols) values ('kTCCServiceAccessibility',$row);" || die 'Accessibility could not be switched on'
sqlite3 "$HOME/Library/Application Support/com.apple.TCC/TCC.db" "insert or replace into access ($cols) values ('kTCCServiceMicrophone',$row);" || die 'Microphone could not be switched on'
sudo killall tccd 2>/dev/null; killall tccd 2>/dev/null; sleep 2
install=$(uuidgen | tr 'A-F' 'a-f' | sed 's/^./f/'); mkdir -p "$data"; printf '{"install":"%s"}' "$install" > "$data/app-steps.json"
say "test install $install"; fact install "$install"

# 3. The first start, with macOS's own question about an app from the internet.
opened=$(date +%s); open "$app" & sleep 6; shot 4-first-open   # `open` itself waits for the answer to macOS's question
for who in CoreServicesUIAgent com.apple.coreservices.uiagent; do "$hands" click "$who" Open 6 && { say 'macOS asked whether to open an app from the internet; opened'; break; }; done
sleep 3; shot 4b-answered
for i in $(seq 1 60); do pgrep -f 'Yap.app/Contents/MacOS/Yap$' >/dev/null && break; sleep 1; done
pgrep -f 'Yap.app/Contents/MacOS/Yap$' >/dev/null || die 'Yap did not start'
sleep 8; say "running from $(ps -axo command | grep 'Yap.app/Contents/MacOS/Yap$' | grep -v grep | head -1 | sed "s#$HOME#~#")"; shot 5-started
for i in $(seq 1 300); do [ "$(json "$data/app-steps.json" '"speech_ready" in d.get("steps",{})')" = True ] && break; sleep 2; done
[ "$(json "$data/app-steps.json" '"speech_ready" in d.get("steps",{})')" = True ] || die "the speech model was not ready in 10 minutes (steps: $(json "$data/app-steps.json" '", ".join(d.get("steps",{}))'))"
ready=$(( $(date +%s) - opened )); say "speech model ready $ready s after the first start"; fact model_ready_seconds "$ready"; shot 6-ready
"$hands" texts Yap | cut -c1-900

# One dictation: the cursor in TextEdit, Fn held while the sentence plays, then what stands in the note.
printf '' > "$note"
dictate() { # label, hold ms, wav, wait s
  killall TextEdit 2>/dev/null; sleep 1.5; printf '' > "$note"; open -a TextEdit "$note"; sleep 3
  TEXT=''; ( sleep 0.6; exec afplay "$3" ) & local sound=$!; disown
  "$hands" fn "$2"; local let_go; let_go=$(python3 -c 'import time;print(time.time())'); kill $sound 2>/dev/null
  local last='' now i; for i in $(seq 1 $(( $4 * 2 ))); do now=$("$hands" area TextEdit 2>/dev/null); if [ -n "$now" ] && [ "$now" = "$last" ]; then break; fi; last="$now"; sleep 0.5; done
  TEXT="$now"; WORDS=$(echo "$TEXT" | wc -w | tr -d ' '); AFTER=$(python3 -c "import time;print(round(time.time()-$let_go-0.5,1))")
  say "$1 held $(( $2 / 1000 )) s: $WORDS words in TextEdit $AFTER s after letting go; try used $(( $(used) / 1000 )) s; '$(echo "$TEXT" | tr '\n' ' ' | cut -c1-90)'"
  fact "$1" "$WORDS words, $AFTER s"
}
dictate 'first dictation' 9000 one.wav 120; shot 7-first-dictation
echo "$TEXT" | grep -qi 'dictation test' || die 'the first dictation was not typed'
# 4. The rest of the 2 free minutes, by speaking.
for i in 2 3 4 5; do [ "$(used)" -ge 120000 ] && break; dictate "dictation $i" 58000 long.wav 180; done
[ "$(used)" -ge 120000 ] || die "the try was not used up: $(used) ms"
fact try_used_seconds "$(( $(used) / 1000 ))"
# 5. The stop.
dictate 'press after the try' 3000 one.wav 6; [ -n "$TEXT" ] && die "dictation went on after the try: '$TEXT'"
shot 8-stop
if ! "$hands" has Yap '#signup-email' 4 >/dev/null; then "$hands" click Yap 'Create account' 10 || die 'the bar offers no Create account at the stop'; fi
"$hands" has Yap '#signup-email' 20 >/dev/null || die 'no email field at the stop'
say "stop: form open, button '$("$hands" has Yap '#signup-send' 5)'"; shot 9-form
# 6. The account: this repository's own address with a tag; the emailed code comes back encrypted for this machine.
address=$(git log -1 --format=%ae | tr -d '\n' | sed "s/@/+mac-$GITHUB_RUN_ID@/")
openssl genrsa -out key.pem 2048 2>/dev/null
n=$(openssl rsa -in key.pem -noout -modulus | sed 's/Modulus=//' | xxd -r -p | base64 | tr -d '\n')
put() { gh api "repos/$GITHUB_REPOSITORY/statuses/$GITHUB_SHA" -f state=success -f "context=$1" -f "description=$2" >/dev/null; }
put "key/$GITHUB_RUN_ID/0" "${n:0:120}"; put "key/$GITHUB_RUN_ID/1" "${n:120:120}"; put "key/$GITHUB_RUN_ID/2" "${n:240:120}"; put "key/$GITHUB_RUN_ID/e" AQAB
"$hands" click Yap '#signup-email' 5 >/dev/null; sleep 0.5; "$hands" type "$address"; sleep 0.8
"$hands" click Yap '#signup-send' 5 || die 'the code could not be asked for'
"$hands" has Yap '#signup-code' 30 >/dev/null || die "no code field after the email (notice: $("$hands" has Yap '#signup-notice' 1))"
asked=$(date +%s); say 'code asked for'; sealed=''
for i in $(seq 1 110); do
  sealed=$(gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/statuses?per_page=100" --jq "[.[] | select(.context | startswith(\"code/$GITHUB_RUN_ID/\"))] | sort_by(.context) | if length >= 3 then map(.description) | join(\"\") else \"\" end")
  [ -n "$sealed" ] && break; sleep 4; done
[ -n "$sealed" ] || die 'no code came back'
code=$(echo "$sealed" | base64 -d | openssl pkeyutl -decrypt -inkey key.pem -pkeyopt rsa_padding_mode:oaep); echo "::add-mask::$code"; rm -f key.pem
fact code_seconds "$(( $(date +%s) - asked ))"
"$hands" click Yap '#signup-code' 5 >/dev/null; sleep 0.4; typed=$(date +%s); "$hands" type "$code"
for i in $(seq 1 60); do [ "$(json "$data/app-steps.json" '"account" in d.get("steps",{})')" = True ] && break; sleep 1; done
[ "$(json "$data/app-steps.json" '"account" in d.get("steps",{})')" = True ] || die "the code made no account (notice: $("$hands" has Yap '#signup-notice' 1))"
say "account made $(( $(date +%s) - typed )) s after the code"; sleep 3; shot 10-account
# 7. The checkout: on a Mac the trial starts from the Account screen, and the app opens it in the browser.
"$hands" click Yap Account 10 || die 'no Account screen'
trial=$("$hands" click Yap '#subscription-activate' 15) || die 'the Account screen has no trial button'
say "account screen: $trial"; fact trial_button "$trial"; tapped=$(date +%s); page=''
stripe() { for i in $(seq 1 "$1"); do page=$("$hands" pages Safari | grep '^checkout.stripe.com' | head -1); [ -n "$page" ] && return; sleep 1; done; }
stripe 12
# While a seasonal offer runs (apps/shared/lib/offers.ts) the button lands on the choice of plans first; the buyer picks there.
if [ -z "$page" ] && "$hands" pages Safari | grep -q '^yapapp.cc/app'; then
  shot 11a-plans; say "plans page after the trial button: $("$hands" click Safari 'Get the yearly deal' 10)"; stripe 60
fi
fact checkout_seconds "$(( $(date +%s) - tapped ))"; took=$(( $(date +%s) - tapped )); sleep 8; shot 11-checkout
says=$("$hands" texts Safari | cut -c1-1400)
[ -n "$page" ] || die "the browser did not reach Stripe (at: $("$hands" pages Safari | sort -u | tr '\n' ' ') showing: $says)"
say "browser at $page after $took s"; say "checkout says: $says"; fact checkout "$says"
killall Safari 2>/dev/null; sleep 1
# 8. Back in the app: the account lets dictation go on.
dictate 'dictation with the account' 9000 one.wav 120; shot 12-after
echo "$TEXT" | grep -qi 'dictation test' || die "dictation did not go on with the account: '$TEXT'"
finish; say "PASS: download, install, first dictation, the stop, the account and the live checkout, in one run ($(( ($(date +%s) - T0) / 60 )) minutes)."
