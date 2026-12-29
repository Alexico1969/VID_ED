/* global require, process, console, __dirname */
/* eslint-disable @typescript-eslint/no-require-imports */
// Renders the Slyce Alliance artwork (run from the repo root):
//   npx electron assets/source/slyce-alliance/render.cjs logo  emblem|full out.png
//   npx electron assets/source/slyce-alliance/render.cjs still intro 3.2 out.png
//   npx electron assets/source/slyce-alliance/render.cjs video intro sound.wav out.mp4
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
