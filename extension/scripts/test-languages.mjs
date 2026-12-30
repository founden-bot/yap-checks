// Every screen of the Chrome build in every language it speaks, in a real Chrome started in that language: the words are
// that language's, nothing is empty, nothing is wider than its window (the popup, and the pages down to 320 px).
// Pictures go to test/out/lang-*.png, the results to test/out/languages.json.
//
//   node scripts/test-languages.mjs [de fr ...]          (four languages at a time)
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { launchChrome, evaluate, sleep, waitFor } from './cdp.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = path.join(root, 'test/out');
await mkdir(out, { recursive: true });
const all = await readdir(path.join(root, 'dist/chrome/_locales'));
// Turkish has no file of its own: it has to come out in English, whole.
const wanted = process.argv.length > 2 ? process.argv.slice(2) : [...all, 'tr'];
const results = [];
const record = (locale, name, pass, note = '') => { results.push({ locale, name, pass, note }); if (!pass) console.log('FAIL', locale, name, note); };

async function check(locale) {
  const tag = locale.replace('_', '-'), file = all.includes(locale) ? locale : 'en';
  const words = JSON.parse(await readFile(path.join(root, `dist/chrome/_locales/${file}/messages.json`), 'utf8'));
  // On Linux Chrome takes its language from the environment, on the Mac from --lang.
  Object.assign(process.env, { LANGUAGE: tag, LANG: `${locale}.UTF-8` });
  const chrome = launchChrome({ userDataDir: `/tmp/ext-test/lang-${locale}-${Date.now()}`, args: [`--lang=${tag}`, '--window-size=1280,800'] });
  // An answer that never comes is a failure to report, not a wait.
  const cdp = { ...chrome, send: (method, ...rest) => Promise.race([chrome.send(method, ...rest), new Promise((_, no) => setTimeout(() => no(new Error(`${method}: no answer in 20 s`)), 20000).unref())]) };
  try {
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: path.join(root, 'dist/chrome') });
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    const problems = [];
    cdp.on((m) => { if (m.sessionId === sessionId && m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description?.slice(0, 200)); });
    await cdp.send('Runtime.enable', {}, sessionId);
    const run = (expression) => evaluate(cdp, sessionId, expression);
    const size = (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, sessionId);
    const shot = async (name) => { await cdp.send('Page.bringToFront', {}, sessionId); /* the welcome tab the installation opens hides this one, and a hidden tab gives no picture */ const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, sessionId); await writeFile(path.join(out, `lang-${locale}-${name}.png`), Buffer.from(data, 'base64')); };
    const open = async (page) => { await cdp.send('Page.navigate', { url: `chrome-extension://${id}/${page}` }, sessionId); await waitFor(() => run(`document.documentElement.lang === ${JSON.stringify(words.lang.message)} && document.readyState === 'complete'`), { timeout: 8000, label: `${locale} ${page}` }).catch(() => {}); await sleep(350); };
    // A text that is empty, a key shown instead of its words, a place left unfilled, or something that sticks out.
    const look = () => run(`(() => {
      const shown = [...document.querySelectorAll('body *')].filter((e) => e.getClientRects().length && e.id !== 'language');
      const empty = shown.filter((e) => e.dataset.t && !e.textContent.trim()).map((e) => e.dataset.t);
      const keys = shown.filter((e) => e.dataset.t && e.textContent === e.dataset.t && !${JSON.stringify(Object.values(words).map((w) => w.message))}.includes(e.textContent)).map((e) => e.dataset.t);
      const unfilled = shown.filter((e) => !e.children.length && /\\$\\d|\\u0001/.test(e.textContent)).map((e) => e.textContent);
      const wide = shown.filter((e) => !e.closest('.tabs') && (e.getBoundingClientRect().right > innerWidth + 1 || (e.matches('button, .btn') && e.scrollWidth > e.clientWidth + 1))).map((e) => (e.id || e.tagName) + ': ' + e.textContent.trim().slice(0, 40));
      const tall = shown.filter((e) => e.matches('.btn') && e.scrollHeight > e.clientHeight + 2).map((e) => 'two lines: ' + e.textContent.trim().slice(0, 50));
      return { lang: document.documentElement.lang, title: document.title, scroll: document.documentElement.scrollWidth > innerWidth, empty, keys, unfilled, wide, tall };
    })()`);
    const judge = (name, seen, title) => record(locale, name, seen.lang === words.lang.message && !seen.scroll && ![...seen.empty, ...seen.keys, ...seen.unfilled, ...seen.wide, ...seen.tall].length && (!title || seen.title.startsWith(title)), JSON.stringify(seen));

    await size(340, 560);
    await open('popup.html'); await shot('popup'); judge('popup', await look());
    // The other things the popup says, each in the same box.
    await run(`chrome.storage.local.set({ enabled: false, typed: 40, copied: 5, modelCached: { en: true, auto: true } })`);
    await open('popup.html'); await shot('popup-off'); judge('popup, switched off, with the rating and Pro lines', await look());
    await run(`chrome.storage.local.set({ enabled: true })`);
    for (const width of [320, 1280]) {
      await size(width, width === 320 ? 1100 : 860);
      await open('welcome.html'); if (width === 1280) await shot('welcome'); judge(`welcome ${width}`, await look(), words.welcomeTitle.message);
      await run(`chrome.storage.local.set({ words: ['Krstić', 'KnowBrainer', 'Yap', 'Ndiaye'].map((word) => ({ word, heard: ['x'] })), texts: [], keepHistory: true, history: Array.from({ length: 11 }, (_, i) => ({ at: Date.now() - i * 3600000, text: 'Yap ' + i })) })`);
      for (const tab of ['words', 'texts', 'history', 'pro']) {
        await open(`mine.html?${width}#${tab}`); await shot(`mine-${tab}-${width}`); judge(`mine ${tab} ${width}`, await look(), words.mineTitle.message);
      }
    }
    record(locale, 'no script error', !problems.length, problems.join(' | '));
  } catch (error) { record(locale, 'ran', false, String(error?.message || error)); } finally { await cdp.close(); }
  const mine = results.filter((r) => r.locale === locale);
  console.log(locale, `${mine.filter((r) => r.pass).length}/${mine.length}`);
}
// Four browsers at once: every language of its own Chrome, with a folder of its own.
const queue = [...wanted];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await check(queue.shift()); }));
await writeFile(path.join(out, 'languages.json'), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.pass).length;
console.log(failed ? `${failed} FAILED` : `all ${results.length} passed`);
process.exit(failed ? 1 : 0);
