'use strict';
// Runs in every tab, but only exposes an API to Aster's own pages (aster://).
const { contextBridge, ipcRenderer } = require('electron');

if (window.location.protocol === 'aster:') {
  const call = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);
  contextBridge.exposeInMainWorld('aster', {
    submit: call('page:submit'),
    open: call('page:open'),
    bookmarks: call('page:bookmarks'),
    removeBookmark: call('page:removeBookmark'),
    history: call('page:history'),
    removeHistory: call('page:removeHistory'),
    clearHistory: call('page:clearHistory'),
    topSites: call('page:topSites'),
    openImport: call('page:openImport'),
    openSettings: call('page:openSettings'),
    settings: call('page:settings'),
    ask: call('page:ask'),
    market: call('page:market'),
    onRefresh: (cb) => { ipcRenderer.on('page:refresh', () => cb()); },
    downloads: call('page:downloads'),
    downloadAction: call('page:downloadAction'),
    clearDownloads: call('page:clearDownloads'),
  });
}
