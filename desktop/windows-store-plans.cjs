const fs = require('node:fs');

const MINUTE = 60000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const GRACE = DAY, LASTING = 30 * DAY, UNCONFIRMED = 3 * DAY;
const FOREVER = Date.UTC(2100, 0, 1);
const PAID = ['active', 'trialing', 'pro'];
const MANAGE_URL = 'https://account.microsoft.com/services';
const OUTCOMES = ['completed', 'owned', 'cancelled', 'network', 'failed'];
const NOTICES = {
  completed: '', owned: '', cancelled: '',
  network: 'Could not reach the Microsoft Store. Check your connection and try again.',
  failed: 'The Microsoft Store could not complete this. Nothing was charged. Please try again.',
  unavailable: 'This plan is not available right now. Please try again shortly.',
};

function ownedPlan(items, products, now) {
  const planOf = id => Object.keys(products).find(plan => products[plan] === id) || null;
  const mine = (Array.isArray(items) ? items : []).filter(row => row?.active === true && planOf(row.id));
  if (!mine.length) return null;
  const lasting = mine.find(row => planOf(row.id) === 'lifetime' || !(row.until > 0) || row.until >= FOREVER);
  if (lasting) return { plan: planOf(lasting.id), until: null, seenAt: now };
  const longest = mine.sort((a, b) => b.until - a.until)[0];
  return { plan: planOf(longest.id), until: longest.until, seenAt: now };
}

function askStore(helper, mode, { spawn = require('node:child_process').spawn, timers = globalThis, timeout = 75000 } = {}) {
  return new Promise(resolve => {
    let child, timer, output = '', done = false;
    const finish = value => { if (done) return; done = true; timers.clearTimeout(timer); resolve(value); };
    try { child = spawn(helper, [mode], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); }
    catch (error) { resolve({ event: 'error', stage: 'spawn', hr: String(error?.code || '') }); return; }
    timer = timers.setTimeout(() => { try { child.kill(); } catch {} finish({ event: 'error', stage: 'timeout', hr: '' }); }, timeout);
    child.on('error', error => finish({ event: 'error', stage: 'spawn', hr: String(error?.code || '') }));
    child.stdout.on('data', bytes => { if (output.length < 200000) output += bytes.toString(); });
    child.on('close', code => {
      try { const answer = JSON.parse(output.trim().split('\n').pop()); finish(answer && typeof answer.event === 'string' ? answer : { event: 'error', stage: 'answer', hr: '' }); }
      catch { finish({ event: 'error', stage: 'exit', hr: String(code) }); }
    });
  });
}

function createStorePlans({ licensing, products, helper, buyer, file, safeStorage, window: ownerWindow = () => null, openExternal, changed = () => {}, purchaseEnded = () => {}, record = () => {},
  ask = mode => askStore(helper, mode), now = Date.now, timers = globalThis, pollMs = 500, settleMs = [0, 4000, 15000, 60000] }) {
  let owned = null, offers = [], buying = null, checking = false, notice = '', disposed = false, timer = null, poller = null, asking = null, askedAt = 0;
  try { if (safeStorage.isEncryptionAvailable() && fs.existsSync(file)) { const read = JSON.parse(safeStorage.decryptString(fs.readFileSync(file))); if (products[read?.plan] && Number.isFinite(read.seenAt)) owned = { plan: read.plan, until: Number.isFinite(read.until) ? read.until : null, seenAt: read.seenAt, unconfirmed: read.unconfirmed === true }; } } catch { /* the Store is asked again below */ }
  const keep = () => {
    try {
      if (!owned) { fs.rmSync(file, { force: true }); return; }
      if (!safeStorage.isEncryptionAvailable()) return;
      fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(owned)), { mode: 0o600 }); fs.renameSync(file + '.tmp', file);
    } catch { /* kept for this run; the Store is asked again at the next launch */ }
  };
  const holds = plan => !!plan && (plan.unconfirmed ? now() < plan.seenAt + UNCONFIRMED : plan.until ? now() < plan.until + GRACE : now() < plan.seenAt + LASTING);
  const current = () => (holds(owned) ? owned : null);

  function snapshot() {
    const base = licensing.snapshot(), plan = current();
    if (PAID.includes(base.state) || base.state === 'preview') return { ...base, storePlan: null, offers: [], buying: null, storeChecking: false, storeNotice: '' };
    if (plan) return { ...base, allowed: true, state: 'active', plan: plan.plan, until: plan.until, cancelAtEnd: false, tryEnded: false, tryEndedBy: null,
      storePlan: { plan: plan.plan, until: plan.until }, offers: [], buying, storeChecking: checking, storeNotice: notice };
    return { ...base, storePlan: null, offers: offers.map(({ plan: name, price }) => ({ plan: name, price })), buying, storeChecking: checking, storeNotice: notice };
  }

  function check() {
    if (disposed) return Promise.resolve();
    return asking ??= (async () => {
      askedAt = now();
      const licences = await ask('licences');
      if (disposed) return null;
      if (licences.event === 'licences') {
        const seen = ownedPlan(licences.items, products, now());
        if (seen) { owned = seen; keep(); } else if (owned && !holds(owned)) { owned = null; keep(); }
      }
      if (!current() && !PAID.includes(licensing.snapshot().state)) {
        const sale = await ask('products');
        if (disposed) return null;
        if (sale.event === 'products') offers = Object.keys(products).map(plan => {
          const row = (sale.items || []).find(item => item?.id === products[plan]);
          const price = plan === 'lifetime' ? row?.price : row?.recurring || row?.price;
          return row?.storeId && price ? { plan, storeId: row.storeId, price } : null;
        }).filter(Boolean);
        record({ outcome: sale.event === 'products' ? 'products' : 'products-refused', stage: sale.stage, hr: sale.hr, count: offers.length });
      }
      return licences;
    })().finally(() => { asking = null; if (!disposed) { schedule(); changed(); } });
  }
  function schedule() {
    timers.clearTimeout(timer);
    const ends = owned?.until ? owned.until + MINUTE - now() : Infinity;
    timer = timers.setTimeout(() => { void check(); }, Math.min(12 * HOUR, Math.max(MINUTE, ends > 0 ? ends : 12 * HOUR)));
    timer?.unref?.();
  }

  function openPurchase(storeId) {
    return new Promise(resolve => {
      let node;
      try {
        node = buyer();
        const handle = ownerWindow();
        const hr = handle ? node.begin(storeId, handle) : -1;
        if (hr !== 0) { resolve({ outcome: 'failed', hr: '0x' + (hr >>> 0).toString(16).toUpperCase() }); return; }
      } catch (error) { resolve({ outcome: 'failed', hr: String(error?.code || error?.message || error).slice(0, 80) }); return; }
      const look = () => {
        if (disposed) { resolve({ outcome: 'closed', hr: '' }); return; }
        let answer;
        try { answer = node.poll(); } catch (error) { resolve({ outcome: 'failed', hr: String(error?.message || error).slice(0, 80) }); return; }
        if (answer === null) { poller = timers.setTimeout(look, pollMs); return; }
        try { const { status, error } = JSON.parse(answer); resolve({ outcome: OUTCOMES[status] || 'failed', hr: error }); }
        catch { resolve({ outcome: 'failed', hr: '' }); }
      };
      look();
    });
  }
  async function buy(plan) {
    if (disposed || buying || !products[plan]) return snapshot();
    const offer = offers.find(row => row.plan === plan);
    if (!offer) { notice = NOTICES.unavailable; purchaseEnded('unavailable', plan); changed(); return snapshot(); }
    buying = plan; notice = ''; changed();
    const { outcome, hr } = await openPurchase(offer.storeId);
    if (disposed) return snapshot();
    record({ outcome: 'purchase-' + outcome, hr, plan });
    notice = NOTICES[outcome] ?? NOTICES.failed;
    if (outcome === 'completed' || outcome === 'owned') {
      if (!current()) { owned = { plan, until: null, seenAt: now(), unconfirmed: true }; keep(); }
    }
    buying = null;
    try { purchaseEnded(outcome === 'owned' ? 'completed' : outcome, plan); } catch { /* the report never stops a purchase */ }
    changed();
    if (outcome === 'completed' || outcome === 'owned') void confirm();
    return snapshot();
  }
  async function confirm() {
    for (const wait of settleMs) {
      if (wait) await new Promise(resolve => { const handle = timers.setTimeout(resolve, wait); handle?.unref?.(); });
      if (disposed) return;
      await check();
      if (owned && !owned.unconfirmed) return;
    }
  }
  async function restore() {
    if (disposed || checking || buying) return snapshot();
    checking = true; notice = ''; changed();
    if (asking) await asking;
    const answer = await check();
    checking = false;
    if (!current()) notice = answer?.event === 'licences' ? 'No plan was found for the Microsoft account in the Microsoft Store app on this PC.' : NOTICES.network;
    changed();
    return snapshot();
  }

  return {
    ...licensing, snapshot, buy, restore,
    canStart() { const allowed = licensing.canStart(); return allowed || !!current(); },
    async manage() { if (current() && !PAID.includes(licensing.snapshot().state)) await openExternal(MANAGE_URL); else await licensing.manage(); },
    start() { licensing.start(); timers.clearTimeout(timer); timer = timers.setTimeout(() => { void check(); }, 20000); timer?.unref?.(); },
    resume(options = {}) {
      licensing.resume(options);
      if (options.looking && !current() && !PAID.includes(licensing.snapshot().state) && now() - askedAt >= 10 * MINUTE) void check();
    },
    refused() { licensing.refused?.(); if (owned && now() - askedAt >= MINUTE) void check(); },
    dispose() { disposed = true; timers.clearTimeout(timer); timers.clearTimeout(poller); licensing.dispose(); },
  };
}

module.exports = { createStorePlans, ownedPlan, askStore, MANAGE_URL };
