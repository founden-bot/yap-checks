const path = require('node:path');

const THINGS = ['garden', 'river', 'kitchen', 'station', 'library', 'mountain', 'window'];
const WORDS = ['quiet', 'open', 'bright', 'empty', 'warm'], ROUND = THINGS.length * WORDS.length;
const HEARD = { wind: 'window', windows: 'window', winter: 'window' };
const sentence = (n) => `the ${THINGS[n % THINGS.length]} is ${WORDS[n % WORDS.length]}`;

function points(text) {
  const found = [];
  for (const [, thing, word] of String(text).toLowerCase().matchAll(/\bthe\s+([a-z]+)\s+is\s+([a-z]+)/g)) {
    const t = THINGS.indexOf(HEARD[thing] || thing), w = WORDS.indexOf(word);
    if (t < 0 || w < 0) continue;
    let place = 0; while (place % THINGS.length !== t || place % WORDS.length !== w) place++;
    const after = found.length ? found.at(-1) + 1 : 1;
    found.push(place + ROUND * Math.max(0, Math.round((after - place) / ROUND)));
  }
  return found;
}

function judge(text, recordedSeconds, pointSeconds) {
  const said = points(text), expected = Math.floor(recordedSeconds / pointSeconds), seen = new Set(said), problems = [];
  const missing = []; for (let n = 1; n <= expected - 1; n++) if (!seen.has(n)) missing.push(n);
  const repeated = said.filter((n, i) => said.indexOf(n) !== i);
  let backwards = 0; for (let i = 1; i < said.length; i++) if (said[i] < said[i - 1]) backwards++;
  const gap = missing.find((n) => missing.includes(n + 1));
  if (missing.length > Math.ceil(expected / 30)) problems.push(`${missing.length} of ${expected} points are missing: ${missing.join(' ')}`);
  if (gap) problems.push(`points ${gap} and ${gap + 1} are both missing`);
  if (repeated.length) problems.push(`said twice: ${repeated.join(' ')}`);
  if (backwards) problems.push(`${backwards} points are out of order`);
  if (!said.length) problems.push('no point was written');
  return { expected, written: said.length, first: said[0] ?? null, last: said.at(-1) ?? null, missing, repeated, backwards, problems };
}

function newest(userData) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(userData, 'dictation-history', 'history.sqlite'), { readOnly: true });
  try {
    const row = db.prepare('SELECT * FROM dictations ORDER BY created_at DESC, id DESC LIMIT 1').get();
    if (!row) return null;
    const parts = db.prepare('SELECT seq, status, duration_ms, length(text) AS characters FROM recording_segments WHERE dictation_id=? ORDER BY seq').all(row.id);
    return { id: row.id, status: row.status, recordingMs: row.recording_ms, processingMs: row.processing_ms, text: row.text, parts,
      entries: db.prepare('SELECT COUNT(*) AS n FROM dictations').get().n };
  } finally { db.close(); }
}

function selfTest() {
  const assert = require('node:assert/strict');
  assert.deepEqual(points('Point 1. The river is open. Point 2. The kitchen is bright. 3 The station is empty..4. The library is warm.5 The mountain is quiet. 6. The wind is open.'), [1, 2, 3, 4, 5, 6]);
  const text = (list) => list.map((n) => `${n}. ${sentence(n)}.`).join(' '), all = Array.from({ length: 110 }, (_, i) => i + 1);
  assert.deepEqual(points(text(all)), all, 'every point of three rounds');
  assert.deepEqual(judge(text(all.slice(0, 100)), 300, 3).problems, []);
  assert.deepEqual(judge(text(all.slice(0, 100).filter((n) => n !== 40)), 300, 3).problems, [], 'one misheard sentence');
  assert.ok(judge(text(all.slice(0, 100).filter((n) => n !== 40 && n !== 41)), 300, 3).problems.length, 'a gap is found');
  assert.ok(judge(text([...all.slice(0, 60), ...all.slice(55, 100)]), 300, 3).problems.length, 'a doubled stretch is found');
  assert.ok(judge(text([...all.slice(0, 60), 60, ...all.slice(60, 100)]), 300, 3).problems.length, 'one doubled sentence is found');
  assert.ok(judge(text(all.slice(0, 80)), 300, 3).problems.length, 'a lost end is found');
  assert.ok(judge('', 300, 3).problems.length, 'an empty text is found');
  console.log('PASS: the points of a numbered text are read by their sentences, and a gap, a repeat and a lost end are found.');
}

if (require.main === module) {
  const [command, userData, seconds, pointSeconds] = process.argv.slice(2);
  if (command === '--test') selfTest();
  else if (command === 'row') console.log(JSON.stringify(newest(userData)));
  else if (command === 'check') {
    const row = newest(userData), verdict = judge(row?.text || '', Number(seconds), Number(pointSeconds));
    console.log(JSON.stringify({ status: row?.status, recordingMs: row?.recordingMs, processingMs: row?.processingMs, parts: row?.parts.length, ...verdict, end: String(row?.text || '').slice(-80) }));
    if (verdict.problems.length) { console.log(`TEXT: ${row?.text}`); process.exit(1); }
  } else throw new Error('row | check | --test');
}
module.exports = { points, judge, newest };
