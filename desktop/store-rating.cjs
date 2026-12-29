const fs = require('node:fs');
const path = require('node:path');

const ASK_AFTER_DICTATIONS = 25;
const LATER_MS = 30 * 24 * 60 * 60 * 1000;
const MOST_NOT_NOWS = 2;
const NOTICE = { title: 'Is Yap helping you?', body: 'A rating on the Microsoft Store is how other people find it. Click to rate Yap.' };
const reviewUrl = productId => `ms-windows-store://review/?ProductId=${productId}`;

function createStoreRating({ file, enabled, productId, openExternal, appleReview = null, now = Date.now }) {
  const read = () => {
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { rated: saved.rated === true, laterUntil: Number.isFinite(saved.laterUntil) ? saved.laterUntil : 0, notNows: Number.isInteger(saved.notNows) ? saved.notNows : 0,
        appleAskedVersion: typeof saved.appleAskedVersion === 'string' ? saved.appleAskedVersion : null, noticedAt: Number.isFinite(saved.noticedAt) ? saved.noticedAt : 0 };
    } catch { return { rated: false, laterUntil: 0, notNows: 0, appleAskedVersion: null, noticedAt: 0 }; }
  };
  const write = state => {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(state)); return true; }
    catch { return false; }
  };
  const due = dictations => {
    if (!enabled || !productId || !Number.isFinite(dictations) || dictations < ASK_AFTER_DICTATIONS) return false;
    const state = read();
    return !state.rated && state.notNows < MOST_NOT_NOWS && now() >= state.laterUntil;
  };
  const rate = async () => {
    if (!enabled || !productId) return false;
    const state = read();
    write({ ...state, rated: true });
    try { await openExternal(reviewUrl(productId)); return true; } catch { return false; }
  };
  const later = () => {
    if (!enabled) return false;
    const state = read();
    return write({ ...state, notNows: state.notNows + 1, laterUntil: now() + LATER_MS });
  };
  const takeNotice = dictations => {
    if (!due(dictations)) return false;
    const state = read();
    return !state.noticedAt && write({ ...state, noticedAt: now() });
  };
  const askApple = async ({ dictations, version, busy = false, window = null } = {}) => {
    if (typeof appleReview !== 'function' || !version || busy || !Number.isFinite(dictations) || dictations < ASK_AFTER_DICTATIONS) return false;
    const state = read();
    if (state.appleAskedVersion === version || !write({ ...state, appleAskedVersion: version })) return false;
    try { await appleReview(window); return true; } catch { return false; }
  };
  return { due, rate, later, takeNotice, askApple, notice: NOTICE };
}

module.exports = { createStoreRating, reviewUrl, ASK_AFTER_DICTATIONS, LATER_MS, MOST_NOT_NOWS, NOTICE };
