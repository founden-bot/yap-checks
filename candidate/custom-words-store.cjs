const fs = require('node:fs');
const path = require('node:path');
const DECLINED_LIMIT = 2000;

function openWords(filename, { onChange = () => {} } = {}) {
  let words = [], declined = [], revision;
  function stamp() {
    try {
      const s = fs.statSync(filename, { bigint: true });
      return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/');
    } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  }
  function refresh() {
    try {
      const current = stamp();
      if (current === revision) return;
      if (current === null) { words = []; declined = []; revision = null; return; }
      const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
      if (!Array.isArray(saved?.words)) throw new Error('Invalid words');
      words = saved.words.filter(item => typeof item?.word === 'string' && Array.isArray(item.heard) && item.heard.every(form => typeof form === 'string'))
        .map(item => ({ word: item.word, heard: [...item.heard] }));
      declined = Array.isArray(saved.declined) ? saved.declined.filter(item => typeof item?.word === 'string' && typeof item.heard === 'string')
        .map(item => ({ word: item.word, heard: item.heard })).slice(-DECLINED_LIMIT) : [];
      revision = current;
    } catch (error) {
      revision = undefined;
      console.error('Your words could not load', error.name);
    }
  }
  refresh();
  function save(nextWords, nextDeclined) {
    fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    const temp = filename + '.' + require('node:crypto').randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temp, JSON.stringify({ words: nextWords, declined: nextDeclined }) + '\n', { mode: 0o600, flag: 'wx' });
      if (revision === undefined || stamp() !== revision) throw new Error('Word list changed. Try again.');
      fs.renameSync(temp, filename);
    } finally { fs.rmSync(temp, { force: true }); }
    words = nextWords; declined = nextDeclined; revision = undefined;
    refresh();
    onChange();
  }
  return {
    list() { refresh(); return words.map(item => ({ word: item.word, heard: [...item.heard] })); },
    declined() { refresh(); return declined.map(item => ({ ...item })); },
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
