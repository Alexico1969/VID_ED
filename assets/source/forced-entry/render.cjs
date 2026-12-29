/* global require, process, console, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports */
// Renders the F0rced Entry artwork (run from the repo root):
//   npx electron assets/source/forced-entry/render.cjs logo  out.png
//   npx electron assets/source/forced-entry/render.cjs still intro 3.2 out.png
//   npx electron assets/source/forced-entry/render.cjs video intro sound.wav out.mp4
const { app, BrowserWindow, ipcMain } = require('electron');
const { join, resolve } = require('node:path');

const args = process.argv.slice(process.argv.findIndex((a) => a.endsWith('render.cjs')) + 1);
app.setPath('userData', join(app.getPath('temp'), `videoed-render-${process.pid}`));
app.whenReady().then(() => {
  ipcMain.on('done', (_e, message, code) => {
    console.log(message);
    app.exit(code);
  });
  const win = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
  });
  const query = {
    args: JSON.stringify(args.map((a) => (/\.(png|wav|mp4)$/.test(a) ? resolve(a) : a))),
  };
  void win.loadFile(join(__dirname, 'render.html'), { query });
});
