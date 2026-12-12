import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IpcChannels, type ProxyProgress, type VideoEdApi } from '@shared/ipc';

const api: VideoEdApi = {
  detectFfmpeg: () => ipcRenderer.invoke(IpcChannels.detectFfmpeg),
  openMediaDialog: () => ipcRenderer.invoke(IpcChannels.openMediaDialog),
  probeMedia: (path) => ipcRenderer.invoke(IpcChannels.probeMedia, path),
  builtinClips: () => ipcRenderer.invoke(IpcChannels.builtinClips),
  stingers: () => ipcRenderer.invoke(IpcChannels.stingers),
  mediaThumbnail: (id) => ipcRenderer.invoke(IpcChannels.mediaThumbnail, id),
  mediaWaveform: (id) => ipcRenderer.invoke(IpcChannels.mediaWaveform, id),
  ensureProxy: (id) => ipcRenderer.invoke(IpcChannels.ensureProxy, id),
  onProxyProgress: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, p: ProxyProgress) => listener(p);
    ipcRenderer.on(IpcChannels.proxyProgress, handler);
    return () => ipcRenderer.removeListener(IpcChannels.proxyProgress, handler);
  },
  chooseExportPath: (name, presetId) =>
    ipcRenderer.invoke(IpcChannels.chooseExportPath, name, presetId),
  startExport: (request) => ipcRenderer.invoke(IpcChannels.startExport, request),
  cancelExport: () => ipcRenderer.invoke(IpcChannels.cancelExport),
  onExportProgress: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, p: number) => listener(p);
    ipcRenderer.on(IpcChannels.exportProgress, handler);
    return () => ipcRenderer.removeListener(IpcChannels.exportProgress, handler);
  },
  revealExport: (path) => ipcRenderer.invoke(IpcChannels.revealExport, path),
  gpuEncoders: () => ipcRenderer.invoke(IpcChannels.gpuEncoders),
  takeLaunchFile: () => ipcRenderer.invoke(IpcChannels.takeLaunchFile),
  onOpenFile: (listener) => {
    const handler = (_e: Electron.IpcRendererEvent, path: string) => listener(path);
    ipcRenderer.on(IpcChannels.openFile, handler);
    return () => ipcRenderer.removeListener(IpcChannels.openFile, handler);
  },
  pickMediaFile: (title) => ipcRenderer.invoke(IpcChannels.pickMediaFile, title),
  findSiblings: (path, names) => ipcRenderer.invoke(IpcChannels.findSiblings, path, names),
  openProjectDialog: () => ipcRenderer.invoke(IpcChannels.openProjectDialog),
  recentProjects: () => ipcRenderer.invoke(IpcChannels.recentProjects),
  forgetRecent: (path) => ipcRenderer.invoke(IpcChannels.forgetRecent, path),
  saveProjectDialog: (name) => ipcRenderer.invoke(IpcChannels.saveProjectDialog, name),
  readProject: (path) => ipcRenderer.invoke(IpcChannels.readProject, path),
  writeProject: (path, project) => ipcRenderer.invoke(IpcChannels.writeProject, path, project),
  autosave: (project, path) => ipcRenderer.invoke(IpcChannels.autosave, project, path),
  checkRecovery: () => ipcRenderer.invoke(IpcChannels.checkRecovery),
  discardRecovery: () => ipcRenderer.invoke(IpcChannels.discardRecovery),
  setProjectState: (state) => ipcRenderer.send(IpcChannels.setProjectState, state),
  confirmDiscard: (name) => ipcRenderer.invoke(IpcChannels.confirmDiscard, name),
  closeWindowNow: () => ipcRenderer.send(IpcChannels.closeWindowNow),
  onSaveAndClose: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IpcChannels.saveAndClose, handler);
    return () => ipcRenderer.removeListener(IpcChannels.saveAndClose, handler);
  },
  getPathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('api', api);
