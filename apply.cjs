const fs = require('node:fs'), path = require('node:path');
const [folder, version] = process.argv.slice(2);
const main = path.join(folder, 'main.js'), bar = path.join(folder, 'overlay.html');
function replace(file, changes) {
  let s = fs.readFileSync(file, 'utf8');
  for (const [needle, next] of changes) {
    if (s.split(needle).length !== 2) throw Error('Expected exactly one ' + needle);
    s = s.replace(needle, next);
  }
  fs.writeFileSync(file,s);
}
if(['before', 'candidate'].includes(version)) replace(bar, [['window.verba.onPrepareQuietly?.(', 'await new Promise(r=>setTimeout(r, 900)); window.verba.onPrepareQuietly?.(']]);
if(['fixed','candidate'].includes(version)) replace(main,require('./change.json'));
