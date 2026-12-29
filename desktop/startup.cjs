const fs = require('node:fs');
const path = require('node:path');

const LOGIN_FLAG = '--opened-at-login';
function createStartup({ app, file, platform = process.platform, enableOnFirstRun = true, systemManaged = false }) {
  const supported = app.isPackaged && (platform === 'darwin' || platform === 'win32');
  const windows = platform === 'win32';
  const settingsPath = windows ? 'Settings > Apps > Startup' : 'System Settings > General > Login Items & Extensions';
  const loginOptions = windows ? { args: [LOGIN_FLAG] } : {};
  let error = null;
  function snapshot() {
    if (!supported) return { supported: false, enabled: false, status: 'unavailable', wasOpenedAtLogin: false };
    if (systemManaged) return { supported: false, enabled: false, status: 'system', wasOpenedAtLogin: process.argv.includes(LOGIN_FLAG) };
    try {
      const state = app.getLoginItemSettings(loginOptions);
      return { supported: true, enabled: state.openAtLogin, status: state.status,
        wasOpenedAtLogin: windows ? process.argv.includes(LOGIN_FLAG) : state.wasOpenedAtLogin, error };
    } catch {
      return { supported: true, enabled: false, status: 'error', error: 'Could not read login settings.', wasOpenedAtLogin: false };
    }
  }
  function markInitialized() {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ initialized: true }) + '\n', { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }
  function set(enabled) {
    if (!supported || systemManaged || typeof enabled !== 'boolean') return false;
    try {
      app.setLoginItemSettings({ openAtLogin: enabled, ...loginOptions });
      const result = app.getLoginItemSettings(loginOptions);
      if (enabled && !result.openAtLogin && result.status !== 'requires-approval') throw new Error('Registration failed');
      if (!enabled && result.openAtLogin) throw new Error('Unregistration failed');
      markInitialized(); error = null;
    } catch {
      error = `Could not change launch at login. Try again in ${settingsPath}.`;
    }
    return snapshot();
  }
  function initialize() {
    if (!supported || systemManaged) return snapshot();
    let initialized = false;
    try { initialized = JSON.parse(fs.readFileSync(file, 'utf8')).initialized === true; } catch {}
    if (!initialized) {
      if (enableOnFirstRun) return set(true);
      try { markInitialized(); } catch {}
    }
    return snapshot();
  }
  return { initialize, snapshot, set };
}
module.exports = { createStartup, LOGIN_FLAG };
