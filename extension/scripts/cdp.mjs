// A minimal Chrome DevTools Protocol client over --remote-debugging-pipe. Branded
// Chrome (137 and later) ignores --load-extension; Extensions.loadUnpacked is the
// supported way to load an unpacked build, and it requires the pipe transport.
import { spawn } from 'node:child_process';

// YAP_CHROME: another Chrome, as on the public test machine (.github/workflows there runs google-chrome).
export const CHROME = process.env.YAP_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

// Opera starts itself again at launch and loses the debugging pipe on the way, so it is driven over its debugging port.
export function launchChrome({ userDataDir, args = [], headless = true }) {
  const PORT = 9333;
  const proc = spawn(CHROME, [
    `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', '--enable-unsafe-extension-debugging', `--user-data-dir=${userDataDir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-search-engine-choice-screen', '--disable-sync', '--mute-audio',
    ...(headless ? ['--headless=new'] : []), ...(process.env.CI ? ['--no-sandbox'] : []), ...args, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let nextId = 0, stderr = '';
  const pending = new Map(), listeners = new Set();
  proc.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-20000); });
  const socket = (async () => {
    for (let i = 0; i < 80; i++) {
      try {
        const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
        const ws = new WebSocket(webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('socket')); });
        ws.onclose = () => console.log('the browser closed its debugging socket');
        ws.onmessage = ({ data }) => {
          const message = JSON.parse(data);
          if (message.id && pending.has(message.id)) {
            const { resolve, reject, method } = pending.get(message.id);
            pending.delete(message.id);
            if (message.error) reject(new Error(`${method}: ${message.error.message}`)); else resolve(message.result);
          } else for (const listener of listeners) listener(message);
        };
        return ws;
      } catch { await new Promise((r) => setTimeout(r, 500)); }
    }
    throw new Error('the browser opened no debugging port in 40 s\n' + stderr.slice(-2500));
  })();
  socket.catch(() => {});
  const send = async (method, params = {}, sessionId) => {
    const ws = await socket;
    return new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject, method });
      if (method !== 'Runtime.evaluate') setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method}: no answer in 45 s\n${stderr.slice(-1500)}`)); }, 45000).unref();
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  };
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
