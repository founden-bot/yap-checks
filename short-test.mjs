import {monitor} from './network.mjs';
import {downloadMac} from './download.mjs';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {audio,check,report} from './audio.mjs';
const url = 'https://yapapp.cc/offline-test';
const mic = audio('mic','A blue bicycle is waiting beside the green garden gate.');
const browser = await chromium.launch({args:['--mute-audio','--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+mic]});
try {
  const context = await browser.newContext({serviceWorkers:'block',permissions:['microphone']});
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
    if (u.pathname === '/api/track') return route.fulfill({status:204});
    if (u.pathname === '/api/dealer/checkout') {
      payload=req.postDataJSON();
      return route.fulfill({status:200,json:{url:'https://checkout.stripe.com/test-placeholder'}});
    }
    if (req.method()!=='GET' && req.method()!=='HEAD' && req.method()!=='OPTIONS') return route.abort();
    return route.continue();
  });
  const page=await context.newPage();
  const button = name=>page.getByRole('button',{name});
  const file=page.getByLabel('English audio clip');
  const output=page.locator('[data-offline-result=offline] blockquote');
  const probe = ()=>page.evaluate(async ()=>{
    try { return (await fetch('/brand/icon.svg',{cache:'no-store'})).ok; } catch { return false; }
  });
  page.on('pageerror',err=>console.log('Page error',err.name,err.message.split('?')[0].slice(0,120)));
  page.on('response',resp=>{
    if (resp.status()>=400 && !resp.url().includes('checkout')) console.log('Response',resp.status(),new URL(resp.url()).hostname);
  });
  const response = await page.goto(url,{waitUntil:'domcontentloaded'});
  assert.equal(response.status(),200);
  await page.getByText('Browser online',{exact:true}).waitFor();
  assert.equal(await probe(),true);
  await button('Load speech model').click();
  await page.getByText(/Model ready\.|speech model couldn’t load/).first().waitFor({timeout:180000});
  assert.equal(await page.getByText('Model ready.',{exact:true}).count(),1,'Speech model failed to prepare');
  blocked=true;
  await context.setOffline(true);
  await page.getByText('Browser offline',{exact:true}).waitFor();
  assert.equal(await probe(),false);
  assert.equal(await button(/Buy Lifetime/).count(),0);
  attempts.length=0;
  auditing=true;
  const voice = audio('clip','Please send the yellow folder to the office after lunch.');
  await file.setInputFiles(voice);
  await output.waitFor({timeout:90000});
  check('Disconnected browser, file',await output.innerText(),['yellow','folder','office']);
  await button('Speak a sentence').click();
  await button('Stop and transcribe').waitFor();
  // Give the synthetic microphone time for one sentence and a short pause.
  await page.waitForTimeout(4700);
  await button('Stop and transcribe').click();
  await output.waitFor({timeout:90000});
  check('Disconnected browser, microphone',await output.innerText(),['bicycle','garden']);
  await button('Clear and close').click();
  await page.locator('[data-offline-result]').waitFor({state:'detached'});
  assert.equal(await page.getByText(/bicycle.*garden/i).count(),0);
  blocked=false;
  await context.setOffline(false);
  await page.getByText('Browser online',{exact:true}).waitFor();
  assert(await probe());
  guard.verify();
  auditing=false;
  const link=page.locator('#mac a[href*="/downloads/"][href*="mac-arm64.zip"]').first();
  await downloadMac(page,link);
  const checkout = page.waitForRequest(req=>new URL(req.url()).pathname==='/api/dealer/checkout');
  await button(/Buy Lifetime/).click();
  await checkout;
  const review = page.getByRole('dialog').locator('a[href="https://checkout.stripe.com/test-placeholder"]');
  await review.waitFor();
  assert.equal(await review.getAttribute('target'),'_blank');
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.deepEqual(payload,{kind:'lifetime',quantity:1,source:'offline-test',back:'/offline-test'});
  report('The download and one-time checkout buttons both work after reconnect. The test verified the download and intercepted checkout before a Stripe session.');
} finally { await browser.close(); }
