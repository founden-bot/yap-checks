const { EventEmitter, once } = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { verifyRelease } = require('./windows-release.cjs');

function createWindowsUpdateEngine({ publicKey, directory, arch = process.arch, fetcher = fetch,
  spawn = require('node:child_process').spawn, quit, comspec = process.env.ComSpec || 'cmd.exe' }) {
  const engine = new EventEmitter();
  let feedURL = null, busy = false, staged = null, installing = false;
  async function hashFile(file) {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
  }
  async function download(release) {
    fs.mkdirSync(directory, { recursive: true });
    const target = path.join(directory, release.filename);
    if (fs.existsSync(target) && fs.statSync(target).size === release.byteSize && await hashFile(target) === release.sha256) return target;
    const partial = target + '.partial';
    const response = await fetcher(release.url, { redirect: 'follow', signal: AbortSignal.timeout(30 * 60 * 1000) });
    if (!response.ok || !response.body) throw new Error(`The update download failed with HTTP ${response.status}. Please try again.`);
    const hash = crypto.createHash('sha256'), out = fs.createWriteStream(partial);
    let received = 0;
    try {
      for await (const chunk of response.body) {
        received += chunk.length;
        if (received > release.byteSize) throw new Error('The update download was larger than its signed size.');
        hash.update(chunk);
        if (!out.write(chunk)) await once(out, 'drain');
      }
      await new Promise((resolve, reject) => out.end(error => error ? reject(error) : resolve()));
    } catch (error) { out.destroy(); fs.rmSync(partial, { force: true }); throw error; }
    if (received !== release.byteSize || hash.digest('hex') !== release.sha256) {
      fs.rmSync(partial, { force: true });
      throw new Error('The downloaded update did not match its signed checksum. It was discarded.');
    }
    fs.renameSync(partial, target);
    for (const name of fs.readdirSync(directory)) if (name !== release.filename) fs.rmSync(path.join(directory, name), { force: true, recursive: true });
    return target;
  }
  async function check() {
    const response = await fetcher(feedURL, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (response.status === 204) { staged = null; engine.emit('update-not-available'); return; }
    if (!response.ok) throw new Error(`Update server returned HTTP ${response.status}. Please try again.`);
    const release = verifyRelease(await response.json(), { publicKey, arch });
    engine.emit('update-available');
    const file = await download(release);
    staged = { file, version: release.version, sha256: release.sha256, byteSize: release.byteSize };
    engine.emit('update-downloaded', {}, release.notes, release.version);
  }
  engine.setFeedURL = ({ url }) => { feedURL = new URL(url).href; };
  engine.checkForUpdates = () => {
    if (busy || !feedURL) return;
    busy = true;
    check().catch(error => engine.emit('error', error)).finally(() => { busy = false; });
  };
  function stagedIntact() {
    try {
      return fs.statSync(staged.file).size === staged.byteSize
        && crypto.createHash('sha256').update(fs.readFileSync(staged.file)).digest('hex') === staged.sha256;
    } catch { return false; }
  }
  function runInstaller(reopen) {
    installing = true;
    const command = `ping -n 3 127.0.0.1 >nul & "${staged.file}" /S --updated${reopen ? ' --force-run' : ''}`;
    spawn(comspec, ['/d', '/s', '/c', `"${command}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
  }
  engine.quitAndInstall = () => {
    if (!staged) throw new Error('No downloaded update is ready to install.');
    if (!stagedIntact()) { fs.rmSync(staged.file, { force: true }); staged = null; throw new Error('The downloaded update changed on disk, so it was discarded. Yap will download it again.'); }
    engine.emit('before-quit-for-update');
    runInstaller(true);
    quit();
  };
  engine.installOnQuit = () => {
    if (!staged || installing) return false;
    if (!stagedIntact()) { fs.rmSync(staged.file, { force: true }); staged = null; return false; }
    runInstaller(false);
    return true;
  };
  return engine;
}
module.exports = { createWindowsUpdateEngine };
