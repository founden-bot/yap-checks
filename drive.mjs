// node drive.mjs <plain|apple>: a Screen Sharing window in front, a sentence typed by the helper on sale and by the next one, and what arrived.
import { spawn, spawnSync } from 'node:child_process'; import fs from 'node:fs'; import { serve, relay, seen } from './server.mjs';
const [, , kind] = process.argv, SS = 'com.apple.ScreenSharing', sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (x) => { console.log(JSON.stringify(x)); }, probe = (...a) => { const r = spawnSync('./probe', a, { timeout: 15000 }); const t = String(r.stdout).trim(); try { return JSON.parse(t); } catch { return t; } };
const shot = (n) => spawnSync('screencapture', ['-x', `out/${kind}-${n}.png`]);
// Never spawnSync here: the screen being shared answers from this same process.
const run = (bin, input, env = {}) => new Promise((done) => { const began = Date.now(), child = spawn('./' + bin, [], { env: { ...process.env, ...env } }); let out = '', err = ''; child.stdout.on('data', (b) => { out += b; }); child.stderr.on('data', (b) => { err += b; });
  const limit = setTimeout(() => child.kill('SIGKILL'), 60000); child.on('exit', (code, signal) => { clearTimeout(limit); let a; try { a = JSON.parse(out); } catch { a = { raw: out.slice(0, 300), err: err.slice(0, 300), signal }; } done({ ...a, tookMs: Date.now() - began }); }); child.stdin.end(JSON.stringify(input)); });
if (kind === 'list') { // Screen Sharing's own window, with no other Mac in it: a dictation there is not typed, and says so.
  spawnSync('open', ['-b', SS]); await sleep(5000); shot('window'); const f = probe('front'); say({ kind, front: f }); fs.writeFileSync('out/list-tree.txt', String(spawnSync('./probe', ['tree', SS]).stdout));
  for (const bin of ['input-sale', 'input-next']) say({ kind, name: 'own window', bin, answer: await run(bin, { text: 'Hallo Mac D', target: f.pid, askedMs: 1000 }) }); shot('after'); process.exit(0); }
const plain = kind === 'plain'; if (plain) serve(5999); else relay(5901, 5900);
let tap, lines = []; const open = (url) => spawnSync('open', [url]);
open(plain ? 'vnc://tester:testtest@127.0.0.1:5999' : `vnc://${process.env.WHO}:${process.env.WORD}@127.0.0.1:5901`);
for (let i = 0; i < 10; i++) { await sleep(2500); const f = probe('front'); say({ i, f }); if (i % 3 === 0) { shot('open' + i); fs.writeFileSync(`out/${kind}-tree${i}.txt`, String(spawnSync('./probe', ['tree', SS]).stdout)); } for (const b of (process.env.BUTTONS ?? 'Connect|Continue|OK|Share Display|Not Now').split('|')) { const p = probe('press', SS, b); if (String(p).startsWith('pressed')) say({ pressed: b, p }); } }
if (!plain) { tap = spawn('./tap'); let rest = ''; tap.stdout.on('data', (b) => { rest += b; const parts = rest.split('\n'); rest = parts.pop(); for (const l of parts) lines.push(JSON.parse(l)); }); await sleep(1500); say({ tap: lines[0] }); }
probe('activate', SS); const front = probe('front'); say({ ready: front }); shot('ready');
const reset = () => { seen.length = 0; lines = []; };
const LONG = 'The meeting starts at nine on Monday, and we still need two witnesses. '.repeat(30).trim();
const MIXED = 'The Quick Brown Fox: Jumps Over? "No!" Één Größe, ñandú @ €5 (Yes) \u201Cniet\u201D. '.repeat(8).trim();
const CASES = { sentence: 'Hallo Mac D, this is a sentence: 1, 2, 3. Yes?', signs: 'Één café in Curaçao, \u201Cniet\u201D \u2019s avonds; Größe 5 € (ok)!', lines: 'One\nTwo', mixed: MIXED, long: LONG };
const HELD = new Set([0xffe1, 0xffe2, 0xffe7, 0xffe8, 0xffe9, 0xffea]); // Shift, Meta and Alt cross as keys of their own
const character = (sym) => (sym === 0xff0d ? '\n' : sym < 0x100 ? String.fromCharCode(sym) : sym >= 0x1000000 ? String.fromCodePoint(sym - 0x1000000) : `<${sym.toString(16)}>`);
async function one(name, text, bin, env, label = bin) {
  probe('activate', SS); await sleep(300); reset(); const pid = probe('front').pid, answer = await run(bin, { text, target: pid, askedMs: 1000 }, env); await sleep(1200);
  const downs = plain ? seen.filter((k) => k.down && !HELD.has(k.sym)) : lines.filter((l) => l.type === 'down'), got = downs.map((k) => (plain ? character(k.sym) : k.text)).join(''), a = [...text], b = [...got];
  const wrong = a.length === b.length ? a.map((c, i) => [i, c, b[i]]).filter(([, x, y]) => x !== y) : null;
  say({ kind, name, bin: label, status: answer.status, stage: answer.diagnostic?.stage, field: answer.diagnostic?.fieldKind, tookMs: answer.tookMs, arrivedOverMs: downs.length > 1 && plain ? downs.at(-1).at - downs[0].at : undefined, right: got === text, of: a.length, got: b.length, wrong: wrong?.length, which: wrong?.slice(0, 12).map((w) => w.join('')), text: text.length < 80 || !wrong ? got.slice(0, 200) : undefined, answer: answer.status ? undefined : answer });
  fs.appendFileSync(`out/${kind}-keys.jsonl`, JSON.stringify({ name, bin: label, keys: plain ? seen : lines }) + '\n');
}
const only = (process.env.CASES ?? 'sentence signs lines mixed long').split(' '), LAB = (process.env.LABS ?? '').split(' ').filter(Boolean);
for (const lab of LAB) await one('mixed', MIXED, 'input-lab', { LAB: lab }, lab);
for (const name of only) for (const bin of (process.env.BINS ?? 'input-sale input-next').split(' ').filter(Boolean)) await one(name, CASES[name], bin, {});
// The person goes to another app while a long text is still arriving: nothing more may be pressed.
if (!LAB.length) { probe('activate', SS); await sleep(300); reset(); const pid = probe('front').pid, going = run('input-next', { text: LONG, target: pid, askedMs: 1000 });
  await sleep(2500); probe('activate', 'com.apple.finder'); const at = Date.now(), answer = await going, stopped = Date.now() - at; await sleep(800); say({ kind, name: 'left', status: answer.status, typed: answer.diagnostic?.typed, stoppedAfterMs: stopped, arrived: (plain ? seen.filter((k) => k.down && !HELD.has(k.sym)) : lines.filter((l) => l.type === 'down')).length, heldAtTheEnd: plain ? [...HELD].filter((m) => seen.filter((k) => k.sym === m).at(-1)?.down).length : undefined, of: LONG.length, front: probe('front').front }); }
shot('end'); say({ end: probe('front') }); process.exit(0);
