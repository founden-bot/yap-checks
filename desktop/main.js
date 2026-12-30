
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  clipboard,
  nativeImage,
  session,
  screen,
  shell,
  systemPreferences,
  powerMonitor,
  dialog,
  autoUpdater,
  Notification,
  safeStorage,
  globalShortcut,
} = require("electron");
const path = require("path");
const fs = require('node:fs');
const { pathToFileURL } = require("url");
const OVERLAY_URL = pathToFileURL(path.join(__dirname, "overlay.html")).href;
const brand = require("./brand.json");
const { sisterAppsFor, sisterAppHandoffUrl } = require('./sister-apps.cjs');
app.setName(brand.name);
const APP_STORE = process.mas === true;
const REFUSED_SWITCHES = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'inspect', 'inspect-brk', 'inspect-port',
  'js-flags', 'ignore-certificate-errors', 'ignore-certificate-errors-spki-list', 'proxy-server', 'proxy-pac-url', 'host-rules', 'host-resolver-rules', 'disable-web-security'];
if (app.isPackaged && REFUSED_SWITCHES.some(name => app.commandLine.hasSwitch(name))) process.exit(1);
const platform = require('./platform.cjs');
if (platform.WINDOWS && !platform.WINDOWS_STORE) app.setAppUserModelId(require('./package.json').build?.appId || 'co.founden.verba.desktop');
const SETAPP = platform.SETAPP;
const setappFramework = SETAPP ? require('./setapp.cjs').loadFramework(__dirname, { log: message => console.error('Setapp:', message) }) : null;
let awaitingTerms = false;
const STORE_UPDATES = APP_STORE || SETAPP;
const STORE_PURCHASES = APP_STORE && require('./license-config.json').storePurchases === true;
const STORE_ACCESS = STORE_PURCHASES || SETAPP;
const { execFile, spawn } = require("child_process");

const { DEFAULT_SHORTCUT, DEFAULT_LOCK_KEY, BACKUP_SHORTCUT, validShortcut, validLockKey, parseShortcut, describeShortcut, describePressed, judgeCandidate, judgeShortcut, fromDomKey, setLayout, accelerator } = require('./shortcuts.cjs');
const { describeOwner } = require('./shortcut-owners.cjs');
let keyPress = null;
const ESCAPE_DESTINATIONS = ['dictation-app', 'yap', 'unknown'];
const PHILIPS_VENDOR = 0x0911;
const DICTATION_DEVICES = !APP_STORE;
let dictationDevices = [], devicePress = null;
const DEVICE_MODES = ['event', 'keyboard', 'browser', 'windows-speech', 'dragon-mac', 'dragon-windows'];
let hotkey = DEFAULT_SHORTCUT, lockKey = DEFAULT_LOCK_KEY, shortcutCapture = false, shortcutRemote = null, shortcutTimer, shortcutRegistered = false, hotkeyMonitor = null, lastShortcutAttempt = 0;
let shortcutIssue = 'checking', shortcutTest = 'idle';
let secureInput = false, secureInputApp = null;
const secureInputBlocksShortcut = () => secureInput && parseShortcut(hotkey)?.keyCode !== null;
const shortcutLabel = () => describeShortcut(hotkey).label;
const shortcutName = () => describeShortcut(hotkey).name;
const activeShortcut = () => backupKey || hotkey;
const { SIZES: OVERLAY_SIZES, initialBounds, resizedBounds } = require('./overlay-geometry.cjs');
const { LONG_MAX_MS, validRate: validLongRate } = require('./long-recording.cjs');
const { createDesktops, windowAtStart } = require('./desktops.cjs');
let desktops = null;
const { createLongRecorder } = require('./long-recorder.cjs');

let overlay = null;
let tray = null;
let historyWindow = null;
let history = null;
let longRecorder = null;
let longRecordingActive = false;
let preferences = null;
let customWords = null;
let overlayReady = false;
let speechState = 'idle', speechPreparation = null;
let speechFailure = null;
let speechSetup = null; // prepares the speech model once, during setup (speech-setup.cjs)
let microphoneAccess = null;
const microphoneStatus = () => microphoneAccess?.status() ?? systemPreferences.getMediaAccessStatus('microphone');
const microphoneProbes = new Map();
let microphoneProbeId = 0;
function probeMicrophone() {
  if (!liveWindow(overlay) || !overlayReady) return Promise.resolve(null);
  const id = ++microphoneProbeId;
  return new Promise(resolve => {
    microphoneProbes.set(id, resolve);
    sendWindow(overlay, 'microphone-probe', id);
  }).finally(() => microphoneProbes.delete(id));
}
let practiceArmed = false, practiceInvite = null;
let nativeSpeech = null;
function getNativeSpeech() {
  if (!nativeSpeech) nativeSpeech = require('./native-speech.cjs').createNativeSpeech({
    root: __dirname, cache: app.getPath('userData'),
    onProgress: value => { stability?.progress(); sendWindow(overlay, 'native-speech-progress', value); },
    onFailure: reason => {
      appSteps?.reach('speech_failed_' + reason, { within: 60000 }); health?.record({ event: 'speech-failed', at: Date.now(), reason });
      showSpeechFailure(reason);
    },
  });
  return nativeSpeech;
}
const { readSpeechPreparation } = require('./task-progress-model.cjs');
const recordingAudio = require('./recording-audio.cjs');
const speechModels = require('./native-speech.json');
const speechDownloadBytes = languages => platform.WINDOWS ? Object.values(speechModels.windows.files).reduce((sum, file) => sum + file.bytes, 0)
  : speechModels.downloadBytes + (languages.length === 1 ? 0 : speechModels.languageDetection.bytes);
const { SPEECH_LANGUAGES } = require('./dictation-languages.cjs');
const systemLanguages = () => { try { return [...new Set(app.getPreferredSystemLanguages().map(tag => tag.split(/[-_]/)[0].toLowerCase()))]; } catch { return []; } };
let recordingState = 'idle', recordingGesture = null, recordingLocked = false;
let updater = null, licensing = null, startup = null, installation = null, notifications = null, reminders = null, appSteps = null, storeRating = null;
const updateEngine = STORE_UPDATES ? null : platform.WINDOWS_STORE
  ? require('./windows-store-update.cjs').createStoreUpdateEngine({ helper: platform.helper(__dirname, 'store'), currentVersion: app.getVersion(),
    storeVersion: ({ signal }) => require('./windows-store-update.cjs').readStoreVersion({ ...require('./update-config.json').microsoftStore, arch: process.arch, signal }),
    record: row => storeUpdateRecorded(row), quit: () => app.quit() })
  : platform.WINDOWS
  ? require('./windows-update.cjs').createWindowsUpdateEngine({ publicKey: require('./update-config.json').windowsReleaseKey,
    directory: path.join(process.env.LOCALAPPDATA || app.getPath('temp'), 'yap-updater'), quit: () => app.quit() })
  : autoUpdater;
function storeUpdateRecorded({ outcome, stage, hr, version, failed }) {
  health?.record({ event: 'store-update', at: Date.now(), appVersion: app.getVersion(), outcome, stage, hr, targetVersion: version });
  if (outcome === 'off') appSteps?.reach('update_off', { within: 24 * 3600000 });
  else if (failed) updateFailed(failed);
}
function updateFailed(where) {
  appSteps?.reach('update_failed', { within: SHOWING_MS });
  appSteps?.reach('update_failed_' + where, { within: SHOWING_MS });
}
const STORE_RESTART_FLAG = '--opened-after-update';
const RESTART_NO_CRASH = 1, RESTART_NO_HANG = 2, RESTART_NO_REBOOT = 8;
function registerStoreRestart() {
  let hr = null;
  try { hr = require(path.join(__dirname, 'native', 'bin', `win32-${process.arch}`, 'restart.node')).register(STORE_RESTART_FLAG, RESTART_NO_CRASH | RESTART_NO_HANG | RESTART_NO_REBOOT); }
  catch (error) { console.error('Restart registration unavailable:', error.code || error.message); }
  const registered = hr === 0;
  storeRestartRow = { event: 'store-restart', at: Date.now(), appVersion: app.getVersion(), outcome: registered ? 'registered' : 'failed', hr: hr === null ? undefined : '0x' + (hr >>> 0).toString(16) };
  if (health) { health.record(storeRestartRow); storeRestartRow = null; }
  return registered;
}
let storeRestartRow = null;
let activationReturnPending = false, licensingWasPending = false;
app.on('open-url', (event, value) => {
  event.preventDefault();
  handleActivationUrl(value);
});
const activationArgument = argv => argv.find(value => typeof value === 'string' && value.startsWith(require('./license-config.json').protocol + ':'));
function handleActivationUrl(value) {
  if (STORE_ACCESS) return; // No browser activation: the store owns access.
  try {
    const url = new URL(value);
    if (url.protocol !== require('./license-config.json').protocol + ':' || url.hostname !== 'activation-complete' || (url.pathname && url.pathname !== '/') || url.search || url.hash || url.username || url.password || url.port) return;
    activationReturnPending = true;
    if (licensing) { showHistory('activation'); void licensing.refresh(true); activationReturnPending = false; }
  } catch {}
}
if (platform.WINDOWS && activationArgument(process.argv)) handleActivationUrl(activationArgument(process.argv));
const landingSection = () => 'home';
let shuttingDown = false, detachHotkeyMonitor = null;
let stability = null, health = null, stabilityTimer = null, stabilityNative = null;
let sampleCount = 0;
const inputChildren = new Set();
const liveWindow = window => !shuttingDown && !!window && !window.isDestroyed() && !window.webContents.isDestroyed();
function sendWindow(window, channel, ...args) {
  if (!liveWindow(window)) return false;
  window.webContents.send(channel, ...args);
  return true;
}
const updateBusy = () => !['idle','blocked'].includes(recordingState) || !!shortcutCapture;
function updateChanged() { updateTray(); sendWindow(historyWindow, 'app-status-changed'); syncCaptureArm(); }
const yapWindowOpen = () => liveWindow(historyWindow) && historyWindow.isVisible() && !historyWindow.isMinimized();
function updateQuiet({ waited }) {
  if (platform.WINDOWS_STORE && process.uptime() < 120) return false;
  if (updateHoldUntil > Date.now()) return false;
  return require('./updater.cjs').quietMoment({ busy: updateBusy(), preparing: speechState === 'loading', windowOpen: yapWindowOpen(),
    idleMs: powerMonitor.getSystemIdleTime() * 1000, locked: powerMonitor.getSystemIdleState(60) === 'locked', waitedMs: waited });
}
const updateRelaunchFile = () => path.join(app.getPath('userData'), 'update-relaunch.json');
function updateInstalling({ unattended }) {
  health?.record({ event: 'update-install', at: Date.now(), appVersion: app.getVersion(), reason: unattended ? 'unattended' : 'requested' });
  appSteps?.reach('update_installing', { within: SHOWING_MS });
  try { fs.writeFileSync(updateRelaunchFile(), JSON.stringify({ at: Date.now(), from: app.getVersion(), window: yapWindowOpen() }), { mode: 0o600 }); }
  catch { /* Then the new version opens as any launch does. */ }
}
function takeUpdateRelaunch() {
  let text = null, note = null;
  try { text = fs.readFileSync(updateRelaunchFile(), 'utf8'); } catch { return null; }
  try { fs.rmSync(updateRelaunchFile(), { force: true }); } catch {}
  try { note = JSON.parse(text); } catch { return null; }
  if (!note || !Number.isFinite(note.at) || Date.now() - note.at >= 6 * 3600000 || typeof note.window !== 'boolean') return null;
  if (note.from === app.getVersion()) {
    updateHoldUntil = Date.now() + UPDATE_HOLD_MS;
    try { fs.writeFileSync(updateHoldFile(), JSON.stringify({ until: updateHoldUntil }), { mode: 0o600 }); } catch { /* held for this run */ }
    storeUpdateRecorded({ outcome: 'not-applied-failed' });
  }
  return note;
}
const UPDATE_HOLD_MS = 24 * 3600000;
const updateHoldFile = () => path.join(app.getPath('userData'), 'update-hold.json');
let updateHoldUntil = 0;
function readUpdateHold() {
  try { const until = JSON.parse(fs.readFileSync(updateHoldFile(), 'utf8'))?.until; if (Number.isFinite(until)) updateHoldUntil = until; } catch { /* none */ }
}
const lifecycleCopy = require('./lifecycle.json');
const deviceName = () => platform.WINDOWS ? 'PC' : 'Mac';
function lifecycleNotify({ title, body, id, onClick }) {
  if (!Notification.isSupported()) return;
  if (id === 'free_ending') appSteps?.reach('reminder_shown', { within: SHOWING_MS });
  if (id === 'free_ended') appSteps?.reach('gate_shown', { within: SHOWING_MS });
  if (id === 'rating') appSteps?.reach('rating_asked');
  const notice = new Notification({ title, body, silent: false });
  notice.on('click', onClick);
  notice.on('failed', (_event, error) => console.error('Reminder notification unavailable:', error));
  notice.show();
}
const SHOWING_MS = 10 * 60000;
const testMachineMark = () => path.join(process.env?.ProgramData || process.env?.ALLUSERSPROFILE || 'C:\\ProgramData', 'Yap', 'test-machine');
const testMachine = () => process.env?.YAP_APP_STEPS === 'off' || (platform.WINDOWS && fs.existsSync(testMachineMark()));
function observeSteps() {
  if (!appSteps || !licensing) return;
  const access = licensing.snapshot();
  appSteps.observe({ microphone: microphoneStatus(), microphoneHeard: microphoneAccess?.heardDespiteReading() === true, microphoneFound: microphoneAccess?.found() ?? null,
    accessibility: APP_STORE || platform.WINDOWS || systemPreferences.isTrustedAccessibilityClient(false),
    typingWithMicrophone: APP_STORE || platform.WINDOWS,
    account: access?.account === true, accountAt: access?.accountAt ?? undefined, accountless: STORE_ACCESS, tryEnded: access?.tryEnded === true });
}
function lifecycleStatus() {
  const access = licensing?.snapshot(), now = Date.now();
  const { accountMessage, weekStart } = require('./lifecycle-notifier.cjs');
  const thisWeek = weekStart(now);
  const banner = !STORE_ACCESS || (STORE_PURCHASES && access?.state === 'trying') ? accountMessage(access, lifecycleCopy, now, { device: deviceName() }) : null;
  return { banner, reminders: reminders?.snapshot().reminders ?? true,
    week: history?.statsBetween?.(thisWeek, now) ?? null, lastWeek: history?.statsBetween?.(weekStart(thisWeek - 1), thisWeek) ?? null,
    sinceAccount: access?.accountAt ? history?.statsBetween?.(access.accountAt, now) ?? null : null };
}
const overlayPointer = require('./overlay-pointer.cjs').createOverlayPointer({
  getBounds: () => overlay.getBounds(),
  displayAt: point => screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) }).bounds,
  move: (x, y) => overlay.setPosition(x, y),
  open: () => showHistory(landingSection()),
});
const { openPreferences, DURATIONS } = require('./overlay-preferences.cjs');
const HISTORY_URL = pathToFileURL(path.join(__dirname, 'control-center.html')).href;
const nativeInput = platform.helper(__dirname, 'input');

const APP_KINDS = ['chromium', 'electron', 'safari', 'firefox', 'app'];
function recordDelivery(result, error, operation) {
  const info = result?.diagnostic || {};
  const row = { event: 'delivery', at: Date.now(), appVersion: require('./package.json').version, operation };
  const statuses = ['sent','inserted','focus-changed','no-text-field','accessibility-unavailable','protected-field','permission-required','shortcut-held','unavailable'];
  row.outcome = error ? 'unavailable' : ['capture', 'wake'].includes(operation) ? 'captured' : statuses.includes(result?.status) ? result.status : 'unavailable';
  if (error) row.reason = error.killed ? 'helper-timeout' : 'helper-failed';
  if (['target','resolve','recheck-app','recheck-field','sent','unverified'].includes(info.stage)) row.stage = info.stage;
  if (['AXTextArea','AXTextField','AXComboBox','AXWebArea','AXGroup','other'].includes(info.fieldKind)) row.fieldKind = info.fieldKind;
  if (APP_KINDS.includes(info.appKind)) row.appKind = info.appKind;
  if (['ancestor','value'].includes(info.editable)) row.editable = info.editable;
  if (info.fieldMoved === true) row.fieldMoved = true;
  for (const key of ['helperMs','focusMs','focusAttempts','axError','systemAxError','manualAxError','enhancedAxError']) {
    if (Number.isFinite(info[key]) && Math.abs(info[key]) <= 3600000) row[key] = info[key];
  }
  health?.record(row);
}

function wakeEditor() {
  if (APP_STORE || platform.WINDOWS || practicing()) return;
  const at = Date.now();
  execFile(nativeInput, ['capture'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
    let result = null;
    try { result = err ? null : JSON.parse(stdout); } catch { /* recorded below as unavailable */ }
    recordDelivery(result, err || (result ? null : { code: 'invalid-response' }), 'wake');
    if (result?.pid > 0) askedApp = { pid: result.pid, at };
  });
}
let askedApp = { pid: 0, at: 0 };
function getFrontmostApp() {
  if (APP_STORE) return Promise.resolve(null); // Clipboard delivery needs no target.
  return new Promise((resolve) => {
    const at = Date.now();
    execFile(nativeInput, ['capture'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      try {
        const result = err ? null : JSON.parse(stdout);
        recordDelivery(result, err, 'capture');
        if (result?.pid > 0 && result.pid !== askedApp.pid) askedApp = { pid: result.pid, at };
        resolve(result?.pid ?? null);
      } catch { recordDelivery(null, { code: 'invalid-response' }, 'capture'); resolve(null); }
    });
  });
}

function insertIntoFrontmost(text, target) {
  return new Promise((resolve) => {
    const child = execFile(nativeInput, [], { timeout: 8000, killSignal: 'SIGKILL', maxBuffer: 4096, windowsHide: true }, (err, stdout) => {
      try {
        const result = err ? null : JSON.parse(stdout);
        recordDelivery(result, err, 'insert');
        const info = result?.diagnostic || {};
        resolve({ status: result?.status || 'unavailable', stage: info.stage ?? null, kind: APP_KINDS.includes(info.appKind) ? info.appKind : null });
      } catch { recordDelivery(null, { code: 'invalid-response' }, 'insert'); resolve({ status: 'unavailable', stage: null, kind: null }); }
    });
    inputChildren.add(child);
    child.once?.('exit', () => inputChildren.delete(child));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ text, target, askedMs: askedApp.pid === target ? Date.now() - askedApp.at : 0 }));
  });
}

function recoverDictation({ reason, hard, disabled }) {
  if (shuttingDown) return;
  nativeSpeech?.dispose();
  for (const child of inputChildren) child.kill?.('SIGKILL');
  inputChildren.clear();
  finishShortcutCapture();
  sendHotkeyCommand({ reset: true });
  if (!hard) {
    sendWindow(overlay, 'recover-dictation', { reason });
    return;
  }
  const previous = overlay;
  overlay = null; overlayReady = false; recordingState = 'idle'; speechState = 'idle'; speechPreparation = null;
  for (const resolve of microphoneProbes.values()) resolve(null);
  stopHotkeyMonitor();
  if (previous && !previous.isDestroyed()) previous.destroy();
  updateChanged();
  if (!disabled) setTimeout(() => { if (!shuttingDown && !overlay) { createOverlay(); registerShortcut(); } }, 100);
}
function sampleResources() {
  if (!stability || shuttingDown) return;
  try {
    const metrics = app.getAppMetrics();
    const pids = metrics.map(row => row.pid);
    if (nativeSpeech?.pids) pids.push(...nativeSpeech.pids);
    const native = stabilityNative?.snapshot(pids) || {};
    stability.sample({ ...native, residentMB: metrics.reduce((sum, row) => sum + row.memory.workingSetSize, 0) / 1024,
      cpu: metrics.reduce((sum, row) => sum + row.cpu.percentCPUUsage, 0), thermal: powerMonitor.getCurrentThermalState?.() });
    if (++sampleCount % 12 === 0) health.record({ event: 'sample', at: Date.now(), ...stability.snapshot() });
  } catch { health.record({ event: 'sample-unavailable', at: Date.now() }); }
}
function startStability() {
  health = require('./health-log.cjs')(path.join(app.getPath('userData'), 'health', 'events.json'));
  if (storeRestartRow) { health.record(storeRestartRow); storeRestartRow = null; }
  if (require('./health-log.cjs').previousEnd(health.entries()) === 'unexpected') {
    health.record({ event: 'previous-session-unclean', at: Date.now() });
    appSteps?.reach('ended_unexpectedly');
  }
  try { stabilityNative = require('./native/bin/resources.node'); } catch { /* Process metrics and deadlines still work. */ }
  stability = require('./stability.cjs').createStability({ recover: recoverDictation,
    reclaim: ({ force }) => sendWindow(overlay, 'conserve-speech', { force, policy: stability.policy() }),
    log: row => {
      health.record(row);
      if (row.event === 'renderer-replaced') appSteps?.reach('window_recovered');
      if (row.event === 'recovery-paused') appSteps?.reach('recovery_paused');
    }, totalMB: require('node:os').totalmem() / 1048576 });
  health.record({ event: 'launch', at: Date.now() });
  sampleResources();
  stabilityTimer = setInterval(() => { sampleResources(); stability.tick(); sendWindow(overlay, 'health-ping'); }, 5000);
  stabilityTimer.unref();
  powerMonitor.on('suspend', () => { if (!shuttingDown) stability.suspend(); });
  powerMonitor.on('resume', () => { if (!shuttingDown) { stability.resume(); sendWindow(overlay, 'health-ping'); } });
  app.on('child-process-gone', (_event, details) => {
    if (!shuttingDown && details.type === 'GPU' && details.reason !== 'clean-exit') stability.incident('gpu-process-gone', true);
  });
}

function showHistory(section = 'history', { asked = true } = {}) {
  if (shuttingDown || awaitingTerms) return;
  if (SETAPP) require('./setapp.cjs').reportUse(setappFramework);
  if (!liveWindow(overlay) && !stability?.snapshot().disabled) { createOverlay(); registerShortcut(); }
  if (liveWindow(historyWindow)) {
    if (desktops) desktops.bring(historyWindow, { asked }); else { historyWindow.show(); historyWindow.focus(); }
    sendWindow(historyWindow, 'navigate-section', section); return;
  }
  if (asked) desktops?.front();
  historyWindow = new BrowserWindow({ width: 820, height: 760, minWidth: 640, minHeight: 440, ...desktops?.place(820, 760),
    title: brand.name, titleBarStyle: platform.WINDOWS ? 'default' : 'hiddenInset', backgroundColor: '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'history-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (platform.WINDOWS) historyWindow.removeMenu();
  historyWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  historyWindow.webContents.on('will-navigate', event => event.preventDefault());
  historyWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  historyWindow.webContents.on('render-process-gone', () => {
    const crashed = historyWindow;
    setTimeout(() => { if (crashed && !crashed.isDestroyed()) crashed.destroy(); }, 0);
  });
  historyWindow.on('blur', () => { finishShortcutCapture(); syncMicrophoneWarm(); });
  historyWindow.on('focus', () => { licensing?.resume({ looking: true }); void notifications?.refresh(); microphoneAccess?.check({ again: true }); sendWindow(historyWindow, 'app-status-changed'); syncMicrophoneWarm(); });
  const window = historyWindow;
  desktops?.watch(window);
  window.on('closed', () => {
    if (historyWindow === window) { historyWindow = null; practiceArmed = false; syncMicrophoneWarm(); }
    finishShortcutCapture();
  });
  window.webContents.once('did-finish-load', () => sendWindow(window, 'navigate-section', section));
  historyWindow.loadFile(path.join(__dirname, 'control-center.html'));
}

const openByItself = open => { if (desktops) desktops.whenOrdinary(() => { if (!shuttingDown) open(); }); else open(); };

function changeVisibility(action) {
  try { action(); }
  catch (error) { console.error('Overlay preference failed', error.name); dialog.showErrorBox('Couldn’t save this preference', 'Check that your ' + deviceName() + ' has available storage and try again.'); }
}
function visibilityItems() {
  const pref = preferences.snapshot();
  return [
    ...(pref.hidden ? [{ label: pref.hiddenUntil === null ? 'Idle microphone hidden indefinitely' : 'Idle microphone hidden until ' + new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(pref.hiddenUntil), enabled: false },
      { id: 'show-overlay', label: 'Show idle microphone', click: () => changeVisibility(() => preferences.show()) }] : []),
    { id: 'hide-for', label: 'Hide idle microphone for', submenu: DURATIONS.map(row => ({ id: 'hide-' + row.ms, label: row.label, click: () => changeVisibility(() => preferences.hideFor(row.ms)) })) },
    { id: 'hide-indefinitely', label: 'Hide idle microphone indefinitely', click: () => changeVisibility(() => preferences.hideIndefinitely()) },
    { label: 'Recording always shows the microphone', enabled: false },
  ];
}
function overlayMenu() {
  return Menu.buildFromTemplate([
    { label: 'Start / stop dictation', click: triggerToggle },
    { label: 'Open ' + brand.name, click: () => showHistory(landingSection()) },
    { type: 'separator' }, ...visibilityItems(),
  ]);
}
function syncVisibility() {
  if (shuttingDown) return;
  if (overlayReady && liveWindow(overlay)) {
    if ((preferences.isHidden() || remoteFront) && recordingState === 'idle') overlay.hide();
    else if (!overlay.isVisible()) { positionOverlay(); overlay.showInactive(); }
  }
  updateTray();
  sendWindow(historyWindow, 'app-status-changed');
}

function positionOverlay() {
  if (!liveWindow(overlay)) return;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds;
  const b = overlay.getBounds();
  const next = initialBounds(area, { width: b.width, height: b.height });
  overlay.setPosition(next.x, next.y);
}

function createOverlay() {
  if (shuttingDown) return;
  overlay = new BrowserWindow({
    ...OVERLAY_SIZES.compact,
    ...(platform.WINDOWS ? {} : { type: 'panel' }),
    show: false,
    frame: false,
    transparent: true,
    visualEffectState: 'active',
    hasShadow: false,
    roundedCorners: false,
    backgroundColor: "#00000000",
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    focusable: false, // never steal focus from the app you are typing into
    acceptFirstMouse: true,
    skipTaskbar: true,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });
  overlay.setAlwaysOnTop(true, "screen-saver");
  const window = overlay;
  window.webContents.on('render-process-gone', (_event, details) => {
    if (overlay === window) settleAllSavedTranscriptions();
    if (overlay === window && !shuttingDown) stability?.incident('renderer-' + details.reason, true);
  });
  window.on('closed', () => {
    if (overlay !== window) return;
    settleAllSavedTranscriptions();
    overlay = null; overlayReady = false;
    for (const resolve of microphoneProbes.values()) resolve(null);
    overlayPointer('cancel');
    stopHotkeyMonitor();
    recordingState = 'idle';
  });
  if (!platform.WINDOWS) overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  else window.on('session-end', event => {
    sessionEnding = true;
    health?.recordNow({ event: 'session-end', at: Date.now() });
    if (event?.reasons?.includes('close-app')) app.quit();
  });
  overlay.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  overlay.webContents.on("will-navigate", event => event.preventDefault());
  overlay.webContents.on("will-attach-webview", event => event.preventDefault());
  overlay.webContents.on('context-menu', () => {
    if (!liveWindow(window)) return;
    overlayPointer('cancel');
    overlayMenu().popup({ window: overlay });
  });
  overlay.on('hide', () => overlayPointer('cancel'));
  overlay.webContents.once('did-finish-load', async () => {
    if (!liveWindow(window)) return;
    stability?.pong();
    if (platform.WINDOWS) { await window.webContents.executeJavaScript(`document.documentElement.dataset.surface = 'plain'`).catch(() => {}); return; }
    try {
      await require('./overlay-surface.cjs').attachSurface(window);
    } catch (error) {
      console.error('Native light glass unavailable:', error.message);
      if (liveWindow(window)) window.setVibrancy(null);
    }
  });
  overlay.loadFile(path.join(__dirname, "overlay.html"));
  overlay.once("ready-to-show", () => {
    if (!liveWindow(window) || overlay !== window) return;
    positionOverlay();
    overlayReady = true;
    stability?.pong();
    syncVisibility();
    microphoneAccess?.resume();
    sendWindow(historyWindow, 'app-status-changed');
    prepareModelWhenDue();
  });
}

function createTray() {
  if (platform.WINDOWS) {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'tray.png')));
    tray.on('click', () => showHistory(landingSection()));
    updateTray();
    return;
  }
  const icon = nativeImage.createFromPath(path.join(__dirname, "trayTemplate.png"));
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setTitle(brand.name);
  updateTray();
}
function gestureHint() {
  const key = shortcutName();
  if (APP_STORE) return 'Hold ' + key + ' while you talk, or tap it to start and again to finish';
  return 'Hold ' + key + ', talk, let go. Hands-free: ' + key + ' + ' + describeShortcut(lockKey).name + ', then ' + key + ' again to finish';
}
function visibleSisterApps() {
  return sisterAppsFor({ platform: process.platform, appStore: APP_STORE, setapp: SETAPP });
}
function openSisterApp(slug, surface) {
  const match = visibleSisterApps().find(entry => entry.slug === slug);
  if (!match) return false;
  const origin = require('./license-config.json').origin;
  shell.openExternal(sisterAppHandoffUrl(origin, match.slug, { edition: SETAPP ? 'setapp' : 'direct', surface }));
  return true;
}
function updateTray() {
  if (shuttingDown || !tray || tray.isDestroyed() || !preferences) return;
  const update = updater?.snapshot();
  const updateReady = update?.phase === 'ready';
  const sisterApps = visibleSisterApps();
  tray.setToolTip(brand.name + ': ' + (recordingState === 'recording' ? 'Recording. ' : '') + gestureHint());
  const menu = Menu.buildFromTemplate([
    { label: 'Open ' + brand.name, click: () => showHistory(landingSection()) },
    { label: "Dictate  (" + shortcutLabel() + ")", click: () => triggerToggle() },
    { type: 'separator' }, ...visibilityItems(), { type: 'separator' },
    { label: "Stop current dictation", click: () => sendWindow(overlay, "cancel-record") },
    { label: 'Reset dictation engine', click: () => stability?.reset() },
    { label: 'Copy reliability report', click: () => clipboard.writeText(JSON.stringify({ version: app.getVersion(),
      system: process.getSystemVersion(), ...stability?.snapshot(), events: health?.entries() }, null, 2)) },
    { label: "Prepare speech model", click: () => sendWindow(overlay, "prepare-model") },
    { label: "Dictation history", click: () => showHistory() },
    ...(APP_STORE || platform.WINDOWS ? [] : [{ label: "Enable automatic insertion…", click: () => shell.openExternal(platform.settings.accessibility) }]),
    ...(STORE_UPDATES ? [] : [{ type: 'separator' },
    { label: update?.phase === 'downloading' ? 'Downloading update…' : update?.phase === 'checking' ? 'Checking for updates…' : 'Check for updates…',
      enabled: !['checking','downloading','installing','disabled'].includes(update?.phase),
      click: () => { showHistory('settings'); updater?.check(); } }]),
    ...(updateReady || (update?.restartQueued && !update.unattended) ? [{
      label: update.restartQueued && !update.unattended ? 'Cancel update restart' : `Restart to update (${update.availableVersion})`,
      enabled: update.phase !== 'installing',
      click: () => { if (update.restartQueued && !update.unattended) updater.cancelRestart(); else updater.restart(); },
    }] : []),
    ...(sisterApps.length ? [{ type: 'separator' }, {
      label: 'From the Maker of ' + brand.name,
      submenu: sisterApps.map(entry => ({
        label: entry.menuLabel,
        click: () => openSisterApp(entry.slug, 'mac-tray'),
      })),
    }] : []),
    { type: "separator" },
    { label: "Quit " + brand.name, click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

async function triggerToggle(source) {
  if (!liveWindow(overlay) || updater?.snapshot().phase === 'installing') return;
  sendWindow(overlay, "toggle-record", source === 'key' ? { key: true } : {});
}
let remoteKey = null, remoteFront = false;
function startRemoteKey() {
  if (remoteKey || process.platform !== 'darwin' || APP_STORE) return;
  remoteKey = require('./remote-key.cjs').createRemoteKey({ file: path.join(app.getPath('userData'), 'remote-key.json'),
    onKey: down => sendHotkeyCommand({ remoteKey: down }),
    record: (outcome, reason) => health?.record({ event: 'remote-key', at: Date.now(), outcome, reason: reason ? String(reason).slice(0, 20) : undefined }) });
  remoteKey.listen();
}
const escapeCancels = () => !(longRecordingActive && recordingState === 'recording');
function sendHotkeyCommand(command) {
  if (!shuttingDown && hotkeyMonitor?.stdin.writable && !hotkeyMonitor.stdin.writableEnded) hotkeyMonitor.stdin.write(JSON.stringify(command) + '\n');
}
function stopHotkeyMonitor() {
  const child = hotkeyMonitor;
  hotkeyMonitor = null; shortcutRegistered = false;
  detachHotkeyMonitor?.(); detachHotkeyMonitor = null;
  lastShortcutAttempt = 0;
  if (child) { child.stdin.end(); child.kill(); }
}
const SHORTCUT_CAUSES = ['missing', 'refused', 'crashed', 'stopped', 'unheard'];
function shortcutFailed(cause, detail) {
  if (shortcutIssue === 'permission' && process.platform === 'darwin' && !APP_STORE && !systemPreferences.isTrustedAccessibilityClient(false)) return;
  appSteps?.reach('shortcut_failed', { within: SHOWING_MS });
  if (SHORTCUT_CAUSES.includes(cause)) appSteps?.reach('shortcut_failed_' + cause, { within: SHOWING_MS });
  health?.record({ event: 'key-watcher', at: Date.now(), outcome: SHORTCUT_CAUSES.includes(cause) ? cause : 'unknown', reason: detail === undefined || detail === null ? undefined : String(detail).slice(0, 20) });
}
const helperEnded = platform.helperEnded;
let backupKey = null, keyWatcherDown = false, keyUnheard = false;
function syncBackupKey() {
  const own = parseShortcut(hotkey);
  const wanted = platform.WINDOWS && !shuttingDown && liveWindow(overlay) && (keyWatcherDown || keyUnheard)
    ? (own?.keyCode !== null && own?.keyCode !== undefined && accelerator(hotkey) ? hotkey : BACKUP_SHORTCUT) : null;
  if (wanted === backupKey) return;
  if (backupKey) { try { globalShortcut.unregister(accelerator(backupKey)); } catch { /* already gone */ } backupKey = null; }
  if (wanted) {
    let registered = false;
    try { registered = globalShortcut.register(accelerator(wanted), () => { void triggerToggle('key'); }); } catch { /* taken */ }
    if (registered) { backupKey = wanted; appSteps?.reach('shortcut_backup', { within: SHOWING_MS }); }
    health?.record({ event: 'key-backup', at: Date.now(), outcome: registered ? 'on' : 'taken' });
  }
  sendWindow(overlay, 'hotkey-changed', { ...describeShortcut(activeShortcut()), lock: describeShortcut(lockKey).label });
  sendWindow(historyWindow, 'app-status-changed');
}
function registerShortcut() {
  if (shuttingDown || !liveWindow(overlay) || hotkeyMonitor || Date.now() - lastShortcutAttempt < 5000) return;
  lastShortcutAttempt = Date.now(); shortcutIssue = 'checking';
  const child = spawn(platform.helper(__dirname, 'hotkeys', { appStore: APP_STORE }), [], { stdio: ['pipe','pipe','ignore'], windowsHide: true });
  hotkeyMonitor = child; let buffer = '';
  child.stdin.on('error', () => {});
  const unavailable = (cause, detail) => { if (hotkeyMonitor === child) { sendWindow(overlay, 'native-capture', { gesture: null, status: 'failed', reason: 'helper' }); detachHotkeyMonitor?.(); detachHotkeyMonitor = null; hotkeyMonitor = null; shortcutRegistered = false; if (shortcutIssue === 'checking' || !shortcutIssue) { shortcutIssue = 'listener'; shortcutFailed(cause, detail); } keyWatcherDown = shortcutIssue !== 'permission'; finishShortcutCapture(); syncBackupKey(); sendWindow(historyWindow, 'app-status-changed'); } };
  const ended = (code, signal) => unavailable(helperEnded(code, signal), code ?? signal);
  child.on('error', error => unavailable('missing', error?.code)); child.on('close', ended);
  const onData = bytes => {
    if (shuttingDown || hotkeyMonitor !== child) return;
    buffer += bytes.toString();
    for (let end; (end = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0,end); buffer = buffer.slice(end+1); let event;
      try { event = JSON.parse(line); } catch { continue; }
      if (event.event === 'ready') { shortcutRegistered = true; shortcutIssue = null; sentArmed = null; keyWatcherDown = false; syncBackupKey(); sendHotkeyCommand({ hold: parseShortcut(hotkey), lock: parseShortcut(lockKey), app: process.pid, state: recordingState, gesture: recordingGesture, locked: recordingLocked, escape: escapeCancels() }); if (remoteKey?.viewers.length) sendHotkeyCommand({ remote: remoteKey.viewers }); syncCaptureArm(); sendWindow(historyWindow, 'app-status-changed'); }
      else if (event.event === 'unavailable') { shortcutIssue = event.reason === 'permission' ? 'permission' : 'listener'; shortcutFailed('refused', event.error); unavailable(); }
      else if (event.event === 'unheard') { keyUnheard = true; shortcutFailed('unheard'); syncBackupKey(); }
      else if (event.event === 'secure-input') { secureInput = event.enabled === true; secureInputApp = secureInput && typeof event.app === 'string' ? event.app.slice(0, 60) : null; health?.record({ event: 'secure-input', at: Date.now(), outcome: secureInput ? 'on' : 'off' }); sendWindow(historyWindow, 'app-status-changed'); }
      else if (event.event === 'shortcut-tested' && (shortcutCapture === 'test' || shortcutCapture === 'test-passive')) { shortcutTest = 'detected'; confirmKey('key_checked'); finishShortcutCapture(); }
      else if (event.event === 'start' && updater?.snapshot().phase !== 'installing') {
        if (longRecordingActive && recordingState === 'recording') {
          if (event.capture === true) sendHotkeyCommand({ captureStop: event.gesture, discard: true });
          sendWindow(overlay, 'start-record', { gesture: event.gesture, reason: event.reason === 'device' ? 'device' : 'hold-key', native: false });
          continue;
        }
        keyPress = { gesture: event.gesture, at: Date.now() };
        if (keyUnheard) { keyUnheard = false; syncBackupKey(); }
        const access = authorizeRecording();
        if (access.allowed === true) wakeEditor();
        const native = event.capture === true && access.allowed === true;
        if (event.capture === true && !native) sendHotkeyCommand({ captureStop: event.gesture, discard: true });
        const device = event.reason === 'device' && devicePress ? { id: devicePress.id, microphone: devicePress.microphone } : null;
        if (device && access.allowed === true) appSteps?.reach('speechmike_dictation');
        sendWindow(overlay, 'start-record', {gesture:event.gesture, reason: device ? 'device' : 'hold-key', native, access, device});
      }
      else if (event.event === 'pcm') {
        const bytes = Buffer.from(typeof event.data === 'string' ? event.data : '', 'base64');
        if (Number.isSafeInteger(event.gesture) && bytes.length > 0 && bytes.length % 4 === 0 && bytes.length <= 64000)
          sendWindow(overlay, 'native-pcm', event.gesture, new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)));
      }
      else if (event.event === 'capture' && Number.isSafeInteger(event.gesture) && ['listening','ended','failed'].includes(event.status)) {
        if (event.status === 'listening' && Number.isFinite(event.firstAudioMs)) health?.record({ event: 'capture-native', at: Date.now(), appVersion: require('./package.json').version, firstAudioMs: event.firstAudioMs, gesture: event.gesture, device: event.device === true ? true : undefined });
        if (event.status === 'failed') health?.record({ event: 'capture-native', at: Date.now(), appVersion: require('./package.json').version, outcome: 'failed', gesture: event.gesture, axError: Number.isFinite(event.error) ? event.error : undefined });
        if (event.status === 'ended') health?.record({ event: 'capture-native', at: Date.now(), outcome: 'ended', reason: event.reason, gesture: event.gesture,
          samples: Number.isSafeInteger(event.samples) ? event.samples : undefined, peak: Number.isFinite(event.peak) ? Math.round(event.peak * 10000) / 10000 : undefined });
        sendWindow(overlay, 'native-capture', { gesture: event.gesture, status: event.status, reason: typeof event.reason === 'string' ? event.reason.slice(0, 20) : null });
      }
      else if (event.event === 'stop') {
        const reason = ['locked-toggle', 'device-press', 'device-stop'].includes(event.reason) ? 'locked-toggle' : 'key-release';
        const at = Date.now(), heldMs = keyPress?.gesture === event.gesture ? at - keyPress.at : undefined;
        health?.record({event:'input-stop', reason: String(event.reason || reason).startsWith('device') ? String(event.reason).slice(0, 20) : reason, at, state:recordingState, gesture:event.gesture, heldMs});
        sendWindow(overlay, 'stop-record', {gesture:event.gesture, reason});
      }
      else if (event.event === 'cancel') {
        if (longRecordingActive && recordingState === 'recording') continue;
        const reason = ['key-press', 'chord'].includes(event.reason) ? event.reason : 'escape';
        if (reason === 'chord') appSteps?.reach('key_chorded');
        if (reason !== 'escape') health?.record({ event: 'input-cancel', reason, at: Date.now(), state: recordingState, gesture: event.gesture });
        else health?.record({ event: 'input-escape', outcome: 'taken', reason: ESCAPE_DESTINATIONS.includes(event.to) ? event.to : 'session', at: Date.now(), state: recordingState, gesture: event.gesture });
        sendWindow(overlay, 'cancel-record', {gesture:event.gesture, reason});
      }
      else if (event.event === 'escape-passed') health?.record({ event: 'input-escape', outcome: 'passed', reason: 'other', at: Date.now(), state: recordingState, gesture: event.gesture });
      else if (event.event === 'lock') sendWindow(overlay, 'lock-record', {gesture:event.gesture, reason:['tap', 'device'].includes(event.reason) ? event.reason : 'lock-key'});
      else if (event.event === 'device-waiting') health?.record({ event: 'input-device', button: 'record', outcome: 'waiting', at: Date.now(), state: recordingState, gesture: event.gesture });
      else if (event.event === 'capture-keys' && shortcutCapture) sendWindow(historyWindow, 'shortcut-keys', { kind: event.kind, keys: describePressed(event) });
      else if (event.event === 'candidate' && shortcutCapture) { armCaptureTimer(); sendWindow(historyWindow, 'shortcut-candidate', { kind: event.kind, flags: event.flags, keys: event.keys, picture: event.picture === true }); }
      else if (event.event === 'capture-missed' && shortcutCapture) { armCaptureTimer(); appSteps?.reach('key_missed'); sendWindow(historyWindow, 'shortcut-missed', missedKeys(event)); }
      else if (event.event === 'checked') keyChecks.get(event.id)?.(event);
      else if (event.event === 'layout') { const before = keyNames(); setLayout(event); if (keyNames() !== before) showShortcut(); }
      else if (event.event === 'capture-source' && shortcutCapture) { shortcutRemote = ['Parsec', 'Screen Sharing', 'Remote Desktop'].includes(event.remote) ? event.remote : null; sendWindow(historyWindow, 'app-status-changed'); }
      else if (event.event === 'remote-key') remoteKey?.send(event.target, event.down === true);
      else if (event.event === 'remote-front') { remoteFront = event.front === true; syncVisibility(); }
      else if (event.event === 'capture-cancel') { finishShortcutCapture(); sendWindow(historyWindow, 'shortcut-candidate', null); }
    }
  };
  child.stdout.on('data', onData);
  detachHotkeyMonitor = () => { child.stdout.removeListener('data', onData); child.removeListener('close', ended); };
}
const keyNames = () => JSON.stringify([describeShortcut(activeShortcut()), describeShortcut(lockKey)]);
function showShortcut() {
  sendWindow(overlay, 'hotkey-changed', { ...describeShortcut(activeShortcut()), lock: describeShortcut(lockKey).label });
  if (tray) updateTray();
  sendWindow(historyWindow, 'app-status-changed');
}
function armCaptureTimer() {
  clearTimeout(shortcutTimer);
  shortcutTimer = setTimeout(() => finishShortcutCapture('timeout'), shortcutCapture === 'test' ? 10000 : 60000);
}
function finishShortcutCapture(reason = 'cancelled') {
  if (!shortcutCapture) return;
  if ((shortcutCapture === 'test' || shortcutCapture === 'test-passive') && shortcutTest === 'listening') {
    shortcutTest = reason === 'timeout' ? 'not-detected' : 'idle';
    if (reason === 'timeout' && shortcutCapture === 'test') appSteps?.reach('key_unheard');
  }
  clearTimeout(shortcutTimer); shortcutCapture = false; shortcutRemote = null;
  sendHotkeyCommand({ capture: null }); syncCaptureArm(); sendWindow(historyWindow, 'app-status-changed'); updater?.reconcile();
}
function confirmKey(step) {
  appSteps?.reach(step);
  try { if (!preferences.getKeyConfirmed()) preferences.setKeyConfirmed(true); } catch { /* asked again next time */ }
}
const dictationUnderWay = () => !['idle','success','saved','error','blocked'].includes(recordingState);
const FINISH_FIRST = { ok: false, reason: 'busy', title: 'Finish your dictation first', text: 'Then choose your keys.' };
function captureTrouble() {
  if (dictationUnderWay()) return FINISH_FIRST;
  if (shortcutRegistered) return null;
  if (!platform.WINDOWS && !APP_STORE && (shortcutIssue === 'permission' || !systemPreferences.isTrustedAccessibilityClient(false)))
    return { ok: false, reason: 'permission', action: 'accessibility', title: 'Let ' + brand.name + ' hear your keyboard first', text: 'macOS lets an app hear keys only when its switch is on in System Settings → Privacy & Security → Accessibility. Is it on already? Turn it off and on again.' };
  return { ok: false, reason: 'helper', title: brand.name + ' isn’t hearing your keyboard', text: 'Quit ' + brand.name + ' and open it again.' + (platform.WINDOWS ? ' Does it stay this way? Then security software is blocking it: allow ' + brand.name + ' there.' : '') };
}
const secureNotice = () => ({ reason: 'secure', title: (secureInputApp || 'Another app') + ' is hiding your keyboard',
  text: 'That is macOS protecting a password field. Leave that field or quit ' + (secureInputApp || 'that app') + ' to use a letter, sign or F-key. ⌃ ⌥ ⇧ ⌘ and Fn work now.' });
function missedKeys(event) {
  if (event.secure === true) return secureNotice();
  const says = describePressed(event).join(' '), by = Array.isArray(event.by) ? event.by.filter(name => typeof name === 'string').slice(0, 3) : [];
  return { reason: 'missed', title: 'Another app takes ' + says + ' before ' + brand.name + ' hears it',
    text: (by.length ? (by.length === 1 ? by[0] + ' listens' : by.join(' and ') + ' listen') + ' to your keyboard first. Change the shortcut there, or quit it' : 'Change the shortcut in that app, or quit it') + ', then press the keys again. Or press other keys.' };
}
let keyCheck = 0, keyChange = 0;
const keyChecks = new Map();
function askWhoUses(keyCode, flags) {
  if (!shortcutRegistered || !hotkeyMonitor?.stdin.writable) return Promise.resolve({});
  return new Promise(resolve => {
    const id = ++keyCheck, done = found => { clearTimeout(timer); keyChecks.delete(id); resolve(found); };
    const timer = setTimeout(() => done({}), 1500);
    keyChecks.set(id, done); sendHotkeyCommand({ check: { keyCode, flags }, id });
  });
}
async function ownerOf(value) {
  const spec = parseShortcut(value);
  if (spec.keyCode === null || value === hotkey || value === backupKey) return null;
  const language = app.getPreferredSystemLanguages?.()[0] || app.getLocale?.();
  for (const code of [spec.keyCode, spec.leader].filter(Number.isInteger)) {
    const found = await askWhoUses(code, spec.flags);
    const said = spec.leader === undefined ? value : value.split('+').filter((part, index, all) => index !== (code === spec.leader ? all.length - 1 : all.length - 2)).join('+');
    const says = describeShortcut(said).label;
    if (found.refused === true && !found.systemUses) return { by: 'system', title: 'macOS doesn’t accept ' + says, text: 'Press other keys.' };
    const owner = await describeOwner({ system: found.systemUses === true ? true : found.system, app: found.app, taken: found.taken === true, writes: typeof found.writes === 'string' ? found.writes : null, value: said }, { says, language, windows: platform.WINDOWS, app: brand.name });
    if (owner) return owner;
  }
  return null;
}
async function changeShortcut(value) {
  const turn = ++keyChange;
  if (value === 'keep') { confirmKey('key_kept'); sendWindow(historyWindow, 'app-status-changed'); return { ok: true, unchanged: true }; }
  if (dictationUnderWay()) { finishShortcutCapture(); return FINISH_FIRST; }
  const kind = value === 'default' ? 'hold' : value?.kind;
  if (!['hold', 'lock'].includes(kind)) return { ok: false, reason: 'unknown', title: brand.name + ' can’t use that key', text: 'Press another key.' };
  let next = hotkey, nextLock = lockKey, note = null;
  if (value === 'default') { next = DEFAULT_SHORTCUT; nextLock = DEFAULT_LOCK_KEY; }
  else {
    const pressed = typeof value.code === 'string' ? { ...value, keys: fromDomKey(value.code) } : value, other = kind === 'hold' ? lockKey : hotkey;
    const judged = typeof value.value === 'string' ? judgeShortcut(value.value, kind, other) : judgeCandidate(pressed, other);
    if (!judged.ok) { appSteps?.reach('key_refused'); appSteps?.reach('key_refused_' + (['typing', 'two-typing'].includes(judged.reason) ? 'typing' : ['basic', 'reserved'].includes(judged.reason) ? 'kept' : 'unusable')); return judged; }
    if (kind === 'hold') next = judged.value; else nextLock = judged.value;
    note = judged.note ?? null;
  }
  if (!validShortcut(next) || !validLockKey(nextLock)) return { ok: false, reason: 'unknown', title: brand.name + ' can’t use that key', text: 'Press another key.' };
  if (kind === 'hold' && value?.anyway !== true) {
    const owner = await ownerOf(next);
    if (turn !== keyChange) return { ok: false, reason: 'superseded' };
    if (dictationUnderWay()) { finishShortcutCapture(); return FINISH_FIRST; }
    if (owner) { if (value?.recheck !== true) appSteps?.reach('key_taken'); return { ok: false, reason: 'taken', ...owner, canTake: !APP_STORE || owner.by === 'typing', value: next }; }
  }
  const unchanged = next === hotkey && nextLock === lockKey;
  try { if (!unchanged) preferences.setHotkeys(next, nextLock); }
  catch { finishShortcutCapture(); return { ok: false, reason: 'disk', title: 'The key could not be saved', text: 'Your previous key still works. Check that this ' + (platform.WINDOWS ? 'PC' : 'Mac') + ' has free disk space, then try again.' }; }
  hotkey = next; lockKey = nextLock; shortcutTest = 'idle'; finishShortcutCapture();
  if (kind === 'hold' && value !== 'default') confirmKey(unchanged ? 'key_kept' : 'key_changed');
  sendHotkeyCommand({ hold: parseShortcut(hotkey), lock: parseShortcut(lockKey), app: process.pid, state: recordingState, gesture: recordingGesture, locked: recordingLocked, escape: escapeCancels() });
  globeKeyReadAt = 0; syncBackupKey(); showShortcut();
  return { ok: true, unchanged, note, value: kind === 'lock' ? nextLock : next, ...describeShortcut(kind === 'lock' ? nextLock : next) };
}

async function askTerms() {
  app.focus({ steal: true });
  const choices = ['accept', 'terms', 'privacy', 'quit'];
  const { response } = await dialog.showMessageBox({
    message: `${brand.name}’s Terms of Service`,
    detail: `Please read and accept ${brand.name}’s Terms of Service before you start. They are the agreement between you and the makers of ${brand.name}. Setapp handles your purchase and billing.`,
    buttons: ['Accept', 'Read the Terms', 'Read the Privacy Policy', 'Quit'], defaultId: 0, cancelId: 3, noLink: true });
  return choices[response] ?? 'quit';
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_event, argv) => {
    const activation = platform.WINDOWS && activationArgument(argv || []);
    if (activation) handleActivationUrl(activation);
    else if (!(argv || []).includes(STORE_RESTART_FLAG)) showHistory(landingSection());
  });
  app.on('activate', () => showHistory(activationReturnPending ? 'activation' : landingSection()));

  app.whenReady().then(async () => {
    if (SETAPP) {
      awaitingTerms = true;
      const accepted = await require('./setapp.cjs').createTermsAcceptance({ file: path.join(app.getPath('userData'), 'terms.json'),
        origin: require('./license-config.json').origin, ask: askTerms, openExternal: url => shell.openExternal(url),
        log: message => console.error(message) }).obtain();
      awaitingTerms = false;
      if (!accepted) { app.quit(); return; }
      require('./setapp.cjs').showReleaseNotes(setappFramework, message => console.error('Setapp:', message));
    }
    let openedAt;
    try { openedAt = fs.statSync(app.getPath('userData')).birthtimeMs; } catch {}
    appSteps = require('./app-steps.cjs').createAppSteps({ config: require('./license-config.json'), file: path.join(app.getPath('userData'), 'app-steps.json'),
      platform: process.platform, version: app.getVersion(), system: process.getSystemVersion?.() ?? null, openedAt,
      edition: platform.WINDOWS_STORE ? 'microsoft-store' : APP_STORE ? 'mac-app-store' : SETAPP ? 'setapp' : 'direct',
      enabled: app.isPackaged && !testMachine() && !SETAPP && require('./license-config.json').launched === true,
      secret: () => STORE_ACCESS ? null : licensing?.deviceSecret?.() ?? null });
    appSteps.start();
    installation = APP_STORE || SETAPP ? { snapshot: () => ({ required: false, error: null }), install: () => false } : require('./installation.cjs').createInstallation({ app });
    if (installation.snapshot().required && installation.install()) return;
    if (!installation.snapshot().required) startup = require('./startup.cjs').createStartup({ app, file: path.join(app.getPath('userData'), 'startup.json'), enableOnFirstRun: !APP_STORE && !SETAPP, systemManaged: platform.WINDOWS_STORE });
    const launch = startup?.initialize() || { wasOpenedAtLogin: false };
    readUpdateHold();
    const relaunchedAfterUpdate = STORE_UPDATES ? null : takeUpdateRelaunch();
    if (app.isPackaged && process.platform === 'darwin') {
      notifications = require('./notifications.cjs').createNotifications({ native: require('./native/bin/notifications.node'), changed: () => sendWindow(historyWindow, 'app-status-changed') });
      void notifications.refresh();
    }
    preferences = openPreferences(path.join(app.getPath('userData'), 'overlay-preferences.json'), { onChange: syncVisibility });
    customWords = require('./custom-words-store.cjs').openWords(path.join(app.getPath('userData'), 'custom-words.json'));
    speechSetup = require('./speech-setup.cjs').createSpeechSetup(path.join(app.getPath('userData'), 'speech-setup.json'));
    microphoneAccess = require('./microphone-access.cjs').createMicrophoneAccess({ file: path.join(app.getPath('userData'), 'microphone.json'),
      windows: platform.WINDOWS, read: () => systemPreferences.getMediaAccessStatus('microphone'), probe: probeMicrophone, ready: () => liveWindow(overlay) && overlayReady,
      changed: () => { if (shuttingDown) return; observeSteps(); sendWindow(historyWindow, 'app-status-changed'); syncMicrophoneWarm(); } });
    const inviteFile = path.join(app.getPath('userData'), 'practice-invite.json');
    practiceInvite = { done: fs.existsSync(inviteFile), claim() {
      this.done = true;
      try { fs.writeFileSync(inviteFile, JSON.stringify({ at: new Date().toISOString() }), { mode: 0o600 }); } catch { /* once per run still holds */ }
    } };
    hotkey = preferences.getShortcut(); lockKey = preferences.getLockKey();
    powerMonitor.on('resume', () => { if (!shuttingDown) preferences.reconcile(); });
    if (app.isPackaged && !APP_STORE && !platform.WINDOWS_STORE && !SETAPP) app.setAsDefaultProtocolClient(require('./license-config.json').protocol);
    const licensingChanged = () => {
      sendWindow(historyWindow, 'app-status-changed');
      const access = licensing.snapshot();
      sendWindow(overlay, 'subscription-changed', access);
      if (licensingWasPending && !access.pending && access.allowed) openByItself(() => showHistory('activation', { asked: false }));
      licensingWasPending = !!access.pending;
      reminders?.check();
      observeSteps();
      prepareModelWhenDue();
    };
    licensing = SETAPP
      ? require('./setapp.cjs').createSetappLicensing({ config: require('./license-config.json'), openExternal: url => shell.openExternal(url), changed: licensingChanged })
      : STORE_PURCHASES
      ? require('./store-licensing.cjs').createStoreLicensing({ store: require('./native/bin/store.node'), config: { ...require('./license-config.json'), ...(app.isPackaged ? {} : { tryMinutes: 0 }) },
        tryFile: path.join(app.getPath('userData'), 'try.json'),
        openExternal: url => shell.openExternal(url), changed: licensingChanged,
        purchaseEnded: outcome => appSteps?.reach('purchase_' + outcome),
        window: () => liveWindow(historyWindow) ? historyWindow.getNativeWindowHandle() : null })
      : require('./licensing.cjs').createLicensing({ config: { ...require('./license-config.json'), ...(app.isPackaged ? {} : { freeDays: 0, tryMinutes: 0 }) }, file: path.join(app.getPath('userData'), 'subscription.enc'), safeStorage,
        openExternal: url => shell.openExternal(url), changed: licensingChanged });
    if (platform.WINDOWS_STORE && app.isPackaged) licensing = require('./windows-store-plans.cjs').createStorePlans({ licensing, products: require('./license-config.json').microsoftProducts || {},
      helper: platform.helper(__dirname, 'plans'), buyer: () => require(path.join(__dirname, 'native', 'bin', `win32-${process.arch}`, 'buy.node')),
      file: path.join(app.getPath('userData'), 'store-plan.enc'), safeStorage, openExternal: url => shell.openExternal(url), changed: licensingChanged,
      window: () => liveWindow(historyWindow) ? historyWindow.getNativeWindowHandle() : null,
      purchaseEnded: outcome => appSteps?.reach('purchase_' + outcome),
      record: row => health?.record({ event: 'store-plans', at: Date.now(), appVersion: app.getVersion(), ...row }) });
    licensingWasPending = !!licensing.snapshot().pending;
    licensing.start();
    observeSteps();
    powerMonitor.on('resume', () => { if (!shuttingDown) licensing.resume(); });
    const feed = new URL(require('./update-config.json').feedURL);
    feed.search = new URLSearchParams({ version: app.getVersion(), platform: process.platform, arch: process.arch }).toString();
    const storeRestart = platform.WINDOWS_STORE && app.isPackaged ? registerStoreRestart() : false;
    if (platform.WINDOWS_STORE && app.isPackaged && !storeRestart) updateFailed('restart');
    updater = require('./updater.cjs').createUpdater({ engine: updateEngine, feedURL: feed.href,
      currentVersion: app.getVersion(), enabled: !STORE_UPDATES && app.isPackaged && (platform.WINDOWS || (process.platform === 'darwin' && process.arch === 'arm64')) && !installation.snapshot().required
        && (!platform.WINDOWS_STORE || storeRestart),
      canRestart: () => !updateBusy(), changed: updateChanged, quiet: updateQuiet, installing: updateInstalling,
      ...(platform.WINDOWS_STORE ? { fetchRelease: updateEngine.fetchRelease, interval: 4 * 3600000 } : {}) });
    powerMonitor.on('resume', () => { if (!shuttingDown) updater.resume(); });
    powerMonitor.on('lock-screen', () => { if (!shuttingDown) updater.reconcile(); });
    try {
      history = require('./history-store.cjs')(path.join(app.getPath('userData'), 'dictation-history', 'history.sqlite'));
      longRecorder = createLongRecorder({ history, onProgress: () => stability?.progress('recording') });
    }
    catch (error) { console.error('Dictation history could not open', error.code || error.name); }
    storeRating = require('./store-rating.cjs').createStoreRating({ file: path.join(app.getPath('userData'), 'store-rating.json'), enabled: platform.WINDOWS_STORE,
      productId: require('./update-config.json').microsoftStore?.productId, openExternal: url => shell.openExternal(url),
      appleReview: APP_STORE ? window => require('./native/bin/store.node').requestReview(window) : null });
    reminders = require('./lifecycle-notifier.cjs').createLifecycleNotifier({ copy: lifecycleCopy, file: path.join(app.getPath('userData'), 'reminders.json'), notify: lifecycleNotify,
      getAccess: () => STORE_ACCESS ? null : licensing?.snapshot(), getStats: () => history?.stats?.() ?? null, statsBetween: (from, to) => history?.statsBetween?.(from, to) ?? null,
      busy: () => recordingState !== 'idle', device: deviceName(), show: () => showHistory(landingSection()),
      rating: platform.WINDOWS_STORE ? { take: stats => storeRating?.takeNotice(stats?.timedDictations ?? 0) ? storeRating.notice : null,
        open: () => { appSteps?.reach('rating_opened'); void storeRating?.rate(); } } : null });
    reminders.start();
    powerMonitor.on('resume', () => { if (!shuttingDown) reminders?.check(); });

    const isOverlay = wc => liveWindow(overlay) && wc === overlay.webContents && wc.getURL() === OVERLAY_URL;
    session.defaultSession.setPermissionCheckHandler((wc, permission, _origin, details) =>
      (isOverlay(wc) && permission === "media" && details.mediaType === "audio") || (isOverlay(wc) && permission === 'hid')
    );
    session.defaultSession.setDevicePermissionHandler(details =>
      DICTATION_DEVICES && details.deviceType === 'hid' && details.origin === 'file://' && details.device?.vendorId === PHILIPS_VENDOR);
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) =>
      cb(isOverlay(wc) && permission === "media" && details.isMainFrame === true &&
        details.mediaTypes?.length === 1 && details.mediaTypes[0] === "audio")
    );

    if (typeof app.getAppMetrics === 'function') startStability();
    if (process.platform === 'darwin') {
      try {
        desktops = createDesktops({ native: require('./native/bin/surface.node'), screen, activate: () => app.focus({ steal: true }),
          onDesktopChange: changed => systemPreferences.subscribeWorkspaceNotification('NSWorkspaceActiveSpaceDidChangeNotification', () => { if (!shuttingDown) changed(); }) });
      } catch (error) { console.error('Desktops unavailable:', error.message); } // Yap opens its window as any app does.
    }
    startRemoteKey();
    createOverlay();
    createTray();
    registerShortcut();
    if (activationReturnPending) { showHistory('activation'); void licensing.refresh(true); activationReturnPending = false; }
    else if (desktops) {
      const opens = windowAtStart({ atLogin: launch.wasOpenedAtLogin, update: relaunchedAfterUpdate, fullScreen: desktops.fullScreen(),
        ready: transcribedCount() > 0 || appSteps.reached('setup_done') });
      if (opens === 'now') showHistory(landingSection(), { asked: false });
      else if (opens === 'ordinary') openByItself(() => showHistory(landingSection(), { asked: false }));
    }
    else if (!launch.wasOpenedAtLogin && relaunchedAfterUpdate?.window !== false && !(platform.WINDOWS_STORE && (process.argv || []).includes(STORE_RESTART_FLAG) && !relaunchedAfterUpdate)) showHistory(landingSection());
  });
}

function isTrustedFrame(event) {
  return liveWindow(overlay) && event.sender === overlay.webContents &&
    event.senderFrame === overlay.webContents.mainFrame && event.senderFrame.url === OVERLAY_URL;
}

ipcMain.handle("overlay-expanded", (event, expanded) => {
  if (!isTrustedFrame(event) || (typeof expanded !== 'boolean' && !['recording', 'extend', 'long'].includes(expanded))) return false;
  const size = typeof expanded === 'string' ? OVERLAY_SIZES[expanded] : expanded ? OVERLAY_SIZES.expanded : OVERLAY_SIZES.compact;
  const bounds = overlay.getBounds();
  if (bounds.width === size.width && bounds.height === size.height) return true;
  const area = screen.getDisplayMatching(bounds).bounds;
  overlay.setBounds(resizedBounds(bounds, size, area));
  return true;
});

function measuredTiming(timing) {
  return timing && [timing.recordingMs, timing.processingMs].every(value => Number.isFinite(value) && value >= 0 && value <= LONG_MAX_MS) ? timing : {};
}
function dictationLength(timing, text) { return { recordingMs: timing.recordingMs, words: String(text).trim().split(/\s+/).filter(Boolean).length }; }
function speakableText(text) { return text.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g, ''); }
function validTranscript(payload, maxLength = 100000) {
  const { text, rawText } = payload || {};
  return typeof text === 'string' && !!text.trim() && text.length <= maxLength && (rawText === undefined || (typeof rawText === 'string' && rawText.length <= maxLength));
}
ipcMain.handle("insert-text", async (event, payload) => {
  if (!isTrustedFrame(event)) return false;
  const { target } = payload || {};
  if (!validTranscript(payload)) return false;
  const text = speakableText(payload.text);
  if (!text.trim()) return false;
  if (!history) throw new Error('Local history is unavailable. Your audio is available to retry.');
  const measured = measuredTiming(payload.timing);
  const savedId = typeof payload.savedId === 'string' && history.get(payload.savedId)?.status === 'audio-saved' ? payload.savedId : null;
  const kept = savedId && (history.getSegments(savedId).length ? history.completeLongRecording(savedId, text, payload.rawText, measured.processingMs)
    : history.keepText(savedId, text, payload.rawText, measured.processingMs, 'saved'));
  const id = kept ? savedId : history.add(text, measured, payload.rawText);
  licensing?.recordDictation?.(Date.now(), dictationLength(measured, text));
  microphoneAccess?.heard();
  appSteps?.reach('first_dictation'); appSteps?.reach('dictation');
  const insertionStarted = Date.now();
  let status, copyable = false;
  if (target === process.pid && practiceArmed && liveWindow(historyWindow)) { sendWindow(historyWindow, 'practice-text', text); status = 'inserted'; }
  else if (APP_STORE) {
    clipboard.writeText(text); status = 'copied';
    if (target !== process.pid && appSteps?.reach('first_app_dictation')) sendWindow(historyWindow, 'app-status-changed');
  }
  else if (target === process.pid) {
    status = 'yap-window';
    appSteps?.reach('not_typed');
    appSteps?.reach('not_typed_no_field');
    appSteps?.reach('not_typed_in_yap');
    undelivered = { id, text }; copyable = true;
  }
  else {
    const delivery = Number.isSafeInteger(target) && target > 0 ? await insertIntoFrontmost(text, target) : { status: 'focus-changed', stage: null, kind: null };
    status = delivery.status;
    if (['inserted', 'sent'].includes(status)) {
      if (appSteps?.reach('first_app_dictation')) sendWindow(historyWindow, 'app-status-changed');
    } else {
      appSteps?.reach('not_typed');
      appSteps?.reach(notTypedCause(status, delivery.stage));
      appSteps?.reach('not_typed_in_' + (target === process.pid ? 'yap' : delivery.kind || 'app'));
      undelivered = { id, text }; copyable = true;
    }
  }
  if (!shuttingDown) history?.update(id, status, measured.processingMs === undefined ? undefined : measured.processingMs + Date.now() - insertionStarted);
  sendWindow(historyWindow, 'history-changed'); reminders?.check();
  return { id, status, copyable };
});
let undelivered = null;
ipcMain.handle('copy-undelivered', (event, id) => {
  if (!isTrustedFrame(event) || !undelivered || typeof id !== 'string' || id !== undelivered.id) return false;
  clipboard.writeText(undelivered.text); undelivered = null;
  return true;
});
function notTypedCause(status, stage) {
  if (status === 'focus-changed') return stage === 'recheck-field' ? 'not_typed_field_changed' : 'not_typed_app_changed';
  return { 'no-text-field': 'not_typed_no_field', 'accessibility-unavailable': 'not_typed_no_answer', 'protected-field': 'not_typed_protected' }[status] || 'not_typed_other';
}
const savedTranscriptions = new Map();
function settleSavedTranscription(id, outcome) {
  const resolve = savedTranscriptions.get(id);
  if (resolve) { savedTranscriptions.delete(id); resolve(outcome); }
}
function settleAllSavedTranscriptions() { for (const id of [...savedTranscriptions.keys()]) settleSavedTranscription(id, 'failed'); }
ipcMain.handle('keep-audio', (event, payload) => {
  if (!isTrustedFrame(event) || !history) return null;
  const { data, rate } = payload || {};
  if (!(data instanceof Float32Array) || !recordingAudio.validRate(rate) || !data.length || data.length > rate * 3600) return null;
  try {
    const id = history.addAudio(recordingAudio.encode(data, rate), measuredTiming(payload.timing));
    sendWindow(historyWindow, 'history-changed'); reminders?.check();
    return { id };
  } catch (error) { console.error('Kept recording could not be saved', error.code || error.name); return null; }
});
ipcMain.handle('kept-recording', (event, payload) => {
  if (!isTrustedFrame(event)) return false;
  const { id, outcome } = payload || {};
  if ((id !== null && typeof id !== 'string') || !['text','no-speech','failed','stopped','discard','busy'].includes(outcome)) return false;
  let saved = true;
  if (outcome === 'text') {
    if (!validTranscript(payload) || !history) return false;
    const timing = measuredTiming(payload.timing);
    if (id === null) history.update(history.add(payload.text, timing, payload.rawText), 'kept');
    else saved = history.keepText(id, payload.text, payload.rawText, timing.processingMs);
    if (saved) { licensing?.recordDictation?.(Date.now(), dictationLength(timing, payload.text)); microphoneAccess?.heard(); appSteps?.reach('first_dictation'); appSteps?.reach('dictation'); }
  } else if (outcome === 'discard' && id) history?.remove(id);
  if (id) settleSavedTranscription(id, outcome === 'text' && !saved ? 'missing' : outcome);
  sendWindow(historyWindow, 'history-changed'); reminders?.check();
  return saved;
});
ipcMain.handle('long-record-start', (event, rate) => {
  if (!isTrustedFrame(event) || !history || !longRecorder || !licensing?.canStart() || !validLongRate(rate)) return null;
  try {
    const started = longRecorder.start(rate);
    longRecordingActive = true;
    syncCaptureArm(); updateTray();
    sendWindow(historyWindow, 'history-changed'); sendWindow(historyWindow, 'app-status-changed');
    return started;
  } catch (error) { console.error('Long recording could not start', error.code || error.name); return null; }
});
ipcMain.handle('long-record-chunk', (event, samples) => {
  if (!isTrustedFrame(event) || !longRecorder || !(samples instanceof Float32Array) || !samples.length || samples.length > 48000 * 30) return { ok: false };
  try {
    const result = longRecorder.append(samples);
    return result;
  } catch (error) { console.error('Long recording chunk failed', error.code || error.name); return { ok: false }; }
});
ipcMain.handle('long-record-finish', event => {
  if (!isTrustedFrame(event) || !longRecorder) return null;
  longRecordingActive = false;
  let result = null;
  try { result = longRecorder.finish(); }
  catch (error) { console.error('Long recording finish failed', error.code || error.name); }
  if (result?.kept) appSteps?.reach('long_record');
  syncCaptureArm(); updateTray();
  sendWindow(historyWindow, 'history-changed'); sendWindow(historyWindow, 'app-status-changed');
  return result;
});
ipcMain.handle('long-record-read-segment', (event, id, seq) => {
  if (!isTrustedFrame(event) || !history || typeof id !== 'string' || !Number.isSafeInteger(seq) || seq < 0) return null;
  try {
    const wav = history.readSegmentAudio(id, seq);
    if (!wav) return null;
    return recordingAudio.decode(wav);
  } catch { return null; }
});
ipcMain.handle('long-record-save-segment', (event, payload) => {
  if (!isTrustedFrame(event) || !history) return false;
  const { id, seq, outcome } = payload || {};
  if (typeof id !== 'string' || !Number.isSafeInteger(seq) || seq < 0 || !['text', 'no-speech'].includes(outcome)) return false;
  if (outcome === 'text') {
    if (!validTranscript(payload, 100000)) return false;
    const text = speakableText(payload.text);
    const rawText = typeof payload.rawText === 'string' ? speakableText(payload.rawText) : null;
    if (!history.saveSegmentText(id, seq, text, rawText, 'transcribed')) return false;
  } else {
    if (!history.saveSegmentText(id, seq, '', null, 'no-speech')) return false;
  }
  stability?.progress('transcribing');
  sendWindow(historyWindow, 'history-changed');
  return true;
});
ipcMain.handle('long-record-complete', (event, payload) => {
  if (!isTrustedFrame(event) || !history) return { saved: false };
  const { id, outcome } = payload || {};
  if (typeof id !== 'string' || !['text', 'no-speech', 'failed', 'stopped', 'busy'].includes(outcome)) return { saved: false };
  let saved = true, copyable = false;
  if (outcome === 'text') {
    if (!validTranscript(payload, 500000)) return { saved: false };
    const text = speakableText(payload.text);
    const rawText = typeof payload.rawText === 'string' ? speakableText(payload.rawText) : undefined;
    if (!text.trim()) return { saved: false };
    const timing = measuredTiming(payload.timing);
    saved = history.completeLongRecording(id, text, rawText, timing.processingMs);
    if (saved) {
      licensing?.recordDictation?.(Date.now(), dictationLength(timing, text));
      microphoneAccess?.heard(); appSteps?.reach('first_dictation'); appSteps?.reach('dictation');
      undelivered = { id, text }; copyable = true;
    }
  }
  settleSavedTranscription(id, outcome === 'text' && !saved ? 'missing' : outcome);
  sendWindow(historyWindow, 'history-changed'); sendWindow(historyWindow, 'app-status-changed'); reminders?.check();
  return { saved, id, copyable };
});
const practicing = () => practiceArmed && liveWindow(historyWindow) && historyWindow.isFocused();
let microphoneWarm = false;
function syncMicrophoneWarm() {
  const next = !shuttingDown && practicing() && licensing?.snapshot().allowed === true && microphoneStatus() === 'granted';
  if (next !== microphoneWarm) { microphoneWarm = next; sendWindow(overlay, 'microphone-warm', next); }
  syncCaptureArm();
}
const NATIVE_CAPTURE = process.platform === 'darwin' && !APP_STORE && process.env?.YAP_NATIVE_CAPTURE !== 'off';
let sentArmed = null;
let nativeSilent = false;
function captureArmed() {
  return NATIVE_CAPTURE && !nativeSilent && !shuttingDown && !longRecordingActive && !microphoneWarm && !shortcutCapture && licensing?.snapshot().allowed === true &&
    microphoneStatus() === 'granted' && updater?.snapshot().phase !== 'installing' && stability?.snapshot().disabled !== true;
}
function syncCaptureArm() {
  const next = captureArmed();
  if (next === sentArmed || !hotkeyMonitor) return;
  sentArmed = next; sendHotkeyCommand({ armed: next });
}
ipcMain.handle('native-capture-silent', event => {
  if (!isTrustedFrame(event) || nativeSilent) return false;
  nativeSilent = true; health?.record({ event: 'capture-native', at: Date.now(), outcome: 'silent' }); syncCaptureArm();
  return true;
});
ipcMain.handle('native-capture-stop', (event, gesture, discard) => {
  if (!isTrustedFrame(event) || !Number.isSafeInteger(gesture) || gesture < 0) return false;
  sendHotkeyCommand({ captureStop: gesture, discard: discard === true });
  return true;
});
ipcMain.handle('native-capture-extend', (event, gesture) => {
  if (!isTrustedFrame(event) || !Number.isSafeInteger(gesture) || gesture < 0) return false;
  sendHotkeyCommand({ captureExtend: gesture });
  return true;
});
ipcMain.handle('capture-target', event => !isTrustedFrame(event) ? null : practicing() ? process.pid : getFrontmostApp());
ipcMain.handle('health-policy', event => {
  if (!isTrustedFrame(event)) return null;
  sampleResources();
  return stability?.policy() || { backend: 'wasm', blocked: false };
});
ipcMain.handle('health-pong', event => { if (isTrustedFrame(event)) stability?.pong(); });
ipcMain.handle('health-recovered', event => { if (isTrustedFrame(event)) stability?.recovered(); });
ipcMain.handle('show-history', event => { if (isTrustedFrame(event)) showHistory(); });
ipcMain.handle('open-app', event => {
  if (!isTrustedFrame(event)) return false;
  showHistory('home');
  return true;
});
ipcMain.handle('overlay-pointer', (event, phase, point) => {
  if (!isTrustedFrame(event)) return false;
  return overlayPointer(phase, point);
});
function isHistoryFrame(event) {
  return liveWindow(historyWindow) && event.sender === historyWindow.webContents &&
    event.senderFrame === historyWindow.webContents.mainFrame && event.senderFrame.url === HISTORY_URL;
}
ipcMain.handle('history-list', (event, offset, search = '') => {
  if (!isHistoryFrame(event)) return null;
  if (!history) throw new Error('Local history is unavailable.');
  return history.list(Number.isSafeInteger(offset) && offset >= 0 ? offset : 0, typeof search === 'string' ? search.slice(0, 200) : '');
});
ipcMain.handle('history-copy', async (event, id, original = false) => {
  if (!isHistoryFrame(event) || typeof id !== 'string' || typeof original !== 'boolean') return false;
  const entry = history?.get(id);
  if (!entry) return false;
  await clipboard.writeText(original ? entry.raw_text ?? entry.text : entry.text); // Only this explicit user action changes the clipboard.
  return true;
});
ipcMain.handle('history-transcribe', async (event, id, includeText = false) => {
  if (!isHistoryFrame(event) || typeof id !== 'string' || typeof includeText !== 'boolean') return { ok: false, reason: 'failed' };
  if (!liveWindow(overlay) || savedTranscriptions.size || !['idle','success','saved','error'].includes(recordingState)) return { ok: false, reason: 'busy' };
  if (!licensing?.canStart()) return { ok: false, reason: 'access' };
  const segments = history?.getSegments?.(id) || [];
  if (segments.length > 0) {
    const entry = history.get(id);
    if (!entry || entry.status !== 'audio-saved') return { ok: false, reason: 'missing' };
    const outcome = await new Promise(resolve => {
      savedTranscriptions.set(id, resolve);
      sendWindow(overlay, 'transcribe-long-saved', {
        id,
        totalMs: entry.recording_ms || segments.reduce((sum, seg) => sum + (seg.duration_ms || 0), 0),
        segments: segments.map(seg => ({ seq: seg.seq, status: seg.status, durationMs: seg.duration_ms, text: seg.text || '', rawText: seg.raw_text || '' })),
      });
    });
    if (outcome !== 'text') return { ok: false, reason: outcome };
    return includeText ? { ok: true, reason: outcome, text: history?.get(id)?.text ?? '' } : { ok: true, reason: outcome };
  }
  let audio;
  try {
    const wav = history?.readAudio(id);
    if (!wav) return { ok: false, reason: 'missing' };
    audio = recordingAudio.decode(wav);
  } catch { return { ok: false, reason: 'failed' }; }
  const outcome = await new Promise(resolve => {
    savedTranscriptions.set(id, resolve);
    sendWindow(overlay, 'transcribe-saved', { id, data: audio.samples, rate: audio.rate });
  });
  if (outcome !== 'text') return { ok: false, reason: outcome };
  return includeText ? { ok: true, reason: outcome, text: history?.get(id)?.text ?? '' } : { ok: true, reason: outcome };
});
ipcMain.handle('history-delete', (event, id) => {
  if (!isHistoryFrame(event) || typeof id !== 'string') return false;
  history?.remove(id);
  sendWindow(historyWindow, 'history-changed'); reminders?.check();
  return true;
});

ipcMain.handle("toggle-dictation", (event) => {
  if (isTrustedFrame(event)) return triggerToggle();
});

ipcMain.handle("hotkey-label", event => isTrustedFrame(event) ? describeShortcut(activeShortcut()).label : null);
ipcMain.handle('lockkey-label', event => isTrustedFrame(event) ? describeShortcut(lockKey).label : null);
ipcMain.handle("brand-name", event => isTrustedFrame(event) ? brand.name : null);
ipcMain.handle('dictation-settings', event => isTrustedFrame(event) ? { applyCommands: preferences.getSpokenPunctuation(), languages: preferences.getLanguages(), words: customWords?.list() ?? [] } : null);
ipcMain.handle('native-speech-capabilities', event => isTrustedFrame(event) ? getNativeSpeech().capabilities() : { available: false });
ipcMain.handle('native-speech-dispose', event => { if (isTrustedFrame(event)) nativeSpeech?.dispose(); });
ipcMain.handle('native-speech-cancel', event => { if (isTrustedFrame(event)) nativeSpeech?.cancel(); });
ipcMain.handle('native-speech', async (event, value) => {
  if (!isTrustedFrame(event)) return { error: 'Speech recognition is unavailable.' };
  if (['detect', 'transcribe'].includes(value?.operation) && !licensing?.canStart()) return { error: 'Check subscription access in Settings.' };
  try { return await getNativeSpeech().request(value); }
  catch (error) { return { error: error.message }; }
});
let globeKey = null, globeKeyReadAt = 0;
const GLOBE_ACTIONS = { 1: 'input', 2: 'emoji', 3: 'dictation' };
function readGlobeKey() {
  if (APP_STORE || process.platform !== 'darwin' || hotkey !== 'Fn') { globeKey = null; return; }
  if (Date.now() - globeKeyReadAt < 3000) return;
  globeKeyReadAt = Date.now();
  execFile('/usr/bin/defaults', ['read', 'com.apple.HIToolbox', 'AppleFnUsageType'], { timeout: 3000 }, (error, stdout) => {
    if (shuttingDown) return;
    const value = error ? 'unknown' : String(stdout).trim() === '0' ? null : GLOBE_ACTIONS[String(stdout).trim()] || 'unknown';
    if (value !== globeKey) { globeKey = value; sendWindow(historyWindow, 'app-status-changed'); }
  });
}
ipcMain.handle('app-status', event => {
  if (!isHistoryFrame(event)) return null;
  readGlobeKey();
  void notifications?.refresh();
  const accessibility = APP_STORE || platform.WINDOWS || systemPreferences.isTrustedAccessibilityClient(false);
  if (!hotkeyMonitor && accessibility) registerShortcut();
  microphoneAccess?.check();
  const microphone = microphoneStatus(), subscription = licensing?.snapshot();
  if (platform.WINDOWS && subscription?.tryEnded) subscription.trialArm = appSteps?.windowsTrialArm();
  const stats = history?.stats() ?? null;
  if (APP_STORE && liveWindow(historyWindow) && historyWindow.isFocused()) {
    void storeRating?.askApple({ dictations: stats?.timedDictations, version: app.getVersion(),
      busy: recordingState !== 'idle', window: historyWindow.getNativeWindowHandle() });
  }
  observeSteps();
  const speechSetupStarted = prepareModelWhenDue();
  const firstDictationDone = (stats?.transcribedDictations ?? 0) > 0;
  const firstAppDictationDone = appSteps?.reached('first_app_dictation') === true;
  const firstDictationRecoveryId = stats && !firstDictationDone ? history.latestSavedRecording() : null;
  return { name: brand.name, version: app.getVersion(), appStore: APP_STORE, windowsStore: platform.WINDOWS_STORE === true, setapp: SETAPP, storePurchases: STORE_PURCHASES, storeUpdates: STORE_UPDATES || (platform.WINDOWS_STORE && updater?.snapshot().phase === 'disabled'), platform: process.platform, hotkey: shortcutLabel(), hotkeyName: shortcutName(), hotkeyKeys: describeShortcut(hotkey).keys, lockKey: describeShortcut(lockKey).label, lockKeyName: describeShortcut(lockKey).name, shortcutCapture, shortcutRemote, remoteKeyHere: remoteKey?.listens === true, shortcutRegistered, shortcutIssue, secureInputBlocksShortcut: secureInputBlocksShortcut(), secureInputApp, shortcutTest, keyConfirmed: preferences.getKeyConfirmed(), enginePaused: stability?.snapshot().disabled === true,
    modelSize: `about ${(speechDownloadBytes(preferences.getLanguages()) / 1e9).toFixed(1)} GB`,
    microphone, microphoneCheck: microphoneAccess?.found() ?? null, microphoneWhy: microphoneAccess?.why() ?? null, accessibility, speechSetupStarted, speechDownloaded: getNativeSpeech().downloaded(),
    speechReadyOnce: speechReadyOnce(), speechFailure,
    speech: speechState, speechPreparation, recording: recordingState, dictating: dictationUnderWay(), recordingHandsFree: recordingLocked, longRecording: longRecordingActive,
    shortcutBackup: backupKey ? { name: describeShortcut(backupKey).name, keys: describeShortcut(backupKey).keys } : null,
    keyWatcher: keyUnheard ? 'unheard' : keyWatcherDown ? 'down' : 'ok', globeKey: hotkey === 'Fn' ? globeKey : null, overlay: preferences.snapshot(), totalDictations: stats?.dictations ?? 0, stats, firstDictationDone, firstAppDictationDone, firstDictationRecoveryId, storeRating: storeRating?.due(stats?.timedDictations ?? 0) === true,
    spokenPunctuation: preferences.getSpokenPunctuation(),
    speechMike: DICTATION_DEVICES ? { devices: dictationDevices, recordButton: preferences.getRecordButton() } : null,
    dictationLanguages: { chosen: preferences.getLanguages(), available: SPEECH_LANGUAGES, system: systemLanguages() },
    setupGuide: platform.WINDOWS ? require('./setup-guide-windows.json').map(({ store, ...step }) => platform.WINDOWS_STORE && store ? { ...step, ...store } : step) : require('./setup-guide.json').filter(step => !(APP_STORE && step.id === 'accessibility') && !(STORE_UPDATES && step.id === 'notifications')),
    sisterApps: visibleSisterApps().map(({ slug, name, description }) => ({ slug, name, description, actionLabel: SETAPP ? 'View on Setapp' : 'Get ' + name })),
    subscription, lifecycle: lifecycleStatus(), startup: startup?.snapshot(), installation: installation?.snapshot(), notifications: notifications?.snapshot(), update: updater?.snapshot(), updateBusy: updateBusy() };
});
ipcMain.handle('app-formatting', (event, enabled) => {
  if (!isHistoryFrame(event) || typeof enabled !== 'boolean') return false;
  try { preferences.setSpokenPunctuation(enabled); sendWindow(historyWindow, 'app-status-changed'); return true; }
  catch { return false; }
});
let wordsModule = null;
const wordRules = () => (wordsModule ??= import('./custom-words.mjs'));
function historyTexts(limit = 200) {
  const texts = [];
  try { for (let offset = 0; offset < limit; offset += 50) { const rows = history?.list(offset) ?? []; for (const row of rows) if (row.status !== 'audio-saved' && row.text) texts.push(row.text); if (rows.length < 50) break; } }
  catch (error) { console.error('Your words could not read History', error.name); }
  return texts;
}
function wordsAnswer() {
  const words = customWords?.list() ?? [];
  return { words, declined: customWords?.declined() ?? [], history: words.length ? historyTexts() : [] };
}
ipcMain.handle('app-words', async (event, action, value) => {
  if (!isHistoryFrame(event) || !customWords) return null;
  try {
    const { addWord } = await wordRules();
    const words = customWords.list(), word = typeof value?.word === 'string' ? value.word.normalize('NFC').trim() : '';
    const index = words.findIndex(item => item.word.toLowerCase() === word.toLowerCase());
    const heard = typeof value?.heard === 'string' ? value.heard.trim() : '';
    if (action === 'add' || action === 'accept') {
      const next = addWord(words, word, heard);
      if (!next) return null;
      customWords.setWords(next);
    } else if (action === 'remove') {
      if (index < 0) return null;
      customWords.setWords(words.filter((_, i) => i !== index));
    } else if (action === 'remove-form') {
      if (index < 0 || !heard) return null;
      words[index].heard = words[index].heard.filter(form => form !== heard);
      customWords.setWords(words);
      customWords.decline(words[index].word, heard);
    } else if (action === 'decline') {
      if (index < 0 || !heard) return null;
      customWords.decline(words[index].word, heard);
    } else if (action !== 'list') return null;
    return wordsAnswer();
  } catch (error) { console.error('Your words could not save', error.name); return null; }
});
ipcMain.handle('app-languages', (event, languages) => {
  if (!isHistoryFrame(event)) return false;
  try { preferences.setLanguages(languages); sendWindow(historyWindow, 'app-status-changed'); return true; }
  catch { return false; }
});
ipcMain.handle('app-startup', (event, enabled) => {
  if (!isHistoryFrame(event) || typeof enabled !== 'boolean') return false;
  const result = startup?.set(enabled);
  sendWindow(historyWindow, 'app-status-changed');
  return result;
});
ipcMain.handle('authorize-recording', event => !isTrustedFrame(event) ? false : authorizeRecording());
function authorizeRecording() {
  if (licensing?.canStart()) return { allowed: true };
  licensing?.refused?.();
  const access = licensing?.snapshot();
  const prompt = access?.allowed
    ? { title: 'Unlock your login keychain', detail: 'Then check subscription access in Settings.' }
    : access?.recordingPrompt || { title: 'Check subscription access', detail: 'Open Settings to restore dictation.' };
  health?.record({ event: 'recording-blocked', reason: access?.allowed ? 'keychain' : access?.state || 'unavailable', at: Date.now() });
  if (access?.state === 'free_ended') appSteps?.reach('gate_shown', { within: SHOWING_MS });
  showHistory(access?.allowed ? 'activation' : landingSection());
  if (platform.WINDOWS && liveWindow(historyWindow) && !historyWindow.isFocused()) historyWindow.flashFrame(true);
  return { allowed: false, state: access?.allowed ? 'keychain' : access?.state || 'unavailable', ...prompt };
}
ipcMain.handle('show-subscription', event => {
  if (!isTrustedFrame(event)) return false;
  showHistory(licensing?.snapshot().allowed ? 'activation' : landingSection()); return true;
});
ipcMain.handle('app-subscription', async (event, action, payload) => {
  if (!isHistoryFrame(event) || !licensing) return false;
  if (!STORE_ACCESS && action === 'request-code') {
    const proRequested = payload?.tryPro === true && licensing.snapshot().tryEnded && appSteps?.windowsTrialArm() === 'choice';
    const result = await licensing.requestCode(typeof payload?.email === 'string' ? payload.email.slice(0, 254) : '');
    if (result?.codeEmail) appSteps?.reach('code_sent');
    if (proRequested && result?.codeEmail && !result.notice) appSteps.reach('try_pro_chosen');
    return result;
  }
  const tryPro = platform.WINDOWS && payload?.action === 'try_pro';
  const startsPlan = STORE_PURCHASES ? ['purchase-month', 'purchase-year'].includes(action) : !SETAPP && action === 'link' && (tryPro || ['trial', 'trial_year', 'subscribe'].includes(payload?.action));
  if (startsPlan) appSteps?.reach('trial_tapped', { within: 2000 });
  if (!APP_STORE && !STORE_ACCESS && !platform.WINDOWS_STORE && action === 'first-session-pass') {
    const access = licensing.snapshot();
    if (access.busy || access.pending) return false;
    if (access.account) return licensing.link('pay_once');
    const url = new URL('/pricing', require('./license-config.json').origin);
    url.search = new URLSearchParams({ utm_source: platform.WINDOWS ? 'windows-setup' : 'mac-setup', utm_medium: 'app', utm_campaign: 'first-session' }).toString();
    url.hash = 'month-pass';
    await shell.openExternal(url.href);
    return true;
  }
  if (!STORE_ACCESS && action === 'verify-code') return licensing.verifyCode(typeof payload?.code === 'string' ? payload.code.slice(0, 12) : '');
  if (!STORE_ACCESS && action === 'cancel-code') { licensing.cancelCode(); return true; }
  if (!STORE_ACCESS && action === 'link' && (tryPro || ['account', 'trial', 'trial_year', 'subscribe', 'billing'].includes(payload?.action))) return licensing.link(payload.action);
  if (licensing.buy && action === 'store-buy' && ['month', 'year', 'lifetime'].includes(payload?.plan)) { appSteps?.reach('store_buy_tapped', { within: 2000 }); return licensing.buy(payload.plan); }
  if (licensing.restore && licensing.buy && action === 'store-check') return licensing.restore();
  if (STORE_PURCHASES && action === 'purchase-month') return licensing.purchase('month');
  if (STORE_PURCHASES && action === 'purchase-year') return licensing.purchase('year');
  if (STORE_PURCHASES && action === 'restore') return licensing.restore();
  if (!STORE_ACCESS && action === 'delete-account' && ['idle','success','saved','error','blocked'].includes(recordingState)) return licensing.deleteAccount();
  if (action === 'terms' || action === 'privacy') { await shell.openExternal(new URL(action === 'terms' ? '/legal/terms' : '/legal/privacy', require('./license-config.json').origin).href); return true; }
  if (action === 'activate') return licensing.activate();
  if (action === 'refresh') return licensing.refresh(true);
  if (action === 'manage') return licensing.manage();
  if (action === 'cancel') return licensing.cancelActivation();
  if (action === 'forget' && ['idle','success','saved','error','blocked'].includes(recordingState)) return licensing.forget();
  return false;
});
ipcMain.handle('app-practice', (event, armed) => {
  if (!isHistoryFrame(event) || typeof armed !== 'boolean') return false;
  practiceArmed = armed; syncMicrophoneWarm(); return true;
});
ipcMain.handle('app-shown', (event, kind) => {
  if (kind === 'practice-options') return isHistoryFrame(event) && !!appSteps && !SETAPP && appSteps.reach('practice_options');
  if (!isHistoryFrame(event) || !appSteps) return false;
  if (kind === 'practice') return appSteps.reach('practice_shown');
  if (kind === 'key' || kind === 'key-silent') return appSteps.reach(kind === 'key' ? 'key_shown' : 'key_silent');
  if (!licensing || STORE_ACCESS) return false;
  const { state, tryEnded, codeEmail, offers } = licensing.snapshot();
  if (kind === 'repeat-form' && tryEnded && !codeEmail) {
    const arm = appSteps.windowsTrialArm();
    return !!arm && appSteps.reach(arm === 'choice' ? 'try_pro_shown' : 'try_control_shown');
  }
  if (kind === 'account' && state === 'account_required') appSteps.reach('account_gate_shown', { within: SHOWING_MS });
  if (kind === 'account' && ['account_required', 'trying'].includes(state)) return appSteps.reach('account_shown');
  if (kind === 'reminder' && state === 'free' && lifecycleStatus().banner?.presentation === 'reminder') return appSteps.reach('reminder_shown', { within: SHOWING_MS });
  if (kind === 'store-offer' && offers?.length) return appSteps.reach('store_offer_shown', { within: SHOWING_MS });
  if (kind === 'gate' && state === 'free_ended') return appSteps.reach('gate_shown', { within: SHOWING_MS });
  return false;
});
ipcMain.handle('app-rating', async (event, action) => {
  if (!isHistoryFrame(event) || !storeRating || !['rate', 'later'].includes(action)) return false;
  if (action === 'rate') appSteps?.reach('rating_opened');
  const result = action === 'rate' ? await storeRating.rate() : storeRating.later();
  sendWindow(historyWindow, 'app-status-changed');
  return result;
});
ipcMain.handle('app-reminders', (event, enabled) => {
  if (!isHistoryFrame(event) || typeof enabled !== 'boolean' || !reminders) return false;
  const result = reminders.setReminders(enabled); sendWindow(historyWindow, 'app-status-changed'); return result;
});
ipcMain.handle('app-update', (event, action) => {
  if (!isHistoryFrame(event) || !updater) return false;
  if (action === 'install') {
    if (updateBusy()) return false;
    const result = installation?.install();
    sendWindow(historyWindow, 'app-status-changed');
    return result;
  }
  if (action === 'copy-diagnostics') {
    const state = updater.snapshot();
    clipboard.writeText(JSON.stringify({ version: app.getVersion(), platform: process.platform, arch: process.arch,
      installed: !installation?.snapshot().required, phase: state.phase, checkedAt: state.checkedAt,
      error: state.error, installationError: installation?.snapshot().error }, null, 2));
    return true;
  }
  if (action === 'check') return updater.check();
  if (action === 'refresh') return updater.refresh();
  if (action === 'restart') return updater.restart();
  if (action === 'cancel-restart') return updater.cancelRestart();
  return false;
});
ipcMain.handle('app-reset-engine', event => {
  if (!isHistoryFrame(event)) return false;
  stability?.reset();
  sendWindow(historyWindow, 'app-status-changed');
  return true;
});
ipcMain.handle('shortcut-capture', (event, kind) => {
  if (!isHistoryFrame(event) || ![false,'hold','lock','test','test-passive'].includes(kind)) return { ok: false };
  keyChange++; // closed, or listening anew: a choice still being looked up is no longer wanted
  if (!kind) { finishShortcutCapture(); return { ok: true }; }
  const trouble = captureTrouble();
  if (trouble) return trouble;
  const isTest = kind === 'test' || kind === 'test-passive';
  if (isTest && secureInputBlocksShortcut()) return { ok: false, ...secureNotice() };
  shortcutCapture = kind; armCaptureTimer(); syncCaptureArm();
  if (isTest) shortcutTest = 'listening';
  sendHotkeyCommand({capture: isTest ? 'test' : kind});
  sendWindow(historyWindow, 'app-status-changed');
  return { ok: true, notice: secureInput && !APP_STORE && !isTest ? secureNotice() : null };
});
ipcMain.handle('shortcut-change', (event, value) => isHistoryFrame(event) ? changeShortcut(value) : { ok: false });
ipcMain.handle('open-permission', async (event, kind) => {
  if (!isHistoryFrame(event)) return false;
  if (kind === 'microphone-check') {
    microphoneAccess?.check({ again: true });
  } else if (kind === 'sound') {
    await shell.openExternal(platform.settings.sound);
  } else if (kind === 'microphone') {
    const access = systemPreferences.getMediaAccessStatus('microphone');
    if (platform.WINDOWS) { if (microphoneStatus() !== 'granted') await shell.openExternal(platform.settings.microphone); }
    else if (access === 'not-determined') await systemPreferences.askForMediaAccess('microphone');
    else if (access !== 'granted' || microphoneStatus() !== 'granted') await shell.openExternal(platform.settings.microphone);
  }
  else if (kind === 'accessibility') {
    if (platform.WINDOWS) return false;
    systemPreferences.isTrustedAccessibilityClient(true);
    await shell.openExternal(platform.settings.accessibility);
  } else if (kind === 'dictate') {
    if (recordingState === 'idle') appSteps?.reach('practice_button');
    await triggerToggle();
  } else if (kind === 'keyboard') {
    if (!platform.settings.keyboard) return false;
    globeKeyReadAt = 0;
    await shell.openExternal(platform.settings.keyboard);
  } else if (kind === 'keyboard-shortcuts') {
    if (!platform.settings.keyboardShortcuts) return false;
    await shell.openExternal(platform.settings.keyboardShortcuts);
  } else if (kind === 'speech') {
    sendWindow(overlay, 'prepare-model-quietly');
  } else if (kind === 'notifications') {
    if (!notifications) return false;
    const state = await notifications.refresh();
    if (state.permission === 'not-determined') await notifications.refresh(true);
    else await shell.openExternal(platform.settings.notifications);
  } else return false;
  sendWindow(historyWindow, 'app-status-changed');
  return true;
});
ipcMain.handle('overlay-visibility', (event, action) => {
  if (!isHistoryFrame(event)) return false;
  if (action === 'show') changeVisibility(() => preferences.show());
  else if (action === 'menu') overlayMenu().popup({ window: historyWindow });
  else return false;
  return true;
});
ipcMain.handle('open-sister-app', (event, slug) => {
  if (!isHistoryFrame(event) || typeof slug !== 'string') return false;
  return openSisterApp(slug, 'mac-settings');
});
ipcMain.handle('recording-startup', (event, metrics) => {
  const stages = ['policy','authorization','formatting','microphone','context','worklet','native'];
  const fields = ['startupMs', ...stages.filter(stage => stage !== 'native').map(stage => stage + 'Ms')];
  if (!isTrustedFrame(event) || !['ready','cancelled','blocked','error'].includes(metrics?.outcome) || !stages.includes(metrics?.stage) ||
      !fields.every(key => Number.isFinite(metrics[key]) && metrics[key] >= 0 && metrics[key] <= 3600000)) return false;
  health?.record({event:'capture-startup',at:Date.now(),appVersion:require('./package.json').version,outcome:metrics.outcome,stage:metrics.stage,
    warm: metrics.warm === true, native: metrics.native === true, ...Object.fromEntries(fields.map(key => [key,metrics[key]]))});
  return true;
});
ipcMain.handle('speech-metrics', (event, metrics) => {
  if (!isTrustedFrame(event) || !['webgpu','wasm','coreml','metal','cpu'].includes(metrics?.backend) || !['prepareMs','inferenceMs','audioMs'].every(key => Number.isFinite(metrics[key]) && metrics[key]>=0 && metrics[key]<=3600000)) return false;
  if ((metrics.detectionMs !== undefined || metrics.recognitionMs !== undefined) &&
      !['detectionMs','recognitionMs'].every(key => Number.isFinite(metrics[key]) && metrics[key]>=0 && metrics[key]<=3600000)) return false;
  if (metrics.primaryPrepareMs !== undefined && (!Number.isFinite(metrics.primaryPrepareMs) || metrics.primaryPrepareMs < 0 || metrics.primaryPrepareMs > 3600000)) return false;
  if (metrics.early !== undefined && typeof metrics.early !== 'boolean') return false;
  if (['unusedMs','wakeMs'].some(key => metrics[key] !== undefined && (!Number.isFinite(metrics[key]) || metrics[key] < 0 || metrics[key] > 86400000))) return false;
  if (metrics.routeReason !== undefined && !['primary-ready','primary-loading','primary-failed','primary-unavailable','unsupported-language','primary-only','fixed-language','shared-script'].includes(metrics.routeReason)) return false;
  let freeDiskMB;
  try { const disk = fs.statfsSync(app.getPath('userData')); freeDiskMB = Math.round(disk.bavail * disk.bsize / 1048576); } catch { /* Diagnostics cannot interrupt delivery. */ }
  const resources = stability?.snapshot() || {};
  health?.record({event:'speech-timing',at:Date.now(),appVersion:require('./package.json').version,freeDiskMB,memoryMB:resources.memoryMB,pressure:resources.pressure,thermal:resources.thermal,backend:metrics.backend,routeReason:metrics.routeReason,prepareMs:metrics.prepareMs,primaryPrepareMs:metrics.primaryPrepareMs,inferenceMs:metrics.inferenceMs,audioMs:metrics.audioMs,detectionMs:metrics.detectionMs,recognitionMs:metrics.recognitionMs,unusedMs:metrics.unusedMs,wakeMs:metrics.wakeMs,early:metrics.early});
  return true;
});
ipcMain.handle('speech-preparation', (event, value) => {
  if (!isTrustedFrame(event)) return false;
  const preparation = readSpeechPreparation(value);
  if (!preparation) return false;
  if (speechState !== 'loading' || preparation.language !== 'auto') return false;
  speechPreparation = preparation;
  sendWindow(historyWindow, 'speech-preparation-changed', { speechPreparation });
  return true;
});
const transcribedCount = () => history?.stats?.()?.transcribedDictations ?? 0;
function invitePractice() {
  if (!practiceInvite || practiceInvite.done || transcribedCount() > 0) return;
  setTimeout(() => openByItself(() => {
    if (shuttingDown || practiceInvite.done || recordingState !== 'idle' || transcribedCount() > 0 || !licensing?.canStart()) return;
    practiceInvite.claim();
    if (liveWindow(historyWindow) && historyWindow.isFocused()) return;
    if (liveWindow(historyWindow) && historyWindow.isMinimized?.()) historyWindow.restore();
    showHistory('home');
    if (process.platform === 'darwin') app.focus({ steal: true });
    else if (liveWindow(historyWindow) && !historyWindow.isFocused()) historyWindow.flashFrame(true);
  }), 1500);
}
const SPEECH_SLOW_MS = 10 * 60000;
let speechSlowTimer = null;
function watchFirstDownload() {
  if (speechSlowTimer || getNativeSpeech().downloaded()) return;
  speechSlowTimer = setTimeout(() => { if (speechState === 'loading' && !getNativeSpeech().downloaded()) appSteps?.reach('speech_slow'); }, SPEECH_SLOW_MS);
  speechSlowTimer.unref?.();
}
const speechReadyOnce = () => speechSetup?.isReady() === true || appSteps?.reached('speech_ready') === true;
let modelRetryTimer = null, modelClaimCheck = null, speechReceiver = null;
function prepareModelWhenDue() {
  if (shuttingDown || !speechSetup) return false;
  if (!overlayReady || !liveWindow(overlay) || speechReceiver !== overlay.webContents.mainFrame) return false;
  const due = speechSetup.claim({ ready: speechReadyOnce(), allowed: licensing?.snapshot()?.allowed === true, appStore: APP_STORE,
    speech: speechState, recording: recordingState, overlayReady, dictations: transcribedCount() });
  if (!due) return false;
  sendWindow(overlay, 'prepare-model-quietly');
  clearTimeout(modelClaimCheck);
  modelClaimCheck = setTimeout(() => { modelClaimCheck = null; if (!['loading', 'ready'].includes(speechState)) prepareModelWhenDue(); }, require('./speech-setup.cjs').GAP_MS + 1000);
  modelClaimCheck.unref?.();
  return true;
}
function retryModelLater() {
  clearTimeout(modelRetryTimer); modelRetryTimer = null;
  const wait = speechSetup?.retryIn() ?? 0;
  if (!wait || speechReadyOnce()) return;
  modelRetryTimer = setTimeout(() => { modelRetryTimer = null; prepareModelWhenDue(); }, wait + 1000);
  modelRetryTimer.unref?.();
}
function showSpeechFailure(reason) {
  speechFailure = { reason, at: Date.now() };
  const failures = require(platform.WINDOWS ? './setup-guide-windows.json' : './setup-guide.json').find(step => step.id === 'speech')?.failures || {};
  const bar = (failures[reason] || failures.unknown)?.bar;
  sendWindow(overlay, 'speech-failure', { ...speechFailure, title: bar?.[0] ?? null, detail: bar?.[1] ?? null });
  sendWindow(historyWindow, 'app-status-changed');
}
ipcMain.handle('speech-state', (event, value, backend) => {
  if (!isTrustedFrame(event) || !['idle', 'loading', 'ready', 'error'].includes(value)) return false;
  speechState = value;
  if (value === 'loading') watchFirstDownload();
  appSteps?.speech(value); observeSteps();
  if (value === 'ready') { speechSetup?.ready(); speechFailure = null; clearTimeout(modelRetryTimer); modelRetryTimer = null; invitePractice(); }
  if (value === 'error') { speechSetup?.failed(); if (!speechFailure || Date.now() - speechFailure.at > 60000) showSpeechFailure('unknown'); retryModelLater(); }
  if (value === 'idle' && speechReceiver !== event.senderFrame) {
    speechReceiver = event.senderFrame;
    prepareModelWhenDue();
  } else if (value === 'idle') setTimeout(prepareModelWhenDue, 1000).unref?.();
  if (value !== 'loading') speechPreparation = null;
  if (value === 'ready' && ['webgpu','wasm','coreml','metal','cpu'].includes(backend)) health?.record({event:'speech-ready',at:Date.now(),backend});
  if (value === 'error') health?.record({ event: 'speech-error', at: Date.now(), state: recordingState, gesture: recordingGesture, locked: recordingLocked });
  sendWindow(historyWindow, 'app-status-changed'); updater?.reconcile(); return true;
});
ipcMain.handle('recording-event', (event, name, reason) => {
  if (!isTrustedFrame(event) || !['capture-stop','capture-keep','capture-extend','capture-cancel','capture-interrupted','input-ignored'].includes(name) || !['key-release','locked-toggle','menu-toggle','long-button','duration-limit','escape','cancel-button','early-release','stale-gesture','locked-release','microphone-disconnected','restarted','key-chord'].includes(reason)) return false;
  health?.record({event:name, reason, at:Date.now(), state:recordingState, gesture:recordingGesture, locked:recordingLocked});
  if (name === 'capture-stop' && reason === 'duration-limit') appSteps?.reach('dictation_limit');
  return true;
});
const DICTATION_STEPS = { pressed: 'key_pressed', 'hands-free': 'hands_free', 'released-early': 'released_early', 'released-starting': 'released_while_starting',
  silent: 'no_words_silent', quiet: 'no_words_quiet', 'no-words': 'no_words', failed: 'recognition_failed' };
const PRACTICE_FEEDBACK_KINDS = new Set(['released-early', 'released-starting', 'silent', 'quiet', 'no-words', 'failed']);
ipcMain.handle('dictation-step', (event, kind) => {
  if (!isTrustedFrame(event) || !Object.hasOwn(DICTATION_STEPS, kind)) return false;
  if (PRACTICE_FEEDBACK_KINDS.has(kind) && liveWindow(historyWindow) && transcribedCount() === 0) {
    sendWindow(historyWindow, 'practice-feedback', { kind, at: Date.now() });
  }
  return appSteps?.reach(DICTATION_STEPS[kind]) ?? false;
});
const MICROPHONE_CAUSES = require('./microphone-access.cjs').CAUSES;
const microphoneFailures = () => require(platform.WINDOWS ? './setup-guide-windows.json' : './setup-guide.json').find(step => step.id === 'microphone')?.failures || {};
ipcMain.handle('microphone-failed', (event, input) => {
  if (!isTrustedFrame(event)) return null;
  const cause = typeof input?.cause === 'string' && input.cause !== 'silent' && MICROPHONE_CAUSES.includes(input.cause) ? input.cause : 'other';
  health?.record({ event: 'microphone-failed', at: Date.now(), outcome: cause, stage: ['microphone', 'context', 'worklet'].includes(input?.stage) ? input.stage : undefined,
    reason: typeof input?.name === 'string' && /^[A-Za-z]{1,40}$/.test(input.name) ? input.name : undefined });
  microphoneAccess?.failed(cause);
  appSteps?.reach('microphone_failed'); appSteps?.reach('microphone_failed_' + cause);
  const failures = microphoneFailures(), bar = (failures[cause] || failures.other)?.bar;
  return { cause, title: bar?.[0] ?? null, detail: bar?.[1] ?? null };
});
ipcMain.handle('show-microphone', event => {
  if (!isTrustedFrame(event)) return false;
  showHistory('home'); return true;
});
ipcMain.handle('microphone-probed', (event, id, found) => {
  if (!isTrustedFrame(event) || !microphoneProbes.has(id)) return false;
  microphoneProbes.get(id)(found === 'heard' || MICROPHONE_CAUSES.includes(found) ? found : found === null ? null : 'unknown');
  return true;
});
ipcMain.handle('recording-state', (event, value, input) => {
  if (!isTrustedFrame(event) || !['idle', 'starting', 'recording', 'transcribing', 'preparing', 'delivering', 'cancelling', 'success', 'saved', 'error', 'blocked'].includes(value)) return false;
  recordingGesture = Number.isSafeInteger(input?.gesture) && input.gesture >= 0 ? input.gesture : null;
  recordingLocked = input?.locked === true;
  if (recordingState !== value) health?.record({event:'capture-state', at:Date.now(), state:value, gesture:recordingGesture, locked:recordingLocked});
  if (recordingState !== value && value === 'recording') { microphoneAccess?.opened(); observeSteps(); }
  if (recordingState !== value && value === 'recording' && SETAPP) require('./setapp.cjs').reportUse(setappFramework);
  recordingState = value; stability?.state(value); sendHotkeyCommand({ state: value, gesture: recordingGesture, locked: recordingLocked, escape: escapeCancels() }); syncCaptureArm(); syncVisibility(); updater?.reconcile(); return true;
});

ipcMain.handle('dictation-device-button', (event, input) => {
  if (!isTrustedFrame(event) || !DICTATION_DEVICES || typeof input?.button !== 'string' || typeof input.down !== 'boolean' || !Number.isSafeInteger(input.device)) return false;
  const code = dictationDevices.find(device => device.id === input.device)?.code;
  if (input.button === 'record') {
    if (input.down) devicePress = { id: input.device, microphone: typeof input.microphone === 'string' ? input.microphone.slice(0, 200) : null };
    const hold = input.held === true || preferences?.getRecordButton() === 'hold';
    sendHotkeyCommand({ device: input.down ? { press: true, hold, microphone: devicePress?.microphone ?? undefined } : { press: false } });
  } else if (['stop', 'eol'].includes(input.button) && input.down) sendHotkeyCommand({ device: { finish: true } });
  else return true;
  health?.record({ event: 'input-device', button: input.button, outcome: input.gone === true ? 'unplugged' : input.down ? 'down' : 'up', at: Date.now(), state: recordingState, deviceCode: Number.isSafeInteger(code) ? code : undefined });
  return true;
});
ipcMain.handle('dictation-devices', (event, list) => {
  if (!isTrustedFrame(event) || !Array.isArray(list)) return false;
  const next = list.slice(0, 8).filter(item => Number.isSafeInteger(item?.id)).map(item => ({ id: item.id, name: typeof item.name === 'string' ? item.name.slice(0, 60) : 'SpeechMike',
    code: Number.isSafeInteger(item.code) ? item.code : 0, mode: DEVICE_MODES.includes(item.mode) ? item.mode : null, buttons: ['event', 'browser', 'keys'].includes(item.buttons) ? item.buttons : 'event' }));
  for (const device of next) if (!dictationDevices.some(known => known.id === device.id && known.mode === device.mode))
    health?.record({ event: 'device-connected', at: Date.now(), deviceCode: device.code || undefined, mode: device.mode ?? 'unknown' });
  if (next.length && !dictationDevices.length) appSteps?.reach('speechmike_connected');
  dictationDevices = next;
  sendWindow(historyWindow, 'app-status-changed');
  return true;
});
ipcMain.handle('app-record-button', (event, value) => {
  if (!isHistoryFrame(event) || !['toggle', 'hold'].includes(value)) return false;
  try { preferences.setRecordButton(value); sendWindow(historyWindow, 'app-status-changed'); return true; }
  catch { return false; }
});
const deviceModeRequests = new Map();
ipcMain.handle('app-device-mode', (event, id, mode) => {
  if (!isHistoryFrame(event) || !Number.isSafeInteger(id) || mode !== 'event' || !liveWindow(overlay)) return false;
  const request = Date.now() + Math.random();
  return new Promise(resolve => {
    const timer = setTimeout(() => { deviceModeRequests.delete(request); resolve(false); }, 8000);
    deviceModeRequests.set(request, ok => { clearTimeout(timer); deviceModeRequests.delete(request); resolve(ok === true); });
    sendWindow(overlay, 'dictation-device-mode', { request, id, mode });
  });
});
ipcMain.handle('dictation-device-mode-done', (event, request, ok) => {
  if (!isTrustedFrame(event)) return false;
  deviceModeRequests.get(request)?.(ok);
  return true;
});

function beginShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (longRecordingActive || longRecorder?.active?.()) {
    longRecordingActive = false;
    try { longRecorder?.finish(); } catch {}
  }
  nativeSpeech?.dispose();
  clearInterval(stabilityTimer);
  for (const child of inputChildren) child.kill?.('SIGKILL');
  inputChildren.clear();
  health?.recordNow({ event: 'shutdown', at: Date.now() });
  stopHotkeyMonitor();
  remoteKey?.close(); remoteKey = null;
  shortcutCapture = false; shortcutRemote = null;
  clearTimeout(shortcutTimer);
  updater?.dispose(); licensing?.dispose(); reminders?.dispose(); appSteps?.dispose(); preferences?.dispose();
}
app.on('before-quit', beginShutdown);
updateEngine?.on('before-quit-for-update', beginShutdown);
let sessionEnding = false;
if (platform.WINDOWS) app.on('will-quit', () => { if (!sessionEnding) updateEngine?.installOnQuit?.(); });
app.on('will-quit', () => { beginShutdown(); history?.close(); history = null; });
process.on?.('uncaughtExceptionMonitor', () => health?.record({ event: 'main-exception', at: Date.now(), state: recordingState }));
app.on("window-all-closed", () => {
});
