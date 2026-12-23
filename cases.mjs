// The same four cases in every browser. `p` = { eval(js), file(path), sleep(ms), reload(), shot(name) }
const KEYS = ['apple', 'bridge', 'candle', 'dolphin', 'engine', 'forest', 'lantern', 'suitcase'];
export async function cases(p, record) {
  const state = () => p.eval(`JSON.stringify({ text: document.getElementById('text').value, status: document.getElementById('status').textContent, busy: !document.getElementById('stop').hidden, goOn: document.getElementById('go-on').hidden ? '' : document.getElementById('go-on').textContent, limit: !document.getElementById('limit').hidden, broke: localStorage.broke || 0, sent: localStorage.sent || 0 })`).then(JSON.parse);
  const until = async (ok, seconds) => { let s; for (let i = 0; i < seconds * 2; i++) { s = await state(); if (ok(s)) return s; await p.sleep(500); } console.log('  waited too long', JSON.stringify(s)); return s; };
  const fresh = async (set = {}) => { await p.eval(`(localStorage.clear(), Object.assign(localStorage, ${JSON.stringify(set)}), document.getElementById('again').click(), 1)`); await p.sleep(300); };
  const whole = (s) => { const t = s.text.toLowerCase(), at = KEYS.map((k) => t.indexOf(k)); return at.every((x, i) => x >= 0 && (!i || x > at[i - 1])) && KEYS.every((k) => t.split(k).length === 2); };
  const show = (s) => JSON.stringify({ ...s, text: s.text.length > 700 ? s.text.slice(0, 700) + '...' : s.text });
  const ended = (s) => !s.busy && s.status && !/^(Reading|Getting|Downloading|Transcribing)/.test(s.status);

  await fresh(); let began = Date.now(); await p.file('talk.wav');
  let seen = new Set(), s; for (let i = 0; i < 1200; i++) { s = await state(); seen.add(s.status.replace(/\d+/g, 'N')); if (ended(s)) break; await p.sleep(400); }
  record('a file from start to end', whole(s) && /^Done/.test(s.status) && !s.goOn && !s.limit, `${Math.round((Date.now() - began) / 1000)} s ${show(s)}`); console.log('  said on the way:', [...seen].join(' | ')); await p.shot('1-done');

  await fresh({ breakAt: '[3,6]' }); await p.file('talk.wav'); s = await until(ended, 400);
  record('the engine breaks twice, the text is whole', Number(s.broke) === 2 && whole(s) && /^Done/.test(s.status) && !s.goOn, show(s));

  await fresh({ breakFrom: '4' }); await p.file('talk.wav'); s = await until(ended, 400); await p.shot('2-stopped');
  const kept = s; record('it breaks in every way: the text so far stays, with a way on', /part way/.test(s.status) && /^Continue from \d+:\d\d$/.test(s.goOn) && s.text.length > 40 && Number(s.broke) === 4, show(s));
  await p.eval(`(localStorage.clear(), document.getElementById('go-on').click(), 1)`); await p.sleep(500); s = await until(ended, 400);
  record('Continue finishes the same text', whole(s) && s.text.startsWith(kept.text.trim().slice(0, 40)) && /^Done/.test(s.status) && !s.goOn, show(s));

  await fresh(); await p.file('talk.wav'); await until((x) => Number(x.sent) >= 3 && x.text.length > 20, 200); await p.shot('3-working'); await p.eval(`(document.getElementById('stop').click(), 1)`); await p.sleep(400); s = await state();
  const stopped = !s.busy && /^Continue from/.test(s.goOn); await p.eval(`(document.getElementById('go-on').click(), 1)`); await p.sleep(500); s = await until(ended, 400);
  record('Stop, then Continue', stopped && whole(s) && /^Done/.test(s.status), show(s));

  await fresh(); await p.file('long.ogg'); s = await until(ended, 600); await p.shot('4-limit');
  const title = await p.eval(`document.querySelector('#limit strong').textContent`);
  record('62 minutes: the first 60 are free, then Yap Pro', s.limit && !s.goOn && whole(s) && /60/.test(title), title + ' ' + show(s));
}
