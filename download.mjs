import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {report} from './audio.mjs';

export async function downloadMac(page,link) {
  const hashPrefix = new URL(await link.getAttribute('href'),page.url()).searchParams.get('v');
  assert.match(hashPrefix,/^[a-f0-9]{12}$/);
  const [file]=await Promise.all([page.waitForEvent('download',{timeout:60000}),link.click()]);
  assert.match(file.suggestedFilename(),/^Yap-.*-mac-arm64\.zip$/);
  const zip = readFileSync(await file.path());
  const digest = createHash('sha256').update(zip).digest('hex');
  assert(digest.startsWith(hashPrefix));
  report('Downloaded '+file.suggestedFilename()+' from the button. SHA-256 '+digest);
  await file.delete();
}
