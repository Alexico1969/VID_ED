import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IpcChannels, type ProxyProgress, type VideoEdApi } from '@shared/ipc';

const api: VideoEdApi = {
  detectFfmpeg: () => ipcRenderer.invoke(IpcChannels.detectFfmpeg),
  openMediaDialog: () => ipcRenderer.invoke(IpcChannels.openMediaDialog),
  probeMedia: (path) => ipcRenderer.invoke(IpcChannels.probeMedia, path),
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
  getPathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('api', api);
