import { Builder, By } from 'selenium-webdriver'; import firefox from 'selenium-webdriver/firefox.js'; import path from 'node:path'; import fs from 'node:fs'; import { cases } from './cases.mjs';
const results = []; fs.mkdirSync('out', { recursive: true });
const record = (name, ok, more = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${more}`); };
const uuid = '6b2be7da-eb92-4188-9174-9da98a0c0001', options = new firefox.Options().addArguments('-headless', '--width=420', '--height=760').setPreference('extensions.webextensions.uuids', JSON.stringify({ [JSON.parse(fs.readFileSync('firefox/manifest.json', 'utf8')).browser_specific_settings.gecko.id]: uuid }));
const driver = await new Builder().forBrowser('firefox').setFirefoxOptions(options).setFirefoxService(new firefox.ServiceBuilder().addArguments('--allow-system-access')).build();
await driver.installAddon(path.resolve('firefox-test.zip'), true); await driver.sleep(1500); await driver.get(`moz-extension://${uuid}/panel.html`); await driver.sleep(1500);
const p = { eval: (js) => driver.executeScript(`return ${js}`), file: async (f) => driver.findElement(By.id('file')).sendKeys(path.resolve(f)), sleep: (ms) => driver.sleep(ms), shot: async (n) => fs.writeFileSync(`out/firefox-${n}.png`, await driver.takeScreenshot(), 'base64') };
record('no tab button in Firefox', await p.eval(`document.getElementById('tab').hidden`)); await cases(p, record);
await driver.quit(); process.exit(results.every(Boolean) ? 0 : 1);
