const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const healthLog = require('../health-log.cjs');
const { previousEnd } = healthLog;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yap-run-ends-'));
const file = path.join(dir, 'health', 'events.json');
try {
  assert.equal(previousEnd([]), null, 'a first start has no earlier run');
  assert.equal(previousEnd([{ event: 'sample' }]), null, 'no launch kept: the log cannot say');
  assert.equal(previousEnd([{ event: 'launch' }, { event: 'shutdown' }]), 'clean');
  assert.equal(previousEnd([{ event: 'launch' }, { event: 'session-end' }, { event: 'key-watcher', outcome: 'stopped' }]), 'clean',
    'Windows ending the session, then the key watcher ending a moment before Yap');
  assert.equal(previousEnd([{ event: 'launch' }, { event: 'shutdown' }, { event: 'launch' }, { event: 'sample' }]), 'unexpected',
    'only the last run counts');
  assert.equal(previousEnd([{ event: 'launch' }, { event: 'renderer-replaced' }]), 'unexpected');

  const log = healthLog(file);
  log.record({ event: 'launch', at: 1 });
  for (let i = 0; i < 480; i++) log.record({ event: 'sample', at: i + 2 });
  assert.equal(previousEnd(log.entries()), 'unexpected');
  log.recordNow({ event: 'session-end', at: 999 });
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.at(-1).event, 'session-end');
  assert.equal(previousEnd(healthLog(file).entries()), 'clean', 'the next start reads the session end');

  const next = healthLog(file);
  next.recordNow({ event: 'launch', at: 1000 });
  next.recordNow({ event: 'sample', at: 1001 });
  assert.equal(previousEnd(healthLog(file).entries()), 'unexpected');
  console.log('run ends: crash, quit, update and Windows session end told apart; launch kept over a long run');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
