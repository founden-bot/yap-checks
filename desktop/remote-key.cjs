const net = require('node:net'), fs = require('node:fs'), crypto = require('node:crypto');

function createRemoteKey({ file, onKey, record = () => {} }) {
  let config = null;
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (typeof raw?.token === 'string' && raw.token.length >= 32) config = raw;
  } catch { /* not set up on this Mac */ }
  const same = (a, b) => {
    const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  };
  const targets = (Array.isArray(config?.targets) ? config.targets : [])
    .filter(t => typeof t?.app === 'string' && typeof t?.host === 'string' && Number.isInteger(t?.port)).slice(0, 8);
  const listens = !!config && Number.isInteger(config.listen) && config.listen > 0 && config.listen < 65536;

  let server = null;
  function listen() {
    if (!listens || server) return;
    server = net.createServer(socket => {
      let buffer = '', trusted = false, down = false;
      socket.setNoDelay(true); socket.setKeepAlive(true, 15000);
      const press = value => { if (value === down) return; down = value; onKey(down); };
      socket.on('data', bytes => {
        buffer += bytes.toString('utf8');
        if (buffer.length > 4096) { socket.destroy(); return; }
        for (let end; (end = buffer.indexOf('\n')) >= 0;) {
          const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
          let message = null;
          try { message = JSON.parse(line); } catch { /* closed below */ }
          if (!trusted) {
            if (same(message?.hello, config.token)) { trusted = true; continue; }
            record('refused'); socket.destroy(); return;
          }
          if (typeof message?.key === 'boolean') { if (message.key) record('received'); press(message.key); }
        }
      });
      socket.on('close', () => press(false));
      socket.on('error', () => {});
    });
    server.on('error', error => { record('listen-failed', error?.code); server = null; });
    server.listen(config.listen);
  }

  const links = new Map();
  function send(index, down) {
    const target = targets[index];
    if (!config || !target) return false;
    let socket = links.get(index);
    if (down) {
      socket?.destroy();
      socket = net.createConnection({ host: target.host, port: target.port });
      socket.setNoDelay(true);
      socket.setTimeout(330000, () => socket.destroy()); // past the 5-minute dictation limit
      socket.on('error', error => record('send-failed', error?.code));
      socket.on('close', () => { if (links.get(index) === socket) links.delete(index); });
      socket.write(JSON.stringify({ hello: config.token }) + '\n');
      links.set(index, socket);
      record('sent');
    }
    if (!socket || socket.destroyed) return false;
    socket.write(JSON.stringify({ key: down }) + '\n');
    if (!down) { socket.end(); links.delete(index); }
    return true;
  }

  return {
    listens,
    viewers: targets.map(t => ({ app: t.app, ...(typeof t.window === 'string' && t.window ? { window: t.window } : {}) })),
    listen,
    send,
    close() { server?.close(); server = null; for (const socket of links.values()) socket.destroy(); links.clear(); },
  };
}

module.exports = { createRemoteKey };
