'use strict';
// Bridge for Aster's popups (src/pages/prompt.html). See src/main/prompts.js.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('popup', {
  onShow: (cb) => { ipcRenderer.on('prompt:show', (_e, spec) => cb(spec)); ipcRenderer.send('prompt:ready'); },
  answer: (id, value) => ipcRenderer.send('prompt:answer', id, value),
  size: (id, height) => ipcRenderer.send('prompt:size', id, height),
});
