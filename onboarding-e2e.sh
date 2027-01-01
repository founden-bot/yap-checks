#!/bin/bash
# End-to-end silent-fixture verification on macOS 15 and 26:
# 1. Fresh install: fast speech startup (no 21s race), no false key_unheard spam, onboarding key step,
#    refused/taken key notices, custom key (Backquote+Z), inline early-release feedback,
#    first dictation in Setup, and first dictation IN TEXTEDIT (the real target app).
# 2. Returning user A: legacy saved key (Fn+F5) + completed history preserved, Setup collapsed, Settings
#    taken-key override + change to Backquote alone -> real dictation IN TEXTEDIT.
# 3. Returning user B: interrupted first recording (audio-saved, firstDictationDone=false) -> Setup opens
#    with "Your first recording is saved" + Retry recording -> recovers transcript -> dictates IN TEXTEDIT.
[ -n "$GITHUB_ACTIONS" ] || { echo "only on a test machine"; exit 2; }
set -uo pipefail
cd "$(dirname "$0")"; here="$PWD"; mkdir -p results; hands="$here/hands"
ID=co.founden.verba.desktop; data="$HOME/Library/Application Support/Yap"; note="$HOME/Desktop/note.txt"; bad=0
say() { echo "$(date -u +%H:%M:%S) $*"; }
shot() { screencapture -x "results/$1.png" 2>/dev/null || true; }
json() { python3 -c 'import json,sys
try: d=json.load(open(sys.argv[1]))
except Exception: d={}
print(eval(sys.argv[2]))' "$1" "$2" 2>/dev/null; }
verdict() {
  if [ "$2" = 1 ]; then say "PASS $1 | $3"; else bad=$((bad+1)); shot "failed-$bad"; say "FAIL $1 | $3"; fi
  printf '%s\t%s\t%s\n' "$([ "$2" = 1 ] && echo PASS || echo FAIL)" "$1" "$3" >> results/report.tsv
}

sed -i '' 's/seen.count > 80/seen.count > 500/' hands.swift
swiftc -O hands.swift -o hands || exit 1
defaults write com.apple.TextEdit NSQuitAlwaysKeepsWindows -bool false
HOMEBREW_NO_AUTO_UPDATE=1 brew install --cask blackhole-2ch >/dev/null 2>&1; sudo killall coreaudiod; sleep 4
"$hands" sound 'BlackHole 2ch' || { say 'FAIL: no BlackHole 2ch virtual audio cable'; exit 1; }
python3 - <<'P'
import wave
r=wave.open('fixtures/sandbox-dictation.wav'); p=r.getparams(); f=r.readframes(r.getnframes())
w=wave.open('one.wav','wb'); w.setparams(p); w.writeframes(f*2); w.close()
P

ditto -x -k app.zip /Applications; app=/Applications/Yap.app; xattr -cr "$app"
say "macOS $(sw_vers -productVersion), $(codesign -dv "$app" 2>&1 | grep Signature)"
req=$(codesign -d -r- "$app" 2>&1 | sed -n 's/^.*designated => //p'); csreq -r="$req" -b req.bin; hex=$(xxd -p req.bin | tr -d '\n')
row="'$ID',0,2,3,1,X'$hex',NULL,NULL,'UNUSED',NULL,0"
cols='service,client,client_type,auth_value,auth_reason,auth_version,csreq,policy_id,indirect_object_identifier_type,indirect_object_identifier,indirect_object_code_identity,flags'
sudo sqlite3 '/Library/Application Support/com.apple.TCC/TCC.db' "insert or replace into access ($cols) values ('kTCCServiceAccessibility',$row);"
sqlite3 "$HOME/Library/Application Support/com.apple.TCC/TCC.db" "insert or replace into access ($cols) values ('kTCCServiceMicrophone',$row);"
sudo killall tccd 2>/dev/null; killall tccd 2>/dev/null; sleep 2

between() { "$hands" texts Yap 2>/dev/null | python3 -c 'import sys
t=sys.stdin.read().strip().split(" | "); a,b=sys.argv[1:3]; on=False; out=[]
for x in t:
    if x.startswith(b): on=False
    if on: out.append(x)
    if x.startswith(a): on=True
print(" | ".join(out))' "$1" "$2"; }
setup() { between 'Hold this key when you want to talk' 'Speech model'; }
settings() { between 'Press it while you hold the dictation key' 'Check my key'; }
until_says() { local look=$1 want=$2 end=$((SECONDS+${3:-8})) t; while :; do t=$($look); echo "$t" | grep -qE "$want" && ! echo "$t" | grep -qE 'Checking|One moment' && break; [ $SECONDS -ge $end ] && break; sleep 0.25; done; echo "$t"; }
key() { json "$data/overlay-preferences.json" 'd.get("shortcut","Fn")'; }
step_has() { [ "$(json "$data/app-steps.json" "'$1' in d.get('steps',{})")" = True ]; }
stop_yap() { killall Yap hotkeys speech 2>/dev/null || true; sleep 2; }

dictate_textedit() { # label, mods, keys, hold_ms, wait_s
  local label=$1 mods=$2 keys=$3 hold=$4 wait=${5:-120}
  killall TextEdit 2>/dev/null; sleep 1.5; printf '' > "$note"; open -a TextEdit "$note"; sleep 3
  ( sleep 0.6; exec afplay one.wav ) & local sound=$!; disown
  "$hands" press "$mods" "$keys" "$hold"; kill $sound 2>/dev/null
  local last='' now='' i
  for i in $(seq 1 $((wait * 2))); do
    now=$("$hands" area TextEdit 2>/dev/null)
    if [ -n "$now" ] && [ "$now" = "$last" ]; then break; fi
    last="$now"; sleep 0.5
  done
  TEXT="$now"
  say "$label -> TextEdit: '$(echo "$TEXT" | tr '\n' ' ' | cut -c1-120)'"
}

# =============================================================================
# PHASE 1: FRESH INSTALL -> KEY STEP -> SETUP DICTATION -> REAL APP (TEXTEDIT)
# =============================================================================
stop_yap; rm -rf "$data"; mkdir -p "$data"
printf '{"install":"%s"}' "$(uuidgen | tr 'A-F' 'a-f' | sed 's/^./f/')" > "$data/app-steps.json"
open "$app"
for i in $(seq 1 90); do "$hands" has Yap 'Choose other keys' 1 >/dev/null && break; [ $((i % 15)) = 0 ] && "$hands" rebuild Yap; done
# Wait 12 seconds passively on Setup Step 3 to verify NO false key_unheard alarm fires while reading
sleep 12; shot 1-fresh-setup
s=$(setup); echo "$s" | grep -q 'Choose other keys'
verdict 'fresh install: setup opens on Your dictation key with Choose other keys' $((1-$?)) "$s"
! step_has key_unheard
verdict 'fresh install: passive reading on key step does not emit false key_unheard' $((1-$?)) "steps: $(json "$data/app-steps.json" 'list(d.get("steps",{}).keys())')"

# Measure speech startup delta (opened -> speech_started)
for i in $(seq 1 60); do step_has speech_started && break; sleep 1; done
delta=$(python3 -c 'import json,datetime
d=json.load(open("'"$data/app-steps.json"'"))["steps"]
t0=datetime.datetime.fromisoformat(d["opened"]["at"].replace("Z","+00:00"))
t1=datetime.datetime.fromisoformat(d["speech_started"]["at"].replace("Z","+00:00"))
print(round((t1-t0).total_seconds(),1))' 2>/dev/null || echo 999)
python3 -c "import sys; sys.exit(0 if float('$delta') < 15 else 1)"
verdict 'fresh install: speech model starts immediately without 21s race' $((1-$?)) "opened->speech_started=${delta}s"

# Custom hotkey cases: refused keys, taken macOS key, Backquote+Z
"$hands" click Yap 'Choose other keys' 5 >/dev/null; until_says setup 'Press the key or keys' 8 >/dev/null
"$hands" press - 0 80; s=$(until_says setup 'you type with' 6); shot 2-refused-letter
echo "$s" | grep -q 'is a key you type with'
verdict 'fresh install: refuses letter alone with clear reason' $((1-$?)) "$s"

"$hands" press 55 8 80; s=$(until_says setup 'copies everywhere' 6)
echo "$s" | grep -q 'copies everywhere'
verdict 'fresh install: refuses Command+C with clear reason' $((1-$?)) "$s"

"$hands" press 59 124 80; s=$(until_says setup 'macOS uses' 6); shot 3-taken-macos
echo "$s" | grep -q 'macOS uses'
verdict 'fresh install: detects taken macOS shortcut and names owner/fix' $((1-$?)) "$s"

"$hands" press - 50,6 100; s=$(until_says setup 'Press it once' 6); shot 4-saved-backquote-z
[ "$(key)" = 'Backquote+Z' ]
verdict 'fresh install: saves custom key Backquote+Z' $((1-$?)) "saved=$(key) | $s"
"$hands" press - 50,6 100; sleep 2; shot 5-proved-backquote-z

# Wait for speech model ready and practice step
for i in $(seq 1 240); do step_has speech_ready && break; sleep 2; done
step_has speech_ready
verdict 'fresh install: on-device speech model ready' $((1-$?)) "steps=$(json "$data/app-steps.json" 'list(d.get("steps",{}).keys())')"
sleep 3

# Trigger intentional early release in Setup to verify inline practice feedback!
"$hands" click Yap 'Overview' 3 >/dev/null 2>&1 || true; sleep 1
"$hands" press - 50,6 120; sleep 2; shot 6-early-release-feedback
alltxt=$("$hands" texts Yap 2>/dev/null)
echo "$alltxt" | grep -qi 'let go too soon\|Start dictating'
verdict 'fresh install: early release in Setup shows inline recovery feedback' $((1-$?)) "$(echo "$alltxt" | tr '\n' ' ' | cut -c1-200)"

# Complete first dictation IN SETUP with real silent speech fixture using Backquote+Z
( sleep 0.6; exec afplay one.wav ) & sound=$!; disown
"$hands" press - 50,6 9000; kill $sound 2>/dev/null
for i in $(seq 1 240); do step_has first_dictation && break; sleep 0.5; done
sleep 2; shot 7-setup-first-dictation
alltxt=$("$hands" texts Yap 2>/dev/null)
step_has first_dictation && echo "$alltxt" | grep -qi 'Now try it where you work\|dictation test'
verdict 'fresh install: first dictation succeeds in Setup with Backquote+Z and shows real-app prompt' $((1-$?)) "first_dictation=$(step_has first_dictation && echo yes || echo no)"

# Dictate IN TEXTEDIT (the application where they work) using Backquote+Z!
dictate_textedit 'fresh install TextEdit (Backquote+Z)' - 50,6 9000 120
shot 8-textedit-backquote-z
echo "$TEXT" | grep -qi 'dictation test' && step_has first_app_dictation
verdict 'fresh install: first real dictation lands in TextEdit with Backquote+Z and records first_app_dictation' $((1-$?)) "text='$TEXT' first_app_dictation=$(step_has first_app_dictation && echo yes || echo no)"

# Verify Setup connects real-app 'aha' moment directly to persistent Pro & Lifetime plans
open "$app"; sleep 3; "$hands" rebuild Yap
alltxt=$("$hands" texts Yap 2>/dev/null)
echo "$alltxt" | grep -qi 'Working in your apps' && echo "$alltxt" | grep -qi 'See Pro & Lifetime plans'
verdict 'fresh install: Setup celebrates Working in your apps and shows Pro & Lifetime upgrade path' $((1-$?)) "$(echo "$alltxt" | tr '\n' ' ' | cut -c1-240)"


# =============================================================================
# PHASE 2A: RETURNING USER (LEGACY KEY Fn+F5 + COMPLETED HISTORY)
# =============================================================================
stop_yap
python3 - <<'P'
import json, os
p = os.path.expanduser('~/Library/Application Support/Yap/overlay-preferences.json')
d = json.load(open(p)) if os.path.exists(p) else {}
d['shortcut'] = 'Fn+F5'
json.dump(d, open(p, 'w'))
P
open "$app"; sleep 8; "$hands" rebuild Yap; shot 9-returning-legacy
[ "$(key)" = 'Fn+F5' ]
verdict 'returning user A: legacy saved key Fn+F5 preserved on launch' $((1-$?)) "saved=$(key)"

"$hands" click Yap Settings 15 >/dev/null; "$hands" has Yap 'Change dictation key' 15 >/dev/null
"$hands" click Yap 'Change dictation key' 5 >/dev/null; until_says settings 'Press the key or keys' 15 >/dev/null
"$hands" press 59 124 100; s=$(until_says settings 'macOS uses' 6)
"$hands" click Yap 'Use it for Yap anyway' 5 >/dev/null; until_says settings 'Press it once' 6 >/dev/null
[ "$(key)" = 'Control+Right' ]
verdict 'returning user A: Settings taken-key override saves Control+Right' $((1-$?)) "saved=$(key) | $s"
"$hands" click Yap Skip 2 >/dev/null 2>&1 || "$hands" click Yap Cancel 2 >/dev/null 2>&1 || true; sleep 0.5

# Now change to key left of 1 ALONE (Backquote) and dictate real words into TextEdit
"$hands" click Yap 'Change dictation key' 5 >/dev/null; until_says settings 'Press the key or keys' 15 >/dev/null
"$hands" press - 50 100; until_says settings 'Press it once' 6 >/dev/null
"$hands" press - 50 100; s=$(until_says settings 'It works' 6); "$hands" click Yap Done 2 >/dev/null 2>&1 || true
[ "$(key)" = 'Backquote' ] && echo "$s" | grep -q 'It works'
verdict 'returning user A: Settings saves and proves key left of 1 alone (Backquote)' $((1-$?)) "saved=$(key) | $s"
dictate_textedit 'returning user A TextEdit (Backquote)' - 50 9000 120
shot 10-returning-textedit-backquote
echo "$TEXT" | grep -qi 'dictation test'
verdict 'returning user A: real dictation lands in TextEdit using Backquote alone' $((1-$?)) "text='$TEXT'"

# =============================================================================
# PHASE 2B: RETURNING USER WITH INTERRUPTED FIRST RECORDING (audio-saved)
# =============================================================================
stop_yap
rm -f "$data/app-steps.json" "$data/speech-setup.json" "$data/practice-invite.json" "$data/overlay-preferences.json"
rm -rf "$data/dictation-history"
mkdir -p "$data/dictation-history/audio"
cp one.wav "$data/dictation-history/audio/rec-1.wav"
printf '{"install":"%s"}' "$(uuidgen | tr 'A-F' 'a-f' | sed 's/^./f/')" > "$data/app-steps.json"
python3 - <<'P'
import sqlite3, os, time
db = sqlite3.connect(os.path.expanduser('~/Library/Application Support/Yap/dictation-history/history.sqlite'))
db.executescript("""
  CREATE TABLE dictations (id TEXT PRIMARY KEY, text TEXT NOT NULL, created_at INTEGER NOT NULL, status TEXT NOT NULL, word_count INTEGER NOT NULL DEFAULT 0, recording_ms INTEGER, processing_ms INTEGER, raw_text TEXT, audio TEXT);
  CREATE INDEX dictations_created ON dictations(created_at DESC, id DESC);
  CREATE TABLE recording_segments (id TEXT PRIMARY KEY, dictation_id TEXT NOT NULL, seq INTEGER NOT NULL, audio TEXT, rate INTEGER NOT NULL, duration_ms INTEGER NOT NULL DEFAULT 0, text TEXT, raw_text TEXT, status TEXT NOT NULL, UNIQUE(dictation_id, seq));
  CREATE INDEX recording_segments_dictation ON recording_segments(dictation_id, seq);
  PRAGMA user_version=5;
""")
db.execute("INSERT INTO dictations (id,text,created_at,status,word_count,recording_ms,audio) VALUES ('rec-1','',?,'audio-saved',0,8800,'rec-1.wav')", (int(time.time()*1000),))
db.commit(); db.close()
P

open "$app"
for i in $(seq 1 90); do "$hands" has Yap 'Retry recording' 1 >/dev/null && break; [ $((i % 15)) = 0 ] && "$hands" rebuild Yap; done
shot 11-returning-recovery-prompt
"$hands" has Yap 'Retry recording' 5 >/dev/null
verdict 'returning user B: Setup shows Retry recording for saved failed first recording' $((1-$?)) "found Retry recording"

# Ensure speech model still starts even with 1 audio-saved row in history!
for i in $(seq 1 240); do step_has speech_ready && break; sleep 2; done
step_has speech_ready
verdict 'returning user B: speech model prepares/loads despite audio-saved row in History' $((1-$?)) "speech_ready=yes"

"$hands" click Yap 'Retry recording' 10 >/dev/null
for i in $(seq 1 240); do step_has first_dictation && break; sleep 0.5; done
sleep 2; shot 12-returning-recovered
rec_text=$(python3 -c 'import sqlite3,os
db=sqlite3.connect(os.path.expanduser("~/Library/Application Support/Yap/dictation-history/history.sqlite"))
r=db.execute("SELECT text FROM dictations WHERE id=\"rec-1\"").fetchone()
print(r[0] if r else "")' 2>/dev/null)
echo "$rec_text" | grep -qi 'dictation test'
verdict 'returning user B: Retry recording recovers transcript from saved audio fixture' $((1-$?)) "recovered='$rec_text'"

dictate_textedit 'returning user B TextEdit (Fn)' 63 - 9000 120
shot 13-returning-b-textedit
echo "$TEXT" | grep -qi 'dictation test' && step_has first_app_dictation
verdict 'returning user B: subsequent dictation lands in TextEdit and records first_app_dictation' $((1-$?)) "text='$TEXT' first_app_dictation=$(step_has first_app_dictation && echo yes || echo no)"

cat results/report.tsv
[ $bad = 0 ] && say 'ALL PASS' || say "$bad FAILED"
exit $((bad > 0))
