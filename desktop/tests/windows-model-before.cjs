const path = require('node:path');
const { prepareSpeechModel } = require('../speech-model-cache.cjs');
const pins = require('../native-speech.json'), version = pins.windows.previous;
(async () => {
  const directory = path.join(process.argv[2], 'speech', version.revision, version.cacheDirectory);
  for (const file of Object.values(version.files)) await prepareSpeechModel({ model: version.model, revision: version.revision, mirrors: pins.downloadMirrors, ...file }, directory, new AbortController().signal, () => {});
  console.log('the model before is in place');
})().catch(error => { console.error(error); process.exit(1); });
