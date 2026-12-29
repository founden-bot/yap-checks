const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const fixture = path.join(__dirname, 'fixtures', 'sandbox-dictation.wav');
function samples() {
  const wav = fs.readFileSync(fixture);
  let offset = 12;
  while (offset < wav.length - 8 && wav.toString('ascii', offset, offset + 4) !== 'data') offset += 8 + wav.readUInt32LE(offset + 4);
  const start = offset + 8, pcm = new Float32Array((wav.length - start) >> 1);
  for (let i = 0; i < pcm.length; i++) pcm[i] = wav.readInt16LE(start + i * 2) / 32768;
  return pcm;
}
app.whenReady().then(async () => {
  app.dock?.hide();
  const deadline = setTimeout(() => { console.error('FAIL: no transcript within 10 minutes'); app.exit(1); }, 600000);
  try {
    const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } });
    window.webContents.on('console-message', (_event, level, message) => { if (level >= 2) console.error('[page]', message); });
    await window.loadFile(path.join(__dirname, 'windows-speech.html'));
    while (!(await window.webContents.executeJavaScript('window.ready === true'))) await new Promise(resolve => setTimeout(resolve, 100));
    const pcm = Buffer.from(samples().buffer).toString('base64');
    const started = Date.now();
    const result = await window.webContents.executeJavaScript(
      `window.engine.transcribe(new Float32Array(Uint8Array.from(atob(${JSON.stringify(pcm)}), v => v.charCodeAt(0)).buffer)).then(r => ({ text: r.text, language: r.language, backend: r.backend }))`);
    const text = String(result?.text || '').trim();
    const words = text.split(/\s+/).filter(Boolean).length;
    console.log(JSON.stringify({ platform: process.platform, arch: process.arch, ms: Date.now() - started, language: result?.language, backend: result?.backend, words, text }));
    if (words < 4) throw new Error('Transcript is empty or too short');
    console.log('PASS: the shared speech engine transcribed the dictation sample on ' + process.platform + '.');
    clearTimeout(deadline); app.exit(0);
  } catch (error) { console.error('FAIL:', error.message || error); clearTimeout(deadline); app.exit(1); }
});
