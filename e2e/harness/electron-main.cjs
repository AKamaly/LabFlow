// Opens one window on the harness URL. Used by e2e specs that screenshot a single component.
const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 1100, height: 640, show: false, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.loadURL(process.env.HARNESS_URL);
  win.once('ready-to-show', () => win.show());
});
app.on('window-all-closed', () => app.quit());
