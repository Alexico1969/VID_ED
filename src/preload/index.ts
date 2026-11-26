import { contextBridge, ipcRenderer } from 'electron';
import { IpcChannels, type FfmpegStatus, type VideoEdApi } from '@shared/ipc';

const api: VideoEdApi = {
  detectFfmpeg: () => ipcRenderer.invoke(IpcChannels.detectFfmpeg) as Promise<FfmpegStatus>,
};

contextBridge.exposeInMainWorld('api', api);
