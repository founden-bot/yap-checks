const fs = require('node:fs');

const AGAIN_MS = 3000;

const CAUSES = ['missing', 'refused', 'silent', 'busy', 'unreadable', 'audio', 'other'];

function createMicrophoneAccess({ file, windows, read, probe, ready = () => true, now = Date.now, changed = () => {}, timeoutMs = 30000 }) {
  let heardAt = null, trouble = null;
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Number.isFinite(saved?.heardAt)) heardAt = saved.heardAt;
    if (CAUSES.includes(saved?.trouble?.cause) && Number.isFinite(saved.trouble.at)) trouble = { cause: saved.trouble.cause, at: saved.trouble.at };
  } catch {}
  let verdict = null, checkedAt = 0, checking = null, wanted = false;
  const save = () => {
    try { fs.writeFileSync(file + '.tmp', JSON.stringify({ heardAt, trouble }), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); } catch { /* kept for this run */ }
  };
  const reading = () => { try { return read(); } catch { return 'unknown'; } };
  const doubted = () => windows && reading() !== 'granted' && heardAt === null;

  function status() {
    if (trouble) return verdict === 'checking' ? 'checking' : 'unavailable';
    const value = reading();
    if (value === 'granted' || !windows) return value;
    if (heardAt !== null) return 'granted';
    if (verdict === null || verdict === 'checking') return 'checking';
    return ['denied', 'restricted'].includes(value) ? value : 'denied';
  }

  function check({ again = false } = {}) {
    if ((!trouble && !doubted()) || checking) return false;
    if (verdict !== null && (!again || now() - checkedAt < AGAIN_MS)) return false;
    if (!ready()) { wanted = true; return false; }
    wanted = false; verdict = 'checking'; checkedAt = now();
    let timer = null;
    const answer = new Promise(resolve => { timer = setTimeout(() => resolve('unknown'), timeoutMs); timer.unref?.(); });
    checking = Promise.race([Promise.resolve().then(probe), answer])
      .catch(() => 'unknown')
      .then(found => {
        clearTimeout(timer);
        if (found === null || found === undefined) { verdict = null; wanted = true; return; }
        verdict = found === 'heard' || CAUSES.includes(found) ? found : 'unknown';
        checkedAt = now();
        if (verdict === 'heard') { if (doubted()) heardAt = now(); trouble = null; save(); }
        else if (trouble && verdict !== 'unknown' && trouble.cause !== verdict) { trouble = { cause: verdict, at: trouble.at }; save(); }
      })
      .finally(() => { checking = null; changed(); });
    changed();
    return true;
  }

  return {
    status, check,
    found: () => (heardAt !== null && verdict === null ? 'heard' : verdict),
    why: () => trouble ? trouble.cause : doubted() && CAUSES.includes(verdict) ? verdict : null,
    heardDespiteReading: () => windows && heardAt !== null && reading() !== 'granted',
    resume() { if (wanted) return check(); return false; },
    heard() {
      const troubled = trouble !== null;
      if (!troubled && !doubted()) return false;
      if (doubted()) heardAt = now();
      trouble = null; verdict = 'heard'; checkedAt = now(); save(); changed(); return true;
    },
    opened() {
      if (!trouble) return false;
      trouble = null; if (verdict !== 'checking') verdict = null; save(); changed(); return true;
    },
    failed(cause = 'other') {
      const had = !trouble && status() === 'granted';
      trouble = { cause: CAUSES.includes(cause) ? cause : 'other', at: now() };
      heardAt = null; if (verdict !== 'checking') verdict = null;
      checkedAt = now(); save(); changed(); return had;
    },
  };
}

module.exports = { createMicrophoneAccess, AGAIN_MS, CAUSES };
