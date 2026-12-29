const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWindowsUpdateEngine } = require('../windows-update.cjs');
const { sign, verifyRelease, installerName } = require('../windows-release.cjs');
const { createUpdater } = require('../updater.cjs');

const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }), publicPem = publicKey.export({ type: 'spki', format: 'pem' });
const other = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
const bytes = crypto.randomBytes(2_500_000);
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
function release(overrides = {}, key = privatePem) {
  const build = { version: '0.8.0', arch: 'x64', filename: installerName('0.8.0', 'x64'), byteSize: bytes.length, sha256, ...overrides };
  return { name: build.version, arch: build.arch, filename: build.filename, size: build.byteSize, sha256: build.sha256,
    url: `https://downloads.example/${build.filename}`, notes: 'Faster startup.', pub_date: '2026-10-05T00:00:00Z', signature: sign(build, key) };
}
function server({ feed, body = bytes }) {
  const calls = { feed: 0, download: 0 };
  const fetcher = async url => {
    if (url.includes('/api/desktop/update')) {
      calls.feed++;
      return feed === null ? new Response(null, { status: 204 }) : Response.json(feed);
    }
    calls.download++;
    return new Response(new Blob([body]).stream(), { status: 200 });
  };
  return { fetcher, calls };
}
const tick = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition, ms = 5000) { for (const end = Date.now() + ms; !condition(); await tick(10)) if (Date.now() > end) throw new Error('timed out'); }

(async () => {
  assert.equal(verifyRelease(release(), { publicKey: publicPem, arch: 'x64' }).sha256, sha256);
  const tampered = [
    { ...release(), size: bytes.length + 1 }, { ...release(), sha256: '0'.repeat(64) }, { ...release(), name: '0.9.0' },
    { ...release(), url: 'http://downloads.example/x.exe' }, release({}, other), release({ arch: 'arm64', filename: installerName('0.8.0', 'arm64') }),
    { ...release(), filename: 'Yap-0.8.0-win-x64.msi' }, { ...release(), signature: undefined },
  ];
  for (const offer of tampered) assert.throws(() => verifyRelease(offer, { publicKey: publicPem, arch: 'x64' }));
  console.log('PASS: a signed release is accepted; a changed size, checksum, version, URL scheme, key, architecture, file name or missing signature is refused.');

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'yap-win-update-'));
  const feedURL = 'https://yap.example/api/desktop/update?version=0.7.36&platform=win32&arch=x64';
  const spawned = [], quits = [];
  const fakeSpawn = (file, args, options) => { spawned.push({ file, args, options }); return { unref() {} }; };

  {
    const { fetcher, calls } = server({ feed: release() });
    const engine = createWindowsUpdateEngine({ publicKey: publicPem, directory, arch: 'x64', fetcher, spawn: fakeSpawn, quit: () => quits.push(1), comspec: 'cmd.exe' });
    let shutdown = 0; engine.on('before-quit-for-update', () => shutdown++);
    const states = [];
    const updater = createUpdater({ engine, feedURL, currentVersion: '0.7.36', enabled: true, canRestart: () => true,
      changed: state => states.push(state), notify: () => {}, // Like the live feed: nothing newer once the baseline is the offered version.
      fetchRelease: async url => new URL(url).searchParams.get('version') === '0.8.0' ? null : release(), report: (...args) => console.error('updater:', ...args) });
    updater.check();
    await until(() => updater.snapshot().phase === 'ready');
    assert.equal(updater.snapshot().availableVersion, '0.8.0');
    const staged = path.join(directory, installerName('0.8.0', 'x64'));
    assert.ok(fs.readFileSync(staged).equals(bytes), 'the staged installer is the signed bytes');
    assert.equal(calls.download, 1);
    updater.restart();
    await until(() => quits.length === 1, 8000);
    assert.equal(shutdown, 1, 'the app shuts down for the update');
    assert.equal(spawned.length, 1);
    assert.match(spawned[0].args.at(-1), /ping -n 3 127\.0\.0\.1 >nul & ".*Yap-0\.8\.0-win-x64\.exe" \/S --updated --force-run"$/);
    assert.equal(spawned[0].options.detached, true);
    assert.equal(engine.installOnQuit(), false, 'quitting for the update does not start a second installer');
    updater.dispose();
    console.log('PASS: the updater downloads the signed installer, reports it ready and restarts into a silent per-user install that reopens the app.');
  }
  {
    const { fetcher, calls } = server({ feed: release() });
    const engine = createWindowsUpdateEngine({ publicKey: publicPem, directory, arch: 'x64', fetcher, spawn: fakeSpawn, quit: () => {} });
    const done = new Promise(resolve => engine.once('update-downloaded', (_e, notes, version) => resolve({ notes, version })));
    engine.setFeedURL({ url: feedURL }); engine.checkForUpdates();
    assert.deepEqual(await done, { notes: 'Faster startup.', version: '0.8.0' });
    assert.equal(calls.download, 0);
    spawned.length = 0;
    assert.equal(engine.installOnQuit(), true);
    assert.match(spawned[0].args.at(-1), /Yap-0\.8\.0-win-x64\.exe" \/S --updated"$/, 'installing on quit does not reopen the app');
    assert.equal(engine.installOnQuit(), false, 'only once');
    console.log('PASS: an already downloaded, still matching installer is reused, and installs once when the app quits.');
  }
  {
    const { fetcher } = server({ feed: release() });
    const engine = createWindowsUpdateEngine({ publicKey: publicPem, directory, arch: 'x64', fetcher, spawn: fakeSpawn, quit: () => {} });
    const done = new Promise(resolve => engine.once('update-downloaded', resolve));
    engine.setFeedURL({ url: feedURL }); engine.checkForUpdates();
    await done;
    const staged = path.join(directory, installerName('0.8.0', 'x64'));
    const swapped = Buffer.from(fs.readFileSync(staged)); swapped[0] ^= 0xff; fs.writeFileSync(staged, swapped);
    spawned.length = 0;
    assert.equal(engine.installOnQuit(), false, 'a changed installer does not install on quit');
    assert.throws(() => engine.quitAndInstall(), /No downloaded update/);
    assert.equal(spawned.length, 0, 'nothing was started');
    assert.equal(fs.existsSync(staged), false, 'the changed file is gone');
    console.log('PASS: an installer that changed on disk after its check is discarded, never run.');
  }
  {
    fs.rmSync(directory, { recursive: true, force: true });
    const changed = Buffer.from(bytes); changed[1000] ^= 0xff;
    const { fetcher } = server({ feed: release(), body: changed });
    const engine = createWindowsUpdateEngine({ publicKey: publicPem, directory, arch: 'x64', fetcher, spawn: fakeSpawn, quit: () => {} });
    const failed = new Promise(resolve => engine.once('error', resolve));
    engine.setFeedURL({ url: feedURL }); engine.checkForUpdates();
    assert.match((await failed).message, /did not match its signed checksum/);
    assert.deepEqual(fs.readdirSync(directory), [], 'nothing is left to install');
    assert.throws(() => engine.quitAndInstall(), /No downloaded update/);
    console.log('PASS: a download that differs from the signed checksum is discarded and cannot be installed.');
  }
  {
    const { fetcher, calls } = server({ feed: release({}, other) });
    const engine = createWindowsUpdateEngine({ publicKey: publicPem, directory, arch: 'x64', fetcher, spawn: fakeSpawn, quit: () => {} });
    const failed = new Promise(resolve => engine.once('error', resolve));
    engine.setFeedURL({ url: feedURL }); engine.checkForUpdates();
    assert.match((await failed).message, /not signed by Yap/);
    assert.equal(calls.download, 0);
    console.log('PASS: a release signed with another key is refused before anything is downloaded.');
  }
  {
    const { fetcher } = server({ feed: null });
    const engine = createWindowsUpdateEngine({ publicKey: publicPem, directory, arch: 'x64', fetcher, spawn: fakeSpawn, quit: () => {} });
    const none = new Promise(resolve => engine.once('update-not-available', resolve));
    engine.setFeedURL({ url: feedURL }); engine.checkForUpdates();
    await none;
    console.log('PASS: no newer release reports update-not-available.');
  }
  fs.rmSync(directory, { recursive: true, force: true });
})().catch(error => { console.error('FAIL:', error.stack || error); process.exit(1); });
