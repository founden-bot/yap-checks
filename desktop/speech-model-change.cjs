const fs = require('node:fs');
const path = require('node:path');

function createModelChange({ cache, windows, onChange = () => {} }) {
  const current = windows, previous = windows.previous ?? null;
  const root = path.join(cache, 'speech'), notes = path.join(root, 'model-change.json');
  const folder = version => path.join(root, version.revision, version.cacheDirectory);
  const held = version => Object.values(version.files).every(file => fs.statSync(path.join(folder(version), file.filename), { throwIfNoEntry: false })?.size === file.bytes);
  let count = { revision: current.revision, tries: 0, words: 0 };
  try {
    const saved = JSON.parse(fs.readFileSync(notes, 'utf8'));
    if (saved.revision === current.revision) count = { revision: current.revision, tries: Number(saved.tries) || 0, words: Number(saved.words) || 0 };
  } catch { /* none yet */ }
  const save = () => { try { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(notes, JSON.stringify(count)); } catch { /* counted again next time */ } };
  const givenUp = () => count.tries >= windows.maximumTries;
  const proven = () => count.words >= windows.provenWords;
  let using = previous && held(previous) && (!held(current) || (givenUp() && !proven())) ? previous : current;
  const checked = new Map();
  let arrived = false, returned = false, removing = false;

  return {
    current, folder, held,
    version: () => using,
    behind: () => using === previous && !givenUp() && !arrived && !returned,
    onTrial: () => using === current && previous !== null && !proven() && held(previous),
    arrived(files) { checked.set(current.revision, files); arrived = true; onChange('fetched'); },
    take(files) {
      if (!arrived || using !== previous || givenUp()) return null;
      if (files) checked.set(previous.revision, files);
      using = current; onChange('changed');
      return checked.get(current.revision);
    },
    stepBack(version) {
      if (version !== current || !previous) return null;
      if (using === previous) return { again: true };
      if (proven() || !held(previous)) return null;
      count.tries++; save(); using = previous; arrived = false; returned = true; onChange('returned');
      return { files: checked.get(previous.revision) ?? null };
    },
    wrote(version) {
      if (version !== current || using !== current || !previous || removing) return;
      if (!proven()) { count.words++; save(); }
      if (!proven()) return;
      removing = true;
      const old = path.join(root, previous.revision);
      if (!fs.existsSync(old)) return;
      fs.promises.rm(old, { recursive: true, force: true, maxRetries: 3 }).then(() => onChange('cleaned'), () => { removing = false; });
    },
  };
}
module.exports = { createModelChange };
