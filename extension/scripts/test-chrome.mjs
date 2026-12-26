// End-to-end test of the Chrome build in a real Google Chrome, driven over CDP.
// A fresh profile under /tmp/ext-test, a fake microphone that plays a known English
// sentence (made with macOS `say`), the real keyboard shortcut, and a local page with
// a textarea, a contenteditable, a one-line input and an editor that refuses text.
// Writes test/out/results.json and the store screenshots to test/out/.
//
//   node scripts/test-chrome.mjs [--headed] [--wav /tmp/ext-test/dictation.wav]
import http from 'node:http';
import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { launchChrome, evaluate, sleep, waitFor } from './cdp.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = path.join(root, 'test/out');
const argWav = process.argv.indexOf('--wav');
const WAV = argWav > 0 ? process.argv[argWav + 1] : '/tmp/ext-test/dictation.wav';
const EXPECTED = ['please', 'send', 'quarterly', 'report', 'maria', 'friday', 'afternoon'];
const headless = !process.argv.includes('--headed');
const results = { started: new Date().toISOString(), chrome: null, cases: [], requests: [], consoleErrors: [], timings: {} };

if (!existsSync(WAV)) {
  await mkdir('/tmp/ext-test', { recursive: true });
  execFileSync('say', ['-v', 'Samantha', '-r', '175', '-o', '/tmp/ext-test/speech.aiff', 'Please send the quarterly report to Maria before Friday afternoon.']);
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', '/tmp/ext-test/speech.aiff', '/tmp/ext-test/speech16.wav']);
  throw new Error(`Pad /tmp/ext-test/speech16.wav with silence into ${WAV} first (see README).`);
}
await mkdir(out, { recursive: true });

const server = http.createServer(async (req, res) => {
  const page = await readFile(path.join(root, 'test/page.html'));
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page);
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

const userDataDir = `/tmp/ext-test/profile-${Date.now()}`;
const cdp = launchChrome({
  userDataDir, headless,
  // The sandboxed audio service cannot read the fake-microphone file; run it in process (test only).
  args: [`--load-extension=${path.join(root, 'dist/chrome')}`, '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${WAV}`, '--disable-features=AudioServiceOutOfProcess,DisableLoadExtensionCommandLineSwitch', '--window-size=1280,800'],
});

const sessions = new Map(); // sessionId -> target info
cdp.on((message) => {
  if (message.method === 'Target.attachedToTarget') {
    const { sessionId, targetInfo } = message.params;
    sessions.set(sessionId, targetInfo);
    void cdp.send('Network.enable', {}, sessionId).catch(() => {});
    void cdp.send('Runtime.enable', {}, sessionId).catch(() => {});
    void cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId).catch(() => {});
  }
  if (message.method === 'Network.requestWillBeSent') {
    const { request } = message.params;
    const where = sessions.get(message.sessionId);
    if (!/^(data|blob|chrome-extension|chrome|devtools):/.test(request.url)) results.requests.push({ method: request.method, url: request.url, from: where ? `${where.type} ${where.url}` : '?' });
  }
  if (message.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(message.params.type)) {
    const where = sessions.get(message.sessionId);
    results.consoleErrors.push({ type: message.params.type, where: where ? `${where.type} ${where.url}` : '?', text: message.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300) });
  }
  if (message.method === 'Runtime.exceptionThrown') {
    const where = sessions.get(message.sessionId);
    results.consoleErrors.push({ type: 'exception', where: where ? `${where.type} ${where.url}` : '?', text: (message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text).slice(0, 300) });
  }
});

const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const t0 = Date.now();
let page, pageTarget, extensionId;

async function indicatorText() {
  const { root: doc } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }, page);
  let host = null;
  const find = (node) => { if (host) return; if (node.nodeName === 'YAP-VOICE-TYPING') { host = node; return; } for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) find(child); };
  find(doc);
  if (!host?.shadowRoots?.[0]) return '';
  const texts = [];
  const collect = (node, inStyle) => {
    if (node.nodeType === 3 && !inStyle) texts.push(node.nodeValue);
    for (const child of node.children || []) collect(child, inStyle || node.nodeName === 'STYLE');
  };
  collect(host.shadowRoots[0], false);
  return texts.join('').replace(/\s+/g, ' ').trim();
}

async function pressShortcut() {
  if (process.env.YAP_XDO) {
    const { execSync } = await import('node:child_process');
    const sh = (c) => { try { return execSync(c, { encoding: 'utf8' }).trim(); } catch (e) { return `ERR ${String(e.stderr || e.message).slice(0, 200)}`; } };
    for (let i = 0; i < 4; i++) {
      const win = sh("xdotool search --onlyvisible --class opera | tail -1");
      sh(`xdotool windowactivate --sync ${win}`);
      if (i === 0) log('window', win, sh(`xdotool getwindowname ${win}`), '| focused', sh('xdotool getwindowfocus getwindowname'));
      sh(`xdotool key --clearmodifiers alt+shift+y`);
      const until = Date.now() + 5000;
      while (Date.now() < until) { if (await indicatorText()) return; await sleep(80); }
      sh(`scrot -o test/out/screen-${i}.png`);
      log('no answer to the shortcut, try', i + 1);
    }
    throw new Error('Opera did not start a dictation from the real key press');
  }
  const key = (type) => cdp.send('Input.dispatchKeyEvent', { type, modifiers: 1 | 8, key: 'Y', code: 'KeyY', windowsVirtualKeyCode: 89, nativeVirtualKeyCode: 16 }, page);
  await key('rawKeyDown'); await key('keyUp');
}

async function pressEscape() {
  for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }, page);
}

async function screenshot(name) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, page);
  const file = path.join(out, name);
  await writeFile(file, Buffer.from(data, 'base64'));
  return file;
}

const words = (text) => String(text).toLowerCase().replace(/[^a-z\s']/g, ' ').split(/\s+/).filter(Boolean);
function score(text) {
  const found = new Set(words(text));
  const hits = EXPECTED.filter((word) => found.has(word));
  return { hits: hits.length, of: EXPECTED.length, missing: EXPECTED.filter((word) => !found.has(word)) };
}

const fieldValue = (selector) => evaluate(cdp, page, `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el.isContentEditable ? el.innerText : el.value; })()`);

async function focus(selector, caretAtEnd = true) {
  await evaluate(cdp, page, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    el.focus();
    if (el.isContentEditable && ${caretAtEnd}) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    else if ('value' in el && ${caretAtEnd}) { el.setSelectionRange(el.value.length, el.value.length); }
    return document.activeElement === el;
  })()`);
}

async function dictateInto(name, selector, { timeout = 60000, shotListening = null, shotDone = null } = {}) {
  const before = await fieldValue(selector);
  // Let the previous outcome note fade so this dictation's states are not confused with it.
  await waitFor(async () => !(await indicatorText()), { timeout: 9000, label: 'indicator cleared' }).catch(() => {});
  await focus(selector);
  const started = Date.now();
  await pressShortcut();
  const phases = [];
  let listeningAt = 0, workingAt = 0, doneAt = 0, finalText = before, indicatorLast = '';
  await waitFor(async () => {
    const text = await indicatorText();
    if (text && text !== indicatorLast) { phases.push({ t: Date.now() - started, text }); indicatorLast = text; }
    if (text.startsWith('Listening') && !listeningAt) {
      listeningAt = Date.now();
      if (shotListening) { await sleep(1700); await screenshot(shotListening); }
    }
    if (text.startsWith('Typing') && !workingAt) workingAt = Date.now();
    finalText = await fieldValue(selector);
    if (finalText !== before && !doneAt) {
      doneAt = Date.now();
      if (shotDone) { await sleep(150); await screenshot(shotDone); }
    }
    return doneAt || /^(Copied|Did not|Something|Click into|Allow|Microphone|No microphone)/.test(text) ? true : false;
  }, { timeout, interval: 120, label: `${name} result` });
  const inserted = finalText.slice(before.length).trim() || finalText;
  const result = {
    name, selector, inserted, score: score(inserted),
    msToListening: listeningAt ? listeningAt - started : null,
    msWorkingToInserted: workingAt && doneAt ? doneAt - workingAt : null,
    msTotal: doneAt ? doneAt - started : null,
    phases,
  };
  log(name, JSON.stringify({ inserted: result.inserted, score: result.score, msToListening: result.msToListening, msWorkingToInserted: result.msWorkingToInserted }));
  return result;
}

function record(result, pass, note = '') {
  results.cases.push({ ...result, pass, note });
  log(`${pass ? 'PASS' : 'FAIL'} ${result.name}${note ? `: ${note}` : ''}`);
}

// Own words, saved texts, history and Yap Pro (1.4.0): the person's own page (mine.html), filled in as a person does it,
// then dictations into the three kinds of field. yapapp.cc is played by this test, so nobody's account is touched.
async function testMine() {
  const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extensionId}/mine.html` });
  const { sessionId: mine } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, mine);
  const view = async ({ width = 1280, height = 800, dark = false }) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, mine);
    await cdp.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }, mine);
  };
  const shot = async (name) => { const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, mine); await writeFile(path.join(out, name), Buffer.from(data, 'base64')); };
  const inMine = (expression) => evaluate(cdp, mine, expression);
  const fill = (values, form) => inMine(`(async () => {
    for (const [id, value] of Object.entries(${JSON.stringify(values)})) { const el = document.getElementById(id); el.focus(); el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); }
    document.getElementById(${JSON.stringify(form)}).requestSubmit(); await new Promise((r) => setTimeout(r, 400));
  })()`);
  const listed = (id) => inMine(`[...document.querySelectorAll('#${id} li')].map((li) => li.innerText.replace(/\\s+/g, ' ').trim())`);
  const visible = (selector) => inMine(`(document.querySelector(${JSON.stringify(selector)})?.getClientRects().length ?? 0) > 0`);
  await view({}); await sleep(800);

  record({ name: 'own page: opens on Words, empty' }, await visible('#word-form') && !(await listed('words-list')).length && (await inMine(`document.getElementById('plan').textContent`)) === 'Free');
  await fill({ word: 'Marija', heard: 'Maria' }, 'word-form');
  record({ name: 'own page: a word is kept' }, (await listed('words-list')).length === 1, JSON.stringify(await listed('words-list')));
  await inMine(`location.hash = '#texts'`); await sleep(200);
  await fill({ 'text-name': 'Friday afternoon', 'text-body': 'Friday at 14:00\nRoom 2' }, 'text-form');
  record({ name: 'own page: a saved text is kept' }, (await listed('texts-list')).length === 1, JSON.stringify(await listed('texts-list')));
  await inMine(`location.hash = '#history'`); await sleep(200);
  record({ name: 'history: nothing was kept before it is switched on' }, (await inMine(`chrome.storage.local.get({ history: [] }).then((v) => v.history.length)`)) === 0);
  await inMine(`document.getElementById('keep').click()`); await sleep(300);

  const back = async () => { await cdp.send('Target.activateTarget', { targetId: pageTarget }); await cdp.send('Page.bringToFront', {}, page); await sleep(400); };
  await back();
  for (const [name, selector, end] of [['textarea', '#notes', 'Marija before Friday at 14:00\nRoom 2'], ['contenteditable', '#body', 'Marija before Friday at 14:00\nRoom 2'], ['one-line input', '#subject', 'Marija before Friday at 14:00, Room 2']]) {
    await evaluate(cdp, page, `(() => { const el = document.querySelector('${selector}'); if (el.isContentEditable) el.textContent = ''; else el.value = ''; })()`);
    const r = await dictateInto(`own word and saved text in a ${name}`, selector);
    record(r, r.inserted.replace(/\n+/g, '\n').trim().endsWith(end), JSON.stringify(r.inserted));
  }
  await cdp.send('Page.bringToFront', {}, mine); await sleep(400);
  const kept = await listed('history-list');
  record({ name: 'history: the three dictations are listed as typed' }, kept.length === 3 && kept.every((row) => row.includes('Marija')), JSON.stringify(kept).slice(0, 300));
  await shot('mine-history.png');
  await inMine(`(() => { const s = document.getElementById('search'); s.value = 'nothing like this'; s.dispatchEvent(new Event('input')); })()`);
  record({ name: 'history: search' }, (await listed('history-list')).length === 0);
  await inMine(`(() => { const s = document.getElementById('search'); s.value = 'marija'; s.dispatchEvent(new Event('input')); })()`);
  record({ name: 'history: search finds' }, (await listed('history-list')).length === 3);

  // The free part used up: the offer stands where the form was.
  await inMine(`location.hash = '#words'`);
  await fill({ word: 'KnowBrainer', heard: '' }, 'word-form'); await fill({ word: 'Krstić', heard: 'Christitch' }, 'word-form');
  record({ name: 'own page: after 3 words the offer takes the place of the form' }, !(await visible('#word-form')) && await visible('[data-offer="words"]'));
  await shot('mine-words-full.png');
  await inMine(`location.hash = '#texts'`); await sleep(200); await shot('mine-texts.png');

  // Nothing is wider than the window, in light and dark, down to 320 px.
  for (const dark of [false, true]) for (const width of [320, 1280]) {
    await view({ width, height: 800, dark });
    const wide = [];
    for (const tab of ['words', 'texts', 'history', 'pro']) {
      await inMine(`location.hash = '#${tab}'`); await sleep(150);
      if (await inMine('document.documentElement.scrollWidth > innerWidth')) wide.push(tab);
      if (dark || width === 320) await shot(`mine-${tab}-${width}-${dark ? 'dark' : 'light'}.png`);
    }
    record({ name: `own page fits ${width} px, ${dark ? 'dark' : 'light'}` }, !wide.length, wide.join(', '));
  }
  await view({}); await inMine(`location.hash = '#pro'`); await sleep(200); await shot('mine-pro.png');

  // Signing in. The answers have the shape of the website's own routes.
  const asked = [];
  const until = Date.now() + 3 * 86400000;
  const lease = (state) => `${Buffer.from(JSON.stringify({ kind: 'lease', device: 'd', allowed: true, state, plan: null, until, cancelAtEnd: false, issuedAt: Date.now(), expiresAt: Date.now() + 86400000, email: 'anna@example.com' })).toString('base64url')}.signature`;
  const answer = (url) => url.endsWith('/api/account/code') ? { ok: true }
    : url.endsWith('/api/account/verify') ? { ok: true, email: 'anna@example.com', free: 'started', lease: lease('free'), checkAgainAt: Date.now() + 43200000 }
      : url.endsWith('/api/desktop/license') ? { lease: lease('free'), checkAgainAt: Date.now() + 43200000 } : { url: 'https://yapapp.cc/test' };
  const stop = cdp.on((message) => {
    if (message.method !== 'Fetch.requestPaused' || message.sessionId !== mine) return;
    const { requestId, request } = message.params;
    if (request.method !== 'OPTIONS') asked.push({ method: request.method, url: request.url, body: request.postData, authorization: !!request.headers.Authorization });
    void cdp.send('Fetch.fulfillRequest', { requestId, responseCode: request.method === 'OPTIONS' ? 204 : 200, responseHeaders: [
      { name: 'Access-Control-Allow-Origin', value: `chrome-extension://${extensionId}` }, { name: 'Access-Control-Allow-Headers', value: 'Authorization, Content-Type' },
      { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' }, { name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(request.method === 'OPTIONS' ? '' : JSON.stringify(answer(request.url))).toString('base64') }, mine);
  });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://yapapp.cc/*' }] }, mine);
  await fill({ email: 'anna@example.com' }, 'email-form'); await sleep(600);
  record({ name: 'sign-in: the code field follows the address' }, await visible('#code-form') && !(await visible('#email-form')));
  await shot('mine-code.png');
  await fill({ code: '123456' }, 'code-form'); await sleep(800);
  const verify = asked.find((r) => r.url.endsWith('/api/account/verify')), sent = verify ? JSON.parse(verify.body) : {};
  record({ name: 'sign-in: Pro is on, and only the address, the code and a hash were sent' }, (await inMine(`document.getElementById('plan').textContent`)) === 'Yap Pro' && !(await visible('#sign-in'))
    && JSON.stringify(Object.keys(sent).sort()) === '["code","device","email"]' && /^[0-9a-f]{64}$/.test(sent.device?.challenge) && sent.device.platform === 'extension', JSON.stringify(sent));
  await shot('mine-pro-on.png');
  await inMine(`location.hash = '#words'`); await sleep(200);
  await fill({ word: 'Yap Voice', heard: '' }, 'word-form');
  record({ name: 'Pro: a fourth word fits' }, (await listed('words-list')).length === 4 && await visible('#word-form'));
  await shot('mine-words-pro.png');
  record({ name: 'sign-in: every request, by path' }, asked.every((r) => /\/api\/(account\/(code|verify)|desktop\/license)$/.test(r.url)), asked.map((r) => `${r.method} ${new URL(r.url).pathname}`).join(', '));
  await inMine(`location.hash = '#pro'`); await inMine(`document.getElementById('sign-out').click()`); await sleep(400);
  record({ name: 'signed out: free again, the fourth word is kept and waits' }, (await inMine(`document.getElementById('plan').textContent`)) === 'Free' && (await listed('words-list')).length === 4 && (await inMine(`document.querySelectorAll('#words-list li.off').length`)) === 1);
  stop();
}

// A list of names and boxes with a limit (1.5.0): the pupil's row says how "Maria" is written, another pupil's row changes
// nothing, a name beyond the free ones waits for Yap Pro, and what a box does not take is said and on the clipboard.
async function testNames() {
  const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extensionId}/mine.html#names` });
  const { sessionId: mine } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
  await cdp.send('Page.enable', {}, mine);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, mine);
  const inMine = (expression) => evaluate(cdp, mine, expression);
  const shot = async (name) => { const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, mine); await writeFile(path.join(out, name), Buffer.from(data, 'base64')); };
  const keep = async (list) => { await cdp.send('Page.bringToFront', {}, mine); await inMine(`(async () => { const el = document.getElementById('names-list'); el.value = ${JSON.stringify(list)}; document.getElementById('names-form').requestSubmit(); await new Promise((r) => setTimeout(r, 400)); el.blur(); })()`); };
  await sleep(800);
  await inMine('chrome.storage.local.set({ words: [], texts: [] })');
  await keep('1. Novak, Marija\n2. Nowak, Kacper\n\n2. Nowak, Kacper');
  record({ name: 'names: a pasted class is kept, a name a line' }, (await inMine(`document.getElementById('names-list').value`)) === 'Marija\nKacper' && /^2 /.test(await inMine(`document.getElementById('names-count').textContent`)), await inMine(`document.getElementById('names-count').textContent`));
  await shot('mine-names.png');
  await cdp.send('Page.navigate', { url: `${origin}/?register` }, page); await sleep(900);
  await cdp.send('Target.activateTarget', { targetId: pageTarget }); await cdp.send('Page.bringToFront', {}, page); await sleep(400);
  // The page was loaded again, so the shortcut has to grant it anew, as it does for a person.
  const a = await dictateInto('names: Marija\'s own row', '#marija');
  record(a, /to Marija before/.test(a.inserted), JSON.stringify([a.inserted, a.phases.at(-1)?.text]));
  const note = await waitFor(async () => { const t = await indicatorText(); return /Heard/.test(t) ? t : null; }, { timeout: 4000, label: 'what was heard' }).catch(() => '');
  record({ name: 'names: the note says what was heard' }, /Heard “Maria”, wrote Marija/.test(note), note); await screenshot('names-note.png');
  const b = await dictateInto('names: another pupil\'s row', '#kacper');
  record(b, /to Maria before/.test(b.inserted), JSON.stringify(b.inserted));
  const clipboard = () => evaluate(cdp, page, 'navigator.clipboard.readText()');
  const c = await dictateInto('limit: a box of 40', '#short');
  const cut = await waitFor(async () => { const t = await indicatorText(); return /Too long/.test(t) ? t : null; }, { timeout: 4000, label: 'too long' }).catch(() => ''); await screenshot('limit-note.png');
  record(c, c.inserted.length <= 40 && !/\s$/.test(c.inserted) && /Left out/.test(cut) && /Friday afternoon/.test(await clipboard()), JSON.stringify([c.inserted, cut, await clipboard()]));
  await focus('#full'); await waitFor(async () => !(await indicatorText()), { timeout: 16000, label: 'note gone' }).catch(() => {}); await pressShortcut();
  const full = await waitFor(async () => { const t = await indicatorText(); return /full/.test(t) ? t : null; }, { timeout: 60000, label: 'box full' }).catch(() => '');
  record({ name: 'limit: a full box stays as it is' }, (await fieldValue('#full')) === 'Twelve signs' && !!full, full);
  // Marija as the eleventh of a free list: said, not written.
  await keep([...'Olivia Muhammad Aaliyah Siobhan Niamh Xavier Zofia Arjun Oluwaseun Chloe'.split(' '), 'Marija'].join('\n')); await shot('mine-names-offer.png');
  await cdp.send('Target.activateTarget', { targetId: pageTarget }); await cdp.send('Page.bringToFront', {}, page); await sleep(400);
  await evaluate(cdp, page, `document.getElementById('marija').value = ''`);
  const d = await dictateInto('names: the eleventh waits for Yap Pro', '#marija');
  const waits = await waitFor(async () => { const t = await indicatorText(); return /Yap Pro/.test(t) ? t : null; }, { timeout: 4000, label: 'waits' }).catch(() => '');
  record(d, /to Maria before/.test(d.inserted) && /Marija waits/.test(waits), JSON.stringify([d.inserted, waits]));
  const wide = [];
  for (const dark of [false, true]) for (const width of [320, 1280]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false }, mine);
    await cdp.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }, mine); await sleep(150);
    if (await inMine('document.documentElement.scrollWidth > innerWidth')) wide.push(width);
    if (dark || width === 320) await shot(`mine-names-${width}-${dark ? 'dark' : 'light'}.png`);
  }
  record({ name: 'names: the page fits 320 and 1280 px' }, !wide.length, wide.join(', '));
  await inMine('chrome.storage.local.set({ names: [] })');
}

try {
  results.chrome = (await cdp.send('Browser.getVersion')).product;
  log('Chrome', results.chrome, headless ? '(headless)' : '(headed)');
  await cdp.send('Target.setDiscoverTargets', { discover: true });
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });

  // 1. Load the unpacked build. Fails here on any manifest error.
  // Opera takes the extension at launch (--load-extension): Extensions.loadUnpacked never answers there.
  extensionId = await waitFor(async () => {
    const { targetInfos } = await cdp.send('Target.getTargets');
    log('targets', targetInfos.map((t) => `${t.type} ${t.url}`).join(' | ').slice(0, 600));
    return targetInfos.map((t) => t.url.match(/^chrome-extension:\/\/([a-p]{32})\/(welcome|background|sw|service)/)?.[1]).find(Boolean);
  }, { timeout: 40000, interval: 2000, label: 'the extension to start' });
  log('loaded extension', extensionId);
  results.extensionId = extensionId;

  // 2. What chrome://extensions reports for it: manifest errors, install warnings, runtime errors.
  const { targetId: extTab } = await cdp.send('Target.createTarget', { url: 'chrome://extensions/' });
  const { sessionId: extSession } = await cdp.send('Target.attachToTarget', { targetId: extTab, flatten: true });
  await sleep(1200);
  await evaluate(cdp, extSession, `new Promise(r => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, r))`);
  const info = await evaluate(cdp, extSession, `new Promise(r => chrome.developerPrivate.getExtensionInfo(${JSON.stringify(extensionId)}, r))`);
  results.extensionInfo = { name: info.name, version: info.version, manifestErrors: info.manifestErrors, installWarnings: info.installWarnings, permissions: info.permissions, state: info.state };
  log('chrome://extensions:', JSON.stringify(results.extensionInfo));

  // 3. First-run page opens on install.
  await sleep(500);
  const welcomeOpen = (await cdp.send('Target.getTargets')).targetInfos.some((t) => t.url.endsWith('/welcome.html'));
  record({ name: 'welcome page opens on install' }, welcomeOpen);

  // 4. The one-time microphone grant the welcome page asks for (a user's Allow click).
  await cdp.send('Browser.grantPermissions', { origin: `chrome-extension://${extensionId}`, permissions: ['audioCapture'] });

  // 5. The test page, as the active tab at the store screenshot size.
  const { targetId } = await cdp.send('Target.createTarget', { url: `${origin}/?shots` });
  pageTarget = targetId;
  ({ sessionId: page } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }));
  await cdp.send('Runtime.enable', {}, page);
  await cdp.send('Page.enable', {}, page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, page);
  // Store screenshots use the light appearance (the extension follows the system setting).
  await cdp.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: 'light' }] }, page);
  await cdp.send('Browser.grantPermissions', { origin, permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'] });
  await sleep(800);
  await cdp.send('Page.bringToFront', {}, page);
  for (const [sid, t] of sessions) if (t.type === 'service_worker' && t.url.includes(extensionId)) {
    try { log('shortcuts Opera gave it', JSON.stringify(await evaluate(cdp, sid, 'chrome.commands.getAll()'))); } catch (e) { log('getAll failed', String(e).slice(0, 200)); }
  }

  // Case A: textarea, first dictation (downloads and caches the model), ends on silence.
  const a = await dictateInto('textarea (first run, model download, ends on 2 s of silence)', '#notes', { timeout: 100000, shotListening: 'first-run-listening.png' });
  record(a, a.score.hits >= EXPECTED.length - 1, `${a.score.hits}/${a.score.of} words`);
  results.timings.firstRunMs = a.msTotal;

  // Case B: contenteditable (Gmail, ChatGPT, Notion style). Store screenshots 1 and 2.
  const b = await dictateInto('contenteditable message body', '#body', { shotListening: 'shot-listening.png' });
  record(b, b.score.hits >= EXPECTED.length - 1, `${b.score.hits}/${b.score.of} words`);
  const bodyEvents = await evaluate(cdp, page, 'window.inputEvents.body');
  record({ name: 'contenteditable got real input events' }, bodyEvents > 0, `${bodyEvents} input events`);

  // Case C: one-line input: no closing period, input event fired.
  const c = await dictateInto('one-line input (subject)', '#subject', { shotDone: 'shot-inserted.png' });
  const subjectEvents = await evaluate(cdp, page, 'window.inputEvents.subject');
  record(c, c.score.hits >= EXPECTED.length - 1 && !/\.$/.test(c.inserted) && subjectEvents > 0, `${c.score.hits}/${c.score.of} words, ends "${c.inserted.slice(-1)}", ${subjectEvents} input events`);

  // Case D: press the shortcut again to finish early (mid-sentence).
  await focus('#search');
  const dBefore = await fieldValue('#search');
  await pressShortcut();
  await waitFor(async () => (await indicatorText()).startsWith('Listening'), { timeout: 30000, label: 'listening (press again)' });
  await sleep(2600);
  await pressShortcut();
  const dText = await waitFor(async () => { const v = await fieldValue('#search'); return v !== dBefore ? v : null; }, { timeout: 30000, label: 'press-again insertion' });
  record({ name: 'press shortcut again to finish', inserted: dText, score: score(dText) }, score(dText).hits >= 1 && score(dText).hits < EXPECTED.length, `inserted "${dText}" (partial sentence, as expected)`);

  // Case E: Esc cancels, nothing is typed.
  await sleep(1500);
  const eBefore = await fieldValue('#notes');
  await focus('#notes');
  await pressShortcut();
  await waitFor(async () => (await indicatorText()).startsWith('Listening'), { timeout: 30000, label: 'listening (escape)' });
  await sleep(1200);
  await pressEscape();
  const eIndicator = await waitFor(async () => { const t = await indicatorText(); return t.startsWith('Cancelled') ? t : null; }, { timeout: 10000, label: 'cancelled note' });
  await sleep(5000);
  const eAfter = await fieldValue('#notes');
  record({ name: 'Esc cancels without typing', indicator: eIndicator }, eAfter === eBefore, eAfter === eBefore ? 'field unchanged' : `field changed to "${eAfter}"`);

  // Case F: an editor that refuses inserted text: clipboard fallback with a visible note.
  await sleep(1500);
  await evaluate(cdp, page, `document.body.classList.remove('shots')`);
  await focus('#locked');
  await pressShortcut();
  const fNote = await waitFor(async () => { const t = await indicatorText(); return t.startsWith('Copied') ? t : null; }, { timeout: 60000, label: 'copied note' });
  const clip = await evaluate(cdp, page, `navigator.clipboard.readText()`);
  const lockedText = await fieldValue('#locked');
  record({ name: 'refusing editor: clipboard fallback', indicator: fNote, clipboard: clip, score: score(clip) }, score(clip).hits >= EXPECTED.length - 1 && !lockedText.trim(), `note "${fNote}", clipboard "${clip}"`);
  await screenshot('copied-note.png');
  await evaluate(cdp, page, `document.body.classList.add('shots')`);

  // Case G: the toolbar popup (a real action popup), opened while a field is focused:
  // it starts listening. activeTab was granted to this tab by the earlier shortcut.
  await sleep(2000);
  await focus('#body');
  const sw = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.type === 'service_worker' && t.url.includes(extensionId));
  const { sessionId: swSession } = await cdp.send('Target.attachToTarget', { targetId: sw.targetId, flatten: true });
  let popupShot = null;
  try {
    await evaluate(cdp, swSession, `chrome.action.openPopup().then(() => 'ok')`);
    const popupTarget = await waitFor(async () => (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.url.endsWith('/popup.html')), { timeout: 8000, label: 'popup target' });
    const { sessionId: popupSession } = await cdp.send('Target.attachToTarget', { targetId: popupTarget.targetId, flatten: true });
    await cdp.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: 'light' }] }, popupSession);
    const popupStatus = await waitFor(async () => { const s = await evaluate(cdp, popupSession, `document.getElementById('status-title').textContent`); return s === 'Listening' ? s : null; }, { timeout: 20000, label: 'popup listening' });
    await sleep(1200);
    await screenshot('shot-popup-page.png');
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, popupSession);
    popupShot = path.join(out, 'popup.png');
    await writeFile(popupShot, Buffer.from(data, 'base64'));
    record({ name: 'toolbar popup starts dictation', popupStatus }, true);
    const g = await waitFor(async () => { const v = await fieldValue('#body'); return /Friday/i.test(v.split('Friday').slice(1).join('Friday')) ? v : null; }, { timeout: 60000, label: 'popup dictation inserted' }).catch(() => null);
    record({ name: 'popup dictation inserted text' }, !!g);
  } catch (error) {
    record({ name: 'toolbar popup starts dictation' }, false, error.message);
  }

  // Store screenshot 3: the first-run page, as a user sees it after setup.
  const welcome = (await cdp.send('Target.getTargets')).targetInfos.find((t) => t.url.endsWith('/welcome.html'));
  if (welcome) {
    const { sessionId: welcomeSession } = await cdp.send('Target.attachToTarget', { targetId: welcome.targetId, flatten: true });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }, welcomeSession);
    await cdp.send('Emulation.setEmulatedMedia', { media: '', features: [{ name: 'prefers-color-scheme', value: 'light' }] }, welcomeSession);
    await cdp.send('Page.reload', {}, welcomeSession);
    await sleep(1500);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, welcomeSession);
    await writeFile(path.join(out, 'shot-welcome.png'), Buffer.from(data, 'base64'));
  }

  // Network: every request any extension context or the page made during the run, with nothing saved and no account.
  const offPackage = results.requests.filter((r) => !r.url.startsWith(origin));
  const hosts = [...new Set(offPackage.map((r) => new URL(r.url).host))];
  const nonGet = offPackage.filter((r) => r.method !== 'GET' && r.method !== 'HEAD' && r.method !== 'OPTIONS');
  results.networkSummary = { hosts, requests: offPackage.length, nonGet: nonGet.length };
  record({ name: 'network: only model downloads (GET) from Hugging Face' }, nonGet.length === 0 && hosts.every((h) => /(^|\.)huggingface\.co$|(^|\.)hf\.co$/.test(h)), `hosts: ${hosts.join(', ') || 'none'}`);

  await testMine();
  await testNames();

  const extInfoAfter = await evaluate(cdp, extSession, `new Promise(r => chrome.developerPrivate.getExtensionInfo(${JSON.stringify(extensionId)}, r))`);
  // A test machine without a graphics card makes Chrome itself note this; recognition runs on the processor there.
  extInfoAfter.runtimeErrors = extInfoAfter.runtimeErrors.filter((e) => !(process.env.CI && /WebGPU Context Provider/.test(e.message)));
  results.runtimeErrors = extInfoAfter.runtimeErrors;
  record({ name: 'chrome://extensions: no manifest errors, warnings or runtime errors' }, !extInfoAfter.manifestErrors.length && !extInfoAfter.installWarnings.length && !extInfoAfter.runtimeErrors.length,
    `manifest ${extInfoAfter.manifestErrors.length}, warnings ${extInfoAfter.installWarnings.length}, runtime ${extInfoAfter.runtimeErrors.length}`);
} catch (error) {
  results.fatal = error.stack || String(error);
  console.error(error);
  try { await screenshot('failure.png'); } catch {}
} finally {
  await cdp.close();
  server.close();
  for (const name of ['chrome', 'firefox']) {
    const zip = path.join(root, `dist/yap-voice-typing-${name}.zip`);
    if (existsSync(zip)) results[`${name}ZipBytes`] = (await stat(zip)).size;
  }
  results.finished = new Date().toISOString();
  results.passed = results.cases.filter((c) => c.pass).length;
  results.failed = results.cases.filter((c) => !c.pass).length;
  await writeFile(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  log(`done: ${results.passed} passed, ${results.failed} failed. Chrome stopped. Results: test/out/results.json`);
  process.exit(results.failed || results.fatal ? 1 : 0);
}
