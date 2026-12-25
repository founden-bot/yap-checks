const fs = require('node:fs');
const os = require('node:os');
const { randomUUID, createHash } = require('node:crypto');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SOLD_SIZES = [1, 2, 3, 4, 6, 8, 12, 16, 18, 20, 24, 32, 36, 40, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024];
function soldMemoryGB(bytes) {
  const gib = bytes / 2 ** 30;
  if (!Number.isFinite(gib) || gib <= 0) return null;
  return SOLD_SIZES.find(size => size >= gib * 0.995) ?? Math.round(gib);
}
function hardwareModel(platform, { execFile = require('node:child_process').execFile, machine = os.machine?.(), arch = process.arch } = {}) {
  if (platform === 'win32') return Promise.resolve(/^(arm64|aarch64)$/i.test(machine || '') ? 'arm64' : /^(x86_64|amd64|x64)$/i.test(machine || '') ? 'x64' : arch);
  return new Promise(resolve => execFile('/usr/sbin/sysctl', ['-n', 'hw.model'], { timeout: 3000 }, (error, stdout) => {
    const model = String(stdout || '').trim();
    resolve(!error && /^[\w,.\- ]{2,60}$/.test(model) ? model : null);
  }));
}

function createAppSteps({ config, file, platform, version, system, edition = null, enabled = true, secret = () => null, openedAt,
  fetcher = fetch, now = Date.now, timers = globalThis, totalMemory = os.totalmem(), model = () => hardwareModel(platform) }) {
  const contract = { ids: [], repeats: [], maxSteps: 30, maxTimes: 10000, countDelayHours: 6, ...config.steps };
  const countDelayMs = contract.countDelayHours * 3600000;
  const known = new Set(contract.ids), repeats = new Set(contract.repeats);
  let state = { install: null, steps: {}, linked: null, microphone: null };
  try { const read = JSON.parse(fs.readFileSync(file, 'utf8')); if (read && UUID.test(read.install)) state = { ...state, ...read, steps: read.steps || {} }; } catch {}
  const firstLaunch = !state.install;
  if (firstLaunch) state.install = randomUUID();
  let timer = null, deadline = Infinity, sending = null, again = false, failures = 0, blocked = false, disposed = false, hardware;
  const save = () => {
    try { fs.writeFileSync(file + '.tmp', JSON.stringify(state), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); } catch { /* kept in memory for this run */ }
  };
  const iso = at => new Date(Math.min(Number.isFinite(at) ? at : now(), now())).toISOString();
  const fingerprint = value => createHash('sha256').update('yap-app-steps:' + value).digest('hex').slice(0, 16);
  const due = () => contract.ids.filter(id => state.steps[id] && (state.steps[id].sent || 0) < state.steps[id].times).slice(0, contract.maxSteps);
  function schedule(ms, replace = false) {
    if (!enabled || disposed || blocked) return;
    if (timer && !replace && now() + ms >= deadline) return;
    timers.clearTimeout(timer);
    deadline = now() + ms;
    timer = timers.setTimeout(() => { timer = null; deadline = Infinity; void report(); }, ms);
    timer?.unref?.();
  }
  function reach(id, { at, within = 0 } = {}) {
    if (disposed || !known.has(id)) return false;
    const step = state.steps[id], time = now();
    if (step && !repeats.has(id)) return false;
    if (step && time - (step.last || 0) < within) return false;
    if (step) { step.times = Math.min(step.times + 1, contract.maxTimes); step.last = time; }
    else state.steps[id] = { at: iso(at), times: 1, sent: 0, last: time };
    save(); schedule(step?.sent ? countDelayMs : 1500);
    return true;
  }
  const reached = id => !!state.steps[id];
  function observe({ microphone, microphoneHeard = false, microphoneFound = null, accessibility, typingWithMicrophone = false, account = false, accountAt, accountless = false, tryEnded = false }) {
    if (microphone === 'granted') { reach('microphone'); if (microphoneHeard) reach('microphone_heard'); if (typingWithMicrophone) reach('typing'); }
    const refused = ['denied', 'restricted'].includes(microphone);
    if (refused && !['denied', 'restricted'].includes(state.microphone)) {
      reach('microphone_denied');
      if (['missing', 'silent', 'refused'].includes(microphoneFound)) reach('microphone_denied_' + microphoneFound);
      else if (['busy', 'unreadable'].includes(microphoneFound)) reach('microphone_denied_unreadable');
    }
    if (microphone && microphone !== state.microphone) { state.microphone = microphone; save(); }
    if (accessibility === true && !typingWithMicrophone) reach('typing');
    if (account) reach('account', { at: accountAt });
    if (tryEnded) reach('try_ended');
    if ((accountless || reached('account')) && ['microphone', 'typing', 'speech_ready'].every(reached)) reach('setup_done');
  }
  function speech(value) {
    if (value === 'loading') reach('speech_started');
    else if (value === 'ready') { reach('speech_started'); reach('speech_ready'); }
    else if (value === 'error') reach('speech_failed', { within: 60000 });
  }
  async function report() {
    if (!enabled || disposed || blocked) return;
    if (sending) { again = true; return sending; }
    const deviceSecret = secret(), link = deviceSecret ? fingerprint(deviceSecret) : null;
    const ids = due();
    if (!ids.length && (!link || link === state.linked)) return;
    sending = (async () => {
      const counts = Object.fromEntries(ids.map(id => [id, state.steps[id].times]));
      try {
        if (hardware === undefined) hardware = await model().catch(() => null);
        const memoryGB = soldMemoryGB(totalMemory);
        const body = { install: state.install, platform, version, os: system, ...(edition ? { edition } : {}), ...(hardware ? { model: hardware } : {}), ...(memoryGB ? { memoryGB } : {}),
          steps: ids.map(id => ({ step: id, at: state.steps[id].at, ...(repeats.has(id) ? { times: counts[id] } : {}) })) };
        const response = await fetcher(new URL('/api/app/steps', config.origin), { method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(deviceSecret ? { Authorization: 'Bearer ' + deviceSecret } : {}) },
          body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
        if (response.status === 429) { blocked = true; return; }
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const result = await response.json();
        const recorded = new Set(Array.isArray(result?.recorded) ? result.recorded : []);
        for (const id of ids) if (recorded.has(id)) state.steps[id].sent = Math.max(state.steps[id].sent || 0, counts[id]);
        if (link) state.linked = link;
        failures = 0; save();
      } catch {
        failures += 1;
        schedule([60000, 300000, 900000][failures - 1] ?? 3600000, true);
      }
    })();
    try { await sending; } finally { sending = null; }
    if (again && !disposed) { again = false; return report(); }
  }
  return {
    reach, observe, speech, report, reached,
    windowsTrialArm() {
      if (platform !== 'win32' || reached('account')) return null;
      const delivered = (state.steps.dictation?.times || 0) - (state.steps.not_typed?.times || 0);
      if (delivered < 2) return null;
      return parseInt(state.install[0], 16) < 8 ? 'original' : 'choice';
    },
    install: () => state.install,
    snapshot: () => JSON.parse(JSON.stringify(state)),
    start() {
      reach('opened', { at: openedAt });
      schedule(5000);
    },
    dispose() { disposed = true; timers.clearTimeout(timer); },
  };
}

module.exports = { createAppSteps, soldMemoryGB, hardwareModel };
