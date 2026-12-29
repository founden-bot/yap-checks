
export const PHILIPS_VENDOR = 0x0911;
const VENDOR_PAGE = 0xffa0, GAMEPAD_PAGE = 0x01, GAMEPAD_USAGE = 0x04;
const Command = {
  SET_LED: 0x02, SET_EVENT_MODE: 0x0d, BUTTON: 0x80, IS_PREMIUM: 0x83, CODE_SM3: 0x87, CODE_SMP: 0x8b,
  GET_EVENT_MODE: 0x8d, FIRMWARE: 0x91, WIRELESS: 0x94, CODE_SO: 0x96, MOTION: 0x9e,
};
const REQUEST_MS = 1500;

export const EVENT_BUTTONS = Object.freeze({
  scanEnd: 1 << 0, f1: 1 << 1, f2: 1 << 2, f3: 1 << 3, f4: 1 << 4, command: 1 << 5, scanSuccess: 1 << 7,
  record: 1 << 8, stop: 1 << 9, play: 1 << 10, forward: 1 << 11, rewind: 1 << 12, eol: 1 << 13, insert: 1 << 14,
  instruction: 1 << 15,
});
export const BROWSER_BUTTONS = Object.freeze({
  rewind: 1 << 0, play: 1 << 1, forward: 1 << 2, insert: 1 << 4, record: 1 << 5, command: 1 << 6, instruction: 1 << 9,
  f1: 1 << 10, f2: 1 << 11, f3: 1 << 12, f4: 1 << 13, eol: 1 << 14,
});
export const MODES = Object.freeze(['event', 'keyboard', 'browser', 'windows-speech', 'dragon-mac', 'dragon-windows']);

const FAMILIES = [
  [[3200, 3210, 3220], 'SpeechMike III'], [[3300, 3310], 'SpeechMike III Barcode'],
  [[3500, 3510, 3520], 'SpeechMike Premium'], [[3600, 3610], 'SpeechMike Premium Barcode'],
  [[3700, 3710, 3720], 'SpeechMike Premium Touch'], [[3800, 3810], 'SpeechMike Premium Touch Barcode'],
  [[4000, 4010], 'SpeechMike Premium Air'], [[5000], 'SpeechMike Ambient'], [[6001], 'SpeechOne'],
];
const INTERNATIONAL_SLIDERS = new Set([3210, 3310, 3510, 3610, 3710, 3810, 4010]);
const PHILIPS_SLIDERS = new Set([3220, 3520, 3720]);
const SLIDER_POSITIONS = {
  international: EVENT_BUTTONS.record | EVENT_BUTTONS.stop | EVENT_BUTTONS.play | EVENT_BUTTONS.rewind,
  philips: EVENT_BUTTONS.forward | EVENT_BUTTONS.stop | EVENT_BUTTONS.play | EVENT_BUTTONS.rewind,
};
export function describeCode(code, fallback = 'SpeechMike') {
  const family = FAMILIES.find(([codes]) => codes.includes(code))?.[1];
  return family ? `${family} ${code === 6001 ? 6000 : code}` : fallback;
}
export function sliderOf(code) {
  return INTERNATIONAL_SLIDERS.has(code) ? 'international' : PHILIPS_SLIDERS.has(code) ? 'philips' : null;
}

export function microphoneFor(inputs, product = '') {
  const named = (inputs || []).filter(input => input && typeof input.label === 'string' && input.label);
  const wanted = String(product || '').trim().toLowerCase();
  return named.find(input => /\(0911:[0-9a-f]{4}\)/i.test(input.label))
    ?? (wanted ? named.find(input => input.label.toLowerCase().includes(wanted)) : null)
    ?? named.find(input => /speech\s*mike|speech\s*one/i.test(input.label))
    ?? null;
}

export function roleOf(hidDevice) {
  if (hidDevice?.vendorId !== PHILIPS_VENDOR) return null;
  const collections = Array.isArray(hidDevice.collections) ? hidDevice.collections : [];
  const ids = collection => (collection.inputReports || []).map(report => report.reportId ?? 0);
  const vendor = collections.find(c => c.usagePage === VENDOR_PAGE && c.usage === 1);
  const gamepad = collections.find(c => c.usagePage === GAMEPAD_PAGE && c.usage === GAMEPAD_USAGE);
  if (!vendor && !gamepad) return null;
  return { vendor: !!vendor, gamepad: !!gamepad, gamepadReports: gamepad ? ids(gamepad) : [], vendorReports: vendor ? ids(vendor) : [] };
}

export function transitions(table, before, after) {
  const changed = [];
  for (const down of [false, true]) {
    for (const [button, bit] of Object.entries(table)) {
      const was = (before & bit) !== 0, is = (after & bit) !== 0;
      if (was !== is && is === down) changed.push({ button, down });
    }
  }
  return changed;
}

export function lightReport(listening) {
  const data = new Uint8Array(9);
  data[0] = Command.SET_LED;
  if (listening) data[6] = 3 << 2;
  return data;
}

export function createDictationDevices({ hid, onButton = () => {}, onChange = () => {}, log = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const devices = new Map(); // HIDDevice -> entry
  let nextId = 1, started = false, lit = null;
  const publicList = () => [...devices.values()].filter(entry => entry.ready).map(entry => ({
    id: entry.id, name: entry.name, product: entry.hidDevice.productName || '', code: entry.code, mode: entry.mode, slider: entry.slider, buttons: entry.buttons,
  }));
  const changed = () => { try { onChange(publicList()); } catch {} };

  async function send(entry, data) {
    try { await entry.hidDevice.sendReport(0, data); return true; }
    catch (error) { log('send-failed', error?.name); return false; }
  }
  function request(entry, command, input = []) {
    if (entry.pending.has(command)) return Promise.resolve(null);
    return new Promise(resolve => {
      const timer = setTimer(() => { entry.pending.delete(command); resolve(null); }, REQUEST_MS);
      entry.pending.set(command, data => { clearTimer(timer); entry.pending.delete(command); resolve(data); });
      const bytes = new Uint8Array(9); bytes[0] = command; input.forEach((value, index) => { bytes[index + 1] = value; });
      void send(entry, bytes).then(sent => { if (!sent) entry.pending.get(command)?.(null); });
    });
  }
  async function deviceCode(entry) {
    let answer = await request(entry, Command.IS_PREMIUM);
    if (!answer) return 0;
    if (answer.getUint8(8) & 0x80) {
      answer = await request(entry, Command.CODE_SMP);
      if (!answer) return 0;
      if (answer.getUint8(1)) {
        answer = await request(entry, Command.CODE_SO);
        return answer ? answer.getUint16(7) : 0;
      }
      let code = Math.max(answer.getUint16(2), answer.getUint16(4), answer.getUint16(6));
      if (code === 4000 || code === 4010) {
        const firmware = await request(entry, Command.FIRMWARE);
        if (firmware && firmware.getUint8(5) === 6) {
          const ambient = await request(entry, Command.CODE_SO);
          if (ambient && ambient.getUint16(5)) code = ambient.getUint16(5);
        }
      }
      return code;
    }
    answer = await request(entry, Command.CODE_SM3);
    return answer ? answer.getUint16(7) : 0;
  }

  function buttonsOf(entry, bits, table) {
    let mask = bits;
    const positions = entry.slider && table === EVENT_BUTTONS ? SLIDER_POSITIONS[entry.slider] : 0;
    if (positions && !entry.seen) { entry.bits = (entry.bits & ~positions) | (mask & positions); }
    entry.seen = true;
    const changes = transitions(table, entry.bits, mask);
    entry.bits = mask;
    for (const change of changes) {
      const held = entry.slider === 'international' && table === EVENT_BUTTONS && change.button === 'record';
      try { onButton({ device: entry.id, name: entry.name, product: entry.hidDevice.productName || '', button: change.button, down: change.down, held }); } catch {}
    }
  }
  function report(entry, event) {
    const data = event.data;
    if (!data || !data.byteLength) return;
    const reportId = event.reportId ?? 0;
    if (entry.role.gamepad && (!entry.role.vendor || (entry.role.gamepadReports.includes(reportId) && !entry.role.vendorReports.includes(reportId)))) {
      if (data.byteLength >= 2) buttonsOf(entry, data.getUint16(0, true), BROWSER_BUTTONS);
      return;
    }
    const command = data.getUint8(0);
    if (command === Command.BUTTON && data.byteLength >= 9) { buttonsOf(entry, data.getUint16(7, true), EVENT_BUTTONS); return; }
    entry.pending.get(command)?.(data);
  }

  async function add(hidDevice) {
    if (devices.has(hidDevice)) return;
    const role = roleOf(hidDevice);
    if (!role) return;
    const entry = { id: nextId++, hidDevice, role, pending: new Map(), bits: 0, seen: false, ready: false,
      code: 0, name: hidDevice.productName || 'SpeechMike', mode: role.vendor ? null : 'browser', slider: null, buttons: role.vendor ? 'event' : 'browser' };
    entry.listener = event => report(entry, event);
    devices.set(hidDevice, entry);
    try {
      hidDevice.addEventListener('inputreport', entry.listener);
      if (!hidDevice.opened) await hidDevice.open();
    } catch (error) {
      log('open-failed', error?.name);
      hidDevice.removeEventListener?.('inputreport', entry.listener);
      devices.delete(hidDevice);
      return;
    }
    if (role.vendor) {
      try { entry.code = await deviceCode(entry); } catch { entry.code = 0; }
      entry.slider = sliderOf(entry.code);
      entry.name = describeCode(entry.code, entry.name);
      let mode = null;
      try { mode = await request(entry, Command.GET_EVENT_MODE); entry.mode = mode ? MODES[mode.getInt8(8)] ?? null : null; } catch { entry.mode = null; }
      entry.buttons = entry.mode === 'browser' ? 'browser' : entry.mode && entry.mode !== 'event' ? 'keys' : 'event';
      await send(entry, lightReport(false));
    }
    if (!devices.has(hidDevice)) return;
    entry.ready = true;
    log('connected', entry.code || hidDevice.productId, entry.mode);
    changed();
  }
  function remove(hidDevice) {
    const entry = devices.get(hidDevice);
    if (!entry) return;
    devices.delete(hidDevice);
    hidDevice.removeEventListener?.('inputreport', entry.listener);
    for (const answer of entry.pending.values()) answer(null);
    for (const change of transitions(entry.role.vendor ? EVENT_BUTTONS : BROWSER_BUTTONS, entry.bits, 0)) {
      try { onButton({ device: entry.id, name: entry.name, button: change.button, down: false, held: false, gone: true }); } catch {}
    }
    if (lit === entry.id) lit = null;
    changed();
  }
  const onConnect = event => { void add(event.device); };
  const onDisconnect = event => remove(event.device);

  return {
    async start() {
      if (started || !hid) return;
      started = true;
      hid.addEventListener('connect', onConnect);
      hid.addEventListener('disconnect', onDisconnect);
      let found = [];
      try { found = await hid.getDevices(); } catch (error) { log('list-failed', error?.name); }
      await Promise.all(found.map(add));
    },
    async stop() {
      if (!started) return;
      started = false;
      hid.removeEventListener('connect', onConnect);
      hid.removeEventListener('disconnect', onDisconnect);
      await this.light(null);
      for (const hidDevice of [...devices.keys()]) { remove(hidDevice); try { await hidDevice.close(); } catch {} }
    },
    list: publicList,
    async light(id) {
      if (id === lit) return;
      const previous = lit; lit = id;
      const source = [...devices.values()].find(entry => entry.id === id);
      const targets = entry => entry.role.vendor && (entry.id === id || (source && !source.role.vendor && entry.hidDevice.productId === source.hidDevice.productId));
      const was = [...devices.values()].find(entry => entry.id === previous);
      for (const entry of devices.values()) {
        const on = id !== null && targets(entry);
        const off = previous !== null && entry.role.vendor && (entry.id === previous || (was && !was.role.vendor && entry.hidDevice.productId === was.hidDevice.productId));
        if (on || off) await send(entry, lightReport(on));
      }
    },
    async setMode(id, mode) {
      const entry = [...devices.values()].find(item => item.id === id && item.role.vendor);
      const index = MODES.indexOf(mode);
      if (!entry || index < 0) return false;
      const bytes = new Uint8Array(9); bytes[0] = Command.SET_EVENT_MODE; bytes[8] = index;
      if (!await send(entry, bytes)) return false;
      const answer = await request(entry, Command.GET_EVENT_MODE);
      try { entry.mode = answer ? MODES[answer.getInt8(8)] ?? mode : mode; } catch { entry.mode = mode; }
      entry.buttons = entry.mode === 'browser' ? 'browser' : entry.mode !== 'event' ? 'keys' : 'event';
      changed();
      return entry.mode === mode;
    },
  };
}
