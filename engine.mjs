import {execFileSync as exec, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {dir,audio,check,report} from './audio.mjs';
const zip = 'Yap-0.7.95-mac-arm64.zip';
const sha256 = '88c910e3bb2af6a45c2a375d1db35966057831514d8ad9f9385689bc5af1c8e5';
const address = 'https://yapapp.cc/downloads/'+zip+'?v='+sha256.slice(0,12);
const profile = '(version 1) (allow default) (deny network*)';
const probe = ['/usr/bin/curl','-fsS','--max-time','10','-o','/dev/null','https://yapapp.cc/brand/icon.svg'];
const sandbox = '/usr/bin/sandbox-exec';
if (process.argv[2] !== 'recognize') {
  assert.equal(process.arch,'arm64');
  const archive = join(dir,zip);
  exec('/usr/bin/curl',['-fsSL','--retry','2','--max-time','120',address,'-o',archive]);
  assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'),sha256);
  exec('/usr/bin/ditto',['-x','-k',archive,dir]);
  const bundle = join(dir,'Yap.app');
  exec('/usr/bin/codesign',['--verify','--strict','--deep','-R=anchor apple generic and certificate leaf[subject.OU] = "ZX9KHY6763" and identifier "co.founden.verba.desktop"',bundle]);
  report('Verified the signature and SHA-256 of '+zip+' downloaded from yapapp.cc.');
  const root=join(bundle,'Contents/Resources/app');
  const cache=join(dir,'models');
  const options={language:'en',languages:['en']};
  const recognizer = createRequire(import.meta.url)(join(root,'native-speech.cjs')).createNativeSpeech({root,cache});
  try { await recognizer.request({operation:'prepare',...options}); } finally { recognizer.dispose(); }
  exec(probe[0],probe.slice(1));
  exec(sandbox,['-p',profile,process.execPath,fileURLToPath(import.meta.url),'recognize',root,cache],{stdio:'inherit'});
} else {
  const noNetwork = spawnSync(probe[0],probe.slice(1));
  assert(!noNetwork.error && noNetwork.status > 0, 'Expected network control to fail inside sandbox');
  console.log('Network control failed as required, curl status '+noNetwork.status);
  const [, , , root,cache] = process.argv;
  const recognizer = createRequire(import.meta.url)(join(root,'native-speech.cjs')).createNativeSpeech({root,cache});
  try {
    const options = {language:'en',languages:['en']};
    await recognizer.request({operation:'prepare',...options});
    const wav=readFileSync(audio('local','We moved the planning meeting to Friday morning.'));
    const index=wav.indexOf('data',12);
    assert(index > 0);
    const length=wav.readUInt32LE(index+4)/2;
    const pcm=Float32Array.from({length},(_,i)=>wav.readInt16LE(index+8+2*i)/32768);
    const result=await recognizer.request({operation:'transcribe',audio:pcm,...options});
    check('Signed Mac speech engine with networking denied',result.text,['meeting','friday','morning']);
  } finally { recognizer.dispose(); }
}
