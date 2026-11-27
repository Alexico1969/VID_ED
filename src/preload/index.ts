import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IpcChannels, type VideoEdApi } from '@shared/ipc';

const api: VideoEdApi = {
  detectFfmpeg: () => ipcRenderer.invoke(IpcChannels.detectFfmpeg),
  openMediaDialog: () => ipcRenderer.invoke(IpcChannels.openMediaDialog),
  probeMedia: (path) => ipcRenderer.invoke(IpcChannels.probeMedia, path),
  mediaThumbnail: (id) => ipcRenderer.invoke(IpcChannels.mediaThumbnail, id),
  mediaWaveform: (id) => ipcRenderer.invoke(IpcChannels.mediaWaveform, id),
  getPathForFile: (file) => webUtils.getPathForFile(file),
};

contextBridge.exposeInMainWorld('api', api);
