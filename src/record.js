// The microphone for Yap MCP: records one spoken prompt on this computer (16 kHz mono, PvRecorder) and stops by itself
// after a pause. The samples stay in memory: they are handed to the recognizer (speech.js) and dropped, no file is
// written. Time is counted in audio frames, so a busy computer never cuts a sentence short.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { readAudio } from './speech.js';

const require = createRequire(import.meta.url);
const RATE = 16000, FRAME = 512, FRAME_MS = (FRAME / RATE) * 1000;
const SETTLE_MS = 350; // The start sound and a microphone waking up are not speech.
const SPEECH_FRAMES = 4; // About an eighth of a second above the background: a click or a key press is not a word.
export const DEFAULTS = { pauseMs: 2500, maxMs: 90000, waitMs: 15000 };

/** What went wrong, in words for the person speaking. */
export class MicrophoneError extends Error {}

/** YAP_PAUSE: seconds of silence that end a recording (1 to 15), when the caller names none. */
export function pauseSetting() {
  const seconds = Number(process.env.YAP_PAUSE);
  return Number.isFinite(seconds) && seconds >= 1 && seconds <= 15 ? seconds * 1000 : DEFAULTS.pauseMs;
}

const SOUNDS = {
  darwin: { start: '/System/Library/Sounds/Tink.aiff', stop: '/System/Library/Sounds/Pop.aiff' },
  win32: { start: 'Windows Navigation Start.wav', stop: 'Windows Pop-up Blocked.wav' },
  linux: { start: '/usr/share/sounds/freedesktop/stereo/message.oga', stop: '/usr/share/sounds/freedesktop/stereo/complete.oga' },
};
/** A short system sound tells you when to speak and when it stopped listening. YAP_SOUND=off keeps it quiet. */
function sound(which) {
  if (process.env.YAP_SOUND === 'off' || process.env.YAP_TEST_AUDIO) return;
  const name = SOUNDS[process.platform]?.[which];
  if (!name) return;
  const file = process.platform === 'win32' ? path.join(process.env.WINDIR || 'C:\\Windows', 'Media', name) : name;
  if (!fs.existsSync(file)) return;
  const [command, args] = process.platform === 'darwin' ? ['afplay', [file]]
    : process.platform === 'win32' ? ['powershell', ['-NoProfile', '-Command', '(New-Object Media.SoundPlayer $env:YAP_SOUND_FILE).PlaySync()']]
      : ['paplay', [file]];
  const child = spawn(command, args, { stdio: 'ignore', windowsHide: true, env: { ...process.env, YAP_SOUND_FILE: file } });
  child.on('error', () => {});
  child.unref();
}

/** The microphone as frames of 512 samples. */
function openMicrophone() {
  if (process.env.SSH_CONNECTION || process.env.SSH_TTY) {
    throw new MicrophoneError('This is a remote session: the microphone is on the computer in front of you, not on this one. Dictate there instead, for example with the Yap app, which types into the terminal window (https://yapapp.cc/from/claude-code).');
  }
  let PvRecorder;
  try { ({ PvRecorder } = require('@picovoice/pvrecorder-node')); }
  catch { throw new MicrophoneError('Yap cannot record on this kind of computer yet. Recorded files still work with transcribe_audio.'); }
  let recorder;
  try { recorder = new PvRecorder(FRAME, -1); recorder.start(); }
  catch (error) {
    try { recorder?.release(); } catch {}
    throw new MicrophoneError(`The microphone did not open (${error.message}). Check that one is connected and that this app may use it.`);
  }
  return {
    read: () => recorder.read(),
    close() { try { recorder.stop(); } catch {} try { recorder.release(); } catch {} },
  };
}

/** A recording played through the same path instead of the microphone, for tests: the file, then a quiet room. */
async function openTestAudio(file) {
  const audio = await readAudio(file);
  let at = 0;
  return {
    async read() {
      const frame = new Int16Array(FRAME);
      for (let i = 0; i < FRAME; i++) {
        const value = at + i < audio.length ? audio[at + i] * 32767 : 0;
        frame[i] = Math.max(-32768, Math.min(32767, Math.round(value + ((i * 7) % 11) - 5)));
      }
      at += FRAME;
      if (at % (FRAME * 32) === 0) await new Promise(setImmediate);
      return frame;
    },
    close() {},
  };
}

const PERMISSION = {
  darwin: 'Allow the microphone for the app this runs in (Terminal, iTerm, VS Code or the like) in System Settings > Privacy & Security > Microphone, then restart that app.',
  win32: 'Turn on "Let desktop apps access your microphone" in Settings > Privacy & security > Microphone.',
};

let recording = false;

/**
 * Records until the speaker pauses. Resolves with { samples, seconds, ended } where ended is 'pause', 'limit' or
 * 'stopped'; throws a MicrophoneError when nothing could be heard.
 * @param {{ pauseMs?: number, maxMs?: number, waitMs?: number, signal?: AbortSignal, onFrame?: (state: { level: number, heard: boolean, ms: number }) => void }} [options]
 */
export async function record({ pauseMs = pauseSetting(), maxMs = DEFAULTS.maxMs, waitMs = DEFAULTS.waitMs, signal, onFrame } = {}) {
  if (recording) throw new MicrophoneError('Already listening.');
  recording = true;
  let source;
  try {
    source = process.env.YAP_TEST_AUDIO ? await openTestAudio(process.env.YAP_TEST_AUDIO) : openMicrophone();
    const frames = [];
    let floor = Infinity, speechFrames = 0, heard = false, quietMs = 0, sounding = false, ended = 'limit';
    sound('start');
    for (let ms = 0; ms < maxMs; ms += FRAME_MS) {
      if (signal?.aborted) { ended = 'stopped'; break; }
      const frame = Int16Array.from(await source.read());
      frames.push(frame);
      let sum = 0;
      for (const value of frame) { sum += value * value; if (value) sounding = true; }
      const rms = Math.sqrt(sum / frame.length);
      if (ms >= SETTLE_MS) {
        // The floor follows the quietest moments; speech stands well above it.
        floor = Math.min(Math.max(rms, 30), floor === Infinity ? Math.max(rms, 30) : floor * 1.002);
        if (rms > Math.max(floor * 3, 350)) { quietMs = 0; if (++speechFrames >= SPEECH_FRAMES) heard = true; }
        else quietMs += FRAME_MS;
      }
      onFrame?.({ level: Math.min(1, rms / 6000), heard, ms });
      if (heard && quietMs >= pauseMs) { ended = 'pause'; break; }
      if (!heard && ms >= waitMs) break;
    }
    sound('stop');
    if (!sounding) throw new MicrophoneError(`The microphone sent only silence. ${PERMISSION[process.platform] ?? 'Check that it is not muted and that this app may use it.'}`);
    if (!heard && ended !== 'stopped') throw new MicrophoneError('No speech was heard. Check that the right microphone is selected and try again.');
    const samples = new Float32Array(frames.length * FRAME);
    frames.forEach((frame, index) => { for (let i = 0; i < FRAME; i++) samples[index * FRAME + i] = frame[i] / 32768; });
    return { samples, seconds: samples.length / RATE, ended };
  } finally {
    source?.close();
    recording = false;
  }
}
