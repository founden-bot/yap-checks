const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createStorePlans, ownedPlan, askStore, MANAGE_URL } = require('../windows-store-plans.cjs');
const { createLicensing } = require('../licensing.cjs');
const { accountMessage } = require('../lifecycle-notifier.cjs');
const config = require('../license-config.json'), copy = require('../lifecycle.json');
const products = config.microsoftProducts, DAY = 86400000;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'store-plans-'));
const safeStorage = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from('enc:' + s), decryptString: b => b.toString().slice(4) };
const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async (what, ok) => { for (let i = 0; i < 300; i++) { if (ok()) return; await wait(5); } throw new Error('never: ' + what); };
const SALE = { event: 'products', items: [
  { id: products.month, storeId: '9NMONTH', price: '€6,99', recurring: '€6,99', currency: 'EUR', owned: false },
  { id: products.year, storeId: '9NYEAR', price: '€69,99', recurring: '€69,99', currency: 'EUR', owned: false },
  { id: products.lifetime, storeId: '9NLIFE', price: '€129,99', recurring: '', currency: 'EUR', owned: false }, { id: 'other', storeId: '9NOTHER', price: '€1' }] };
const NONE = { event: 'licences', items: [] };
let clock = Date.now(), n = 0;
function install({ sale = SALE, licences = NONE, purchase = [], used = true, file = path.join(root, 'plan-' + (++n) + '.enc'), launched = config.launched } = {}) {
  const dir = fs.mkdtempSync(path.join(root, 'i-')), ended = [], opened = [], records = [], began = [];
  if (used) fs.writeFileSync(path.join(dir, 'try.json'), JSON.stringify({ usedMs: 1e9, closed: false, firstAt: clock - DAY }));
  const store = { sale, licences, purchase: [...purchase], asked: [] };
  const licensing = createLicensing({ config: { ...config, launched, tryMinutes: 2, tryDays: 0 }, file: path.join(dir, 'subscription.enc'), safeStorage, openExternal: async url => { opened.push(url); }, fetcher: async () => { throw new Error('offline'); }, now: () => clock });
  const plans = createStorePlans({ licensing, products, file, safeStorage, openExternal: async url => { opened.push(url); }, now: () => clock, pollMs: 2, settleMs: [0, 5, 5],
    window: () => Buffer.alloc(8, 1), purchaseEnded: (outcome, plan) => ended.push([outcome, plan]), record: row => records.push(row),
    ask: async mode => { store.asked.push(mode); return mode === 'products' ? store.sale : store.licences; },
    buyer: () => ({ begin: (id, handle) => { began.push([id, handle.length]); return typeof store.purchase[0] === 'number' ? store.purchase.shift() : 0; }, poll: () => { const next = store.purchase.shift(); return next === undefined ? null : next; } }) });
  return { plans, licensing, store, ended, opened, records, began, file };
}
const answer = (status, error = '0x00000000') => JSON.stringify({ status, error });
(async () => {
  try {
    const at = clock;
    assert.equal(ownedPlan([], products, at), null);
    assert.equal(ownedPlan(undefined, products, at), null);
    assert.equal(ownedPlan([{ id: products.month, active: false, until: at + DAY }, { id: 'other', active: true, until: at + DAY }], products, at), null);
    assert.deepEqual(ownedPlan([{ id: products.month, active: true, until: at + DAY }, { id: products.year, active: true, until: at + 9 * DAY }], products, at), { plan: 'year', until: at + 9 * DAY, seenAt: at });
    assert.deepEqual(ownedPlan([{ id: products.month, active: true, until: at + DAY }, { id: products.lifetime, active: true, until: 253402300799000 }], products, at), { plan: 'lifetime', until: null, seenAt: at });

    for (const sale of [{ event: 'products', items: [] }, { event: 'error', stage: 'query', hr: '0x803F6107' }]) for (const licences of [NONE, { event: 'error', stage: 'query', hr: '0x803F6107' }]) {
      const { plans, licensing, store } = install({ sale, licences });
      await plans.restore();
      const { offers, storePlan, buying, storeChecking, storeNotice, ...rest } = plans.snapshot();
      assert.deepEqual(rest, licensing.snapshot()); assert.deepEqual(offers, []); assert.equal(storePlan, null); assert.equal(plans.canStart(), false);
      assert.equal(rest.state, 'account_required'); assert.equal(rest.tryEnded, true); assert.ok(storeNotice); assert.deepEqual(store.asked, ['licences', 'products']);
      plans.dispose();
    }

    {
      const it = install({ purchase: [null, null, answer(0)] });
      await it.plans.restore();
      assert.deepEqual(it.plans.snapshot().offers, [{ plan: 'month', price: '€6,99' }, { plan: 'year', price: '€69,99' }, { plan: 'lifetime', price: '€129,99' }]);
      const buying = it.plans.buy('month');
      assert.equal(it.plans.snapshot().buying, 'month'); assert.equal(it.plans.canStart(), false, 'nothing before it is paid');
      await it.plans.buy('year'); assert.equal(it.began.length, 1, 'one purchase window at a time');
      const after = await buying;
      assert.deepEqual(it.began, [['9NMONTH', 8]]); assert.deepEqual(it.ended, [['completed', 'month']]);
      assert.equal(after.allowed, true); assert.equal(after.state, 'active'); assert.equal(it.plans.canStart(), true); assert.deepEqual(after.offers, []);
      assert.equal(accountMessage(after, copy, clock).body, 'Bought in the Microsoft Store.');
      it.store.licences = { event: 'licences', items: [{ id: products.month, active: true, until: clock + 30 * DAY }] };
      await until('the licence', () => it.plans.snapshot().until === clock + 30 * DAY);
      assert.match(accountMessage(it.plans.snapshot(), copy, clock).body, /^Paid until .+ in the Microsoft Store\.$/);
      await it.plans.manage(); assert.deepEqual(it.opened, [MANAGE_URL]);
      it.plans.dispose();
      const again = install({ file: it.file, licences: { event: 'error', stage: 'timeout', hr: '' }, sale: { event: 'error', stage: 'timeout', hr: '' } });
      assert.equal(again.plans.canStart(), true);
      const began = clock; clock = began + 30 * DAY + DAY / 2; assert.equal(again.plans.canStart(), true, 'a renewal this PC has not heard of yet');
      clock = began + 31 * DAY + 1000; assert.equal(again.plans.canStart(), false); assert.equal(again.plans.snapshot().state, 'account_required');
      clock = began; again.plans.dispose();
      const empty = install({ file: it.file, licences: NONE }); await empty.plans.restore(); assert.equal(empty.plans.canStart(), true); empty.plans.dispose();
    }
    {
      const it = install({ purchase: [answer(0)] }); await it.plans.restore(); await it.plans.buy('lifetime');
      assert.equal(accountMessage(it.plans.snapshot(), copy, clock).body, 'Bought once in the Microsoft Store. Yours to keep.');
      await wait(40); const began = clock; clock += 3 * DAY + 1; assert.equal(it.plans.canStart(), false); clock = began; it.plans.dispose();
    }
    {
      const it = install({ licences: { event: 'licences', items: [{ id: products.lifetime, active: true, until: 253402300799000 }] } });
      await it.plans.restore(); assert.equal(it.plans.snapshot().storePlan.plan, 'lifetime'); assert.equal(it.plans.snapshot().until, null);
      const began = clock; clock += 29 * DAY; assert.equal(it.plans.canStart(), true); clock = began + 31 * DAY; assert.equal(it.plans.canStart(), false); clock = began; it.plans.dispose();
    }
    for (const [given, outcome, notice] of [[[answer(2)], 'cancelled', /^$/], [[answer(3)], 'network', /connection/], [[answer(4)], 'failed', /Nothing was charged/], [[answer(-1, '0x803F6107')], 'failed', /Nothing was charged/], [[-2147024890], 'failed', /Nothing was charged/], [['not json'], 'failed', /Nothing was charged/]]) {
      const it = install({ purchase: given }); await it.plans.restore(); const after = await it.plans.buy('year');
      assert.deepEqual(it.ended, [[outcome, 'year']]); assert.equal(after.allowed, false); assert.equal(after.buying, null); assert.match(after.storeNotice, notice); assert.equal(after.offers.length, 3); it.plans.dispose();
    }
    { const it = install({ purchase: [answer(1)], licences: NONE }); await it.plans.restore(); it.store.licences = { event: 'licences', items: [{ id: products.year, active: true, until: clock + 200 * DAY }] };
      const after = await it.plans.buy('year'); assert.equal(after.allowed, true, 'already owned is owned'); it.plans.dispose(); }
    { const it = install({ sale: { event: 'products', items: [] } }); await it.plans.restore(); await it.plans.buy('month'); assert.deepEqual(it.ended, [['unavailable', 'month']]); assert.equal(it.began.length, 0); await it.plans.buy('week'); assert.equal(it.ended.length, 1); it.plans.dispose(); }
    {
      const it = install({ used: false }); assert.equal(it.plans.snapshot().state, 'trying'); assert.equal(it.plans.canStart(), true);
      it.plans.recordDictation(clock, { recordingMs: 30000 }); assert.equal(it.plans.snapshot().tryLeftMs, 90000); it.plans.dispose();
    }
    assert.equal((await askStore('/no/such/plans.exe', 'products')).stage, 'spawn');
    const run = script => askStore(process.execPath, script, { spawn: (file, [code], options) => require('node:child_process').spawn(file, ['-e', code], options), timeout: 1500 });
    assert.deepEqual(await run('console.log(JSON.stringify({event:"licences",items:[]}))'), { event: 'licences', items: [] });
    assert.equal((await run('console.log("oops")')).stage, 'exit'); assert.equal((await run('setTimeout(()=>{},9000)')).stage, 'timeout');
    console.log('PASS: Store plans only ever add access: nothing on offer changes nothing, a purchase unlocks at once and offline, an empty or failed answer takes nothing away, every ending is named.');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exit(1); });
