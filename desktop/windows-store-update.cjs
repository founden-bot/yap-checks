const { EventEmitter } = require('node:events');
const { releaseIsNewer } = require('./desktop-update.cjs');

const appVersion = value => typeof value === 'string' && /^\d+\.\d+\.\d+(\.\d+)?$/.test(value) ? value.split('.').slice(0, 3).join('.') : null;

class StoreUpdateError extends Error {
  constructor(message, stage, hr) { super(message); this.stage = stage; this.hr = hr; }
}

const FAILURES = {
  'check-failed': 'check', 'download-failed': 'download', 'relaunch-failed': 'relaunch',
  'install-failed': 'install', 'install-nothing': 'nothing', 'install-deferred': 'deferred',
};
const FAILED_AT = [...Object.values(FAILURES), 'restart'];
const failedAt = outcome => FAILURES[outcome] || null;

async function readStoreVersion({ productId, identityName, arch, fetcher = fetch, signal }) {
  if (!productId || !identityName) throw new StoreUpdateError('The Microsoft Store product is not configured.', 'catalog');
  const url = `https://displaycatalog.mp.microsoft.com/v7.0/products/${encodeURIComponent(productId)}?market=US&languages=en-US`;
  const response = await fetcher(url, { cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000) });
  if (!response.ok) throw new StoreUpdateError(`The Microsoft Store catalog answered HTTP ${response.status}.`, 'catalog', String(response.status));
  const product = (await response.json())?.Product;
  const prefix = identityName + '_', suffix = '_' + arch + '_';
  let best = null;
  for (const sku of product?.DisplaySkuAvailabilities || []) for (const item of sku?.Sku?.Properties?.Packages || []) {
    const name = typeof item?.PackageFullName === 'string' ? item.PackageFullName : '';
    if (!name.startsWith(prefix) || !name.includes(suffix)) continue;
    const version = appVersion(name.slice(prefix.length).split('_')[0]);
    if (version && (!best || releaseIsNewer(version, best))) best = version;
  }
  if (!best) throw new StoreUpdateError('The Microsoft Store catalog lists no package for this computer.', 'catalog');
  return best;
}

function createStoreUpdateEngine({ helper, currentVersion, spawn = require('node:child_process').spawn,
  storeVersion = () => Promise.reject(new StoreUpdateError('The Microsoft Store catalog is not available.', 'catalog')),
  record = () => {}, pid = process.pid, quit = () => {}, kill = target => process.kill(target) }) {
  const engine = new EventEmitter();
  let busy = false, installing = null, offered = null;
  function run(mode, { signal, onLine = () => {}, args = [] } = {}) {
    return new Promise((resolve, reject) => {
      let child;
      try { child = spawn(helper, [mode, ...args], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); }
      catch (error) { reject(new StoreUpdateError('The Microsoft Store helper could not start.', 'spawn', error?.code)); return; }
      let buffer = '', last = null, settled = false;
      const finish = (fn, value) => { if (!settled) { settled = true; signal?.removeEventListener('abort', abort); fn(value); } };
      const abort = () => { try { child.kill(); } catch {} finish(reject, new StoreUpdateError('Checking the Microsoft Store was cancelled.', 'cancelled')); };
      signal?.addEventListener('abort', abort, { once: true });
      child.on('error', error => finish(reject, new StoreUpdateError('The Microsoft Store helper could not start.', 'spawn', error?.code)));
      child.stdout.on('data', bytes => {
        buffer += bytes.toString();
        for (let end; (end = buffer.indexOf('\n')) >= 0;) {
          const line = buffer.slice(0, end).trim(); buffer = buffer.slice(end + 1);
          try { const event = JSON.parse(line); if (event && typeof event.event === 'string') { last = event; onLine(event); } } catch { /* not a result line */ }
        }
      });
      child.on('exit', code => {
        if (last?.event === 'error') finish(reject, failure(mode, last));
        else if (last) finish(resolve, last);
        else finish(reject, new StoreUpdateError(`The Microsoft Store helper ended without an answer (exit ${code}).`, mode, code));
      });
    });
  }
  function failure(mode, event) {
    const stage = typeof event.stage === 'string' ? event.stage.slice(0, 20) : mode;
    const hr = typeof event.hr === 'string' ? event.hr.slice(0, 12) : undefined;
    if (stage === 'not-silent') return new StoreUpdateError('Automatic app updates are off in the Microsoft Store, so Yap updates when the Store installs it.', 'off');
    return new StoreUpdateError(`The Microsoft Store could not ${mode === 'check' ? 'check for' : mode} the update (${stage} ${hr || ''}).`.replace(' )', ')'), stage, hr);
  }
  let lastOutcome = null;
  const note = (outcome, extra = {}) => {
    if (outcome === 'current' && lastOutcome === 'current') return;
    lastOutcome = outcome;
    const failed = failedAt(outcome);
    try { record({ outcome, ...extra, ...(failed ? { failed } : {}) }); } catch {}
  };

  async function fetchRelease(url, signal) {
    const baseline = new URL(url).searchParams.get('version') || currentVersion;
    let answer;
    try { answer = await run('check', { signal }); }
    catch (error) { if (error.stage !== 'cancelled') note('check-failed', { stage: error.stage, hr: error.hr }); throw error; }
    if (answer.event !== 'updates' || !Number.isInteger(answer.count) || answer.count === 0) { note('current'); return null; }
    let version;
    try { version = await storeVersion({ signal }); }
    catch (error) {
      const failed = error instanceof StoreUpdateError ? error : new StoreUpdateError('The Microsoft Store catalog could not be read.', 'catalog', error?.name);
      if (!signal?.aborted) note('check-failed', { stage: failed.stage, hr: failed.hr });
      throw failed;
    }
    if (!releaseIsNewer(version, baseline)) { note('current'); return null; }
    if (answer.silent !== true) { note('off', { version }); throw failure('check', { stage: 'not-silent' }); }
    note('offered', { version });
    offered = version;
    return { name: version, notes: '' };
  }

  engine.setFeedURL = () => {};
  engine.checkForUpdates = () => {
    if (busy || installing) return;
    busy = true;
    run('download').then(answer => {
      busy = false;
      const version = offered;
      if (answer.event === 'updates' && answer.count === 0) { engine.emit('update-not-available'); return; }
      if (answer.event !== 'downloaded' || answer.state !== 'completed' || !version) {
        note('download-failed', { stage: answer.state || answer.event });
        engine.emit('error', new StoreUpdateError(`The Microsoft Store could not download the update (${answer.state || answer.event}).`, 'download'));
        return;
      }
      note('downloaded', { version });
      engine.emit('update-downloaded', {}, '', version);
    }, error => {
      busy = false;
      note('download-failed', { stage: error.stage, hr: error.hr });
      engine.emit('error', error);
    });
  };
  engine.quitAndInstall = () => {
    if (installing) return installing;
    installing = (async () => {
      let relauncher = null;
      try {
        const answer = await run('relaunch', { args: [String(pid)] });
        if (answer.event === 'relauncher' && Number.isInteger(answer.pid) && answer.pid > 0) {
          if (answer.outside === true) relauncher = answer.pid;
          else { try { kill(answer.pid); } catch {} note('relaunch-failed', { stage: 'inside' }); }
        }
      } catch (error) { note('relaunch-failed', { stage: error.stage, hr: error.hr }); }
      const stopRelauncher = () => { if (relauncher) { try { kill(relauncher); } catch {} relauncher = null; } };
      let answer;
      try { answer = await run('install', { onLine: event => { if (event.event === 'installing') note('installing', { version: offered || undefined }); } }); }
      catch (error) { stopRelauncher(); note('install-failed', { stage: error.stage, hr: error.hr }); throw error; }
      if (answer.event === 'updates') {
        stopRelauncher(); note('install-nothing');
        throw new StoreUpdateError('The Microsoft Store has no update to install right now.', 'install');
      }
      if (answer.state !== 'completed') {
        stopRelauncher(); note('install-failed', { stage: answer.state });
        throw new StoreUpdateError(`The Microsoft Store could not install the update (${answer.state}).`, 'install');
      }
      if (relauncher) {
        note('restarting', { version: offered || undefined });
        quit();
        return new Promise(() => {});
      }
      note('install-deferred', { version: offered || undefined });
      throw new StoreUpdateError('The update is installed and starts with Yap next time.', 'deferred');
    })().finally(() => { installing = null; });
    return installing;
  };
  engine.fetchRelease = fetchRelease;
  return engine;
}

module.exports = { createStoreUpdateEngine, readStoreVersion, appVersion, StoreUpdateError, failedAt, FAILED_AT };
