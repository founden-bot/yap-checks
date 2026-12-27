// A screen to share, made of nothing: it answers a standard VNC client and writes down every key it is sent.
import net from 'node:net'; import fs from 'node:fs';
export const seen = []; const W = 640, H = 400;
export function serve(port) {
  const server = net.createServer((socket) => {
    let data = Buffer.alloc(0), want, painted = false; const log = (x) => fs.appendFileSync('out/server.txt', JSON.stringify(x) + '\n');
    const take = (n) => new Promise((r) => { want = { n, r }; pump(); });
    const pump = () => { if (want && data.length >= want.n) { const { n, r } = want; want = null; const part = data.subarray(0, n); data = data.subarray(n); r(part); } };
    socket.on('data', (b) => { data = Buffer.concat([data, b]); pump(); }); socket.on('error', () => {}); socket.on('close', () => log('closed'));
    (async () => {
      // Screen Sharing answers a server that is not Apple's in the oldest dialect (3.3), where the server names the way in.
      socket.write('RFB 003.008\n'); const said = (await take(12)).toString(); log(said);
      if (said.includes('003.003')) socket.write(Buffer.from([0, 0, 0, 2])); else { socket.write(Buffer.from([1, 2])); log({ security: (await take(1))[0] }); }
      socket.write(Buffer.alloc(16, 7)); await take(16); socket.write(Buffer.alloc(4)); log({ shared: (await take(1))[0] });
      const init = Buffer.alloc(24); init.writeUInt16BE(W, 0); init.writeUInt16BE(H, 2); Buffer.from([32, 24, 0, 1, 0, 255, 0, 255, 0, 255, 16, 8, 0, 0, 0, 0]).copy(init, 4);
      const name = Buffer.from('Test screen'); init.writeUInt32BE(name.length, 20); socket.write(Buffer.concat([init, name]));
      for (;;) {
        const type = (await take(1))[0];
        if (type === 0) await take(19); else if (type === 2) { const h = await take(3); const n = h.readUInt16BE(1); const e = await take(4 * n); log({ encodings: Array.from({ length: n }, (_, i) => e.readInt32BE(i * 4)) }); }
        else if (type === 3) { await take(9); if (!painted) { painted = true; const head = Buffer.alloc(16); head.writeUInt16BE(1, 2); head.writeUInt16BE(W, 8); head.writeUInt16BE(H, 10); socket.write(Buffer.concat([head, Buffer.alloc(W * H * 4, 200)])); log('painted'); } }
        else if (type === 4) { const b = await take(7); const row = { down: b[0], sym: b.readUInt32BE(3), at: Date.now() }; seen.push(row); }
        else if (type === 5) await take(5); else if (type === 6) { const h = await take(7); await take(h.readUInt32BE(3)); } else { log({ unknown: type, next: data.subarray(0, 32).toString('hex') }); return; }
      }
    })();
  }); server.listen(port, '127.0.0.1'); return server;
}
export const relay = (from, to) => net.createServer((a) => { const b = net.connect(to, '127.0.0.1'); a.pipe(b); b.pipe(a); a.on('error', () => b.destroy()); b.on('error', () => a.destroy()); }).listen(from, '127.0.0.1');
