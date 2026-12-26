// A minimal Chrome DevTools Protocol client over --remote-debugging-pipe. Branded
// Chrome (137 and later) ignores --load-extension; Extensions.loadUnpacked is the
// supported way to load an unpacked build, and it requires the pipe transport.
import { spawn } from 'node:child_process';

// YAP_CHROME: another Chrome, as on the public test machine (.github/workflows there runs google-chrome).
export const CHROME = process.env.YAP_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function launchChrome({ userDataDir, args = [], headless = true }) {
  const proc = spawn(CHROME, [
    '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${userDataDir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-search-engine-choice-screen', '--disable-sync', '--mute-audio',
    ...(headless ? ['--headless'] : []), ...(process.env.CI ? ['--no-sandbox'] : []), ...args, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  const writer = proc.stdio[3], reader = proc.stdio[4];
  let nextId = 0, buffer = Buffer.alloc(0);
  const pending = new Map(), listeners = new Set();
  let stderr = '';
  proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-20000); });
  reader.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    let end;
    while ((end = buffer.indexOf(0)) >= 0) {
      const message = JSON.parse(buffer.subarray(0, end).toString('utf8'));
      buffer = buffer.subarray(end + 1);
      if (message.id && pending.has(message.id)) {
        const { resolve, reject, method } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(new Error(`${method}: ${message.error.message}`)); else resolve(message.result);
      } else for (const listener of listeners) listener(message);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject, method });
    writer.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
  return {
    proc, send,
    stderr: () => stderr,
    on(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async close() {
      try { await Promise.race([send('Browser.close'), new Promise((r) => setTimeout(r, 3000))]); } catch {}
      if (proc.exitCode === null) proc.kill('SIGKILL');
    },
  };
}

/** Evaluates an expression in a target session and returns its value. */
export async function evaluate(cdp, sessionId, expression) {
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (exceptionDetails) throw new Error(`evaluate failed: ${exceptionDetails.exception?.description || exceptionDetails.text}`);
  return result.value;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor(check, { timeout = 30000, interval = 250, label = 'condition' } = {}) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await check();
    if (last) return last;
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}`);
}
