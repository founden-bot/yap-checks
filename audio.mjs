import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
export const dir = mkdtempSync(join(tmpdir(), 'speech-'));
export function report(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,message + '\n\n');
}
export function audio(name, sentence) {
  const file = join(dir,name);
  if (process.platform === 'linux') {
    execFileSync('espeak-ng',['-v','en-us','-s','146','-w',file+'.wav',sentence]);
    return file+'.wav';
  }
  execFileSync('/usr/bin/say',['-o',file+'.aiff',sentence]);
  execFileSync('/usr/bin/afconvert',['-f','WAVE','-d','LEI16@16000','-c','1',file+'.aiff',file+'.wav']);
  return file+'.wav';
}
export function check(label, actual, expected) {
  const words = actual.toLowerCase().match(/[a-z]+/g) || [];
  assert(expected.every(word => words.includes(word)),label+' unexpected result '+actual);
  report('**'+label+'** returned “'+actual+'”');
}
