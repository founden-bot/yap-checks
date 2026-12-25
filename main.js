// Bars made in several ways, in one app without a Dock icon: which of them stands on every desktop?
const { app, BrowserWindow } = require('electron'); const fs = require('node:fs'); const path = require('node:path');
const native = require('./behavior.node'); const glassOptions = require('./glass.json');
const out = line => fs.appendFileSync(process.env.LAB_OUT, line + '\n');
const base = { show: false, frame: false, transparent: true, visualEffectState: 'active', hasShadow: false, roundedCorners: false, backgroundColor: '#00000000', resizable: false, movable: true, alwaysOnTop: true, focusable: false, acceptFirstMouse: true, skipTaskbar: true, fullscreenable: false, height: 24 };
// One way per start (LAB_KIND), because what the app is as a whole decides it.
const kind = process.env.LAB_KIND;
const wait = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  out(`${kind} | policy regular=${app.dock.isVisible()} active=${app.isActive?.()}`);
  const w = new BrowserWindow({ ...base, width: 101, x: 700, y: 100, ...(kind.includes('panel') ? { type: 'panel' } : {}) });
  const say = when => out(`   ${when} | regular=${app.dock.isVisible()} | ${native.read(w.getNativeWindowHandle())}`);
  const join = () => w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, ...(kind.includes('skip') ? { skipTransformProcessType: true } : {}) });
  if (kind.includes('wait')) { app.dock.hide(); await wait(1500); }
  w.setAlwaysOnTop(true, 'screen-saver'); join(); say('joined');
  const main = new BrowserWindow({ width: 600, height: 500, x: 60, y: 200, titleBarStyle: 'hiddenInset', show: !kind.includes('nowindow') }); main.loadURL('data:text/html,<h1>window</h1>');
  await w.loadURL('data:text/html,<body style="margin:0;background:orange">101');
  try { const { createWindowGlass } = await import('electron-window-glass'); createWindowGlass(w.getNativeWindowHandle(), { ...glassOptions, cornerRadius: 12 }); say('glass'); } catch (e) { out('   ' + e.message); }
  w.showInactive(); say('shown');
  if (kind.includes('again')) { await wait(1500); native.rejoin(w.getNativeWindowHandle()); say('joined again'); }
  await wait(1500); say('later'); out('ready');
});
app.on('window-all-closed', () => {});
