const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.join(__dirname, '..'), { files } = JSON.parse(fs.readFileSync(path.join(root, 'brand-build.win.json'), 'utf8'));
const MAC = { 'main.js': ['setapp.cjs', 'store-licensing.cjs', 'overlay-surface.cjs', 'native/bin/resources.node', 'native/bin/notifications.node', 'native/bin/store.node', 'native/bin/surface.node'] };
const plain = files.filter(pattern => !pattern.startsWith('!')).map(pattern => pattern.replaceAll('${arch}', 'x64'));
const packed = file => plain.some(pattern => path.posix.matchesGlob(file, pattern));
const missing = [], seen = new Set(), queue = ['main.js', ...plain.filter(pattern => /\.c?js$/.test(pattern) && fs.existsSync(path.join(root, pattern)))];
while (queue.length) {
  const file = queue.pop(); if (seen.has(file)) continue; seen.add(file);
  for (const [, name] of fs.readFileSync(path.join(root, file), 'utf8').matchAll(/require\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
    const at = path.posix.join(path.posix.dirname(file), name), to = [at, at + '.js', at + '.cjs', at + '.json'].find(f => fs.existsSync(path.join(root, f)) && fs.statSync(path.join(root, f)).isFile()) || at;
    if (MAC[file]?.includes(to)) continue;
    if (!packed(to)) missing.push(`${file} loads ${to}`); else if (/\.c?js$/.test(to)) queue.push(to);
  }
}
assert.deepEqual([...new Set(missing)], [], 'Files the Windows app loads that are not in its package (add them to brand-build.win.json "files")');
console.log(`PASS: every file the Windows app loads is in its package (${seen.size} scripts read).`);
