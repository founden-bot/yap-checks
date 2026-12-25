
const RATE = 16000, FRAME = 1280;
const seconds = (value, rate = RATE) => Math.round(value * rate);

function quietestWindow(samples, low, high, rate = RATE) {
  const span = rate / 10, hop = rate / 100;
  const first = Math.max(0, low - span / 2), last = Math.min(samples.length - span, high - span / 2);
  if (last < first) return { middle: Math.min(Math.max(low, 0), samples.length), energy: Infinity };
  let best = first, bestEnergy = Infinity;
  for (let position = first; position <= last; position += hop) {
    let energy = 0;
    for (let index = position; index < position + span; index++) energy += samples[index] * samples[index];
    if (energy < bestEnergy) { bestEnergy = energy; best = position; }
  }
  return { middle: best + span / 2, energy: bestEnergy };
}
const quietest = (samples, low, high, rate = RATE) => quietestWindow(samples, low, high, rate).middle;
function pause(samples, low, high, level, rate = RATE) {
  const found = quietestWindow(samples, low, high, rate);
  return Math.sqrt(found.energy / (rate / 10)) < level ? found.middle : null;
}

function pieces(samples, plan, rate = RATE) {
  if (samples.length <= seconds(plan.wholeSeconds, rate)) return [[0, samples.length]];
  const minPiece = seconds(plan.minPieceSeconds, rate), maxPiece = seconds(plan.maxPieceSeconds, rate), minTail = seconds(plan.minTailSeconds, rate);
  const out = [];
  let start = 0;
  while (samples.length - start > maxPiece) {
    const low = start + minPiece, high = Math.min(start + maxPiece, samples.length - minTail);
    const cut = high > low ? quietest(samples, low, high, rate) : start + maxPiece;
    out.push([start, cut]); start = cut;
  }
  out.push([start, samples.length]);
  return out;
}

function decodeStart(samples, start, plan, level, rate = RATE) {
  const low = start - seconds(plan.maxLookbehindSeconds, rate), high = start - seconds(plan.minLookbehindSeconds, rate);
  return low <= 0 ? 0 : pause(samples, low, high, plan.pauseLevel * level, rate) ?? start;
}
function decodeEnd(samples, end, plan, level, rate = RATE) {
  const low = end + seconds(plan.minLookaheadSeconds, rate), high = end + seconds(plan.maxLookaheadSeconds, rate);
  return high >= samples.length ? samples.length : pause(samples, low, high, plan.pauseLevel * level, rate) ?? high;
}

function frameLevels(samples, from, to) {
  const levels = [];
  for (let start = from; start < to; start += FRAME) {
    const end = Math.min(start + FRAME, to);
    let sum = 0;
    for (let index = start; index < end; index++) sum += samples[index] * samples[index];
    levels.push(Math.sqrt(sum / (end - start)));
  }
  return levels;
}

function speechLevel(levels) {
  const recorded = levels.filter(value => value > 0).sort((a, b) => a - b);
  if (!recorded.length) return 0.008;
  const reference = recorded[Math.min(recorded.length - 1, Math.floor(recorded.length * 0.75))];
  return Math.min(0.008, Math.max(0.0005, reference * 0.3));
}

function voiceLevel(levels, gate) {
  const recorded = levels.filter(value => value > 0).sort((a, b) => a - b);
  return recorded.length ? gate.voiceLevel * recorded[Math.min(recorded.length - 1, Math.floor(recorded.length * 0.75))] : Infinity;
}

function silences(levels, level, tokenStarts, pieceSamples, gate, rate = RATE) {
  const frameSeconds = FRAME / rate, length = pieceSamples / rate;
  const gaps = [];
  let covered = 0;
  for (const start of [...tokenStarts].sort((a, b) => a - b)) {
    gaps.push([covered, start]);
    covered = Math.max(covered, start + gate.tokenSeconds);
  }
  gaps.push([covered, length]);
  const found = [];
  for (const [from, to] of gaps) {
    if (to - from < gate.minimumGapSeconds) continue;
    const first = Math.floor(from / frameSeconds), last = Math.min(levels.length, Math.ceil(to / frameSeconds));
    if (last <= first) continue;
    const speech = levels.slice(first, last).filter(value => value >= level).length * frameSeconds;
    if (speech >= gate.minimumSpeechSeconds) found.push({ from: Math.floor(from * rate), to: Math.min(pieceSamples, Math.floor(to * rate)), speechSeconds: speech });
  }
  return found;
}

const opensPiece = (silence, rate = RATE) => silence.from < rate;

function reHearingCut(silence, piece, samples, rate = RATE) {
  const start = piece[0] + silence.from, end = piece[0] + silence.to;
  const opens = opensPiece(silence, rate);
  const low = Math.max(piece[0] + rate, opens ? start + rate : start - rate * 6 / 10);
  const high = Math.min(piece[1] - rate, opens ? end : start + rate);
  return high > low ? quietest(samples, low, high, rate) : null;
}

const PUNCTUATION = /^\p{P}+$/u;
function words(tokens) {
  const out = [];
  for (const token of tokens) {
    if (!token.text) continue;
    const body = token.text.trim();
    const startsWord = token.text.startsWith(' ') && (!body || !PUNCTUATION.test(body));
    if (startsWord || !out.length) out.push({ text: token.text.startsWith(' ') ? token.text : ' ' + token.text, time: token.start });
    else out[out.length - 1].text += token.text;
  }
  return out;
}

const core = text => (text.normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]/gu) || []).join('');

function common(a, b, match) {
  if (!a.length || !b.length) return [];
  const same = (i, j) => { const c = core(a[i].text); return c !== '' && c === core(b[j].text) && Math.abs(a[i].time - b[j].time) <= match; };
  const less = (x, y) => x.pairs !== y.pairs ? x.pairs < y.pairs : x.apart > y.apart;
  const best = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => ({ pairs: 0, apart: 0 })));
  const here = Array.from({ length: a.length }, () => new Array(b.length).fill(false));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) {
    let choice = less(best[i + 1][j], best[i][j + 1]) ? best[i][j + 1] : best[i + 1][j];
    if (same(i, j)) {
      const paired = { pairs: best[i + 1][j + 1].pairs + 1, apart: best[i + 1][j + 1].apart + Math.abs(a[i].time - b[j].time) };
      if (!less(paired, choice)) { choice = paired; here[i][j] = true; }
    }
    best[i][j] = choice;
  }
  const pairs = [];
  let i = 0, j = 0;
  while (i < a.length && j < b.length) {
    if (here[i][j]) { pairs.push([i, j]); i++; j++; }
    else if (best[i][j].pairs === best[i + 1][j].pairs && best[i][j].apart === best[i + 1][j].apart) i++;
    else j++;
  }
  return pairs;
}

function sameCase(text, reference) {
  const index = [...text].findIndex(char => /\p{L}/u.test(char)), model = [...reference].find(char => /\p{L}/u.test(char));
  if (index < 0 || !model) return text;
  const chars = [...text];
  chars[index] = model === model.toUpperCase() && model !== model.toLowerCase() ? chars[index].toUpperCase() : chars[index].toLowerCase();
  return chars.join('');
}

function handOver(left, right, cut, start, match, context) {
  let from = left.findIndex(word => word.time >= start - match);
  if (from < 0) from = left.length;
  const again = left.slice(from);
  const end = (again.length ? again[again.length - 1].time : cut) + match;
  let count = 0;
  while (count < right.length && right[count].time <= end) count++;
  const first = right.slice(0, count);
  const pairs = common(again, first, match);
  if (!pairs.length) {
    if (!again.length) return [...left, ...right];
    if (!first.length) return [...left, ...right.filter(word => word.time > end)];
    return [...left.filter(word => word.time < cut), ...right.filter(word => word.time >= cut)];
  }
  const distance = ([l, r]) => Math.abs((again[l].time + first[r].time) / 2 - cut);
  const [l, r] = pairs.reduce((best, pair) => distance(pair) < distance(best) ? pair : best);
  const anchor = { ...right[r] };
  if (anchor.time - start < context) anchor.text = sameCase(anchor.text, again[l].text);
  return [...left.slice(0, from + l), anchor, ...right.slice(r + 1)];
}

function join(heard, plan, rate = RATE) {
  if (!heard.length) return '';
  let output = heard[0].words;
  for (const piece of heard.slice(1)) {
    output = handOver(output, piece.words, piece.range[0] / rate, piece.decodeStart / rate, plan.handOverMatchSeconds, plan.handOverContextSeconds);
  }
  return output.map(word => word.text).join('').split(' ').filter(Boolean).join(' ');
}

function speechSeconds(levels, level, rate = RATE) {
  return levels.filter(value => value >= level).length * FRAME / rate;
}

function blank(levels, voice, wroteInPiece, gate, rate = RATE) {
  return !wroteInPiece && speechSeconds(levels, voice, rate) >= gate.blankSpeechSeconds;
}

async function hearRecording(samples, plan, decode, rate = RATE) {
  const all = frameLevels(samples, 0, samples.length), level = speechLevel(all), voice = voiceLevel(all, plan.silenceGate);
  async function hear(piece, depth, cold) {
    const from = cold ? piece[0] : decodeStart(samples, piece[0], plan, level, rate), to = decodeEnd(samples, piece[1], plan, level, rate);
    const pieceStart = piece[0] / rate, pieceEnd = piece[1] / rate, levels = frameLevels(samples, piece[0], piece[1]);
    async function once(before = 0, after = 0) {
      const audio = before || after ? new Float32Array(before + (to - from) + after) : samples.subarray(from, to);
      if (before || after) audio.set(samples.subarray(from, to), before);
      const offset = (from - before) / rate;
      const tokens = (await decode(audio)).map(token => ({ text: token.text, start: token.start + offset }));
      const inPiece = tokens.filter(token => token.start >= pieceStart && token.start < pieceEnd).map(token => token.start - pieceStart);
      const found = silences(levels, voice, inPiece, piece[1] - piece[0], plan.silenceGate, rate);
      return { heard: { range: piece, decodeStart: from, words: words(tokens), unheard: found.reduce((sum, silence) => sum + silence.speechSeconds, 0) }, found, wrote: inPiece.length > 0 };
    }
    let best = await once();
    for (const [before, after] of plan.silencePaddings) {
      const leftBlank = blank(levels, voice, best.wrote, plan.silenceGate, rate);
      if (!best.found.length && !leftBlank) break;
      const again = await once(seconds(before, rate), seconds(after, rate));
      if (again.heard.unheard + 0.5 <= best.heard.unheard || (leftBlank && again.wrote)) best = again;
    }
    const cut = depth < plan.maxSplitDepth && best.found.length ? reHearingCut(best.found[0], piece, samples, rate) : null;
    if (cut === null) return [best.heard];
    const split = [...await hear([piece[0], cut], depth + 1, cold || opensPiece(best.found[0], rate)), ...await hear([cut, piece[1]], depth + 1, true)];
    return split.reduce((sum, part) => sum + part.unheard, 0) + 0.5 <= best.heard.unheard ? split : [best.heard];
  }
  const heard = [];
  for (const piece of pieces(samples, plan, rate)) heard.push(...await hear(piece, 0, false));
  return join(heard, plan, rate);
}

module.exports = { quietest, pause, pieces, decodeStart, decodeEnd, frameLevels, speechLevel, voiceLevel, silences, speechSeconds, blank, reHearingCut, words, common, handOver, join, hearRecording };
