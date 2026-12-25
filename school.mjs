// Yap Voice Typing in a Chrome that a school locks down, with the policies Google documents for administrators: every extension blocked
// but ours, the microphone off but for ours, and all traffic through a filter that lets only named hosts pass. The PUBLIC version comes
// from the Chrome Web Store by the policy itself. Proves what a school has to allow, and what a teacher reads when a part is missing.
// `page`: the website instead of the extension, no extension allowed at all. YAP_EDGE=1: the same in Microsoft Edge, from Edge's own store.
// Runs on the free public Linux machine (school.sh).  node school.mjs <all|no-microphone|no-model|page> <comment.wav> <out folder> [folder of a new build]
// With a folder it takes that build instead of the public one: only the filter then, since the policies would refuse an unpublished build.
import http from 'node:http'; import net from 'node:net'; import path from 'node:path';
import { execFileSync } from 'node:child_process'; import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, evaluate, sleep, waitFor } from './cdp.mjs';
const [which, wav, outDir, build] = process.argv.slice(2), out = path.resolve(outDir); const EDGE = !!process.env.YAP_EDGE, SITE = 'https://yapapp.cc'; let ID = EDGE ? 'jkliolajgcehaihfchbfcclnjnfliakn' : 'lapfpgdpnhpahiiipbijfbkonnlfnbgf'; const MIC = path.join(out, 'microphone.wav'); mkdirSync(out, { recursive: true }); copyFileSync(wav, MIC);
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), seen = {}, results = { case: which, on: new Date().toISOString() };
// What the browser itself needs to fetch an extension from the store, and what ours needs for its speech model.
const STORE = EDGE ? ['edge.microsoft.com', '*.dl.delivery.mp.microsoft.com'] : ['clients2.google.com', 'clients2.googleusercontent.com'], MODEL = ['huggingface.co', '*.hf.co'], allowed = [...(which === 'page' ? [new URL(SITE).hostname] : STORE), ...(which === 'no-model' ? [] : MODEL)];
const passes = host => allowed.some(a => a.startsWith('*.') ? host.endsWith(a.slice(1)) : host === a), count = (host, ok) => { const row = seen[host] ??= { passed: 0, stopped: 0 }; row[ok ? 'passed' : 'stopped']++; };
const filter = http.createServer((q, r) => { const host = new URL(q.url, 'http://x').hostname; count(host, false); r.writeHead(403).end('Blocked by the school'); });
filter.on('connect', (q, socket) => { const [host, port] = q.url.split(':'), ok = passes(host); count(host, ok); socket.on('error', () => {}); if (!ok) return socket.end('HTTP/1.1 403 Blocked by the school\r\n\r\n');
  const up = net.connect(Number(port), host, () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); up.pipe(socket); socket.pipe(up); }); up.on('error', () => socket.destroy()); });
filter.listen(3128, '127.0.0.1');
http.createServer((q, r) => r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="en-GB"><title>Reports</title><h2>Siobhan Murphy</h2><label for="c">Comment</label><br><textarea id="c" rows="8" cols="80"></textarea>')).listen(8080, '127.0.0.1');
const policy = build ? { ProxySettings: { ProxyMode: 'fixed_servers', ProxyServer: 'http://127.0.0.1:3128' } } : { ExtensionInstallBlocklist: ['*'], ...(which === 'page' ? {} : { ExtensionInstallAllowlist: [ID], ExtensionInstallForcelist: [`${ID};${EDGE ? 'https://edge.microsoft.com/extensionwebstorebase/v1/crx' : 'https://clients2.google.com/service/update2/crx'}`] }), AudioCaptureAllowed: false, ...(which === 'no-microphone' ? {} : { AudioCaptureAllowedUrls: [which === 'page' ? SITE : `chrome-extension://${ID}`] }),
  ProxySettings: { ProxyMode: 'fixed_servers', ProxyServer: 'http://127.0.0.1:3128' },
  DeveloperToolsAvailability: 1 }; // Only for this test: without it Chrome lets nobody look inside an extension an administrator installed.
const FOLDER = `/etc/opt/${EDGE ? 'edge' : 'chrome'}/policies/managed`; execFileSync('sudo', ['mkdir', '-p', FOLDER]); execFileSync('sudo', ['tee', `${FOLDER}/school.json`], { input: JSON.stringify(policy), stdio: ['pipe', 'ignore', 'inherit'] }); results.policy = policy;
const cdp = launchChrome({ userDataDir: path.join(out, 'profile'), args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${MIC}`, '--disable-features=AudioServiceOutOfProcess', '--window-size=1280,900', '--lang=en-GB', '--accept-lang=en-GB,en'] });
const open = async url => { const { targetId } = await cdp.send('Target.createTarget', { url }), { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }); await cdp.send('Page.enable', {}, sessionId); await cdp.send('Runtime.enable', {}, sessionId); return { targetId, sessionId }; };
let page, failed = null;
async function yapSays() {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }, page), hosts = [], texts = [];
  const find = n => { if (n.nodeName === 'YAP-VOICE-TYPING') hosts.push(n); for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) find(c); }; find(root);
  const read = (n, style) => { if (n.nodeType === 3 && !style) texts.push(n.nodeValue); for (const c of n.children ?? []) read(c, style || n.nodeName === 'STYLE'); };
  for (const h of hosts) for (const s of h.shadowRoots ?? []) read(s, false); return texts.join(' ').replace(/\s+/g, ' ').trim();
}
const shot = async (name, session = page) => writeFileSync(path.join(out, name), Buffer.from((await Promise.race([cdp.send('Page.captureScreenshot', { format: 'png' }, session), sleep(4000).then(() => ({ data: '' }))])).data, 'base64')); // A tab behind another one never answers.
try {
  results.browser = (await cdp.send('Browser.getVersion')).product; const t0 = Date.now();
  if (which === 'page') { // What the tool on the site needs: the microphone without a question, a real recording from it, and the model's address.
    const site = await open(`${SITE}/online-dictation`); await sleep(6000);
    results.page = await evaluate(cdp, site.sessionId, `(async () => { const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(e => String(e)), cx = new AudioContext(), a = cx.createAnalyser(); let loud = 0; if (stream.getTracks) { cx.createMediaStreamSource(stream).connect(a); await cx.resume(); const d = new Float32Array(a.fftSize); for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 100)); a.getFloatTimeDomainData(d); loud = Math.max(loud, ...d.map(Math.abs)); } stream.getTracks().forEach(t => t.stop()); }
      const model = await fetch('https://huggingface.co/onnx-community/whisper-base.en/resolve/main/onnx/encoder_model_quantized.onnx', { method: 'HEAD' }).then(r => r.status, e => String(e)); return { title: document.title, microphone: (await navigator.permissions.query({ name: 'microphone' })).state, opened: stream.getTracks ? 'yes' : stream, loud, model }; })()`);
    const other = await open('http://localhost:8080/'); await sleep(800); results.elsewhere = await evaluate(cdp, other.sessionId, `navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'opened', e => e.name)`); await shot('page.png', site.sessionId);
    if (results.page.microphone !== 'granted' || !(results.page.loud > .05) || results.page.model !== 200) throw new Error('the page did not get what it needs');
  } else {
  if (build) { ID = (await cdp.send('Extensions.loadUnpacked', { path: path.resolve(build) })).id; await cdp.send('Browser.grantPermissions', { origin: `chrome-extension://${ID}`, permissions: ['audioCapture'] }); }
  const urls = async () => (await cdp.send('Target.getTargets')).targetInfos.map(t => t.url);
  await waitFor(async () => (await urls()).some(u => u.startsWith(`chrome-extension://${ID}/`)), { timeout: 90000, interval: 500, label: 'the extension from the store' }); results.installedAfter = +((Date.now() - t0) / 1000).toFixed(1); await sleep(2500);
  const own = await open(`chrome-extension://${ID}/welcome.html`); await sleep(1500);
  results.version = await evaluate(cdp, own.sessionId, 'chrome.runtime.getManifest().version'); results.microphone = await evaluate(cdp, own.sessionId, `navigator.permissions.query({ name: 'microphone' }).then(s => s.state)`); results.welcome = (await evaluate(cdp, own.sessionId, 'document.body.innerText')).replace(/\s+/g, ' ').slice(0, 500); await shot('welcome.png', own.sessionId);
  say(which, results.browser, 'Yap', results.version, 'installed after', results.installedAfter, 's, microphone', results.microphone);
  const tab = await open('http://localhost:8080/'); page = tab.sessionId; await cdp.send('Target.activateTarget', { targetId: tab.targetId }); await cdp.send('Page.bringToFront', {}, page); await sleep(800);
  const r = await evaluate(cdp, page, `(() => { const r = document.getElementById('c').getBoundingClientRect(); return { x: r.x + 60, y: r.y + 30 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 }, page);
  const o = { modifiers: 1 | 8, key: 'Y', code: 'KeyY', windowsVirtualKeyCode: 89, nativeVirtualKeyCode: 16 }; const press = async () => { for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, ...o }, page); };
  const text = () => evaluate(cdp, page, `document.getElementById('c').value`), t = Date.now(); results.phases = []; let last = '', heard = 0; await press();
  while (Date.now() - t < 150000) { const s = await yapSays(); if (s !== last) { results.phases.push([+((Date.now() - t) / 1000).toFixed(1), s.slice(0, 160)]); last = s; if (!heard) await shot('says.png'); } if (s.startsWith('Listening') && !heard) heard = Date.now(); if (await text()) break; if (!heard && results.phases.length > 1 && Date.now() - t > (which === 'all' ? 140000 : 45000)) break; await sleep(150); }
  await sleep(600); results.text = await text(); const welcome = (await cdp.send('Target.getTargets')).targetInfos.find(x => x.url.endsWith('#microphone')); if (welcome) { const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: welcome.targetId, flatten: true }); results.opened = (await evaluate(cdp, sessionId, 'document.body.innerText')).replace(/\s+/g, ' ').slice(0, 700); await shot('opened.png', sessionId); }
  results.tabs = (await urls()).filter(u => !/^(about|devtools)/.test(u)); await shot('end.png');
  if (which === 'all' && !results.text) throw new Error('no text');
  }
} catch (e) { failed = String(e.stack ?? e).slice(0, 500); try { if (page) await shot('failure.png'); } catch {} }
results.failed = failed; results.hosts = seen; say(JSON.stringify({ ...results, policy: undefined }, null, 1)); writeFileSync(path.join(out, 'school.json'), JSON.stringify(results, null, 1));
await cdp.close(); process.exit(failed ? 1 : 0);
