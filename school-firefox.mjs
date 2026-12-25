// school.mjs for Firefox, with the policies Mozilla documents for administrators: every extension blocked but ours, which Firefox installs
// from Mozilla's own store; no site may ask for the microphone but the report system's address; a filter that lets named hosts through.
// The comment is played into the machine's silent sound card and heard back through its microphone. Runs on the free public machine (school.sh).
//   node school-firefox.mjs <all|no-microphone> <comment.wav> <out folder>
import http from 'node:http'; import net from 'node:net'; import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process'; import { mkdirSync, writeFileSync } from 'node:fs';
import { connectMarionette } from './marionette.mjs';
const [which, wav, outDir] = process.argv.slice(2), out = path.resolve(outDir), ID = JSON.parse(execFileSync('unzip', ['-p', 'yap-voice-typing-firefox.zip', 'manifest.json'], { encoding: 'utf8' })).browser_specific_settings.gecko.id, REPORTS = 'http://127.0.0.1:8080'; mkdirSync(path.join(out, 'profile'), { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms)), seen = {}, results = { case: `firefox ${which}`, on: new Date().toISOString() }, allowed = ['addons.mozilla.org', 'huggingface.co', '*.hf.co'];
const passes = host => allowed.some(a => a.startsWith('*.') ? host.endsWith(a.slice(1)) : host === a), count = (host, ok) => { const row = seen[host] ??= { passed: 0, stopped: 0 }; row[ok ? 'passed' : 'stopped']++; };
const filter = http.createServer((q, r) => { count(new URL(q.url, 'http://x').hostname, false); r.writeHead(403).end('Blocked by the school'); });
filter.on('connect', (q, socket) => { const [host, port] = q.url.split(':'), ok = passes(host); count(host, ok); socket.on('error', () => {}); if (!ok) return socket.end('HTTP/1.1 403 Blocked by the school\r\n\r\n');
  const up = net.connect(Number(port), host, () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); up.pipe(socket); socket.pipe(up); }); up.on('error', () => socket.destroy()); });
filter.listen(3128, '127.0.0.1');
http.createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="en-GB"><title>Reports</title><h2>Siobhan Murphy</h2><label for="c">Comment</label><br><textarea id="c" rows="8" cols="80"></textarea>')).listen(8080, '127.0.0.1');
const policies = { ExtensionSettings: { '*': { installation_mode: 'blocked' }, [ID]: { installation_mode: 'force_installed', install_url: `https://addons.mozilla.org/firefox/downloads/latest/${ID}/latest.xpi` } },
  Permissions: { Microphone: { ...(which === 'all' ? { Allow: [REPORTS] } : {}), BlockNewRequests: true, Locked: true } }, Proxy: { Mode: 'manual', HTTPProxy: '127.0.0.1:3128', UseHTTPProxyForAllProtocols: true, Passthrough: '127.0.0.1' } };
execFileSync('sudo', ['mkdir', '-p', '/etc/firefox/policies']); execFileSync('sudo', ['tee', '/etc/firefox/policies/policies.json'], { input: JSON.stringify({ policies }), stdio: ['pipe', 'ignore', 'inherit'] });
writeFileSync(path.join(out, 'profile', 'user.js'), ['browser.shell.checkDefaultBrowser", false', 'datareporting.policy.dataSubmissionEnabled", false', 'browser.startup.homepage_override.mstone", "ignore"'].map(p => `user_pref("${p});`).join('\n'));
const firefox = spawn(process.env.YAP_FIREFOX, ['--headless', '--no-remote', '--marionette', '--remote-allow-system-access', '--profile', path.join(out, 'profile'), 'about:blank'], { stdio: 'ignore', env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
let failed = null, m;
try {
  m = await connectMarionette(2828); results.browser = `Firefox ${(await m.session()).capabilities.browserVersion}`; await m.context('chrome');
  results.policies = await m.run('return Services.policies.status === Services.policies.ACTIVE'); const t0 = Date.now();
  while (!(results.version = await m.run(`return WebExtensionPolicy.getByID("${ID}")?.extension?.version ?? null`))) { if (Date.now() - t0 > 90000) throw new Error('the extension did not come from the store'); await sleep(500); }
  results.installedAfter = +((Date.now() - t0) / 1000).toFixed(1); await sleep(2500);
  await m.context('content'); const tab = await m.send('WebDriver:NewWindow', { type: 'tab', focus: true }); await m.send('WebDriver:SwitchToWindow', { handle: tab.handle }); await m.send('WebDriver:Navigate', { url: `${REPORTS}/` });
  const box = await m.send('WebDriver:FindElement', { using: 'css selector', value: '#c' });
  await m.send('WebDriver:PerformActions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [{ type: 'pointerMove', origin: { 'element-6066-11e4-a52e-4f735466cecf': Object.values(box.value ?? box)[0] }, x: 10, y: 10, duration: 0 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
  const says = () => m.run(`const host = document.querySelector('yap-voice-typing'); if (!host) return ''; const root = host.openOrClosedShadowRoot; return root ? [...root.querySelectorAll('.text')].map(n => n.textContent).join(' ').replace(/\\s+/g, ' ').trim() : '?'`, [], 'system'), text = () => m.run(`return document.querySelector('#c').value`);
  // The toolbar button through the browser's own entry for it, as extension/scripts/test-firefox.mjs explains.
  await m.context('chrome'); await m.run(`const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs"); ExtensionParent.apiManager.global.browserActionFor(WebExtensionPolicy.getByID("${ID}").extension).triggerAction(Services.wm.getMostRecentWindow("navigator:browser")); return 1`); await m.context('content');
  const t = Date.now(); results.phases = []; let last = '', heard = 0;
  while (Date.now() - t < 170000) { const s = await says(); if (s !== last) { results.phases.push([+((Date.now() - t) / 1000).toFixed(1), s.slice(0, 160)]); last = s; }
    if (s.startsWith('Listening') && !heard) { heard = Date.now(); spawn('paplay', [wav], { stdio: 'ignore' }); } if (await text()) break; if (!heard && /block|needed|wrong|allow/i.test(s)) break; await sleep(250); }
  await sleep(500); results.text = await text(); writeFileSync(path.join(out, 'end.png'), Buffer.from((await m.send('WebDriver:TakeScreenshot', { full: false, hash: false })).value, 'base64'));
  if (which === 'all' && !results.text) throw new Error('no text');
} catch (e) { failed = String(e.stack ?? e).slice(0, 500); }
results.failed = failed; results.hosts = seen; console.log(JSON.stringify(results, null, 1)); writeFileSync(path.join(out, 'school.json'), JSON.stringify(results, null, 1)); m?.close(); firefox.kill('SIGKILL'); process.exit(failed ? 1 : 0);
