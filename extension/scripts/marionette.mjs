// Minimal Marionette client (Firefox's privileged remote protocol, TCP, length-prefixed JSON).
import net from 'node:net';

export async function connectMarionette(port, { attempts = 80 } = {}) {
  let socket;
  for (let i = 0; i < attempts; i++) {
    try {
      socket = await new Promise((resolve, reject) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => resolve(s)); s.once('error', reject); });
      break;
    } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  if (!socket) throw new Error('Marionette did not come up');
  // Firefox counts a message in bytes, so it is cut in bytes too: a page text with “quotes” has more of them than letters.
  let buffer = Buffer.alloc(0), nextId = 0;
  const pending = new Map();
  let greeted;
  const hello = new Promise((resolve) => { greeted = resolve; });
  socket.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(':');
      if (colon < 0) return;
      const length = Number(buffer.subarray(0, colon).toString());
      if (buffer.length < colon + 1 + length) return;
      const body = buffer.subarray(colon + 1, colon + 1 + length).toString('utf8');
      buffer = buffer.subarray(colon + 1 + length);
      const message = JSON.parse(body);
      if (Array.isArray(message)) {
        const [, id, error, result] = message;
        const entry = pending.get(id);
        pending.delete(id);
        if (entry) error ? entry.reject(new Error(`${entry.name}: ${error.error}: ${error.message}`)) : entry.resolve(result);
      } else greeted(message);
    }
  });
  await hello;
  const send = (name, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    const late = setTimeout(() => { pending.delete(id); reject(new Error(`${name}: no answer in 60 s`)); }, 60000);
    pending.set(id, { name, resolve: (value) => { clearTimeout(late); resolve(value); }, reject: (error) => { clearTimeout(late); reject(error); } });
    const body = JSON.stringify([0, id, name, params]);
    socket.write(`${Buffer.byteLength(body)}:${body}`);
  });
  const api = {
    send,
    close: () => socket.destroy(),
    session: () => send('WebDriver:NewSession', { capabilities: {} }),
    context: (value) => send('Marionette:SetContext', { value }),
    async run(script, args = [], sandbox = 'default') { const r = await send('WebDriver:ExecuteScript', { script, args, newSandbox: false, sandbox }); return r?.value; },
    async runAsync(script, args = []) { const r = await send('WebDriver:ExecuteAsyncScript', { script, args, newSandbox: false }); return r?.value; },
  };
  return api;
}
