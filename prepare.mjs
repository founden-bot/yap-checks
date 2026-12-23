// The store package with one line in front of its panel: a speech worker that breaks when the test asks for it.
import { execFileSync } from 'node:child_process'; import fs from 'node:fs';
for (const b of ['chrome', 'firefox']) {
  fs.rmSync(b, { recursive: true, force: true }); fs.mkdirSync(b); execFileSync('unzip', ['-qo', `yap-audio-to-text-${b}.zip`, '-d', b]);
  const f = `${b}/panel.js`;
  fs.writeFileSync(f, `window.Worker=class extends Worker{postMessage(m,t){if(m.audio&&!m.detectOnly){const n=1+Number(localStorage.sent||0);localStorage.sent=n;const at=JSON.parse(localStorage.breakAt||"[]");if(at.includes(n)||n>=Number(localStorage.breakFrom||Infinity)){localStorage.broke=1+Number(localStorage.broke||0);setTimeout(()=>this.dispatchEvent(new Event("error")),50);return}}super.postMessage(m,t)}};\n` + fs.readFileSync(f, 'utf8'));
}
execFileSync('zip', ['-r', '-q', '../firefox-test.zip', '.'], { cwd: 'firefox' });
