const { app, BrowserWindow } = require('electron'); const [url, profile] = process.argv.slice(-2);
app.setPath('userData', profile); app.whenReady().then(() => { const w = new BrowserWindow({ width: 900, height: 700 }); w.loadURL(url); app.focus({ steal: true }); w.focus(); });
