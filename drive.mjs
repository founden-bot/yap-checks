// Yap's typing helper (from the public download) against real browsers: does a sentence land where the cursor is, for
// each kind of editor people type in? One line of JSON per case. node drive.mjs "<browser app>" [short|long ...]
import http from 'node:http'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn, spawnSync, execFileSync } from 'node:child_process';
const APP = process.argv[2], HELPER = '/Applications/Yap.app/Contents/Resources/app/native/bin/input';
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
const helper = (action, input) => { const r = spawnSync(HELPER, [action], { input: input ? JSON.stringify(input) : undefined, timeout: 12000 }); try { return JSON.parse(String(r.stdout)); } catch { return { raw: String(r.stdout).slice(0, 200), err: String(r.stderr).slice(0, 200) }; } };
console.log(JSON.stringify({ browser: APP, version: execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', `/Applications/${APP}.app/Contents/Info.plist`]).toString().trim(), permissions: helper('permissions') }));
const binary = `/Applications/${APP}.app/Contents/MacOS/` + execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleExecutable', `/Applications/${APP}.app/Contents/Info.plist`]).toString().trim();
const TALK = { short: 1200, long: 6000 }, talks = process.argv.slice(3).length ? process.argv.slice(3) : ['short', 'long'];
for (const page of Object.keys(PAGES)) for (const talk of talks) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'b-')); state = {};
  const child = spawn(binary, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--use-mock-keychain', `http://localhost:${port}/${page}`], { stdio: 'ignore', detached: true });
  const began = Date.now(); while (Date.now() - began < 20000 && !(state.focus && Date.now() - began > 3500)) { if (Date.now() - began > 5000 && !state.focus) spawnSync('open', ['-a', `/Applications/${APP}.app`]); await sleep(250); }
  await sleep(700);
  const before = { ...state }, woke = Date.now(), capture = helper('capture');
  await sleep(TALK[talk]);
  const result = helper('insert', { text: 'Meet me at ten.', target: child.pid, askedMs: Date.now() - woke });
  await sleep(900);
  const text = (state.text ?? '').replace(/\s+/g, ' ').trim();
  console.log(JSON.stringify({ page, talk, landed: text.includes('Meet me at ten.'), status: result.status, focus: before.focus, active: before.active, capture, result, text: text.slice(0, 60) }));
  if (process.env.SHOTS && !text.includes('Meet me')) spawnSync('screencapture', ['-x', `out/${page}-${talk}.png`]);
  try { process.kill(-child.pid, 'SIGKILL'); } catch {} spawnSync('pkill', ['-9', '-f', profile]); await sleep(500); fs.rmSync(profile, { recursive: true, force: true });
}
server.close(); process.exit(0);
