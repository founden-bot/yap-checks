const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createStoreUpdateEngine, readStoreVersion, appVersion, failedAt, FAILED_AT } = require('../windows-store-update.cjs');
const { createUpdater } = require('../updater.cjs');

function fakeStore(answers) {
  const calls = [];
  const spawn = (file, args) => {
    const mode = args[0];
    calls.push(mode);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => {};
    const answer = answers[mode];
    setImmediate(() => {
      if (answer === 'missing') { child.emit('error', Object.assign(new Error('nope'), { code: 'ENOENT' })); return; }
      const lines = typeof answer === 'function' ? answer() : answer;
      for (const line of lines || []) child.stdout.emit('data', Buffer.from(JSON.stringify(line) + '\n'));
      child.emit('exit', 0);
    });
    return child;
  };
  return { spawn, calls };
}
const flush = () => new Promise(resolve => setImmediate(resolve));
async function settle(times = 6) { for (let i = 0; i < times; i++) await flush(); }

(async () => {
  assert.equal(appVersion('0.7.71.0'), '0.7.71');
  assert.equal(appVersion('0.7.71'), '0.7.71');
  assert.equal(appVersion('garbage'), null);

  const rows = [];
  {
    const store = fakeStore({ check: [{ event: 'updates', count: 1, installed: '0.7.70.0', mandatory: false, silent: true }] });
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: store.spawn, record: row => rows.push(row) });
    assert.deepEqual(await engine.fetchRelease('https://x/api?version=0.7.70'), { name: '0.7.71', notes: '' });
    assert.equal(await engine.fetchRelease('https://x/api?version=0.7.71'), null, 'the staged release is still the newest');
    assert.deepEqual(rows.map(row => row.outcome), ['offered', 'current'], 'the offer, then nothing newer than the staged release');
  }
  {
    const store = fakeStore({ check: [{ event: 'updates', count: 0, installed: '0.7.70.0', mandatory: false, silent: true }] });
    const seen = [];
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: store.spawn, record: row => seen.push(row.outcome) });
    assert.equal(await engine.fetchRelease('https://x/api?version=0.7.70'), null, 'no update in the Store');
    assert.equal(await engine.fetchRelease('https://x/api?version=0.7.70'), null);
    assert.deepEqual(seen, ['current'], 'nothing newer is noted once, not at every check');
  }
  {
    const store = fakeStore({ check: [{ event: 'updates', count: 1, installed: '0.7.70.0', mandatory: false, silent: false }] });
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: store.spawn, record: row => rows.push(row) });
    await assert.rejects(engine.fetchRelease('https://x/api?version=0.7.70'), error => error.stage === 'off');
    assert.equal(rows.at(-1).outcome, 'off');
    assert.deepEqual(store.calls, ['check']);
  }
  {
    const store = fakeStore({ check: [{ event: 'error', stage: 'query', hr: '0x80070005' }] });
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: store.spawn, record: row => rows.push(row) });
    await assert.rejects(engine.fetchRelease('https://x/api?version=0.7.70'), error => error.stage === 'query' && error.hr === '0x80070005');
    assert.deepEqual(rows.at(-1), { outcome: 'check-failed', stage: 'query', hr: '0x80070005', failed: 'check' });
  }
  {
    const store = fakeStore({ check: 'missing' });
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: store.spawn });
    await assert.rejects(engine.fetchRelease('https://x/api?version=0.7.70'), error => error.stage === 'spawn');
  }
  {
    const store = fakeStore({ check: [{ event: 'updates', count: 1, installed: '0.7.70.0', mandatory: false, silent: true }] });
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', spawn: store.spawn, record: row => rows.push(row),
      storeVersion: async () => { throw new TypeError('fetch failed'); } });
    await assert.rejects(engine.fetchRelease('https://x/api?version=0.7.70'), error => error.stage === 'catalog');
    assert.equal(rows.at(-1).outcome, 'check-failed');
  }
  {
    const store = fakeStore({ check: [{ event: 'updates', count: 1, installed: '0.7.70.0', mandatory: false, silent: true }] });
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', spawn: store.spawn, storeVersion: async () => '0.7.70' });
    assert.equal(await engine.fetchRelease('https://x/api?version=0.7.70'), null);
  }
  const catalogFetch = async url => {
    assert.match(url, /displaycatalog\.mp\.microsoft\.com\/v7\.0\/products\/9N43FGHT4TWP\?market=US/);
    return { ok: true, json: async () => ({ Product: { DisplaySkuAvailabilities: [{ Sku: { Properties: { Packages: [
      { PackageFullName: 'O-megaEnterprise.YapDictation_0.7.69.0_x64__5wz2k94c31942' },
      { PackageFullName: 'O-megaEnterprise.YapDictation_0.7.71.0_arm64__5wz2k94c31942' },
      { PackageFullName: 'O-megaEnterprise.YapDictation_0.7.70.0_x64__5wz2k94c31942' },
      { PackageFullName: 'Someone.Else_9.9.9.0_x64__abc' },
    ] } } }] } }) };
  };
  const product = { productId: '9N43FGHT4TWP', identityName: 'O-megaEnterprise.YapDictation' };
  assert.equal(await readStoreVersion({ ...product, arch: 'x64', fetcher: catalogFetch }), '0.7.70');
  assert.equal(await readStoreVersion({ ...product, arch: 'arm64', fetcher: catalogFetch }), '0.7.71');
  await assert.rejects(readStoreVersion({ ...product, arch: 'ia32', fetcher: catalogFetch }), error => error.stage === 'catalog');
  await assert.rejects(readStoreVersion({ ...product, arch: 'x64', fetcher: async () => ({ ok: false, status: 503 }) }), error => error.stage === 'catalog' && error.hr === '503');
  console.log('PASS the Store check answers like the feed, respects the Store setting, reports why it failed');

  {
    const store = fakeStore({
      check: [{ event: 'updates', count: 1, installed: '0.7.70.0', mandatory: false, silent: true }],
      download: [{ event: 'downloaded', state: 'completed', installed: '0.7.70.0' }],
      relaunch: [{ event: 'relauncher', pid: 4242, outside: true }],
      install: [{ event: 'installing' }],
    });
    let installs = 0;
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: (file, args) => {
      if (args[0] !== 'install') return store.spawn(file, args);
      installs++; store.calls.push('install');
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.kill = () => {};
      setImmediate(() => child.stdout.emit('data', Buffer.from(JSON.stringify({ event: 'installing' }) + '\n')));
      return child;
    }, record: row => rows.push(row), pid: 777 });
    let quiet = false, now = 1_000_000;
    const timers = [];
    const updater = createUpdater({ engine, feedURL: 'https://yapapp.cc/api/desktop/update?platform=win32', currentVersion: '0.7.70', enabled: true,
      canRestart: () => true, changed: () => {}, quiet: () => quiet, installing: () => {}, now: () => now,
      setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; }, clearTimer: timer => { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1); },
      fetchRelease: engine.fetchRelease, interval: 4 * 3600000, report: () => {} });
    assert.equal(timers.at(-1).ms, 20000, 'the first check soon after launch');
    timers.pop().fn();
    await settle();
    assert.equal(updater.snapshot().phase, 'ready', 'downloaded in the background');
    assert.equal(updater.snapshot().availableVersion, '0.7.71');
    assert.ok(timers.some(timer => timer.ms === 4 * 3600000), 'the next check in four hours');
    assert.deepEqual(store.calls, ['check', 'download']);
    const quietTimer = timers.find(timer => timer.ms === 60000);
    assert.ok(quietTimer, 'looks for a quiet moment every minute');
    quiet = true; now += 60000;
    timers.splice(timers.indexOf(quietTimer), 1); quietTimer.fn();
    await settle();
    const restartTimer = timers.find(timer => timer.ms === 1000);
    assert.ok(restartTimer, 'restart queued after the fresh check');
    timers.splice(timers.indexOf(restartTimer), 1); restartTimer.fn();
    await settle();
    assert.equal(installs, 1);
    assert.equal(updater.snapshot().phase, 'installing');
    assert.equal(rows.at(-1).outcome, 'installing');
    assert.deepEqual(store.calls, ['check', 'download', 'check', 'relaunch', 'install'], 'the relauncher starts before the install');
    updater.dispose();
  }
  console.log('PASS the updater stages the Store update and installs it at a quiet moment');

  {
    const store = fakeStore({
      check: [{ event: 'updates', count: 1, installed: '0.7.70.0', mandatory: false, silent: true }],
      download: [{ event: 'downloaded', state: 'completed', installed: '0.7.70.0' }],
      relaunch: [{ event: 'relauncher', pid: 4242, outside: true }],
      install: [{ event: 'installing' }, { event: 'installed', state: 'completed', installed: '0.7.70.0' }],
    });
    let quits = 0; const killed = [];
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: store.spawn,
      record: row => rows.push(row), quit: () => { quits++; }, kill: target => killed.push(target) });
    assert.ok(await engine.fetchRelease('https://x/api?version=0.7.70'));
    let settled = false;
    engine.quitAndInstall().then(() => { settled = true; }, () => { settled = true; });
    await settle(10);
    assert.equal(quits, 1, 'Yap quits for the held update');
    assert.deepEqual(killed, [], 'the relauncher stays to start the new version');
    assert.equal(settled, false, 'nothing to report: the app is quitting');
    assert.equal(rows.at(-1).outcome, 'restarting');
    assert.equal(rows.at(-1).version, '0.7.71');
  }
  {
    const store = fakeStore({
      relaunch: [{ event: 'relauncher', pid: 4243, outside: false }],
      install: [{ event: 'installing' }, { event: 'installed', state: 'completed', installed: '0.7.70.0' }],
    });
    let quits = 0; const killed = [];
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: store.spawn,
      record: row => rows.push(row), quit: () => { quits++; }, kill: target => killed.push(target) });
    await assert.rejects(engine.quitAndInstall(), error => error.stage === 'deferred');
    assert.deepEqual(killed, [4243]);
    assert.equal(quits, 0);
    assert.deepEqual(rows.slice(-3).map(row => row.outcome), ['relaunch-failed', 'installing', 'install-deferred']);
  }
  console.log('PASS a held install quits Yap for the relauncher, never without one');

  for (const [answer, outcome, relaunch] of [
    [[{ event: 'installing' }, { event: 'installed', state: 'error', installed: '0.7.70.0' }], 'install-failed', [{ event: 'relauncher', pid: 51, outside: true }]],
    [[{ event: 'updates', count: 0, installed: '0.7.70.0', mandatory: false, silent: true }], 'install-nothing', [{ event: 'relauncher', pid: 52, outside: true }]],
    [[{ event: 'installing' }, { event: 'installed', state: 'completed', installed: '0.7.70.0' }], 'install-deferred', [{ event: 'error', stage: 'relaunch', hr: '0x80070005' }]],
  ]) {
    const store = fakeStore({
      check: [{ event: 'updates', count: 1, installed: '0.7.70.0', mandatory: false, silent: true }],
      download: [{ event: 'downloaded', state: 'completed', installed: '0.7.70.0' }],
      relaunch, install: answer,
    });
    const killed = [];
    const engine = createStoreUpdateEngine({ helper: 'store.exe', currentVersion: '0.7.70', storeVersion: async () => '0.7.71', spawn: store.spawn, record: row => rows.push(row),
      quit: () => { throw new Error('must not quit'); }, kill: target => killed.push(target) });
    let now = 5_000_000;
    const timers = [];
    const updater = createUpdater({ engine, feedURL: 'https://yapapp.cc/api/desktop/update', currentVersion: '0.7.70', enabled: true,
      canRestart: () => true, changed: () => {}, quiet: () => true, now: () => now,
      setTimer: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; }, clearTimer: timer => { const i = timers.indexOf(timer); if (i >= 0) timers.splice(i, 1); },
      fetchRelease: engine.fetchRelease, interval: 4 * 3600000, report: () => {} });
    timers.pop().fn();
    await settle();
    for (let round = 0; round < 4 && updater.snapshot().phase !== 'installing'; round++) {
      const next = timers.find(timer => timer.ms === 1000) || timers.find(timer => timer.ms === 60000);
      if (!next) break;
      timers.splice(timers.indexOf(next), 1); now += next.ms; next.fn();
      await settle();
    }
    await settle(10);
    assert.equal(rows.at(-1).outcome, outcome);
    assert.equal(rows.at(-1).failed, failedAt(outcome), `${outcome}: the row says where the update stopped`);
    if (relaunch[0].pid) assert.deepEqual(killed, [relaunch[0].pid], `${outcome}: the relauncher is ended, so a later quit starts nothing`);
    if (outcome === 'install-deferred') assert.ok(rows.some(row => row.outcome === 'relaunch-failed'), 'without a relauncher Yap stays, and the update starts with Yap next time');
    const state = updater.snapshot();
    assert.equal(state.availableVersion, null, `${outcome}: the staged release is dropped`);
    assert.equal(state.phase, 'error');
    assert.ok(timers.some(timer => timer.ms === 5 * 60 * 1000), `${outcome}: checks again in five minutes`);
    updater.dispose();
  }
  console.log('PASS an install Windows did not take over drops the staged release and checks again');

  {
    const failing = ['check-failed', 'download-failed', 'relaunch-failed', 'install-failed', 'install-nothing', 'install-deferred'];
    for (const outcome of failing) assert.ok(failedAt(outcome), `${outcome} names where it stopped`);
    for (const outcome of ['current', 'offered', 'off', 'downloaded', 'installing', 'restarting']) assert.equal(failedAt(outcome), null, `${outcome} is no failure`);
    assert.ok(rows.filter(row => /-failed$|deferred|nothing/.test(row.outcome)).every(row => row.failed === failedAt(row.outcome)), 'every failing row carries it');
    assert.ok(rows.filter(row => !failedAt(row.outcome)).every(row => !('failed' in row)), 'no other row does');
    const known = new Set(require('../license-config.json').steps.ids);
    for (const where of FAILED_AT) assert.ok(known.has('update_failed_' + where), `the setup report knows update_failed_${where}`);
  }
  console.log('PASS a failed update says where it stopped');
})().catch(error => { console.error(error); process.exit(1); });
