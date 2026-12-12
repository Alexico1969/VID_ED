import { dirname, extname, isAbsolute, join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, type WebContents } from 'electron';
import { IpcChannels, type DiscardChoice } from '@shared/ipc';
import { MEDIA_EXTENSIONS } from '@shared/media';
import { PROJECT_EXTENSION, type ProjectFile } from '@shared/project';
import { RecentProjects } from './recent';
import { Autosave, findSiblings, readProject, resolveMedia, writeProject } from './project';

const PROJECT_FILTER = { name: 'VideoEd project', extensions: [PROJECT_EXTENSION] };

interface WindowState {
  dirty: boolean;
  name: string;
  /** Set once the user has answered the close prompt, so the next close goes through. */
  closing: boolean;
  /**
   * The autosave must survive this window closing: the page crashed (it can't save or answer),
   * or it is still offering to recover the autosave.
   */
  keepAutosave: boolean;
}
const windows = new WeakMap<WebContents, WindowState>();
const stateOf = (wc: WebContents) => {
  let s = windows.get(wc);
  if (!s)
    windows.set(wc, (s = { dirty: false, name: 'Untitled', closing: false, keepAutosave: false }));
  return s;
};

/** Save / Don't save / Cancel for unsaved changes. */
async function askToSave(
  win: BrowserWindow | null,
  name: string,
  action: string,
): Promise<DiscardChoice> {
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    buttons: ['Save', "Don't save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
    title: 'Unsaved changes',
    message: `Save changes to "${name}" before ${action}?`,
    detail: "Your changes will be lost if you don't save them.",
  };
  const { response } = win
    ? await dialog.showMessageBox(win, options)
    : await dialog.showMessageBox(options);
  return (['save', 'discard', 'cancel'] as const)[response] ?? 'cancel';
}

export function registerProjectIpc(autosave: Autosave, recent: RecentProjects): void {
  /** A project was saved or opened: remember it (and show it in the taskbar's jump list). */
  const remember = async (path: string) => {
    try {
      await recent.note(path);
      app.addRecentDocument(path);
    } catch {
      // Losing the recent list is no reason to fail the save or open.
    }
  };

  ipcMain.handle(IpcChannels.openProjectDialog, async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const last = await recent.lastFolder();
    const options: Electron.OpenDialogOptions = {
      title: 'Open project',
      ...(last ? { defaultPath: last } : {}),
      properties: ['openFile'],
      filters: [PROJECT_FILTER],
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle(IpcChannels.saveProjectDialog, async (event, suggestedName: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const safe = String(suggestedName).replace(/[\\/:*?"<>|]+/g, '_') || 'Untitled';
    const options: Electron.SaveDialogOptions = {
      title: 'Save project',
      defaultPath: join(
        (await recent.lastFolder()) ?? app.getPath('documents'),
        `${safe}.${PROJECT_EXTENSION}`,
      ),
      filters: [PROJECT_FILTER],
    };
    const r = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);
    if (r.canceled || !r.filePath) return null;
    return extname(r.filePath).toLowerCase() === `.${PROJECT_EXTENSION}`
      ? r.filePath
      : `${r.filePath}.${PROJECT_EXTENSION}`;
  });

  ipcMain.handle(IpcChannels.readProject, async (_e, path: string) => {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('Expected an absolute path');
    const loaded = await readProject(path);
    await remember(path);
    return loaded;
  });

  ipcMain.handle(IpcChannels.recentProjects, () => recent.list());
  ipcMain.handle(IpcChannels.forgetRecent, (_e, path: string) => recent.forget(String(path)));

  ipcMain.handle(IpcChannels.writeProject, async (_e, path: string, project: ProjectFile) => {
    await writeProject(path, project);
    await autosave.clear(); // the saved file now holds everything
    await remember(path);
  });

  ipcMain.handle(IpcChannels.autosave, (_e, project: ProjectFile, projectPath: string | null) =>
    autosave.write(project, projectPath),
  );

  ipcMain.handle(IpcChannels.checkRecovery, async (event) => {
    const info = await autosave.read();
    // Until the user picks Recover or Discard, closing must not throw the autosave away.
    stateOf(event.sender).keepAutosave = !!info;
    if (!info) return null;
    return { ...info, resolved: await resolveMedia(info.project, info.projectPath) };
  });

  ipcMain.handle(IpcChannels.discardRecovery, (event) => {
    stateOf(event.sender).keepAutosave = false;
    return autosave.clear();
  });

  ipcMain.on(IpcChannels.setProjectState, (event, s: { dirty: boolean; name: string }) => {
    const state = stateOf(event.sender);
    // Recovered (or edited): from now on the close prompt guards the changes.
    if (s.dirty) state.keepAutosave = false;
    state.dirty = !!s.dirty;
    state.name = String(s.name);
  });

  ipcMain.handle(IpcChannels.confirmDiscard, (event, name: string) =>
    askToSave(BrowserWindow.fromWebContents(event.sender), String(name), 'continuing'),
  );

  ipcMain.on(IpcChannels.closeWindowNow, (event) => {
    stateOf(event.sender).closing = true;
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  ipcMain.handle(IpcChannels.pickMediaFile, async (event, title: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const all = [...MEDIA_EXTENSIONS.video, ...MEDIA_EXTENSIONS.audio, ...MEDIA_EXTENSIONS.image];
    const options: Electron.OpenDialogOptions = {
      title: String(title),
      properties: ['openFile'],
      filters: [
        { name: 'Media', extensions: all },
        { name: 'All files', extensions: ['*'] },
      ],
    };
    const r = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return r.canceled ? null : (r.filePaths[0] ?? null);
  });

  ipcMain.handle(IpcChannels.findSiblings, (_e, path: string, names: string[]) => {
    if (typeof path !== 'string' || !isAbsolute(path) || !Array.isArray(names)) return {};
    return findSiblings(dirname(path), names.map(String));
  });
}

/**
 * Asks before closing a window with unsaved changes. "Save" hands the save to the renderer
 * (it may need a Save As dialog) and the renderer closes the window when done.
 */
export function guardClose(win: BrowserWindow, autosave: Autosave): void {
  win.on('close', (event) => {
    const state = stateOf(win.webContents);
    if (state.keepAutosave) return; // offered again at the next launch
    if (state.closing || !state.dirty) {
      // Leaving on purpose: there's nothing to recover next time.
      void autosave.clear();
      return;
    }
    event.preventDefault();
    void askToSave(win, state.name, 'closing').then((choice) => {
      if (choice === 'save') {
        win.webContents.send(IpcChannels.saveAndClose);
      } else if (choice === 'discard') {
        state.closing = true;
        void autosave.clear().finally(() => win.close());
      }
    });
  });
}

/**
 * If the window's page crashes or hangs, its unsaved work is only in the autosave. Keep it, and
 * offer to reload, which brings up the recovery prompt with that autosave.
 */
export function guardCrash(win: BrowserWindow): void {
  let asking = false;
  /** We crash a hung page ourselves before reloading it; that's not a new crash to report. */
  let ownCrash = false;
  const offer = async (message: string, hung: boolean) => {
    if (asking || win.isDestroyed()) return;
    asking = true;
    const state = stateOf(win.webContents);
    state.keepAutosave = true;
    const buttons = hung
      ? ['Reload and recover', 'Keep waiting', 'Close VideoEd']
      : ['Reload and recover', 'Close VideoEd'];
    const { response } = await dialog.showMessageBox(win, {
      type: 'error',
      title: 'VideoEd',
      message,
      detail:
        'Your work up to the last autosave (a few seconds before this happened) is kept. ' +
        'Reload to get it back, or close VideoEd and it will be offered next time you start it.',
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1,
      noLink: true,
    });
    asking = false;
    if (win.isDestroyed()) return;
    const choice = buttons[response];
    if (choice === 'Keep waiting') {
      state.keepAutosave = false;
      return;
    }
    if (choice === 'Close VideoEd') {
      win.destroy();
      return;
    }
    if (hung) {
      ownCrash = true;
      win.webContents.forcefullyCrashRenderer();
    }
    win.webContents.reload();
  };
  win.webContents.on('render-process-gone', (_e, details) => {
    if (details.reason === 'clean-exit') return;
    if (ownCrash) {
      ownCrash = false;
      return;
    }
    void offer('The VideoEd window crashed.', false);
  });
  win.on('unresponsive', () => void offer('The VideoEd window is not responding.', true));
}
