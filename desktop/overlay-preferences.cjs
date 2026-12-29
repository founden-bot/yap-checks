const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_SHORTCUT, DEFAULT_LOCK_KEY, validShortcut, canonical, validLockKey } = require('./shortcuts.cjs');
const { normalizeLanguages } = require('./dictation-languages.cjs');
const HOUR = 60 * 60 * 1000;
const RECORD_BUTTON = ['toggle', 'hold'];
const DURATIONS = [
  { label: '15 minutes', ms: HOUR / 4 }, { label: '1 hour', ms: HOUR },
  { label: '8 hours', ms: 8 * HOUR }, { label: '1 day', ms: 24 * HOUR },
  { label: '2 days', ms: 48 * HOUR }, { label: '1 week', ms: 168 * HOUR },
];
function openPreferences(filename, { onChange = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let until = 0, shortcut = DEFAULT_SHORTCUT, lockKey = DEFAULT_LOCK_KEY, timer;
  let spokenPunctuation = false, languages = [];
  let recordButton = 'toggle';
  let keyConfirmed = false;
  try {
    const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (validShortcut(saved.shortcut)) shortcut = canonical(saved.shortcut);
    if (validLockKey(saved.lockKey)) lockKey = canonical(saved.lockKey);
    spokenPunctuation = saved.spokenPunctuation === true;
    languages = normalizeLanguages(saved.dictationLanguages) ?? [];
    if (RECORD_BUTTON.includes(saved.recordButton)) recordButton = saved.recordButton;
    keyConfirmed = saved.keyConfirmed === true;
    if (saved.hiddenUntil === null || (Number.isSafeInteger(saved.hiddenUntil) && saved.hiddenUntil >= 0)) until = saved.hiddenUntil;
  } catch (error) { if (error.code !== 'ENOENT') console.error('Overlay preferences could not load', error.name); }
  const hidden = () => until === null || until > now();
  function schedule() {
    clearTimer(timer);
    if (until && until > now()) timer = setTimer(reconcile, Math.min(until - now(), 2147483647));
    timer?.unref?.();
  }
  function save(change) {
    const next = { hiddenUntil: until, shortcut, lockKey, spokenPunctuation, dictationLanguages: languages, recordButton, keyConfirmed, ...change };
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    fs.writeFileSync(filename + '.tmp', JSON.stringify(next) + '\n', { mode: 0o600 });
    fs.renameSync(filename + '.tmp', filename);
    ({ hiddenUntil: until, shortcut, lockKey, spokenPunctuation, dictationLanguages: languages, recordButton, keyConfirmed } = next);
    schedule();
    onChange();
  }
  function reconcile() {
    schedule();
    onChange();
  }
  schedule();
  return {
    isHidden: hidden,
    getShortcut: () => shortcut,
    getLockKey: () => lockKey,
    getSpokenPunctuation: () => spokenPunctuation,
    setSpokenPunctuation(value) { if (typeof value !== 'boolean') throw new Error('Invalid formatting preference'); save({ spokenPunctuation: value }); },
    getLanguages: () => [...languages],
    setLanguages(value) { const next = normalizeLanguages(value); if (!next) throw new Error('Invalid dictation languages'); save({ dictationLanguages: next }); },
    getRecordButton: () => recordButton,
    setRecordButton(value) { if (!RECORD_BUTTON.includes(value)) throw new Error('Invalid record button preference'); save({ recordButton: value }); },
    setHotkeys(value, lock) { if (!validShortcut(value) || !validLockKey(lock)) throw new Error('Invalid shortcut'); save({ shortcut: value, lockKey: lock }); },
    getKeyConfirmed: () => keyConfirmed,
    setKeyConfirmed(value) { if (typeof value !== 'boolean') throw new Error('Invalid key preference'); save({ keyConfirmed: value }); },
    snapshot: () => ({ hidden: hidden(), hiddenUntil: hidden() ? until : 0 }),
    hideFor(ms) { if (!DURATIONS.some(row => row.ms === ms)) throw new Error('Invalid hide duration'); save({ hiddenUntil: now() + ms }); },
    hideIndefinitely: () => save({ hiddenUntil: null }), show: () => save({ hiddenUntil: 0 }), reconcile,
    dispose: () => clearTimer(timer),
  };
}
module.exports = { openPreferences, DURATIONS };
