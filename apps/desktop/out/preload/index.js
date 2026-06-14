"use strict";
const electron = require("electron");
const api = {
  invoke: (channel, ...args) => electron.ipcRenderer.invoke(channel, ...args),
  onInboxChanged: (cb) => {
    const listener = () => cb();
    electron.ipcRenderer.on("inbox:changed", listener);
    return () => electron.ipcRenderer.removeListener("inbox:changed", listener);
  }
};
electron.contextBridge.exposeInMainWorld("paperdeck", api);
