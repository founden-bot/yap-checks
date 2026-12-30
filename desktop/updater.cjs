const { releaseIsNewer } = require('./desktop-update.cjs');
const NORMAL_INTERVAL = 30 * 60 * 1000;
const FRESH_FOR_RESTART = 60 * 1000;
const QUIET_CHECK = 60 * 1000;
const UNATTENDED = { idleMs: 3 * 60 * 1000, idleAfterDayMs: 60 * 1000, attendedIdleMs: 30 * 60 * 1000, dayMs: 24 * 60 * 60 * 1000 };
function quietMoment({ busy, preparing, windowOpen, idleMs, locked, waitedMs }) {
  if (busy || !Number.isFinite(idleMs)) return false;
  if (windowOpen || preparing) return idleMs >= UNATTENDED.attendedIdleMs;
  if (locked) return true;
  return idleMs >= (waitedMs >= UNATTENDED.dayMs ? UNATTENDED.idleAfterDayMs : UNATTENDED.idleMs);
}
async function readRelease(url, signal) {
  const response = await fetch(url, { cache: 'no-store', redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
  if (response.status === 204) return null;
  if (!response.ok) throw new Error(`Update server returned HTTP ${response.status}. Please try again.`);
  return response.json();
}
function createUpdater({ engine, feedURL, currentVersion, enabled, canRestart, changed,
  quiet = () => false, installing = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, report = console.error,
  fetchRelease = readRelease, interval = NORMAL_INTERVAL }) {
  let state = { phase: enabled ? 'idle' : 'disabled', currentVersion, availableVersion: null,
    latestVersion: null, checkedAt: null, notes: '', restartQueued: false, unattended: false, error: null };
  let timer, restartTimer, quietTimer, failures = 0, lastAttempt = null, readySince = null, disposed = false;
  let request = null, nativeBusy = false, verifiedAt = null;
  const listeners = [];
  const emit = patch => { if (!disposed) { state = { ...state, ...patch }; changed({ ...state }); } };
  function schedule(ms) {
    clearTimer(timer);
    if (!disposed && enabled) { timer = setTimer(() => check(), ms); timer?.unref?.(); }
  }
  function stopRestartTimer() { clearTimer(restartTimer); restartTimer = null; }
  function stopQuietTimer() { clearTimer(quietTimer); quietTimer = null; }
  const isQuiet = () => { try { return quiet({ waited: readySince === null ? 0 : now() - readySince }) === true; } catch { return false; } };
  function fail(error) {
    if (disposed) return;
    nativeBusy = false; verifiedAt = null; stopRestartTimer();
    report('Software update failed:', error?.message || String(error));
    emit({ phase: state.availableVersion ? 'ready' : 'error', restartQueued: false, unattended: false,
      error: error?.message || String(error) });
    schedule(Math.min(interval, 5 * 60 * 1000 * 2 ** failures++));
  }
  function completeCheck() {
    failures = 0; verifiedAt = now();
    emit({ phase: state.availableVersion ? 'ready' : 'current', checkedAt: now(), error: null });
    schedule(interval); reconcile();
  }
  function check() {
    if (!enabled || disposed || request || nativeBusy || state.phase === 'installing') return false;
    lastAttempt = now(); clearTimer(timer); stopRestartTimer();
    const controller = new AbortController(); request = controller;
    const baseline = state.availableVersion || currentVersion;
    const url = new URL(feedURL); url.searchParams.set('version', baseline);
    emit({ phase: 'checking', error: null });
    void (async () => {
      try {
        const release = await fetchRelease(url.href, controller.signal);
        if (disposed || request !== controller) return;
        request = null;
        if (release === null) { completeCheck(); return; }
        if (!release || !releaseIsNewer(release.name, baseline)) {
          throw new Error('The update server returned an invalid or older release. Please check again.');
        }
        nativeBusy = true;
        emit({ phase: 'downloading', checkedAt: now(), availableVersion: null,
          latestVersion: release.name, notes: '', error: null });
        engine.setFeedURL({ url: url.href, serverType: 'default' });
        if (nativeBusy) engine.checkForUpdates();
      } catch (error) {
        if (disposed || controller.signal.aborted) return;
        request = null; fail(error);
      }
    })();
    return true;
  }
  function reconcile() {
    if (disposed || state.phase !== 'ready') { stopRestartTimer(); stopQuietTimer(); return; }
    if (readySince === null) readySince = now();
    if (!state.restartQueued) {
      stopRestartTimer();
      if (!state.error && isQuiet()) {
        stopQuietTimer(); emit({ restartQueued: true, unattended: true }); check(); return;
      }
      if (!quietTimer) { quietTimer = setTimer(() => { quietTimer = null; reconcile(); }, QUIET_CHECK); quietTimer?.unref?.(); }
      return;
    }
    stopQuietTimer();
    if (!canRestart()) { stopRestartTimer(); return; }
    if (!restartTimer) restartTimer = setTimer(() => {
      restartTimer = null;
      if (disposed || !canRestart() || state.phase !== 'ready' || !state.restartQueued) return;
      if (state.unattended && !isQuiet()) { emit({ restartQueued: false, unattended: false }); reconcile(); return; }
      if (verifiedAt === null || now() - verifiedAt >= FRESH_FOR_RESTART) { check(); return; }
      clearTimer(timer); emit({ phase: 'installing' });
      try { installing({ unattended: state.unattended, version: state.availableVersion }); } catch {}
      const unusable = error => { if (!disposed) { emit({ availableVersion: null }); fail(error); } };
      try {
        const pending = engine.quitAndInstall();
        if (pending && typeof pending.then === 'function') pending.then(() => {}, unusable);
      } catch (error) { unusable(error); }
    }, 1000);
  }
  if (enabled) {
    const on = (name, fn) => { engine.on(name, fn); listeners.push([name, fn]); };
    on('error', fail);
    on('update-available', () => { if (nativeBusy) emit({ phase: 'downloading' }); });
    on('update-not-available', () => {
      if (!nativeBusy) return;
      nativeBusy = false;
      fail(new Error('The available release changed while checking. Please check for updates again.'));
    });
    on('update-downloaded', (_event, notes, version) => {
      if (!nativeBusy) return;
      nativeBusy = false;
      if (!releaseIsNewer(version, currentVersion) || releaseIsNewer(state.latestVersion, version)) {
        fail(new Error('The downloaded release is older than the update offered. Please check again.')); return;
      }
      failures = 0; verifiedAt = null;
      emit({ phase: 'ready', availableVersion: version, latestVersion: version, notes: notes || '', error: null });
      schedule(interval); reconcile();
    });
    try { engine.setFeedURL({ url: feedURL, serverType: 'default' }); schedule(20000); } catch (error) { fail(error); }
  }
  return {
    snapshot: () => ({ ...state }), check, reconcile,
    resume() { reconcile(); if (lastAttempt === null || now() - lastAttempt >= 5 * 60 * 1000) check(); },
    refresh() { if (lastAttempt === null || now() - lastAttempt >= FRESH_FOR_RESTART) check(); return true; },
    restart() {
      if (disposed || !enabled || !state.availableVersion || state.phase !== 'ready') return false;
      emit({ restartQueued: true, unattended: false }); check(); return true;
    },
    cancelRestart() {
      if (disposed || state.phase === 'installing') return false;
      stopRestartTimer(); emit({ restartQueued: false, unattended: false }); return true;
    },
    dispose() {
      disposed = true; request?.abort(); request = null; clearTimer(timer); stopRestartTimer(); stopQuietTimer();
      for (const [name, fn] of listeners) engine.removeListener(name, fn);
    },
  };
}
module.exports = { createUpdater, readRelease, quietMoment, UNATTENDED };
