import { contextBridge, ipcRenderer } from 'electron';

/**
 * Thin typed bridge — every renderer capability goes through here.
 * Shapes are declared in api.d.ts and shared with the renderer tsconfig.
 */
const api = {
  invoke: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args),
  onInboxChanged: (cb: () => void) => {
    const listener = () => cb();
    ipcRenderer.on('inbox:changed', listener);
    return () => ipcRenderer.removeListener('inbox:changed', listener);
  },
};

contextBridge.exposeInMainWorld('paperdeck', api);

export type PaperdeckApi = typeof api;
