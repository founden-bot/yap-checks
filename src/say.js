#!/usr/bin/env node
// yap-say: speak, and the words come out as text. Recorded and recognized on this computer.
//   claude "$(yap-say)"          a spoken prompt for a coding agent
//   git commit -m "$(yap-say)"   a spoken commit message
// The text goes to standard output, everything else to standard error. It stops after a pause, or press Enter.
import readline from 'node:readline';
import { modelStatus, prepareModel, recognize, warmUp } from './speech.js';
import { DEFAULTS, MicrophoneError, pauseSetting, record } from './record.js';
import { polish } from './polish.js';

const args = process.argv.slice(2);
const option = name => { const at = args.indexOf(name); return at < 0 ? null : Number(args[at + 1]); };
// Inside an assistant's command (skills/say) the outcome is read by the assistant: one line it can act on, never an error.
const inAssistant = args.includes('--assistant');

if (args.includes('--help')) {
  console.log(`Usage: yap-say [--pause <seconds>] [--max <seconds>] [--raw]

Speak after the sound. Yap stops after ${DEFAULTS.pauseMs / 1000} seconds of silence (or when you press Enter) and prints the text.
Recorded and recognized on this computer in 25 European languages; nothing is uploaded. The first run downloads the
speech model once (about 670 MB).

  claude "$(yap-say)"          a spoken prompt
  git commit -m "$(yap-say)"   a spoken commit message

Settings: YAP_PAUSE=<seconds>, YAP_SOUND=off. More: https://yapapp.cc/mcp`);
  process.exit(0);
}

const terminal = process.stderr.isTTY && !inAssistant;
const show = line => { if (terminal) process.stderr.write(`\r\x1b[K${line}`); };
function finish(message, code = 1) {
  show('');
  if (inAssistant) { console.log(`[Yap: ${message}]`); process.exit(0); }
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

if (modelStatus().status !== 'ready') {
  if (inAssistant) finish('the speech model is not on this computer yet. It is one download of about 670 MB. Call prepare_speech_model.');
  process.stderr.write('Downloading the speech model once (about 670 MB)...\n');
  const timer = setInterval(() => show(`${modelStatus().percent}%`), 1000);
  try { await prepareModel(); } catch (error) { finish(error.message); } finally { clearInterval(timer); }
}
const dir = modelStatus().directory;

const stop = new AbortController();
const lines = process.stdin.isTTY && !inAssistant ? readline.createInterface({ input: process.stdin }) : null;
lines?.once('line', () => stop.abort());

void warmUp(dir);
const pause = option('--pause'), max = option('--max');
let drawn = -1000;
try {
  const { samples } = await record({
    pauseMs: pause > 0 ? pause * 1000 : pauseSetting(),
    maxMs: max > 0 ? max * 1000 : inAssistant ? DEFAULTS.maxMs : 10 * 60 * 1000,
    signal: stop.signal,
    onFrame({ level, ms }) {
      if (ms - drawn < 100) return;
      drawn = ms;
      show(`Listening ${'|'.repeat(1 + Math.round(level * 20)).padEnd(21)} (pause or press Enter to finish)`);
    },
  });
  show('Writing...');
  const { parts } = await recognize(samples, dir);
  const spoken = parts.map(part => part.text).join(' ');
  const text = args.includes('--raw') ? spoken : polish(spoken);
  if (!text) finish('no words were recognized. Try again, a little closer to the microphone.');
  show('');
  console.log(text);
  process.exit(0);
} catch (error) {
  if (!(error instanceof MicrophoneError)) throw error;
  finish(error.message);
}
