import type { VideoEdApi } from '../shared/ipc';

declare global {
  interface Window {
    api: VideoEdApi;
  }
}

export {};
