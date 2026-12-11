'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('multitela', {
  cmd: (name, args) => ipcRenderer.invoke('cmd', name, args),
  on: (channel, fn) => {
    if (!['state', 'memory', 'panes', 'update'].includes(channel)) return;
    ipcRenderer.on(channel, (_e, data) => fn(data));
  }
});
