// Check the helper in the signed app, without modifying its bundle.
// node drive.mjs "<browser app>|Electron" [page ...]
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, spawnSync, execFileSync } from 'node:child_process';
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || process.platform !== 'darwin') throw Error('Hosted Mac test only');
const APP = process.argv[2], BIN = '/Applications/Yap.app/Contents/Resources/app/native/bin/', ELECTRON = APP === 'Electron';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wrap = (body, script) => `<!doctype html><meta charset="utf-8"><title>t</title><body>${body}<script>
const post=(p,b)=>fetch(p,{method:'POST',body:JSON.stringify(b)});let read=()=>'';
${script}
setInterval(()=>post('/state',{focus:document.hasFocus(),active:document.activeElement?.tagName,text:read()}),200)</script>`;
const big = '<div>' + Array.from({ length: 6000 }, (_, i) => `<p><a href="#${i}">Row ${i}</a> <span>text ${i}</span> <button>b</button></p>`).join('') + '</div>';
const focusLoop = (e) => `const e=${e};const f=()=>e.focus();f();setTimeout(f,300);setTimeout(f,900);`;
const PAGES = {
  textarea: wrap('<textarea id=e></textarea>', focusLoop('document.getElementById("e")') + 'read=()=>e.value'),
  input: wrap('<input id=e type=text>', focusLoop('document.getElementById("e")') + 'read=()=>e.value'),
  editor: wrap('<div id=e contenteditable style="min-height:80px;border:1px solid"></div>', focusLoop('document.getElementById("e")') + 'read=()=>e.innerText'),
  'editor-with-text': wrap('<div id=e contenteditable role=textbox aria-multiline=true><p>Hello there</p><p><br></p></div>', focusLoop('document.getElementById("e")') + 'getSelection().selectAllChildren(e);getSelection().collapseToEnd();read=()=>e.innerText'),
  'shadow-input': wrap('<x-a id=h></x-a>', 'const s=document.getElementById("h").attachShadow({mode:"open"});s.innerHTML="<div><textarea></textarea></div>";' + focusLoop('s.querySelector("textarea")') + 'read=()=>e.value'),
  'design-mode-frame': wrap('<iframe id=i style="width:600px;height:200px"></iframe>', 'const i=document.getElementById("i");const d=i.contentDocument;d.open();d.write("<body><p>x</p></body>");d.close();d.designMode="on";const f=()=>{i.contentWindow.focus();d.body.focus()};f();setTimeout(f,300);setTimeout(f,900);read=()=>d.body.innerText'),
  'hidden-frame-editor': wrap('<canvas width=600 height=300 style="border:1px solid"></canvas><iframe id=i style="position:absolute;left:-10000px;top:0;width:1px;height:1px"></iframe>', 'const i=document.getElementById("i");const d=i.contentDocument;d.open();d.write("<body><div id=e contenteditable=true role=textbox aria-label=\\"Document content\\" aria-multiline=true></div></body>");d.close();const e=d.getElementById("e");const f=()=>{i.contentWindow.focus();e.focus()};f();setTimeout(f,300);setTimeout(f,900);read=()=>e.innerText'),
  'hidden-textarea': wrap('<canvas width=600 height=300 style="border:1px solid"></canvas><textarea id=e style="position:absolute;opacity:0;width:1px;height:1px;left:20px;top:20px"></textarea>', focusLoop('document.getElementById("e")') + 'read=()=>e.value'),
  'edit-context-div': wrap('<div id=e tabindex=0 style="width:600px;height:200px;border:1px solid"></div>', 'const c=new EditContext();const e=document.getElementById("e");e.editContext=c;const f=()=>e.focus();f();setTimeout(f,300);setTimeout(f,900);read=()=>c.text'),
  'edit-context-canvas': wrap('<canvas id=e tabindex=0 width=600 height=300 style="border:1px solid"></canvas>', 'const c=new EditContext();const e=document.getElementById("e");e.editContext=c;const f=()=>e.focus();f();setTimeout(f,300);setTimeout(f,900);read=()=>c.text'),
  'canvas-keys': wrap('<canvas id=e tabindex=0 width=600 height=300 style="border:1px solid"></canvas>', 'let t="";const e=document.getElementById("e");e.addEventListener("keypress",k=>t+=k.key);const f=()=>e.focus();f();setTimeout(f,300);setTimeout(f,900);read=()=>t'),
  'other-site-frame': wrap('<iframe id=i src="http://127.0.0.1:PORT/inner" style="width:600px;height:200px"></iframe>', 'const i=document.getElementById("i");let t="";addEventListener("message",m=>t=m.data);const f=()=>i.focus();setTimeout(f,600);read=()=>t'),
  'big-page': wrap('<textarea id=e></textarea>' + big, focusLoop('document.getElementById("e")') + 'read=()=>e.value'),
  'no-cursor': wrap('<p>Nothing to type in.</p>', 'let t="";addEventListener("keypress",k=>t+=k.key);read=()=>t'),
};
const inner = '<!doctype html><textarea id=e></textarea><script>const e=document.getElementById("e");const f=()=>e.focus();addEventListener("focus",f);setTimeout(f,700);setTimeout(f,1200);setInterval(()=>parent.postMessage(e.value,"*"),150)</script>';
let state = {}, port;
const server = http.createServer((q, a) => {
  if (q.method === 'POST') { let b = ''; q.on('data', (c) => b += c); q.on('end', () => { try { state = { ...JSON.parse(b), at: Date.now() }; } catch {} a.end(); }); return; }
  const name = q.url.slice(1); a.setHeader('content-type', 'text/html'); a.end(name === 'inner' ? inner : (PAGES[name] ?? '').replaceAll('PORT', port));
});
await new Promise((r) => server.listen(0, r)); port = server.address().port;
const run = (bin, args, input) => { const r = spawnSync(BIN + bin, args, { input: input ? JSON.stringify(input) : undefined, timeout: 12000 }); try { return JSON.parse(String(r.stdout)); } catch { return { raw: String(r.stdout).slice(0, 200), err: String(r.stderr).slice(0, 200) }; } };
const bundle = ELECTRON ? fs.realpathSync('node_modules/electron/dist/Electron.app') : `/Applications/${APP}.app`;
const plist = (key) => execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print ' + key, bundle + '/Contents/Info.plist']).toString().trim();
const binary = bundle + '/Contents/MacOS/' + plist('CFBundleExecutable');
const trusted = run('input', ['permissions']).trusted;
console.log(JSON.stringify({ browser: APP, version: plist('CFBundleShortVersionString'), trusted }));
if (!trusted) throw Error('The signed helper lacks Accessibility permission');
let failures = 0;
const PROCESSING = 350, pages = process.argv.slice(3).length ? process.argv.slice(3) : ['textarea', 'editor', 'hidden-frame-editor', 'big-page', 'no-cursor'];
for (const page of pages) for (const talk of (process.env.TALKS ?? '1000 1700 2400').split(' ').map(Number)) {
  const bin = 'input', profile = fs.mkdtempSync(path.join(os.tmpdir(), 'b-')); state = {};
  const url = `http://localhost:${port}/${page}`;
  const child = spawn(binary, ELECTRON ? ['electron-main.cjs', url, profile] : [`--user-data-dir=${profile}`, '--mute-audio', '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', url], { stdio: 'ignore', detached: true });
  const began = Date.now(); while (Date.now() - began < 20000 && !(state.focus && Date.now() - began > 3000)) { if (Date.now() - began > 5000 && !state.focus) spawnSync('open', ['-a', bundle]); await sleep(200); }
  await sleep(500);
  const before = { ...state };
  // main.js, word for word in what it hands to the helper.
  let asked = { pid: 0, at: 0, requestedAt: 0 };
  const args = (now) => asked.requestedAt ? ['capture', String(asked.pid), String(now - asked.requestedAt)] : ['capture'];
  const pressed = Date.now(); const wake = run(bin, args(pressed));
  if (wake.pid > 0 && wake.request !== 'running') asked = { pid: wake.pid, at: pressed, requestedAt: wake.request === 'made' ? pressed : 0 };
  await sleep(Math.max(0, talk - (Date.now() - pressed)));
  const stopped = Date.now(); const stop = run(bin, args(stopped));
  if (stop.pid > 0 && stop.pid !== asked.pid) asked = { pid: stop.pid, at: stopped, requestedAt: 0 };
  if (stop.pid > 0 && stop.request === 'made') asked.requestedAt = stopped;
  await sleep(Math.max(0, PROCESSING - (Date.now() - stopped)));
  const typed = Date.now();
  const result = run(bin, [], { text: 'Meet me at ten.', target: child.pid, askedMs: asked.pid === child.pid ? typed - asked.at : 0, ...(asked.pid === child.pid && asked.requestedAt ? { requestedMs: typed - asked.requestedAt } : {}) });
  const answered = Date.now() - pressed;
  // When does the browser describe its page after all? Only looking, never asking again.
  let ready = null; if (page !== 'no-cursor') for (const until = Date.now() + 6000; Date.now() < until && ready === null;) { const look = run(bin, ['capture', String(child.pid), '1']); if (look.diagnostic?.fieldKind) ready = Date.now() - pressed; else await sleep(60); }
  // A heavy page can be busy describing itself when the words arrive: give it eight seconds to show them.
  const sentAt = Date.now(); while (Date.now() - sentAt < (result.status === 'sent' ? 8000 : 400) && !(state.text ?? '').includes('Meet me at ten.')) await sleep(100);
  const shownMs = Date.now() - pressed;
  const text = (state.text ?? '').replace(/\s+/g, ' ').trim(), d = result.diagnostic ?? {};
  const landed = text === 'Meet me at ten.';
  if (!before.focus || !landed || result.status !== 'sent') failures++;
  console.log(JSON.stringify({ page, talk, landed, status: result.status, focus: before.focus, active: before.active, asks: [wake.request, stop.request], answeredMs: answered, readyMs: ready, shownMs, kind: d.fieldKind, app: d.appKind, ax: d.axError, focusMs: Math.round(d.focusMs ?? 0), text: text.slice(0, 40) }));
  try { process.kill(-child.pid, 'SIGKILL'); } catch {} spawnSync('pkill', ['-9', '-f', profile]); await sleep(300); fs.rmSync(profile, { recursive: true, force: true });
}
server.close(); process.exitCode = failures ? 1 : 0;
