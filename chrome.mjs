import { chromium } from 'playwright'; import path from 'node:path'; import fs from 'node:fs'; import http from 'node:http'; import { cases } from './cases.mjs';
const dir = path.resolve('chrome'), results = []; fs.mkdirSync('out', { recursive: true });
const record = (name, ok, more = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${more}`); };
const server = http.createServer((q, r) => { if (q.url === '/talk.wav') { r.setHeader('Content-Type', 'audio/wav'); return r.end(fs.readFileSync('talk.wav')); } r.setHeader('Content-Type', 'text/html'); r.end('<title>Yap talk</title><audio id=a src=/talk.wav controls></audio>'); }).listen(8123);
const c = await chromium.launchPersistentContext('', { channel: 'chromium', headless: false, viewport: { width: 420, height: 760 }, args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`, '--auto-select-tab-capture-source-by-title=Yap talk', '--autoplay-policy=no-user-gesture-required'] });
const sw = c.serviceWorkers()[0] ?? await c.waitForEvent('serviceworker'), id = sw.url().split('/')[2], page = await c.newPage();
page.on('pageerror', (e) => console.log('  page error', e.message)); await page.goto(`chrome-extension://${id}/panel.html`);
const p = { eval: (js) => page.evaluate(js), file: (f) => page.setInputFiles('#file', path.resolve(f)), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), shot: (n) => page.screenshot({ path: `out/chrome-${n}.png` }) };
await cases(p, record);
// The sound of a tab, with an engine that breaks once while the tab goes on playing.
const talk = await c.newPage(); await talk.goto('http://localhost:8123/'); await page.bringToFront();
await page.evaluate(() => { localStorage.clear(); localStorage.breakAt = '[2]'; document.getElementById('again').click(); }); await page.click('#tab'); await p.sleep(3000);
await talk.evaluate(() => { const a = document.getElementById('a'); a.onended = () => { window.over = true; }; return a.play(); }); await talk.waitForFunction(() => window.over, null, { timeout: 120000 }); await p.sleep(2000);
await page.click('#stop'); let s; for (let i = 0; i < 300; i++) { s = await page.evaluate(() => ({ text: document.getElementById('text').value, status: document.getElementById('status').textContent, broke: localStorage.broke })); if (/^(Done|It stopped|No speech|The speech model)/.test(s.status)) break; await p.sleep(500); }
record('a tab, the engine breaks once', s.broke === '1' && ['apple', 'bridge', 'candle', 'dolphin', 'engine', 'forest', 'lantern', 'suitcase'].every((k) => s.text.toLowerCase().includes(k)) && /^Done/.test(s.status), JSON.stringify(s)); await p.shot('5-tab');
await c.close(); server.close(); process.exit(results.every(Boolean) ? 0 : 1);
