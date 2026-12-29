const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const path = require('node:path');

if (process.platform !== 'win32') { console.log('SKIP: Windows helpers are tested on Windows.'); process.exit(0); }
const bin = path.join(__dirname, '..', 'native', 'bin', `win32-${process.arch}`);
const hotkeys = path.join(bin, 'hotkeys.exe'), input = path.join(bin, 'input.exe');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const run = (file, args, options = {}) => execFileSync(file, args, { encoding: 'utf8', timeout: 30000, windowsHide: true, ...options });
const children = [];
const overall = setTimeout(() => { console.error('FAIL: the Windows helper test did not finish within 4 minutes'); cleanup(); process.exit(1); }, 240000);
function cleanup() { for (const child of children) { try { child.kill(); } catch {} } }
const flags = { shift: 1 << 17, control: 1 << 18, alt: 1 << 19, command: 1 << 20 };

function desktop(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'windows-desktop.ps1'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    let out = '';
    child.stdout.on('data', bytes => { out += bytes; });
    child.stderr.on('data', bytes => { out += bytes; });
    const timer = setTimeout(() => child.kill(), 90000);
    child.on('exit', code => {
      clearTimeout(timer);
      const line = out.split(/\r?\n/).find(text => text.startsWith('RESULT '));
      if (code !== 0 || !line) return reject(new Error(`windows-desktop.ps1 ${args.join(' ')} exited ${code}:\n${out.slice(-3000)}`));
      const result = JSON.parse(line.slice(7));
      if (result.error) return reject(new Error(`windows-desktop.ps1 ${args.join(' ')}: ${result.error}`));
      resolve(result);
    });
  });
}

async function hotkeyHelper(args) {
  const child = spawn(hotkeys, args, { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  children.push(child);
  const events = []; let buffer = '';
  child.stdout.on('data', bytes => { buffer += bytes; for (let end; (end = buffer.indexOf('\n')) >= 0;) { events.push(JSON.parse(buffer.slice(0, end))); buffer = buffer.slice(end + 1); } });
  for (const started = Date.now(); !events.some(event => event.event === 'ready'); await sleep(20)) {
    if (events.some(event => event.event === 'unavailable')) throw new Error('hotkeys.exe could not listen: ' + JSON.stringify(events));
    if (Date.now() - started > 10000) throw new Error('hotkeys.exe sent no ready event');
  }
  return {
    child, events,
    send: value => child.stdin.write(JSON.stringify(value) + '\n'),
    gestures: () => events.filter(event => event.gesture !== undefined).map(event => event.event + ':' + event.reason),
  };
}

(async () => {
  console.log(run(hotkeys, ['--test']).trim());

  const protocol = await hotkeyHelper(['--test-protocol']);
  protocol.send({ hold: { keyCode: null, flags: flags.control | flags.command }, lock: { keyCode: 49, flags: 0 }, state: 'idle' });
  protocol.send({ testEvent: { type: 12, keyCode: 59, flags: flags.control } });
  protocol.send({ testEvent: { type: 12, keyCode: 55, flags: flags.control | flags.command } });
  protocol.send({ testEvent: { type: 10, keyCode: 49, flags: flags.control | flags.command } });
  protocol.send({ testEvent: { type: 12, keyCode: 55, flags: flags.control } });
  protocol.send({ testEvent: { type: 12, keyCode: 55, flags: flags.control | flags.command } });
  await sleep(300);
  protocol.child.stdin.end();
  assert.deepEqual(protocol.gestures(), ['start:hold-key', 'lock:lock-key', 'stop:locked-toggle']);
  console.log('PASS: protocol start, Space lock and locked toggle through the real Windows handler.');

  const tapping = await hotkeyHelper(['--test-protocol']);
  const ctrlWin = flags.control | flags.command;
  tapping.send({ hold: { keyCode: null, flags: ctrlWin }, lock: { keyCode: 49, flags: 0 }, state: 'idle' });
  tapping.send({ testEvent: { type: 12, keyCode: 59, flags: flags.control } });
  tapping.send({ testEvent: { type: 12, keyCode: 55, flags: ctrlWin } });
  tapping.send({ testEvent: { type: 12, keyCode: 55, flags: flags.control } });
  await sleep(100);
  tapping.send({ state: 'transcribing', gesture: tapping.events.filter(event => event.gesture !== undefined).at(-1).gesture });
  tapping.send({ testEvent: { type: 12, keyCode: 55, flags: ctrlWin } });
  tapping.send({ testEvent: { type: 12, keyCode: 55, flags: flags.control } });
  await sleep(100);
  tapping.send({ state: 'idle', gesture: tapping.events.filter(event => event.gesture !== undefined).at(-1).gesture });
  tapping.send({ testEvent: { type: 12, keyCode: 55, flags: ctrlWin } });
  tapping.send({ testEvent: { type: 12, keyCode: 55, flags: flags.control } });
  await sleep(300);
  tapping.child.stdin.end();
  assert.deepEqual(tapping.gestures(), ['start:hold-key', 'stop:key-release', 'cancel:key-press', 'start:hold-key', 'stop:key-release']);
  console.log('PASS: a press let go at once stops, a press while a dictation is processed cancels it and starts nothing, the next press records.');

  const mike = await hotkeyHelper(['--test-protocol']);
  const last = () => mike.events.filter(event => event.gesture !== undefined).at(-1).gesture;
  mike.send({ hold: { keyCode: null, flags: ctrlWin }, lock: { keyCode: 49, flags: 0 }, state: 'idle' });
  mike.send({ device: { press: true } }); mike.send({ device: { press: false } }); await sleep(100);
  mike.send({ state: 'recording', gesture: last(), locked: true });
  mike.send({ device: { press: true } }); mike.send({ device: { press: false } }); await sleep(100);
  mike.send({ state: 'transcribing', gesture: last() });
  mike.send({ device: { press: true, hold: true } }); await sleep(100);
  mike.send({ state: 'success', gesture: last() }); await sleep(100);
  mike.send({ device: { press: false } }); await sleep(100);
  mike.send({ state: 'idle', gesture: last() });
  mike.send({ device: { press: true } }); await sleep(100);
  mike.send({ state: 'recording', gesture: last(), locked: true });
  mike.send({ device: { finish: true } }); await sleep(300);
  mike.child.stdin.end();
  assert.deepEqual(mike.gestures(), ['start:device', 'lock:device', 'stop:device-press', 'device-waiting:undefined', 'start:device', 'stop:device-release', 'start:device', 'lock:device', 'stop:device-stop']);
  console.log('PASS: SpeechMike Record pressed or held, Stop, and a press while processing that waits, through the real Windows handler.');

  assert.equal(JSON.parse(run(input, ['permissions'])).trusted, true);

  const text = 'Héllo wörld, café 😀, done.';
  const typing = await desktop(['-Scenario', 'typing', '-InputExe', input, '-TextBase64', Buffer.from(text).toString('base64')]);
  console.log('typing:', JSON.stringify(typing));
  assert.ok(typing.notepadFront, 'Notepad came to the front');
  assert.equal(typing.capture.pid, typing.notepad, 'capture reports the app in front');
  assert.equal(typing.typed.status, 'sent', JSON.stringify(typing.typed));
  assert.ok(['edit', 'richedit'].includes(typing.typed.diagnostic.focus), 'Notepad\'s text field has the focus (classic Edit or Windows 11 RichEdit)');
  assert.equal(typing.typed.diagnostic.appKind, 'app', 'Notepad is reported as an app that is neither a browser nor Electron');
  assert.equal(typing.notepadText, text, 'accented and emoji text arrives exactly');
  assert.equal(typing.moved.status, 'focus-changed', 'a changed target is refused');
  assert.ok(typing.menuOpened, 'an Alt tap opened Notepad\'s menu bar');
  assert.equal(typing.menu.status, 'no-text-field', 'nothing is typed into an open menu');
  assert.equal(typing.afterMenu, text, 'the open menu received no keys');
  assert.ok(typing.passwordFront, 'the password box came to the front');
  assert.equal(typing.password.status, 'protected-field', 'a password field is refused');
  assert.equal(typing.passwordText, '');
  console.log('PASS: capture, accented and emoji text typed into Notepad and read back, and refusals for a changed target, an open menu and a password field.');

  const hook = await hotkeyHelper([]);
  hook.send({ hold: { keyCode: null, flags: flags.control | flags.command }, lock: { keyCode: 49, flags: 0 }, state: 'idle' });
  await sleep(200);
  const win = await desktop(['-Scenario', 'hotkeys', '-Keys', 'win']);
  await sleep(300);
  console.log('Ctrl+Win:', JSON.stringify(win), JSON.stringify(hook.gestures()));
  assert.deepEqual(hook.gestures(), ['start:hold-key', 'stop:key-release', 'start:hold-key', 'stop:key-release', 'start:hold-key', 'lock:lock-key', 'stop:locked-toggle']);
  for (const step of ['hold', 'holdCtrlFirst', 'lock']) {
    assert.equal(win[step].win, false, `${step}: the Windows key is not left down`);
    assert.equal(win[step].ctrl, false, `${step}: Ctrl is not left down`);
    assert.equal(win[step].foreground, 'notepad', `${step}: Start stayed closed and Notepad kept the focus`);
    assert.equal(win[step].notepadText, '', `${step}: no key reached Notepad (Space was taken by the lock)`);
  }
  if (win.plainTap.foreground !== 'notepad') console.log(`control: a plain Windows-key tap still opens Start (${win.plainTap.foreground} came to the front).`);
  else console.log('NOTE: a plain Windows-key tap did not change the foreground in this session, so Start staying closed is shown only by Notepad keeping the focus.');
  console.log('PASS: the keyboard hook starts, stops and locks on Ctrl+Win sent by another program; no key stays down and Start stays closed.');

  hook.events.length = 0;
  hook.send({ hold: { keyCode: null, flags: flags.control | flags.alt }, lock: { keyCode: 49, flags: 0 }, state: 'idle' });
  await sleep(200);
  const alt = await desktop(['-Scenario', 'hotkeys', '-Keys', 'alt']);
  await sleep(300);
  console.log('Ctrl+Alt:', JSON.stringify(alt), JSON.stringify(hook.gestures()));
  assert.deepEqual(hook.gestures(), ['start:hold-key', 'stop:key-release', 'start:hold-key', 'stop:key-release']);
  for (const step of ['hold', 'holdCtrlFirst']) {
    assert.equal(alt[step].alt, false, `${step}: Alt is not left down`);
    assert.equal(alt[step].notepadMenu, false, `${step}: Notepad's menu bar stayed closed`);
    assert.equal(alt[step].foreground, 'notepad');
  }
  assert.equal(alt.plainTap.notepadMenu, true, 'control: a plain Alt tap still opens the menu bar');
  assert.equal(alt.lostRelease.alt, false, 'lostRelease: Windows shows Alt up');
  assert.equal(alt.lostRelease.ctrl, false, 'lostRelease: Ctrl is not left down');
  hook.child.stdin.end();
  console.log('PASS: an Alt shortcut leaves the menu bar closed after dictation, while a plain Alt tap still opens it; after an Alt release the hook never heard, Ctrl alone starts no dictation.');
})().then(() => { clearTimeout(overall); cleanup(); process.exit(0); },
  error => { console.error('FAIL:', error.stack || error); clearTimeout(overall); cleanup(); process.exit(1); });
