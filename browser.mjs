import {monitor} from './network.mjs';
import {downloadMac} from './download.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {audio,check,report} from './audio.mjs';
const browser=await chromium.launch({args:['--mute-audio']});
let hasShortTest=false;
try {
  const context=await browser.newContext({serviceWorkers:'block'});
  let blocked=false, payload;
  const guard=monitor();
  const attempts=guard.attempts;
  let auditing=false;
  await context.route('**/*',async route=>{
    const req=route.request(), u=new URL(req.url());
    if (auditing) guard.observe(req,blocked);
    if (blocked) {
      return route.abort('internetdisconnected');
    }
    if (u.pathname==='/api/track') return route.fulfill({status:204});
    if (u.pathname==='/api/dealer/checkout') {
      payload=req.postDataJSON();
      return route.fulfill({status:400,json:{error:'Stopped before checkout for this test.'}});
    }
    if (req.method()!=='GET' && req.method()!=='HEAD' && req.method()!=='OPTIONS') return route.abort();
    return route.continue();
  });
  const page=await context.newPage();
  page.on('pageerror',err=>console.log('Page error',err.name,err.message.split('?')[0].slice(0,120)));
  page.on('response',resp=>{
    if (resp.status()>=400 && !resp.url().includes('checkout')) console.log('Response',resp.status(),new URL(resp.url()).hostname);
  });
  const open=async route=>{
    const response=await page.goto('https://yapapp.cc'+route,{waitUntil:'load',timeout:60000});
    console.log(route,response.status(),await page.title());
    assert.equal(response.status(),200);
  };
  await open('/mac');
  hasShortTest=await page.locator('a[href="/offline-test"]').count()>0;
  const link=page.locator('main a[href*="/downloads/"][href*="mac-arm64.zip"]').first();
  await downloadMac(page,link);
  const checkout = page.waitForRequest(req=>new URL(req.url()).pathname==='/api/dealer/checkout');
  await page.getByRole('button',{name:/Buy for life/}).first().click();
  await checkout;
  await page.getByRole('dialog').getByText(/Stopped before checkout/).waitFor();
  assert.deepEqual(payload,{kind:'lifetime',quantity:1,source:'mac',back:'/mac'});
  report('Intercepted the request for one Lifetime licence at the purchase button. No order created.');
  await open('/audio-to-text');
  const file=page.locator('main input[type=file]').first();
  const probe=()=>page.evaluate(async ()=>{
    try {return (await fetch('/brand/icon.svg',{cache:'no-store'})).ok;}catch{return false;}
  });
  assert(await probe());
  const recognize=async (name,sentence,expected)=>{
    await file.setInputFiles(audio(name,sentence));
    try {
      await page.waitForFunction(word=>[...document.querySelectorAll('textarea')].some(el=>el.value.toLowerCase().includes(word)),expected[0],{timeout:150000});
    } catch (e) {
      console.log((await page.locator('main').innerText()).slice(0,630));
      throw e;
    }
    const text=await page.locator('textarea').evaluateAll(els=>els.map(e=>e.value).join(' '));
    check(name,text,expected);
  };
  await recognize('warmup','We will be working in the garden on Sunday morning.',['garden','sunday']);
  blocked=true;
  await context.setOffline(true);
  assert.equal(await page.evaluate(()=>navigator.onLine),false);
  assert.equal(await probe(),false);
  attempts.length=0;
  auditing=true;
  await recognize('disconnected','Please send the yellow folder to the office after lunch.',['yellow','folder','office']);
  blocked=false;
  await context.setOffline(false);
  assert(await probe());
  guard.verify();
  report('Network active again. The synthetic input began with “Please send”. Compare the result above to check for recognition errors.');
} finally { await browser.close(); }
if (hasShortTest) await import('./short-test.mjs');
else report('The Mac page linked to the main product and did not offer the short test. Only the full browser transcriber was checked.');
