// Full-screen desktops, with Yap beside them: does anything of Yap ever change the desktop in front?
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const run = (cmd, args, timeout = 20000) => { try { return execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return String(e.stdout || '') + String(e.stderr || ''); } };
const state = () => JSON.parse(run('./probe-bin', ['state']));
const data = path.join(os.homedir(), 'Library/Application Support/Yap');
const results = []; const only = process.env.ONLY?.split(',');
const note = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const windowsOf = s => s.yap.filter(w => w.layer === 0 && w.h > 300);
const barOf = s => s.yap.find(w => w.layer > 100 && w.h < 100);
const brief = s => `desktop ${s.space} front ${s.front} | window ${windowsOf(s).map(w => `#${w.id} on=${w.on} in ${JSON.stringify(w.spaces)}`).join('; ') || 'none'} | bar ${s.yap.filter(w => w.layer > 100 && w.h < 100).map(w => `#${w.id} on=${w.on} a=${w.alpha} in ${JSON.stringify(w.spaces)}`).join('; ') || 'none'}`;
let desk = {}, shots = 0;
const shot = name => run('screencapture', ['-x', '-m', `out/${String(++shots).padStart(2, '0')}-${name}.png`]);
async function go(id) {
  for (let tries = 0; tries < 8; tries++) {
    const s = state(); if (s.space === id) return true;
    const order = s.spaces.map(x => x.id), from = order.indexOf(s.space), to = order.indexOf(id);
    run('./probe-bin', ['arrow', to > from ? 'right' : 'left']); await sleep(1300);
  }
  return state().space === id;
}
// Watches for `seconds`; true when the desktop in front never changed.
async function stays(id, seconds, what) {
  const child = spawn('./probe-bin', ['watch', String(seconds)]); let text = ''; child.stdout.on('data', b => text += b);
  await new Promise(r => child.on('close', r));
  const lines = text.trim().split('\n').map(l => { const i = l.indexOf(' '); return { t: Number(l.slice(0, i)), s: JSON.parse(l.slice(i + 1)) }; });
  const away = lines.find(l => l.s.space !== id);
  for (const l of lines.slice(0, 14)) note('   ', l.t.toFixed(3), brief(l.s));
  if (away) note(`  THROWN OFF ${what}: desktop ${id} -> ${away.s.space} after ${away.t} s`);
  return { ok: !away, lines, last: lines.at(-1)?.s };
}
const check = (scenario, what, ok, detail = '') => { results.push({ scenario, what, ok, detail }); note(ok ? 'PASS' : 'FAIL', scenario, '|', what, detail); };
const arrive = async (scenario, id, seconds, what) => { const there = await go(id); if (!there) note('  could not reach', id, brief(state())); const r = await stays(id, seconds, what); check(scenario, what, there && r.ok); return r; };
const yapRuns = () => run('pgrep', ['-x', 'Yap']).trim() !== '';
async function quit() { run('osascript', ['-e', 'tell application id "co.founden.verba.desktop" to quit'], 8000); for (let i = 0; i < 20 && yapRuns(); i++) await sleep(300); if (yapRuns()) run('pkill', ['-9', '-x', 'Yap']); await sleep(800); }
function profile({ done = true, hidden = false, update = null } = {}) {
  fs.mkdirSync(data, { recursive: true });
  const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v), { mode: 0o600 });
  write('remote-key.json', { token: 'x'.repeat(40), targets: [{ app: 'test.viewer.one', host: '127.0.0.1', port: 47999 }, { app: 'test.viewer.two', host: '127.0.0.1', port: 47998 }] });
  const steps = JSON.parse(fs.existsSync(path.join(data, 'app-steps.json')) ? fs.readFileSync(path.join(data, 'app-steps.json'), 'utf8') : '{"install":"00000000-0000-4000-8000-000000000000","steps":{}}');
  const at = new Date(Date.now() - 864e5).toISOString();
  for (const id of ['opened', 'microphone', 'typing', 'account', 'speech_ready', 'setup_done', 'first_dictation']) { if (done) steps.steps[id] ??= { at, times: 1, sent: 1, last: Date.now() }; else delete steps.steps[id]; }
  write('app-steps.json', steps);
  if (done) write('practice-invite.json', { at }); else fs.rmSync(path.join(data, 'practice-invite.json'), { force: true });
  const prefs = path.join(data, 'overlay-preferences.json'); let p = {}; try { p = JSON.parse(fs.readFileSync(prefs, 'utf8')); } catch {}
  p.hiddenUntil = hidden ? null : 0; write('overlay-preferences.json', p);
  if (update) write('update-relaunch.json', { at: Date.now(), from: '0.7.1', ...update }); else fs.rmSync(path.join(data, 'update-relaunch.json'), { force: true });
}
const start = async () => { run('open', ['-a', '/Applications/Yap.app'], 30000); };
const scenario = async (name, body) => { if (only && !only.includes(name)) return; note('=====', name); try { await body(); } catch (e) { check(name, 'ran', false, e.message); } };

// ---------------------------------------------------------------- the desktops
note('trusted', run('./probe-bin', ['trusted']).trim());
const home = state().space;
for (const app of ['Viewer One', 'Viewer Two', 'Other App']) {
  const before = state().spaces.map(x => x.id);
  run('open', ['-a', `/Applications/${app}.app`]); await sleep(5000);
  const s = state(); desk[app] = s.spaces.map(x => x.id).find(id => !before.includes(id)); note(app, 'has desktop', desk[app], brief(s), JSON.stringify(s.spaces));
  await go(home); await sleep(500);
}
run('open', ['-a', '/Applications/Plain App.app', '--args', 'plain']); await sleep(2000);
const one = desk['Viewer One'], two = desk['Viewer Two'], other = desk['Other App'];
if (!one || !two || !other) { note('this machine makes no full-screen desktops'); shot('no-desktops'); process.exit(3); }
note('presentation at home', run('./probe-bin', ['presentation']).trim()); fs.writeFileSync('out/onscreen-home.txt', run('./probe-bin', ['onscreen']));
await go(other); await sleep(800); shot('other'); note('presentation at other', run('./probe-bin', ['presentation']).trim()); fs.writeFileSync('out/onscreen-other.txt', run('./probe-bin', ['onscreen']));
await go(one); await sleep(500); const base = await stays(one, 3, 'without Yap'); check('rig', 'the machine itself keeps a full-screen desktop', base.ok);

const circuit = async (name, label) => {
  for (const [id, where] of [[home, 'the ordinary desktop'], [one, 'viewer one'], [two, 'viewer two'], [one, 'viewer one again'], [other, 'another app'], [home, 'back home'], [one, 'viewer one, third time']]) await arrive(name, id, 3.5, `${label}: stays on ${where}`);
};
// Yap started while a full-screen desktop is in front (what an install or an update did to Mac C's desktop).
await scenario('start-on-full-screen', async () => {
  await quit(); profile(); await go(one); await start();
  const r = await stays(one, 14, 'as Yap starts'); check('start-on-full-screen', 'Yap starting changes no desktop', r.ok); check('start-on-full-screen', 'the viewer stays the app in front', r.last?.front === 'Viewer One', r.last?.front);
  const standing = windowsOf(state()).filter(w => w.spaces.includes(one)); check('start-on-full-screen', 'no Yap window stands on the viewer\'s desktop', standing.length === 0, standing.map(w => '#' + w.id).join()); shot('started-on-viewer');
  await circuit('start-on-full-screen', 'after that start');
});
// The same start, as the relaunch of an update that found the window open.
await scenario('update-on-full-screen', async () => {
  await quit(); profile({ update: { window: true } }); await go(two); await start();
  const r = await stays(two, 12, 'as the update starts Yap again'); check('update-on-full-screen', 'the update\'s relaunch changes no desktop', r.ok); check('update-on-full-screen', 'the viewer stays the app in front', r.last?.front === 'Viewer Two', r.last?.front);
  check('update-on-full-screen', 'the update\'s relaunch puts no window in front', windowsOf(state()).filter(w => w.spaces.includes(two)).length === 0); shot('updated-on-viewer');
  await circuit('update-on-full-screen', 'after the update');
});
// The window opened by the person on the ordinary desktop, then the desktops visited.
await scenario('window-at-home', async () => {
  await quit(); profile(); await go(home); await start(); await sleep(9000); if (!windowsOf(state()).some(w => w.on)) { await start(); await sleep(2500); }
  note(brief(state())); check('window-at-home', 'the window opens on the ordinary desktop', windowsOf(state()).some(w => w.on && w.spaces.includes(home))); shot('window-at-home');
  await circuit('window-at-home', 'window open at home');
});
// Opened by the person while on a full-screen desktop: it comes to them.
await scenario('window-comes-to-you', async () => {
  await quit(); profile(); await go(home); await start(); await sleep(9000); if (!windowsOf(state()).some(w => w.on)) { await start(); await sleep(2500); }
  await go(other); await sleep(800); await start(); const r = await stays(other, 4, 'as Yap is opened there'); shot('opened-on-other');
  check('window-comes-to-you', 'opening Yap changes no desktop', r.ok); check('window-comes-to-you', 'the window is where it was opened', windowsOf(state()).some(w => w.on && w.spaces.includes(other)), brief(state()));
  await arrive('window-comes-to-you', home, 3, 'leaving works');
  await arrive('window-comes-to-you', other, 5, 'coming back to where it was opened');
  // Back to work there: a click on the full-screen app, away and back.
  run('./probe-bin', ['click', '60', '400']); await sleep(300); const order = () => run('./probe-bin', ['onscreen']).trim().split('\n').map(l => JSON.parse(l)).filter(w => w.layer === 0 || w.layer < -1e9).map(w => `${w.owner}#${w.id} ${w.x},${w.y} ${w.w}x${w.h}`).join(' > ');
  note('front to back', order()); shot('clicked-back'); await sleep(1500); note('after a click on the app', brief(state())); note('front to back', order());
  await circuit('window-comes-to-you', 'after it was opened on a full-screen desktop');
  await arrive('window-comes-to-you', other, 5, 'on the desktop it was opened on');
});
// The bar clicked on a full-screen desktop, with the window open at home.
await scenario('bar-clicked', async () => {
  await quit(); profile(); await go(home); await start(); await sleep(9000); if (!windowsOf(state()).some(w => w.on)) { await start(); await sleep(2500); }
  await go(other); await sleep(1000); const bar = barOf(state()); note('bar', JSON.stringify(bar));
  if (!bar?.on) return check('bar-clicked', 'the bar shows on another app\'s full-screen desktop', false);
  run('./probe-bin', ['fn', '2']); const d = await stays(other, 5, 'after a dictation there'); check('bar-clicked', 'a dictation there changes no desktop and takes no focus', d.ok && d.last?.front === 'Other App', d.last?.front); shot('dictated-on-other');
  run('./probe-bin', ['click', String(bar.x + bar.w / 2), String(bar.y + bar.h / 2)]); const r = await stays(other, 5, 'after a click on the bar'); shot('bar-clicked'); check('bar-clicked', 'a click on the bar changes no desktop', r.ok); check('bar-clicked', 'the window opens there', windowsOf(state()).some(w => w.on && w.spaces.includes(other)), brief(state()));
  await circuit('bar-clicked', 'after the window was opened from the bar');
});
// The bar's menu on a full-screen desktop: Escape closes it, a click elsewhere closes it, and its "Open Yap" opens Yap there.
await scenario('bar-menu', async () => {
  await quit(); profile(); await go(home); await start(); await sleep(9000); if (!windowsOf(state()).some(w => w.on)) { await start(); await sleep(2500); }
  await go(other); await sleep(1000); const bar = barOf(state()); if (!bar?.on) return check('bar-menu', 'the bar shows on another app\'s full-screen desktop', false);
  const x = bar.x + bar.w / 2, y = bar.y + bar.h / 2; const menu = () => state().yap.find(w => w.on && w.layer > 100 && w.h >= 100);
  const open = async name => { run('./probe-bin', ['rightclick', String(x), String(y)]); await sleep(1200); shot(name); const m = menu(); note(name, JSON.stringify(m || null), 'front', state().front); return m; };
  check('bar-menu', 'a right click opens the menu', !!await open('menu')); run('osascript', ['-e', 'tell application "System Events" to key code 53']); await sleep(800); shot('menu-escaped'); check('bar-menu', 'Escape closes it', !menu());
  if (menu()) { run('./probe-bin', ['click', '60', '300']); await sleep(800); }
  check('bar-menu', 'it opens again', !!await open('menu-again')); run('./probe-bin', ['click', '60', '300']); await sleep(800); check('bar-menu', 'a click elsewhere closes it', !menu());
  const third = await open('menu-third'); if (third) run('./probe-bin', ['click', String(third.x + 60), String(third.y + 5 + 24 + 11)]);
  const r = await stays(other, 5, 'after Open Yap in the menu'); shot('opened-from-menu'); check('bar-menu', 'Open Yap changes no desktop', r.ok); check('bar-menu', 'the window opens there', windowsOf(state()).some(w => w.on && w.spaces.includes(other)), brief(state()));
});
// The bar dragged on a full-screen desktop, with the window open at home.
await scenario('bar-dragged', async () => {
  await quit(); profile(); await go(home); await start(); await sleep(9000); if (!windowsOf(state()).some(w => w.on)) { await start(); await sleep(2500); }
  await go(other); await sleep(1000); const bar = barOf(state()); if (!bar?.on) return check('bar-dragged', 'the bar shows on another app\'s full-screen desktop', false);
  run('./probe-bin', ['drag', String(bar.x + bar.w / 2), String(bar.y + bar.h / 2), '-120', '-60']); const r = await stays(other, 4, 'after dragging the bar'); const moved = barOf(state());
  check('bar-dragged', 'dragging the bar changes no desktop', r.ok); check('bar-dragged', 'the bar moved', !!moved && Math.abs(moved.x - bar.x) > 60, `${bar.x} -> ${moved?.x}`); await circuit('bar-dragged', 'after dragging the bar');
});
// The first start, from a full-screen browser say: setup opens where the person is, and lets them go.
await scenario('first-start', async () => {
  await quit(); fs.rmSync(data, { recursive: true, force: true }); profile({ done: false }); await go(other); await start(); const r = await stays(other, 12, 'as Yap starts for the first time'); shot('first-start');
  check('first-start', 'the first start changes no desktop', r.ok); check('first-start', 'setup opens where they are', windowsOf(state()).some(w => w.on && w.spaces.includes(other)), brief(state()));
  await circuit('first-start', 'after the first start');
});
// The bar hidden by choice: it comes for a dictation and goes again.
await scenario('hidden-bar', async () => {
  await quit(); profile({ hidden: true }); await go(home); await start(); await sleep(9000); if (!windowsOf(state()).some(w => w.on)) { await start(); await sleep(2500); }
  await go(other); await sleep(1000); note(brief(state()));
  run('./probe-bin', ['fn', '2.5']); const r = await stays(other, 7, 'after a press of the key'); shot('hidden-bar'); check('hidden-bar', 'the bar coming for a dictation changes no desktop', r.ok, brief(r.last));
  await circuit('hidden-bar', 'after that dictation');
});
await quit();
console.log('\n' + results.map(r => `${r.ok ? 'PASS' : 'FAIL'}  ${r.scenario}: ${r.what} ${r.ok ? '' : r.detail}`).join('\n'));
fs.writeFileSync('out/results.json', JSON.stringify(results, null, 1));
const bad = results.filter(r => !r.ok).length; console.log(`\n${results.length - bad} of ${results.length} pass`); process.exit(bad ? 1 : 0);
