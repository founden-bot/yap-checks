const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

async function digest(file, end) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file, end === undefined ? {} : { end: end - 1 })) hash.update(chunk);
  return hash;
}

const STORAGE_CODES = new Set(['ENOSPC', 'EDQUOT', 'EROFS', 'EACCES', 'EPERM', 'EBUSY', 'EIO', 'EMFILE', 'ENFILE']);
function failure(message, reason, retryable) { return Object.assign(new Error(message), { reason, retryable }); }
const CONNECTION = 'The speech model could not be downloaded. Check your connection and retry.';

function sources(config) {
  const route = `${config.model}/resolve/${config.revision}/${config.filename}`;
  return ['https://huggingface.co', ...(config.mirrors || [])].map(host => `${host.replace(/\/+$/, '')}/${route}`);
}
const CONNECT_MS = 20000;

async function prepareSpeechModel(config, directory, signal, progress, fetcher = fetch) {
  try {
    await fs.promises.mkdir(directory, { recursive: true });
    const destination = path.join(directory, config.filename);
    const existing = await fs.promises.stat(destination).catch(() => null);
    if (existing?.size === config.bytes && (await digest(destination)).digest('hex') === config.sha256) {
      signal.throwIfAborted(); return destination;
    }
    signal.throwIfAborted();
    const partial = destination + '.partial';
    let lastError = null;
    for (const url of sources(config)) {
      try { return await download(url, config, destination, partial, signal, progress, fetcher); }
      catch (error) {
        if (signal.aborted || error.reason === 'storage') throw error;
        lastError = error;
      }
    }
    throw lastError;
  } catch (error) {
    if (!error.reason && !signal.aborted) error.reason = STORAGE_CODES.has(error.code) ? 'storage' : 'network';
    if (error.retryable === undefined) error.retryable = error.reason === 'network';
    throw error;
  }
}

async function download(url, config, destination, partial, signal, progress, fetcher) {
  let have = (await fs.promises.stat(partial).catch(() => null))?.size ?? 0;
  if (have === config.bytes && (await digest(partial)).digest('hex') === config.sha256) {
    await fs.promises.rename(partial, destination); return destination;
  }
  if (have >= config.bytes) { await fs.promises.rm(partial, { force: true }); have = 0; }
  let hash = have > 0 ? await digest(partial, have) : crypto.createHash('sha256');
  signal.throwIfAborted();
  let response;
  const connection = new AbortController(), cancel = () => connection.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const unanswered = setTimeout(cancel, config.connectMs ?? CONNECT_MS);
  try { response = await fetcher(url, { signal: connection.signal, headers: have > 0 ? { Range: `bytes=${have}-` } : {} }); }
  catch (error) { signal.removeEventListener('abort', cancel); if (signal.aborted) throw error; throw failure(CONNECTION, 'network', true); }
  finally { clearTimeout(unanswered); }
  try { return await receive(response, url, config, destination, partial, signal, progress, have, hash); }
  finally { signal.removeEventListener('abort', cancel); }
}

async function receive(response, url, config, destination, partial, signal, progress, have, hash) {
  const resumed = have > 0 && response.status === 206 && new RegExp(`^bytes ${have}-`).test(response.headers.get('content-range') || '');
  if (!(response.status === 200 || resumed) || !response.body) {
    if (have > 0 && response.status === 416) await fs.promises.rm(partial, { force: true });
    throw failure(CONNECTION, 'server', response.status === 408 || response.status === 416 || response.status === 429 || response.status >= 500);
  }
  if (!resumed) { have = 0; hash = crypto.createHash('sha256'); }
  const handle = await fs.promises.open(partial, resumed ? 'a' : 'w', 0o600);
  let loaded = have, last = 0, invalid = false;
  try {
    try {
      for await (const chunk of response.body) {
        signal.throwIfAborted();
        if (loaded + chunk.length > config.bytes) { invalid = true; throw failure('The speech model download is invalid. Please retry.', 'server', true); }
        await handle.write(chunk);
        hash.update(chunk); loaded += chunk.length;
        if (Date.now() - last > 150 || loaded === config.bytes) { progress({ stage: 'model', loaded, total: config.bytes, language: 'auto' }); last = Date.now(); }
      }
    } catch (error) {
      if (signal.aborted || error.reason || STORAGE_CODES.has(error.code)) throw error;
      throw failure(CONNECTION, 'network', true);
    }
  } finally {
    await handle.close();
    if (invalid) await fs.promises.rm(partial, { force: true });
  }
  if (loaded !== config.bytes) throw failure('The speech model download is incomplete. Please retry.', 'network', true);
  if (hash.digest('hex') !== config.sha256) {
    await fs.promises.rm(partial, { force: true });
    throw failure('The speech model download is incomplete. Please retry.', 'server', true);
  }
  signal.throwIfAborted();
  await fs.promises.rename(partial, destination);
  return destination;
}

module.exports = { prepareSpeechModel, sources };
