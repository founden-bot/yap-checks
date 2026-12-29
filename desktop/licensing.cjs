const { randomBytes, createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { verifyPayload } = require('./license-codec.cjs');
const lifecycleCopy = require('./lifecycle.json');
const fill = (text, values) => String(text).replace(/\{\{(\w+)\}\}/g, (match, key) => values[key] === undefined ? match : String(values[key]));
function recordingPrompt(state, pending, { trialDays, freeDays }, platform, copy = lifecycleCopy) {
  const device = platform === 'win32' ? 'PC' : 'Mac';
  if (pending) return { title: 'Finish setup', detail: 'Continue in your browser to connect this ' + device + '.' };
  const gate = copy?.app?.[state];
  if (gate?.presentation === 'gate') {
    const values = { company: copy.company, freeDays, trialDays, device };
    const body = fill(gate.body, values);
    return { title: fill(gate.title, values), detail: body.length <= 64 ? body : body.split(/(?<=\.)\s/)[0] };
  }
  const prompts = {
    inactive: ['Get started', 'Start a trial or connect your subscription.'],
    check_required: ['Check subscription access', 'Connect to the internet, then check access.'],
    revoked: ['Activate this ' + device + ' again', 'Access for this ' + device + ' was revoked.'],
  };
  const [title, detail] = prompts[state] || prompts.inactive;
  return { title, detail };
}
const DAY = 86400000, HOUR = 3600000, MINUTE = 60000;
function localDay(at) { const date = new Date(at); return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0'); }
const anonymousFree = lease => !!lease && !lease.email && ['free', 'free_ended'].includes(lease.state);
const MS_PER_WORD = 400;
function createLicensing({ config, file, tryFile = path.join(path.dirname(file), 'try.json'), safeStorage, openExternal, changed = () => {}, fetcher = fetch, now = Date.now, monotonic = () => performance.now(), timers = globalThis, platform = process.platform, copy = lifecycleCopy }) {
  let saved = {}, pending = null, timer = null, disposed = false, refreshing = null, busy = false, checking = false, notice = '';
  let codeEmail = null, watchUntil = 0;
  let attemptedAt = 0;
  try { if (safeStorage.isEncryptionAvailable() && fs.existsSync(file)) saved = JSON.parse(safeStorage.decryptString(fs.readFileSync(file))); } catch { notice = 'Activate this Mac again to restore access.'; }
  function validPending(value) {
    try { const url = new URL(value.url); return /^[0-9a-f]{64}$/.test(value.token) && /^[0-9a-f-]{36}$/.test(value.id) && typeof value.code === 'string' && Number.isFinite(value.expiresAt) && url.protocol === 'https:' && url.origin === new URL(config.origin).origin && url.pathname === '/api/desktop/activation'; } catch { return false; }
  }
  pending = validPending(saved.pending) ? saved.pending : null;
  const tryBudget = Math.max(0, Number(config.tryMinutes) || 0) * 60000;
  const tryLength = Math.max(0, Number(config.tryDays) || 0) * DAY;
  let tried = { usedMs: 0, closed: false, firstAt: null };
  try { const read = JSON.parse(fs.readFileSync(tryFile, 'utf8')); tried = { usedMs: Math.max(0, Number(read.usedMs) || 0), closed: read.closed === true, firstAt: Number.isFinite(read.firstAt) && read.firstAt > 0 ? read.firstAt : null }; } catch {}
  const saveTry = () => { try { fs.writeFileSync(tryFile + '.tmp', JSON.stringify(tried), { mode: 0o600 }); fs.renameSync(tryFile + '.tmp', tryFile); } catch { /* kept for this run */ } };
  const closeTry = () => { if (!tried.closed) { tried.closed = true; saveTry(); } };
  if (saved.token) closeTry();
  if (!tried.closed && tried.usedMs > 0 && !tried.firstAt && tryLength > 0) { tried.firstAt = now(); saveTry(); }
  const tryUntil = () => (tryLength > 0 && tried.firstAt ? tried.firstAt + tryLength : null);
  const tryDaysOver = () => { const until = tryUntil(); return until !== null && clock() >= until; };
  const tryOpen = () => tryBudget > 0 && !tried.closed && tried.usedMs < tryBudget && !tryDaysOver();
  const trying = current => config.launched && !pending && !saved.token && !current && tryOpen();
  let lastSeen = Number(saved.lastSeen) || 0;
  const anchor = Math.max(now(), lastSeen), began = monotonic();
  const clock = () => Math.max(now(), lastSeen, anchor + Math.max(0, monotonic() - began));
  const persist = () => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Unlock your login keychain and try again.');
    saved.lastSeen = lastSeen;
    saved.pending = pending;
    if (saved.token) closeTry();
    fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(saved)), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  };
  function lease() {
    const payload = verifyPayload(saved.lease || '', config.publicKey, clock());
    return payload?.kind === 'lease' && payload.device === saved.device ? payload : null;
  }
  function snapshot() {
    if (pending && clock() >= pending.expiresAt) { pending = null; notice = 'This setup link expired. Start again to get a new code. Your subscription is unchanged.'; try { persist(); } catch {} }
    const current = lease();
    const needsAccount = config.launched && !pending && (anonymousFree(current) || (!saved.token && !current));
    const onTry = trying(current);
    const state = !config.launched ? 'preview' : onTry ? 'trying' : needsAccount ? 'account_required' : current?.state || (saved.token ? 'check_required' : 'inactive');
    return { launched: config.launched, allowed: !config.launched || onTry || (!!current?.allowed && !needsAccount), state, recordingPrompt: recordingPrompt(state, pending, config, platform, copy),
      tryMinutes: tryBudget / 60000, tryLeftMs: onTry ? tryBudget - tried.usedMs : 0, tryUntil: onTry ? tryUntil() : null,
      tryEnded: state === 'account_required' && tryBudget > 0 && !tried.closed && (tried.usedMs >= tryBudget || tryDaysOver()),
      tryEndedBy: state === 'account_required' && tryBudget > 0 && !tried.closed ? (tried.usedMs >= tryBudget ? 'minutes' : tryDaysOver() ? 'days' : null) : null,
      account: !!current?.email, email: current?.email ?? null, codeEmail, until: current?.until ?? null, plan: current?.plan ?? null, cancelAtEnd: current?.cancelAtEnd ?? false,
      accountAt: saved.accountAt ?? null, watching: watchUntil > now(),
      checkedAt: saved.checkedAt ?? null, offlineUntil: current?.expiresAt ?? null, pending: pending ? { code: pending.code, expiresAt: pending.expiresAt } : null, busy, checking, notice,
      monthly: config.monthly, yearly: config.yearly, trialDays: config.trialDays, freeDays: config.freeDays };
  }
  function schedule(ms) { timers.clearTimeout(timer); if (!disposed) timer = timers.setTimeout(() => { void refresh(); }, ms); }
  const nextCheckFrom = asked => Number.isFinite(asked) ? Math.min(Math.max(asked, now() + MINUTE), now() + DAY) : now() + HOUR;
  const untilNextCheck = () => Math.max(1000, (saved.nextCheck || 0) - now());
  const keptUsage = () => {
    const from = localDay(now() - (config.usage?.keepDays ?? 0) * DAY), usage = saved.usage || {};
    return Object.keys(usage).filter(day => day >= from && Number.isInteger(usage[day]) && usage[day] > 0).sort().reverse()
      .slice(0, config.usage?.maxDays ?? 0).map(day => ({ day, dictations: usage[day] }));
  };
  const keepUsage = days => { saved.usage = Object.fromEntries(days.map(({ day, dictations }) => [day, dictations])); if (!days.length) delete saved.usage; };
  async function post(route, body, token) {
    const response = await fetcher(new URL(route, config.origin), { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(12000) });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error || 'Could not check your subscription. Try again shortly.'), { status: response.status });
    return { response, result };
  }
  async function refresh(manual = false) {
    if (disposed || !config.launched) return snapshot();
    if (refreshing) return refreshing;
    refreshing = (async () => {
      const attempt = pending;
      const token = attempt?.token ?? saved.token;
      if (!token) {
        if (manual && !notice) notice = 'Create your free account to start dictating.';
        changed(); return snapshot();
      }
      if (attempt && clock() >= attempt.expiresAt) { snapshot(); changed(); return snapshot(); }
      checking = true; if (manual) notice = ''; changed();
      attemptedAt = now();
      let answered = false;
      try {
        const usage = attempt ? [] : keptUsage();
        const { response, result } = await post('/api/desktop/license', usage.length ? { usage } : {}, token);
        if (disposed || (attempt ? pending !== attempt : token !== saved.token)) return snapshot();
        if (response.status === 202) {
          if (attempt && !manual && !notice.startsWith('Still waiting')) notice = '';
          if (attempt && manual) notice = 'Still waiting for browser setup. Choose Continue in browser, finish your plan, then click Connect this Mac on that page.';
          if (!attempt) { saved.lease = null; saved.nextCheck = nextCheckFrom(result.checkAgainAt); persist(); notice = 'Activate this Mac again.'; }
          answered = !attempt;
        } else {
          const received = verifyPayload(result.lease, config.publicKey, clock());
          if (!received || received.kind !== 'lease' || received.device !== (attempt?.id ?? saved.device)) throw new Error('Subscription verification failed. Try again.');
          lastSeen = Math.max(lastSeen, received.issuedAt, now());
          const before = lease();
          saved = { ...saved, token, device: received.device, lease: result.lease, checkedAt: now(), nextCheck: nextCheckFrom(result.checkAgainAt), accountAt: saved.accountAt ?? (received.email ? now() : undefined) };
          answered = true;
          const recorded = new Set(Array.isArray(result.usageRecorded) ? result.usageRecorded : []), today = localDay(now());
          if (usage.length) keepUsage(keptUsage().filter(({ day, dictations }) => !(recorded.has(day) && day !== today && usage.some(sent => sent.day === day && sent.dictations === dictations))));
          pending = null; persist(); notice = manual ? (received.allowed ? 'Access confirmed. This Mac is connected.' : recordingPrompt(received.state, null, config, platform, copy).detail) : '';
          if (received.allowed && received.state !== 'free' && before?.state !== received.state) watchUntil = 0;
        }
      } catch (error) { if (!disposed) notice = error.message || 'Could not check your subscription.'; }
      finally { checking = false; if (!disposed) { schedule(pending || watchUntil > now() ? 5000 : answered ? untilNextCheck() : HOUR); changed(); } }
      return snapshot();
    })();
    try { return await refreshing; } finally { refreshing = null; }
  }
  async function activate() {
    if (busy || disposed || !config.launched) return snapshot();
    snapshot();
    busy = true; notice = ''; changed();
    try {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Unlock your login keychain and try again.');
      if (pending) { persist(); await openExternal(pending.url); schedule(5000); return snapshot(); }
      const token = randomBytes(32).toString('hex');
      const { result } = await post('/api/desktop/activation', { challenge: createHash('sha256').update(token).digest('hex') });
      const url = new URL(result.url);
      if (url.origin !== new URL(config.origin).origin || url.pathname !== '/api/desktop/activation' || !Number.isFinite(result.expiresAt)) throw new Error('Invalid activation response.');
      const next = { token, id: result.id, code: result.code, expiresAt: result.expiresAt, url: url.href };
      if (!validPending(next) || next.expiresAt <= clock()) throw new Error('Invalid activation response.');
      pending = next; persist(); schedule(5000);
      await openExternal(url.href);
    } catch (error) { notice = pending ? 'Could not open your browser. Choose Continue in browser to try again. ' + error.message : error.message; }
    finally { busy = false; changed(); }
    return snapshot();
  }
  async function requestCode(email) {
    if (busy || disposed || !config.launched) return snapshot();
    busy = true; notice = ''; changed();
    try {
      const address = String(email || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new Error('Enter a valid email address.');
      await post('/api/account/code', { email: address });
      codeEmail = address;
    } catch (error) { notice = error.message || 'Could not send the code. Check your connection.'; }
    finally { busy = false; changed(); }
    return snapshot();
  }
  async function verifyCode(code) {
    if (busy || disposed || !config.launched || !codeEmail) return snapshot();
    busy = true; notice = ''; changed();
    try {
      if (!safeStorage.isEncryptionAvailable()) throw new Error('Unlock your login keychain and try again.');
      const digits = String(code || '').replace(/\D/g, '');
      const token = randomBytes(32).toString('hex');
      const { result } = await post('/api/account/verify', { email: codeEmail, code: digits, device: { challenge: createHash('sha256').update(token).digest('hex'), platform } });
      const received = verifyPayload(result.lease, config.publicKey, clock());
      if (!received || received.kind !== 'lease' || !received.device) throw new Error('Account verification failed. Try again.');
      lastSeen = Math.max(lastSeen, received.issuedAt, now());
      saved = { token, device: received.device, lease: result.lease, checkedAt: now(), nextCheck: nextCheckFrom(result.checkAgainAt), accountAt: now() };
      pending = null; codeEmail = null; persist();
      notice = result.free === 'network_limit' ? 'The free days were already used on this network. Start your ' + config.trialDays + '-day trial to keep dictating.' : '';
      schedule(untilNextCheck());
    } catch (error) { notice = error.message || 'Could not check the code. Try again.'; }
    finally { busy = false; changed(); }
    return snapshot();
  }
  async function link(action) {
    if (busy || disposed || !config.launched || !saved.token) return snapshot();
    busy = true; notice = ''; changed();
    try {
      const { result } = await post('/api/desktop/link', { action }, saved.token);
      const url = new URL(result.url);
      if (url.protocol !== 'https:' || url.origin !== new URL(config.origin).origin) throw new Error('Invalid link.');
      await openExternal(url.href);
      if (action !== 'account') { watchUntil = now() + 15 * 60000; schedule(5000); }
    } catch (error) { notice = error.message || 'Could not open your browser. Try again.'; }
    finally { busy = false; changed(); }
    return snapshot();
  }
  async function forget() {
    pending = null; saved = {}; codeEmail = null; watchUntil = 0; notice = ''; lastSeen = now();
    try { fs.unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    timers.clearTimeout(timer); changed();
  }
  return {
    snapshot, activate, refresh, requestCode, verifyCode, link,
    recordDictation(at = now(), { recordingMs, words = 0 } = {}) {
      if (disposed || !config.launched) return;
      if (trying(lease())) {
        tried.usedMs += Number.isFinite(recordingMs) && recordingMs > 0 ? recordingMs : Math.max(1, words) * MS_PER_WORD;
        if (!tried.firstAt) tried.firstAt = clock();
        saveTry(); changed(); return;
      }
      if (!saved.token || !config.usage) return;
      const day = localDay(at);
      keepUsage([...keptUsage().filter(entry => entry.day !== day), { day, dictations: (saved.usage?.[day] || 0) + 1 }].sort((a, b) => (a.day < b.day ? 1 : -1)));
      try { persist(); } catch {}
    },
    cancelCode() { codeEmail = null; notice = ''; changed(); },
    deviceSecret: () => saved.token || null,
    canStart() {
      const access = snapshot().allowed;
      if (saved.token) {
        lastSeen = clock();
        try { persist(); } catch { notice = 'Could not save subscription verification. Unlock your keychain and try again.'; return false; }
      }
      return access;
    },
    async manage() { await openExternal(new URL('/app', config.origin).href); },
    cancelActivation() { pending = null; persist(); notice = 'Setup closed. Your subscription is unchanged. You can start again here.'; schedule(saved.token ? untilNextCheck() : HOUR); changed(); },
    forget,
    async deleteAccount() {
      if (busy || disposed || !saved.token) return snapshot();
      busy = true; notice = ''; changed();
      try { await post('/api/account/delete', {}, saved.token); await forget(); notice = 'Your account is deleted.'; }
      catch (error) { notice = error.message || 'Could not reach the server. Check your connection and try again.'; }
      finally { busy = false; changed(); }
      return snapshot();
    },
    start() { if (config.launched) schedule(1000); },
    resume({ looking = false } = {}) {
      if (pending || watchUntil > now()) { void refresh(); return; }
      if (!saved.token || now() - attemptedAt < MINUTE) return;
      const current = lease();
      if (!current || now() >= (saved.nextCheck || 0) || (looking && !current.allowed)) void refresh();
    },
    refused() { if (saved.token && !pending && now() - attemptedAt >= MINUTE) void refresh(); },
    dispose() { disposed = true; pending = null; timers.clearTimeout(timer); },
  };
}
module.exports = { createLicensing };
