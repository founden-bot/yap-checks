const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const option = name => process.argv.find(value => value.startsWith('--' + name + '='))?.slice(name.length + 3);
const out = option('out'), report = { packaged: process.windowsStore === true, arch: process.arch };
const save = () => fs.writeFileSync(out, JSON.stringify(report));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const hex = hr => '0x' + (hr >>> 0).toString(16).toUpperCase();
app.whenReady().then(async () => {
  try {
    const window = new BrowserWindow({ width: 820, height: 640, show: true, title: 'Yap store window test' });
    await window.loadURL('data:text/html,<body style="font:20px sans-serif;padding:40px">Yap store window test</body>');
    const buy = require(option('node'));
    report.functions = Object.keys(buy).sort();
    report.idle = JSON.parse(buy.poll());
    report.noWindow = hex(buy.begin('9N43FGHT4TWP', Buffer.alloc(8, 1)));
    report.noId = hex(buy.begin('', window.getNativeWindowHandle()));
    let ticks = 0; const beat = setInterval(() => { ticks++; }, 50);
    const began = Date.now();
    report.begin = hex(buy.begin(option('id'), window.getNativeWindowHandle()));
    report.beginMs = Date.now() - began;
    if (report.begin === '0x0') {
      report.second = hex(buy.begin(option('id'), window.getNativeWindowHandle()));
      let answer = null;
      while (answer === null && Date.now() - began < 60000) { answer = buy.poll(); if (answer === null) { report.openMs = Date.now() - began; report.ticks = ticks; save(); await wait(250); } }
      report.answer = answer === null ? 'still open' : JSON.parse(answer);
      if (answer !== null) report.after = JSON.parse(buy.poll());
    }
    clearInterval(beat); report.ticks = ticks; report.done = true; save();
  } catch (error) { report.error = String(error?.stack || error); report.done = true; save(); }
  app.exit(0);
});
