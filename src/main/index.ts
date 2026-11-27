import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron';
import { IpcChannels, type ProxyProgress } from '@shared/ipc';
import { MEDIA_EXTENSIONS } from '@shared/media';
import { detectFfmpeg } from './ffmpeg';
import { MediaService, type Tools } from './media';
import { createMediaHandler, MEDIA_SCHEME } from './mediaProtocol';

// Must run before the app is ready. `stream` lets <video> issue range requests while playing;
// `corsEnabled` lets the program monitor load media with crossOrigin so its canvas isn't tainted.
protocol.registerSchemesAsPrivileged([
  {
    scheme: MEDIA_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#16171a',
    title: 'VideoEd',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  // Open external links in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // A file dropped outside a drop zone would otherwise navigate the window to it.
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (!app.isPackaged && devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'));
  }
}

/** Resolves FFmpeg once; retries on the next call if it was missing. */
function toolsResolver(): () => Promise<Tools> {
  let pending: Promise<Tools> | null = null;
  return () => {
    pending ??= detectFfmpeg().then((s) => {
      if (!s.ffmpeg || !s.ffprobe) throw new Error(s.errors.join(' '));
      return { ffmpeg: s.ffmpeg.path, ffprobe: s.ffprobe.path };
    });
    pending.catch(() => (pending = null));
    return pending;
  };
}

function registerIpc(media: MediaService): void {
  ipcMain.handle(IpcChannels.detectFfmpeg, () => detectFfmpeg());

  ipcMain.handle(IpcChannels.openMediaDialog, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const all = [...MEDIA_EXTENSIONS.video, ...MEDIA_EXTENSIONS.audio, ...MEDIA_EXTENSIONS.image];
    const options: Electron.OpenDialogOptions = {
      title: 'Import media',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Media', extensions: all },
        { name: 'Video', extensions: [...MEDIA_EXTENSIONS.video] },
        { name: 'Audio', extensions: [...MEDIA_EXTENSIONS.audio] },
        { name: 'Images', extensions: [...MEDIA_EXTENSIONS.image] },
        { name: 'All files', extensions: ['*'] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle(IpcChannels.probeMedia, (_e, path: string) => media.probe(path));
  ipcMain.handle(IpcChannels.mediaThumbnail, (_e, id: string) => media.thumbnail(id));
  ipcMain.handle(IpcChannels.mediaWaveform, (_e, id: string) => media.waveform(id));
  ipcMain.handle(IpcChannels.ensureProxy, (_e, id: string) => media.ensureProxy(id));
}

void app.whenReady().then(() => {
  const media = new MediaService(join(app.getPath('userData'), 'media-cache'), toolsResolver());
  // Throttle progress to ~10 updates/s per proxy; always send start and finish.
  const lastSent = new Map<string, number>();
  media.onProxyProgress = (id, progress) => {
    const now = Date.now();
    if (progress > 0 && progress < 1 && now - (lastSent.get(id) ?? 0) < 100) return;
    lastSent.set(id, now);
    const payload: ProxyProgress = { id, progress };
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IpcChannels.proxyProgress, payload);
    }
  };
  app.on('before-quit', () => media.abortAll());

  registerIpc(media);
  protocol.handle(
    MEDIA_SCHEME,
    createMediaHandler(
      (id) => media.get(id),
      (id) => media.proxyPath(id),
    ),
  );
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
