// How long a class's comments take in the real app: Yap Voice Typing installed in real Google Chrome, ten pupils of Moodle's
// public demo (the account its maker prints), one after the other, each comment spoken by a computer voice into Moodle's own
// feedback box and timed from the click in the box until the whole text stands there. Nothing is saved in Moodle.
// Runs on the free public machine: timed.sh. DRY=1 leaves the extension out and pastes instead (to try the script here).
//   node timed.mjs <extension folder> <audio folder with list.json> <folder for results>
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'; import path from 'node:path';
import { launchChrome, evaluate, sleep, waitFor } from './cdp.mjs';
const [extension, audio, out] = process.argv.slice(2).map(p => path.resolve(p)), DRY = !!process.env.DRY; mkdirSync(out, { recursive: true });
const pupils = JSON.parse(readFileSync(path.join(audio, 'list.json'), 'utf8')).slice(0, Number(process.env.PUPILS ?? 99)), MIC = path.join(out, 'microphone.wav'), SITE = 'https://school.moodledemo.net';
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), play = wav => copyFileSync(path.join(audio, wav), MIC);
play(pupils[0].wav);
// The browser reads the microphone's file anew each time it opens the microphone, so each pupil gets the comment put there.
const cdp = launchChrome({ userDataDir: path.join(out, `profile-${Date.now()}`), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${MIC}`, '--disable-features=AudioServiceOutOfProcess', '--window-size=1280,900', '--lang=en-GB', '--accept-lang=en-GB,en'] }); // A teacher in Britain: "behaviour", "organised".
let page, dialogs = 0; const results = { on: new Date().toISOString(), pupils: [] };
cdp.on(m => { if (m.method === 'Page.javascriptDialogOpening') { dialogs++; void cdp.send('Page.handleJavaScriptDialog', { accept: true }, m.sessionId).catch(() => {}); } });
const js = expression => evaluate(cdp, page, expression);
/** What Yap's own small window says, wherever in the page it stands (it sits in the box's own frame). */
async function yapSays() {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true }, page); const hosts = [];
  const find = n => { if (n.nodeName === 'YAP-VOICE-TYPING') hosts.push(n); for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? []), ...(n.contentDocument ? [n.contentDocument] : [])]) find(c); }; find(root);
  const texts = [], read = (n, style) => { if (n.nodeType === 3 && !style) texts.push(n.nodeValue); for (const c of n.children ?? []) read(c, style || n.nodeName === 'STYLE'); };
  for (const h of hosts) for (const s of h.shadowRoots ?? []) read(s, false); return texts.join(' ').replace(/\s+/g, ' ').trim();
}
const BOX = `document.querySelector('iframe.tox-edit-area__iframe')`, boxText = () => js(`${BOX}?.contentDocument.body.innerText.replace(/\\s+/g, ' ').trim() ?? null`);
const key = async (type, o) => cdp.send('Input.dispatchKeyEvent', { type, ...o }, page), press = async o => { await key('rawKeyDown', o); await key('keyUp', o); };
const shortcut = () => press({ modifiers: 1 | 8, key: 'Y', code: 'KeyY', windowsVirtualKeyCode: 89, nativeVirtualKeyCode: 16 });
const shot = async name => writeFileSync(path.join(out, name), Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' }, page)).data, 'base64'));
const go = async (url, ready) => { await cdp.send('Page.navigate', { url }, page); await sleep(300); await waitFor(() => js(`document.readyState === 'complete' && !!(${ready})`).catch(() => false), { timeout: 45000, label: url }); };
async function clickBox() {
  await js(`${BOX}.scrollIntoView({ block: 'center' })`); await sleep(150);
  const r = await js(`(() => { const r = ${BOX}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + Math.min(40, r.height / 2) }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 }, page);
}
/** Words that differ from what was spoken, by the fewest changes; a number as figures is the same number. */
const FIGURES = Object.fromEntries('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ').map((w, n) => [n, w]));
function differences(said, got) {
  const plain = t => t.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean).map(w => FIGURES[w] ?? w), a = plain(said), b = plain(got), d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i ? j ? 0 : i : j));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  const list = []; for (let i = a.length, j = b.length; i || j;) { if (i && j && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { if (a[i - 1] !== b[j - 1]) list.unshift(`${a[i - 1]} > ${b[j - 1]}`); i--; j--; } else if (i && d[i][j] === d[i - 1][j] + 1) list.unshift(`${a[--i]} > (left out)`); else list.unshift(`(added) ${b[--j]}`); } return list;
}
let failed = null;
try {
  await cdp.send('Browser.getVersion').then(v => { results.browser = v.product; }); let id;
  if (!DRY) { ({ id } = await cdp.send('Extensions.loadUnpacked', { path: extension })); await sleep(1500); await cdp.send('Browser.grantPermissions', { origin: `chrome-extension://${id}`, permissions: ['audioCapture'] }); }
  const open = async url => { const { targetId } = await cdp.send('Target.createTarget', { url }); const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }); await cdp.send('Page.enable', {}, sessionId); await cdp.send('Runtime.enable', {}, sessionId); return { targetId, sessionId }; };
  if (!DRY) { // The class list, put in as a teacher puts it in.
    const mine = await open(`chrome-extension://${id}/mine.html#names`); await sleep(1000);
    results.names = await evaluate(cdp, mine.sessionId, `(async () => { const el = document.getElementById('names-list'); el.value = ${JSON.stringify(pupils.map(p => p.name).join('\n'))}; document.getElementById('names-form').requestSubmit(); await new Promise(r => setTimeout(r, 600)); return document.getElementById('names-count').textContent; })()`); say('class list:', results.names);
  }
  const tab = await open('about:blank'); page = tab.sessionId; await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, page); await cdp.send('Target.activateTarget', { targetId: tab.targetId }); await cdp.send('Page.bringToFront', {}, page);
  await go(`${SITE}/login/index.php`, `document.querySelector('#loginbtn')`); await js(`(() => { document.querySelector('#username').value = 'teacher'; document.querySelector('#password').value = 'moodle26'; document.querySelector('#loginbtn').click(); })()`); await sleep(3500);
  for (const [k, p] of pupils.entries()) {
    play(p.wav); const row = { name: p.name, voice: p.voice, words: p.words, characters: p.text.length, spokenSeconds: +p.seconds.toFixed(1) }; let t = Date.now();
    await go(`${SITE}/mod/assign/view.php?id=775&action=grader&userid=${p.user}`, `${BOX}?.contentDocument?.body?.isContentEditable`); await sleep(1200); row.pageSeconds = +((Date.now() - t) / 1000).toFixed(1);
    if (await boxText()) { await clickBox(); await press({ modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, commands: ['selectAll'] }); await press({ key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); row.cleared = true; }
    row.shown = await js(`document.querySelector('[data-region="user-info"]')?.innerText.replace(/\\s+/g, ' ').trim().slice(0, 60) ?? ''`);
    const before = await boxText(); t = Date.now(); await clickBox();
    if (DRY) { await cdp.send('Input.insertText', { text: p.text }, page); }
    else {
      await shortcut(); const phases = []; let last = '', listening = 0;
      await waitFor(async () => { const s = await yapSays(); if (s !== last) { phases.push([+((Date.now() - t) / 1000).toFixed(1), s.slice(0, 90)]); last = s; } if (s.startsWith('Listening')) listening = Date.now(); return listening; }, { timeout: 240000, interval: 60, label: 'Listening' }).finally(() => { row.phases = phases; });
      row.listeningAfter = +((listening - t) / 1000).toFixed(1); if (k < 2) { await sleep(6000); await shot(`listening-${k + 1}.png`); }
      const end = listening + (p.lead + p.seconds + .4) * 1000; await sleep(Math.max(0, end - Date.now()));
      const still = (await yapSays()).startsWith('Listening'), stopped = Date.now(); if (still) await shortcut(); row.finishedBy = still ? 'the shortcut' : 'itself';
      await waitFor(async () => { const now = await boxText(); if (now !== before) return true; const s = await yapSays(); if (s !== last) { phases.push([+((Date.now() - t) / 1000).toFixed(1), s.slice(0, 90)]); last = s; } return /^(Copied|Did not|Something|Click into|Allow|Microphone|No microphone)/.test(s); }, { timeout: 120000, interval: 60, label: 'the text' });
      row.waitSeconds = +((Date.now() - stopped) / 1000).toFixed(1);
    }
    row.seconds = +((Date.now() - t) / 1000).toFixed(1); await sleep(700); row.text = await boxText(); row.said = await (DRY ? '' : yapSays()); row.differences = differences(p.text, row.text); row.nameRight = row.text.includes(p.name.split(' ')[0]);
    if (k < 2) await shot(`written-${k + 1}.png`); results.languages ??= await js('navigator.languages.join()'); results.pupils.push(row); say(`${k + 1}. ${p.name} (${row.shown})`, `page ${row.pageSeconds} s, box to text ${row.seconds} s, of it speech ${row.spokenSeconds} s, wait ${row.waitSeconds} s, ended by ${row.finishedBy}, name ${row.nameRight ? 'right' : 'WRONG'},`, row.differences.join(' | ') || 'every word as spoken'); 
    await clickBox(); await press({ modifiers: 2, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, commands: ['selectAll'] }); await press({ key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 }); await sleep(300); row.emptied = !(await boxText()); // leaves no draft behind
  }
} catch (e) { failed = String(e.stack ?? e).slice(0, 600); console.error(failed); try { if (page) await shot('failure.png'); say('Yap says:', await yapSays(), '| box:', await boxText()); } catch {} }
const n = results.pupils.length, sum = f => results.pupils.reduce((s, p) => s + (f(p) || 0), 0); results.dialogs = dialogs; results.failed = failed;
if (n) { results.total = { pupils: n, minutes: +(sum(p => p.seconds) / 60).toFixed(2), secondsEach: +(sum(p => p.seconds) / n).toFixed(1), speechEach: +(sum(p => p.spokenSeconds) / n).toFixed(1), words: sum(p => p.words), charactersEach: +(sum(p => p.characters) / n).toFixed(0), wrongWords: sum(p => p.differences.length) }; for (const wpm of [30, 40, 52, 65]) results.total[`typed${wpm}`] = +(sum(p => p.characters) / 5 / wpm).toFixed(2); say(JSON.stringify(results.total)); }
writeFileSync(path.join(out, 'timed.json'), JSON.stringify(results, null, 1)); await cdp.close(); process.exit(failed || n < pupils.length ? 1 : 0);
