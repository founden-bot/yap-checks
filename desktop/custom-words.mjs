
export const WORDS_LIMIT = 1000, FORMS_LIMIT = 12, WORD_LENGTH = 64;
const TOKEN = /[\p{L}\p{M}\p{N}]+/gu;
const JOIN = /^(?:[  ]{1,2}|[-.]|[  ]?[-–][  ]?)$/;
const FOLD = { 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'ø': 'o', 'ł': 'l', 'đ': 'd', 'þ': 'th', 'ð': 'd', 'ı': 'i' };
const FOLDABLE = /[ßæœøłđþðı]/g;

export function plainKey(text) {
  return String(text).toLowerCase().replace(FOLDABLE, c => FOLD[c]).normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
}

export function normalizeWords(list) {
  if (!Array.isArray(list)) return [];
  const words = [], seen = new Set();
  for (const item of list) {
    const word = clean(typeof item === 'string' ? item : item?.word), key = word && plainKey(word);
    if (!key || seen.has(word.toLowerCase())) continue;
    seen.add(word.toLowerCase());
    const heard = [], heardSeen = new Set([word.toLowerCase()]);
    for (const form of Array.isArray(item?.heard) ? item.heard : []) {
      const value = clean(form), formKey = value && plainKey(value);
      if (!formKey || heardSeen.has(value.toLowerCase())) continue;
      heardSeen.add(value.toLowerCase()); heard.push(value);
      if (heard.length >= FORMS_LIMIT) break;
    }
    words.push({ word, heard });
    if (words.length >= WORDS_LIMIT) break;
  }
  return words;
}
export function addWord(words, word, heard = '') {
  const list = normalizeWords(words).map(item => ({ word: item.word, heard: [...item.heard] }));
  const name = clean(word), form = clean(heard);
  if (!name || !plainKey(name)) return null;
  const formKey = form && plainKey(form);
  if (formKey) for (const item of list) if (item.word.toLowerCase() !== name.toLowerCase()) item.heard = item.heard.filter(other => plainKey(other) !== formKey);
  const existing = list.find(item => item.word.toLowerCase() === name.toLowerCase());
  if (existing) { if (form) existing.heard.push(form); }
  else list.push({ word: name, heard: form ? [form] : [] });
  const next = normalizeWords(list);
  return next.some(item => item.word.toLowerCase() === name.toLowerCase()) ? next : null;
}
function clean(value) {
  if (typeof value !== 'string') return '';
  const text = value.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length <= WORD_LENGTH ? text : '';
}
const tokenize = text => [...text.matchAll(TOKEN)].map(match => ({ text: match[0], start: match.index, end: match.index + match[0].length }));

function prepare(words) {
  const exact = new Map();
  let longest = 1;
  for (const { word, heard } of words) {
    const entry = {
      word,
      joins: /.\p{Lu}/u.test(word) || /\p{N}/u.test(word),
      hasCapital: /\p{Lu}/u.test(word),
      shortCaps: /^\p{Lu}{1,4}$/u.test(word),
    };
    for (const [form, own] of [[word, true], ...heard.map(form => [form, false])]) {
      const key = plainKey(form);
      const prior = exact.get(key);
      if (!prior) exact.set(key, { entry, own, parts: tokenize(form).length });
      else if (prior.entry === entry && !own) prior.own = false;
      longest = Math.max(longest, key.length);
    }
  }
  return { exact, longest: Math.min(longest, 8) };
}

export function applyWords(text, words, onMatch) {
  if (typeof text !== 'string' || !text || !Array.isArray(words) || !words.length) return text;
  const list = normalizeWords(words);
  if (!list.length) return text;
  const { exact, longest } = prepare(list);
  const tokens = tokenize(text);
  let out = '', cursor = 0, changed = false;
  for (let i = 0; i < tokens.length;) {
    let found = null, key = '';
    for (let length = 1; length <= longest && i + length <= tokens.length; length++) {
      const last = tokens[i + length - 1];
      if (length > 1 && !JOIN.test(text.slice(tokens[i + length - 2].end, last.start))) break;
      key += plainKey(last.text);
      const hit = exact.get(key);
      if (hit && allowed(text.slice(tokens[i].start, last.end), length, hit)) found = { length, ...hit };
    }
    if (!found) { i += 1; continue; }
    const first = tokens[i], last = tokens[i + found.length - 1], span = text.slice(first.start, last.end);
    if (span !== found.entry.word) {
      out += text.slice(cursor, first.start) + found.entry.word;
      cursor = last.end; changed = true;
      onMatch?.({ word: found.entry.word, span, kind: found.own ? 'same' : 'form' });
    }
    i += found.length;
  }
  return changed ? out + text.slice(cursor) : text;
}
function allowed(span, parts, { entry, own, parts: formParts }) {
  if (!own) return true;
  if (parts > formParts && !entry.joins) return false;
  if (span.toLowerCase() === entry.word.toLowerCase()) return /\p{Lu}/u.test(span) && entry.hasCapital && !entry.shortCaps;
  return true;
}

export function soundKey(text) {
  let t = String(text).toLowerCase()
    .replace(/[čćç]/g, 'ch').replace(/[šś]/g, 'sh').replace(/[žźż]/g, 'zh').replace(/ñ/g, 'ni')
    .replace(FOLDABLE, c => FOLD[c]).normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
  if (!t || /[^a-z]/.test(t)) return null;
  t = t.replace(/chr/g, 'kr').replace(/tsch|tch|tsh|cz|ch/g, 'C').replace(/sch|sh|zh|sz/g, 'S').replace(/dzh|dj|dg/g, 'J')
    .replace(/ph/g, 'f').replace(/th/g, 't').replace(/ck/g, 'k').replace(/gh/g, 'g').replace(/qu/g, 'kv')
    .replace(/tz|ts|z/g, 's').replace(/x/g, 'ks').replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/q/g, 'k')
    .replace(/w/g, 'v').replace(/[yj]/g, 'i');
  t = t[0] + t.slice(1).replace(/h/g, '');
  return t.replace(/(.)\1+/g, '$1');
}
const VOWEL = new Set('aeiou');
const NEAR = new Map(Object.entries({ bp: 0.35, dt: 0.35, gk: 0.35, fv: 0.35, sS: 0.4, CS: 0.3, Cs: 0.5, JC: 0.35, JS: 0.5, mn: 0.5, lr: 0.6, Ji: 0.5, ks: 0.6 }));
function swap(a, b) {
  if (a === b) return 0;
  if (VOWEL.has(a) && VOWEL.has(b)) return 0.25;
  return NEAR.get(a + b) ?? NEAR.get(b + a) ?? 1;
}
function gap(c) { return VOWEL.has(c) ? 0.35 : c === 'h' ? 0.3 : c === 'r' || c === 'n' ? 0.6 : 1; }
export function soundDistance(a, b) {
  const n = a.length, m = b.length;
  let previous = new Float64Array(m + 1), current = new Float64Array(m + 1);
  for (let j = 1; j <= m; j++) previous[j] = previous[j - 1] + gap(b[j - 1]);
  for (let i = 1; i <= n; i++) {
    current[0] = previous[0] + gap(a[i - 1]);
    for (let j = 1; j <= m; j++) current[j] = Math.min(previous[j - 1] + swap(a[i - 1], b[j - 1]), previous[j] + gap(a[i - 1]), current[j - 1] + gap(b[j - 1]));
    [previous, current] = [current, previous];
  }
  return previous[m];
}
export const SOUND = { ratio: 0.15, letters: 5, parts: 3, plainSounds: 7, plainRatio: 0.08 };
function inflected(a, b) {
  if (a === b) return false;
  let common = 0; while (common < a.length && common < b.length && a[common] === b[common]) common++;
  const rest = a.slice(common) + b.slice(common);
  return common >= 3 && a.length - common <= 3 && b.length - common <= 3 && /^[aeiousnm]*$/.test(rest);
}
const SOUND_JOIN = /^(?:[  ]|[  ]?-[  ]?)$/;

export function findSoundAlikes(texts, words, declined = []) {
  const list = normalizeWords(words);
  if (!list.length || !Array.isArray(texts)) return [];
  const { exact } = prepare(list);
  const no = new Set((Array.isArray(declined) ? declined : []).map(d => d?.word + '\u0000' + plainKey(d?.heard ?? '')));
  const byFirst = new Map();
  const add = (first, target) => (byFirst.get(first) ?? byFirst.set(first, []).get(first)).push(target);
  for (const { word, heard } of list) {
    if (plainKey(word).length < SOUND.letters) continue;
    for (const key of new Set([word, ...heard].map(soundKey).filter(key => key && key.length >= 3))) {
      const target = { word, key };
      for (const first of new Set([key[0], ...[...NEAR.keys()].filter(pair => pair.includes(key[0]) && NEAR.get(pair) <= 0.4).map(pair => pair.replace(key[0], ''))])) add(first, target);
      if (VOWEL.has(key[0])) for (const vowel of VOWEL) if (vowel !== key[0]) add(vowel, target);
    }
  }
  if (!byFirst.size) return [];
  const found = new Map();
  for (const text of texts) {
    if (typeof text !== 'string' || !text) continue;
    const tokens = tokenize(text), seen = new Set();
    for (let i = 0; i < tokens.length; i++) {
      let joined = '', named = true;
      for (let length = 1; length <= SOUND.parts && i + length <= tokens.length; length++) {
        const last = tokens[i + length - 1];
        if (length > 1 && !SOUND_JOIN.test(text.slice(tokens[i + length - 2].end, last.start))) break;
        named &&= /^\p{Lu}/u.test(last.text);
        joined += last.text;
        if (exact.has(plainKey(last.text))) break;
        const stretch = text.slice(tokens[i].start, last.end), plain = plainKey(stretch);
        const same = exact.get(plain);
        if (same) {
          const id = same.entry.word + '\u0000' + plain;
          if (same.own && length > same.parts && !same.entry.joins && !no.has(id)) {
            const row = found.get(id) ?? { word: same.entry.word, heard: stretch, count: 0, distance: 0 };
            if (!seen.has(id)) { row.count++; seen.add(id); }
            found.set(id, row);
          }
          break;
        }
        const key = soundKey(joined);
        if (!key || key.length < 3) continue;
        for (const target of byFirst.get(key[0]) ?? []) {
          if (!named && target.key.length < SOUND.plainSounds) continue;
          const budget = (named ? SOUND.ratio : SOUND.plainRatio) * Math.max(key.length, target.key.length);
          if (Math.abs(key.length - target.key.length) * 0.35 > budget || inflected(key, target.key)) continue;
          const id = target.word + '\u0000' + plain;
          if (no.has(id)) continue;
          const distance = soundDistance(key, target.key);
          if (distance > budget) continue;
          const row = found.get(id) ?? { word: target.word, heard: stretch, count: 0, distance };
          row.distance = Math.min(row.distance, distance);
          if (!seen.has(id)) { row.count++; seen.add(id); }
          found.set(id, row);
        }
      }
    }
  }
  const byWord = new Map();
  for (const row of [...found.values()].sort((a, b) => a.distance - b.distance || b.count - a.count)) {
    const rows = byWord.get(row.word) ?? [];
    if (rows.length < 3) rows.push({ word: row.word, heard: row.heard, count: row.count });
    byWord.set(row.word, rows);
  }
  return [...byWord.values()].flat();
}
