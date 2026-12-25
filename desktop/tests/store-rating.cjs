const assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createStoreRating, reviewUrl, ASK_AFTER_DICTATIONS, LATER_MS, NOTICE } = require('../store-rating.cjs');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'yap-store-rating-')), file = path.join(root, 'nested', 'store-rating.json');
const PRODUCT = '9N43FGHT4TWP';
(async () => {
  try {
    let now = Date.UTC(2026, 10, 30), opened = [];
    const make = overrides => createStoreRating({ file, enabled: true, productId: PRODUCT, openExternal: async url => { opened.push(url); }, now: () => now, ...overrides });
    let rating = make();

    assert.equal(rating.due(0), false); assert.equal(rating.due(ASK_AFTER_DICTATIONS - 1), false);
    assert.equal(rating.due(ASK_AFTER_DICTATIONS), true); assert.equal(rating.due(400), true);
    assert.equal(rating.due(undefined), false); assert.equal(rating.due(NaN), false); assert.equal(rating.due(null), false);

    const direct = make({ enabled: false });
    assert.equal(direct.due(500), false); assert.equal(await direct.rate(), false); assert.equal(direct.later(), false);
    assert.deepEqual(opened, []); assert.equal(fs.existsSync(file), false, 'a disabled edition writes nothing');
    assert.equal(make({ productId: '' }).due(500), false, 'no product, no request');

    assert.equal(rating.later(), true); assert.equal(rating.due(100), false);
    now += LATER_MS - 1; assert.equal(rating.due(100), false);
    now += 1; assert.equal(rating.due(100), true);
    rating = make(); assert.equal(rating.due(100), true, 'the answer survives a restart');
    assert.equal(rating.later(), true); now += 10 * LATER_MS; assert.equal(rating.due(100), false, 'two "Not now" answers end the request');

    fs.rmSync(path.dirname(file), { recursive: true, force: true }); now += 1;
    rating = make(); assert.equal(rating.due(60), true);
    assert.equal(await rating.rate(), true);
    assert.deepEqual(opened, [`ms-windows-store://review/?ProductId=${PRODUCT}`]); assert.equal(reviewUrl(PRODUCT), opened[0]);
    assert.equal(rating.due(6000), false); now += 20 * LATER_MS; assert.equal(make().due(6000), false, 'never asked again');

    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    rating = make();
    assert.equal(rating.takeNotice(ASK_AFTER_DICTATIONS - 1), false, 'not before the line is due');
    assert.equal(rating.takeNotice(ASK_AFTER_DICTATIONS), true);
    assert.deepEqual(rating.notice, NOTICE); assert.match(NOTICE.body, /Microsoft Store/);
    assert.equal(rating.takeNotice(300), false, 'once'); assert.equal(make().takeNotice(300), false, 'once across restarts');
    assert.equal(rating.due(300), true, 'the Overview line stays until it is answered');
    assert.equal(make({ enabled: false }).takeNotice(500), false, 'other editions never notify');
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    rating = make(); assert.equal(rating.later(), true); assert.equal(rating.takeNotice(300), false, 'not while "Not now" waits');
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    rating = make(); await rating.rate(); opened.pop(); assert.equal(rating.takeNotice(300), false, 'not after "Rate Yap"');
    assert.equal(make({ file: path.join(root, 'blocked-file') }).takeNotice(0), false);
    fs.writeFileSync(path.join(root, 'blocked-file'), 'x');
    assert.equal(make({ file: path.join(root, 'blocked-file', 'x.json') }).takeNotice(300), false, 'no file, no notification');

    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    const failing = make({ openExternal: async () => { throw new Error('no store'); } });
    assert.equal(await failing.rate(), false); assert.equal(failing.due(60), false);

    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{not json');
    assert.equal(make().due(60), true);
    fs.writeFileSync(file, JSON.stringify({ rated: 'yes', laterUntil: 'tomorrow', notNows: 'many' }));
    assert.equal(make().due(60), true, 'values of the wrong kind are ignored');
    const blocked = make({ file: path.join(file, 'inside-a-file', 'x.json') });
    assert.equal(blocked.later(), false); assert.equal(blocked.due(60), true);
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
    const asked = [];
    const mac = version => createStoreRating({ file, enabled: false, productId: PRODUCT, openExternal: async url => { opened.push(url); },
      appleReview: async window => { asked.push([version, window]); }, now: () => now });
    assert.equal(mac('1.0.3').due(500), false, 'the Mac App Store edition never shows the line');
    assert.equal(await mac('1.0.3').askApple({ dictations: ASK_AFTER_DICTATIONS - 1, version: '1.0.3' }), false);
    assert.equal(await mac('1.0.3').askApple({ dictations: 80, version: '1.0.3', busy: true }), false, 'never while dictating');
    assert.equal(await mac('1.0.3').askApple({ dictations: 80, version: '' }), false, 'no version, no ask');
    assert.equal(await mac('1.0.3').askApple({ dictations: 80, version: '1.0.3', window: 'w' }), true);
    assert.equal(await mac('1.0.3').askApple({ dictations: 90, version: '1.0.3' }), false, 'once per version, across restarts');
    assert.equal(await mac('1.0.4').askApple({ dictations: 95, version: '1.0.4' }), true, 'a new version may ask again');
    assert.deepEqual(asked, [['1.0.3', 'w'], ['1.0.4', null]]);
    const noBridge = createStoreRating({ file, enabled: false, productId: PRODUCT, openExternal: async () => {}, now: () => now });
    assert.equal(await noBridge.askApple({ dictations: 500, version: '9.9.9' }), false, 'other editions never ask Apple');
    const throwing = createStoreRating({ file: path.join(root, 'other.json'), enabled: false, productId: PRODUCT, openExternal: async () => {},
      appleReview: async () => { throw new Error('StoreKit unavailable'); }, now: () => now });
    assert.equal(await throwing.askApple({ dictations: 500, version: '1.0.3' }), false);
    assert.equal(await throwing.askApple({ dictations: 500, version: '1.0.3' }), false, 'a failed prompt is not retried');
    console.log('store-rating: ok');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exit(1); });
