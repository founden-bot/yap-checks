const fs = require('node:fs');
const path = require('node:path');
const DECLINED_LIMIT = 2000;

function openWords(filename, { onChange = () => {} } = {}) {
  let words = [], declined = [];
  try {
    const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
    if (Array.isArray(saved.words)) words = saved.words.filter(item => typeof item?.word === 'string' && Array.isArray(item.heard) && item.heard.every(form => typeof form === 'string'))
      .map(item => ({ word: item.word, heard: [...item.heard] }));
    if (Array.isArray(saved.declined)) declined = saved.declined.filter(item => typeof item?.word === 'string' && typeof item.heard === 'string')
      .map(item => ({ word: item.word, heard: item.heard })).slice(-DECLINED_LIMIT);
  } catch (error) { if (error.code !== 'ENOENT') console.error('Your words could not load', error.name); }
  function save(nextWords, nextDeclined) {
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    fs.writeFileSync(filename + '.tmp', JSON.stringify({ words: nextWords, declined: nextDeclined }) + '\n', { mode: 0o600 });
    fs.renameSync(filename + '.tmp', filename);
    words = nextWords; declined = nextDeclined;
    onChange();
  }
  return {
    list: () => words.map(item => ({ word: item.word, heard: [...item.heard] })),
    declined: () => declined.map(item => ({ ...item })),
    setWords(next) {
      if (!Array.isArray(next)) throw new Error('Invalid words');
      save(next.map(item => ({ word: item.word, heard: [...item.heard] })), declined);
    },
    decline(word, heard) {
      if (typeof word !== 'string' || typeof heard !== 'string' || !word || !heard) throw new Error('Invalid proposal');
      save(words, [...declined, { word, heard }].slice(-DECLINED_LIMIT));
    },
  };
}
module.exports = { openWords };
