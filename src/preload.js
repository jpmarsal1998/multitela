'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('multitela', {
  cmd: (name, args) => ipcRenderer.invoke('cmd', name, args),
  // Menu do sistema (fica por cima dos jogos). Devolve o id escolhido ou null.
  menu: (items, pos) => ipcRenderer.invoke('menu', items, pos),
  on: (channel, fn) => {
    if (!['state', 'memory', 'panes', 'update', 'key'].includes(channel)) return;
    ipcRenderer.on(channel, (_e, data) => fn(data));
  }
});
