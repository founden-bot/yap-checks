// End-to-end test of the Firefox build in the installed Firefox, driven over Marionette
// (Firefox's privileged remote protocol), because WebDriver BiDi key events do not reach
// an extension's keyboard shortcut. The extension is triggered the way a user does without
// the shortcut: the toolbar button (the browserAction widget in the browser window's CHROME
// context) is clicked while the cursor is in a field of the local test page. That opens the
// real popup, which starts the dictation exactly as the shortcut does.
//
// Two runs, one Firefox each:
//   tone   dist/firefox as built, Firefox's own fake microphone (a generated tone, not speech):
//          proves capture, background recognition and a clean end.
//   speech a TEST-ONLY copy of dist/firefox in /tmp (never in dist) whose content script takes
//          its microphone from a 16 kHz WAV decoded with Web Audio and routed to a
//          MediaStreamAudioDestinationNode: real speech through the real capture, recognition
//          and insertion code, nothing played through the speakers.
//
//   node scripts/test-firefox.mjs            both runs
//   node scripts/test-firefox.mjs tone|blocked|speech|mine   (mine: own word, saved text, history; YAP_FIREFOX: another Firefox)
import http from 'node:http';
import { spawn } from 'node:child_process';
import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { connectMarionette } from './marionette.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const FIREFOX = process.env.YAP_FIREFOX || '/Applications/Firefox.app/Contents/MacOS/firefox';
const ID = JSON.parse(await readFile(path.join(root, 'dist/firefox/manifest.json'), 'utf8')).browser_specific_settings.gecko.id;
const WAV = process.env.YAP_TEST_WAV || '/tmp/ext-test/dictation.wav';
const EXPECTED = ['please', 'send', 'the', 'quarterly', 'report', 'to', 'maria', 'before', 'friday', 'afternoon'];
const only = process.argv[2];
const results = { started: new Date().toISOString(), runs: {} };
const t0 = Date.now();
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check, timeout, label) {
  const started = Date.now();
  while (Date.now() - started < timeout) { const value = await check(); if (value) return value; await sleep(250); }
  throw new Error(`Timed out waiting for ${label}`);
}

const wav = await readFile(WAV);
const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/speech.wav')) { res.writeHead(200, { 'content-type': 'audio/wav' }); res.end(wav); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(await readFile(path.join(root, 'test/page.html')));
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;

// The test-only extension: dist/firefox with getUserMedia replaced by the WAV as a MediaStream.
async function makeSpeechBuild() {
  const dir = '/tmp/ext-test/ff-speech-build';
  await rm(dir, { recursive: true, force: true });
  await cp(path.join(root, 'dist/firefox'), dir, { recursive: true });
  const file = path.join(dir, 'content.js');
  let code = await readFile(file, 'utf8');
  if (!code.includes('navigator.mediaDevices.getUserMedia')) throw new Error('getUserMedia call not found in content.js');
  const shim = `globalThis.__yapTestMic = globalThis.__yapTestMic || (async () => {
    const response = await fetch(${JSON.stringify(`${origin}/speech.wav`)});
    const context = new AudioContext();
    const buffer = await context.decodeAudioData(await response.arrayBuffer());
    const destination = context.createMediaStreamDestination();
    const source = context.createBufferSource();
    source.buffer = buffer; source.connect(destination); source.start();
    return destination.stream;
  });\n`;
  code = shim + code.replace('navigator.mediaDevices.getUserMedia', '((c) => globalThis.__yapTestMic(c))');
  await writeFile(file, code);
  return dir;
}

async function runFirefox(name, { extensionPath, fakeMic, activate = true, finishByButton = false, expectBlocked = false, own = false, framed = false }) {
  const run = { name, cases: [], consoleErrors: [], phases: [] };
  results.runs[name] = run;
  const record = (caseName, pass, note = '') => { run.cases.push({ name: caseName, pass, note }); log(`${pass ? 'PASS' : 'FAIL'} [${name}] ${caseName}${note ? `: ${note}` : ''}`); };
  const profile = `/tmp/ext-test/ff-profile-${name}-${Date.now()}`;
  await mkdir(profile, { recursive: true });
  await writeFile(path.join(profile, 'user.js'), [
    fakeMic ? 'user_pref("media.navigator.streams.fake", true);' : '',
    'user_pref("media.navigator.permission.disabled", true);', // stands in for the user's Allow click
    'user_pref("media.volume_scale", "0.0");', // silence audio output during automated tests
    'user_pref("browser.shell.checkDefaultBrowser", false);',
    'user_pref("datareporting.policy.dataSubmissionEnabled", false);',
    'user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);',
    'user_pref("browser.startup.homepage_override.mstone", "ignore");',
    'user_pref("devtools.console.stdout.chrome", true);', // browser console (background page, content script) to stdout
    'user_pref("devtools.console.stdout.content", true);',
    'user_pref("extensions.webextensions.remote", true);',
  ].join('\n'));
  const proc = spawn(FIREFOX, [...(process.env.YAP_HEADFUL ? [] : ['--headless']), '--no-remote', '--marionette', '--remote-allow-system-access', '--profile', profile, 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });
  let output = '';
  const collect = (chunk) => { output = (output + chunk).slice(-400000); };
  proc.stdout.on('data', collect); proc.stderr.on('data', collect);
  let m;
  try {
    m = await connectMarionette(2828);
    run.firefox = (await m.session()).capabilities.browserVersion;
    log(`Firefox ${run.firefox} (headless, Marionette), run "${name}"`);
    await m.context('chrome');
    // Every HTTP request the browser makes, by method and host (the page's own origin excluded).
    await m.run(`
      window.__yapRequests = [];
      Services.obs.addObserver({ observe(subject) { try { const ch = subject.QueryInterface(Ci.nsIHttpChannel); const u = ch.URI; if (u.scheme.startsWith('http') && u.host !== '127.0.0.1') { window.__yapRequests.push(ch.requestMethod + ' ' + u.host); if (u.host === 'yapapp.cc') { window.__yapSite = [...(window.__yapSite || []), ch.requestMethod + ' ' + u.pathQueryRef]; ch.cancel(Cr.NS_ERROR_ABORT); } } } catch (e) {} } }, 'http-on-modify-request');
      return 1`);
    await m.context('content');
    await m.send('Addon:Install', { path: extensionPath, temporary: true });
    await sleep(2000);
    await m.context('chrome');
    const widget = `${ID.replace(/[^a-z0-9_-]/gi, '_')}-browser-action`;
    // Firefox puts a new extension's button in the Extensions panel; pin it to the toolbar as a user can.
    const hasButton = await m.run(`
      const { CustomizableUI } = ChromeUtils.importESModule("moz-src:///browser/components/customizableui/CustomizableUI.sys.mjs");
      const before = CustomizableUI.getPlacementOfWidget("${widget}")?.area;
      CustomizableUI.addWidgetToArea("${widget}", "nav-bar");
      const node = document.getElementById("${widget}");
      return node ? before + " -> " + node.parentNode.id + ", label: " + node.getAttribute("label") : null`);
    record('toolbar button (browserAction widget) is in the browser window', !!hasButton, hasButton || '');
    // Close the welcome tab the install opened, open the test page in its own tab.
    await m.context('content');
    const welcomeSeen = (await m.send('WebDriver:GetWindowHandles')).length > 1;
    record('welcome page opens on install', welcomeSeen);
    if (own) {
      // The person's own page (1.4.0), filled in as they do: one word, one saved text, the history switched on.
      await m.context('chrome');
      const host = await m.run(`return WebExtensionPolicy.getByID("${ID}").mozExtensionHostname`);
      await m.context('content');
      const mineTab = await m.send('WebDriver:NewWindow', { type: 'tab', focus: true });
      await m.send('WebDriver:SwitchToWindow', { handle: mineTab.handle });
      await m.send('WebDriver:Navigate', { url: `moz-extension://${host}/mine.html` });
      await sleep(1000);
      const lists = await m.runAsync(`const done = arguments[arguments.length - 1]; (async () => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms)), $ = (id) => document.getElementById(id);
        $('word').value = 'Q3 Report'; $('heard').value = 'quarterly report'; $('word-form').requestSubmit(); await wait(500);
        location.hash = '#names'; await wait(200); $('names-list').value = 'Marija Novak\\nKacper Nowak'; $('names-form').requestSubmit(); await wait(500);
        location.hash = '#texts'; await wait(200);
        $('text-name').value = 'Friday afternoon'; $('text-body').value = 'Friday at 14:00\\nRoom 2'; $('text-form').requestSubmit(); await wait(500);
        location.hash = '#history'; await wait(200); $('keep').click(); await wait(500);
        done(JSON.stringify({ words: document.querySelectorAll('#words-list li').length, texts: document.querySelectorAll('#texts-list li').length, keep: $('keep').checked, plan: $('plan').textContent }));
      })()`);
      record('own page takes a word, a saved text and the history switch', lists === JSON.stringify({ words: 1, texts: 1, keep: true, plan: 'Free' }), lists);
      const picture = await m.send('WebDriver:TakeScreenshot', { full: false, hash: false });
      await writeFile(path.join(root, 'test/out/ff-mine.png'), Buffer.from(picture.value, 'base64'));
      run.mineTab = mineTab.handle;
    }
    const opened = await m.send('WebDriver:NewWindow', { type: 'tab', focus: true });
    await m.send('WebDriver:SwitchToWindow', { handle: opened.handle });
    await m.send('WebDriver:Navigate', { url: `${origin}/${own ? '?pupil' : ''}${framed ? '&frame' : ''}` });
    // framed: the box is a frame of its own, as Moodle's editor is (TinyMCE).
    const BOX = framed ? '#frame' : '#notes', IN = framed ? `document.querySelector('#frame').contentDocument` : 'document';
    // The user clicks into the text box first: a trusted pointer click (WebDriver actions), which
    // also gives the page the user activation Firefox's autoplay policy wants before Web Audio runs.
    if (!activate) await m.run(`document.querySelector('${BOX}').focus(); return 1`); // focus by script: the page has had no user activation
    if (activate) {
    const box = await m.send('WebDriver:FindElement', { using: 'css selector', value: BOX });
    await m.send('WebDriver:PerformActions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions: [
      { type: 'pointerMove', origin: { 'element-6066-11e4-a52e-4f735466cecf': Object.values(box.value ?? box)[0] }, x: 10, y: 10, duration: 0 },
      { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 },
    ] }] });
    }
    record(activate ? 'cursor is in the textarea after a real click' : 'cursor is in the textarea, page not yet clicked', await m.run(`return document.activeElement.id === '${BOX.slice(1)}' && navigator.userActivation.hasBeenActive === ${activate}`), '');

    // The indicator lives in a closed shadow root: read it from the privileged ("system") sandbox of the page.
    const indicator = () => m.run(`const host = ${IN}.querySelector('yap-voice-typing'); if (!host) return ''; const root = host.openOrClosedShadowRoot; if (!root) return '?'; return [...root.querySelectorAll('.text')].map((n) => n.textContent).join(' ').replace(/\\s+/g, ' ').trim()`, [], 'system');
    const field = () => m.run(framed ? `return ${IN}.body.innerText.trim()` : `return document.querySelector('#notes').value`);

    // The user's click on the toolbar button, in the chrome context.
    await m.context('chrome');
    // A DOM click on the widget, a command event and a WebDriver element click are all
    // untrusted and Firefox ignores them for browser actions (verified), and a headless window has no
    // layout for a native click, so the toolbar button is pressed through the action API's own
    // entry point, browserAction.triggerAction: what Firefox calls for a click on the button.
    // It opens the real popup and grants activeTab exactly as the click does.
    const trigger = async () => {
      await m.context('chrome');
      await m.run(`
        const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
        const extension = WebExtensionPolicy.getByID("${ID}").extension;
        ExtensionParent.apiManager.global.browserActionFor(extension).triggerAction(Services.wm.getMostRecentWindow("navigator:browser"));
        return 1`);
      await m.context('content');
    };
    const how = 'browserAction.triggerAction (Firefox\'s own handler for the toolbar button)';
    run.trigger = how;
    await trigger();
    record('open the extension from its toolbar button (chrome context)', true, how);
    const t1 = Date.now();
    let last = '';
    const seen = [];
    let listeningAt = 0, workingAt = 0, finished = false;
    const outcome = await waitFor(async () => {
      const text = await indicator();
      if (text !== last) { last = text; seen.push({ t: Date.now() - t1, text }); log(`indicator: "${text}"`); }
      if (/^Listening/.test(text) && !listeningAt) listeningAt = Date.now();
      if (/^(Working|Transcribing|Typing)/i.test(text) && !workingAt) workingAt = Date.now();
      if (/^Listening/.test(text) && finishByButton && !finished && Date.now() - listeningAt > 5000) { finished = true; await trigger(); await sleep(800); await trigger(); log('toolbar button pressed twice (closes the open popup, reopens it) to finish the take'); }
      if (/blocks audio/i.test(text)) return { kind: 'blocked', text };
      const value = await field();
      if (value) return { kind: 'typed', text: value };
      if (/catch any speech|nothing heard|no speech/i.test(text)) return { kind: 'no-speech', text };
      if (/error|went wrong|wrong/i.test(text)) return { kind: 'error', text };
      return null;
    }, 180000, 'the dictation to end').catch((error) => ({ kind: 'timeout', text: error.message }));
    run.phases = seen;
    if (expectBlocked) {
      record('no user activation: a clear "click the page" message instead of a hang', outcome.kind === 'blocked', `${outcome.kind}: ${outcome.text}`);
      run.outcome = outcome; run.secondsToResult = (Date.now() - t1) / 1000;
      return;
    }
    record('indicator reaches Listening (in-page capture started)', seen.some((s) => /^Listening/.test(s.text)), seen.map((s) => s.text).join(' | ').slice(0, 300));
    record('indicator reaches the working state (recognition in the background page)', seen.some((s) => /Preparing|Loading|Downloading|Working|Transcrib|Typing/i.test(s.text)) , '');
    record('the run ends cleanly', ['typed', 'no-speech'].includes(outcome.kind), `${outcome.kind}: ${outcome.text}`);
    run.outcome = outcome;
    if (own) {
      record('the name over the box, an own word and a saved text typed into the textarea', /the Q3 Report to Marija before Friday at 14:00\nRoom 2$/.test(outcome.text), JSON.stringify(outcome.text));
      if (framed) return void (run.secondsToResult = (Date.now() - t1) / 1000);
      const here = await m.send('WebDriver:GetWindowHandle');
      await m.send('WebDriver:SwitchToWindow', { handle: run.mineTab }); await sleep(500);
      const kept = JSON.parse(await m.run(`return JSON.stringify([...document.querySelectorAll('#history-list .said')].map((n) => n.textContent))`));
      record('history keeps it as typed', kept.length === 1 && kept[0] === outcome.text, JSON.stringify(kept));
      // Signing in: Firefox itself asks before the address may leave (data_collection_permissions, optional). Refused,
      // nothing is sent; allowed, the one request goes to yapapp.cc, where this test stops it, so no code is mailed.
      await m.run(`location.hash = '#pro'; document.getElementById('email').value = 'anna@example.com'; return 1`);
      const askAndAnswer = async (allow) => {
        const send = await m.send('WebDriver:FindElement', { using: 'css selector', value: '#send' });
        await m.send('WebDriver:ElementClick', { id: Object.values(send.value ?? send)[0] });
        await sleep(1500);
        await m.context('chrome');
        const asked = await m.run(`
          const n = PopupNotifications.getNotification('addon-webext-permissions', gBrowser.selectedBrowser);
          if (!n) return null;
          const text = document.getElementById('addon-webext-permissions-notification')?.textContent.replace(/\\s+/g, ' ').trim() || n.message;
          (${allow} ? n.mainAction : n.secondaryActions[0]).callback({ checkboxChecked: false }); n.remove(); return text || 'asked'`);
        await sleep(2500);
        const site = await m.run(`return JSON.stringify(window.__yapSite || [])`);
        await m.context('content');
        return { asked, site: JSON.parse(site), message: await m.run(`return document.getElementById('sign-in-message').textContent`) };
      };
      const refused = await askAndAnswer(false);
      record('sign-in refused in Firefox: nothing is sent', !!refused.asked && !refused.site.length && /nothing was sent/.test(refused.message), JSON.stringify(refused).slice(0, 400));
      const allowed = await askAndAnswer(true);
      record('sign-in allowed in Firefox: only the code is asked for', !!allowed.asked && allowed.site.length > 0 && allowed.site.every((r) => / \/api\/account\/code$/.test(r)) && /No connection/.test(allowed.message), JSON.stringify(allowed).slice(0, 400));
      await m.send('WebDriver:SwitchToWindow', { handle: here.value ?? here });
      delete run.mineTab;
    }
    await m.context('chrome');
    const requests = JSON.parse(await m.run(`return JSON.stringify(window.__yapRequests)`));
    await m.context('content');
    const hostCounts = {};
    for (const entry of requests) hostCounts[entry] = (hostCounts[entry] || 0) + 1;
    run.requests = hostCounts;
    const external = Object.keys(hostCounts).filter((entry) => /(^|\.)(huggingface\.co|hf\.co)$/.test(entry.split(' ')[1]));
    record('model files are fetched from Hugging Face with GET (other hosts seen are the browser own services)', external.length > 0 && external.every((entry) => entry.startsWith('GET ')), Object.entries(hostCounts).filter(([entry]) => /huggingface|hf\.co/.test(entry)).map(([entry, n]) => `${entry} x${n}`).join(', ') || 'none seen');
    if (name === 'speech') {
      const found = new Set(String(outcome.text).toLowerCase().replace(/[^a-z\s']/g, ' ').split(/\s+/).filter(Boolean));
      const hits = EXPECTED.filter((word) => found.has(word));
      run.words = { hits: hits.length, of: EXPECTED.length, missing: EXPECTED.filter((word) => !found.has(word)) };
      record('real speech typed into the textarea', outcome.kind === 'typed' && hits.length >= 8, `${hits.length}/${EXPECTED.length} words: "${outcome.text}"`);
    }
    run.secondsToResult = (Date.now() - t1) / 1000;
  } catch (error) {
    run.fatal = error.stack || String(error);
    console.error(error);
  } finally {
    try { m?.close(); } catch {}
    proc.kill('SIGTERM');
    await sleep(2500);
    if (proc.exitCode === null) proc.kill('SIGKILL');
    await sleep(500);
    const lines = output.split('\n');
    run.consoleErrors = lines.filter((line) => /JavaScript error|console\.error|Error:|TypeError|ReferenceError|Content Security Policy|NS_ERROR/i.test(line) && /moz-extension|voice-typing|yap/i.test(line)).slice(-40);
    run.consoleSample = lines.filter((line) => /moz-extension|voice-typing|yap/i.test(line)).slice(-40);
    await writeFile(`/tmp/ext-test/ff-${name}.log`, output);
  }
}

await mkdir(path.join(root, 'test/out'), { recursive: true });
try {
  if (!only || only === 'tone') await runFirefox('tone', { extensionPath: process.env.YAP_EXT_DIR || path.join(root, 'dist/firefox'), fakeMic: true, finishByButton: true });
  if (!only || only === 'blocked') await runFirefox('blocked', { extensionPath: path.join(root, 'dist/firefox'), fakeMic: true, activate: false, expectBlocked: true });
  if (!only || only === 'speech') await runFirefox('speech', { extensionPath: await makeSpeechBuild(), fakeMic: false });
  if (!only || only === 'mine') await runFirefox('mine', { extensionPath: await makeSpeechBuild(), fakeMic: false, own: true });
  if (!only || only === 'frame') await runFirefox('frame', { extensionPath: await makeSpeechBuild(), fakeMic: false, own: true, framed: true });
} finally {
  server.close();
  await mkdir(path.join(root, 'test/out'), { recursive: true });
  await writeFile(path.join(root, 'test/out/firefox-results.json'), JSON.stringify(results, null, 2));
  // A run that never got to its cases is a failure, not an empty success.
  const all = Object.values(results.runs).flatMap((r) => [...r.cases, ...(r.fatal ? [{ name: `${r.name}: stopped`, pass: false }] : [])]);
  log(`done: ${all.filter((c) => c.pass).length} passed, ${all.filter((c) => !c.pass).length} failed. Firefox stopped.`);
  process.exit(all.every((c) => c.pass) && all.length ? 0 : 1);
}
