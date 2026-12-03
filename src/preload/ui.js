'use strict';
// Bridge for the browser chrome (tab strip, toolbar, Claude sidebar).
const { contextBridge, ipcRenderer } = require('electron');

const on = (channel, cb) => {
  const h = (_e, data) => cb(data);
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
};

contextBridge.exposeInMainWorld('aster', {
  platform: process.platform,
  on,
  newTab: (url, priv) => ipcRenderer.send('tab:new', url, priv),
  newTabMenu: (x, y) => ipcRenderer.send('tab:new-menu', x, y),
  closeTab: (id) => ipcRenderer.send('tab:close', id),
  activateTab: (id) => ipcRenderer.send('tab:activate', id),
  go: (input, alt) => ipcRenderer.invoke('nav:go', input, alt),
  search: (q) => ipcRenderer.send('nav:search', q),
  back: () => ipcRenderer.send('nav:back'),
  forward: () => ipcRenderer.send('nav:forward'),
  reload: () => ipcRenderer.send('nav:reload'),
  stop: () => ipcRenderer.send('nav:stop'),
  toggleBookmark: () => ipcRenderer.invoke('bookmark:toggle'),
  home: () => ipcRenderer.send('nav:home'),
  bookmarkBar: {
    items: () => ipcRenderer.invoke('bookmarkbar:items'),
    open: (url, newTab) => ipcRenderer.send('bookmarkbar:open', url, newTab),
    folder: (folderPath, x, y) => ipcRenderer.send('bookmarkbar:folder', folderPath, x, y),
    overflow: (entries, x, y) => ipcRenderer.send('bookmarkbar:overflow', entries, x, y),
    context: (id, x, y) => ipcRenderer.send('bookmarkbar:context', id, x, y),
  },
  wallpapers: {
    add: () => ipcRenderer.invoke('wallpaper:add'),
    remove: (id) => ipcRenderer.invoke('wallpaper:remove', id),
    share: (id) => ipcRenderer.invoke('wallpaper:export', id),
  },
  chooseDownloadDir: () => ipcRenderer.invoke('downloads:choose'),
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    action: (id, act) => ipcRenderer.invoke('downloads:action', id, act),
    clear: () => ipcRenderer.invoke('downloads:clear'),
    page: () => ipcRenderer.send('downloads:page'),
    folder: () => ipcRenderer.send('downloads:folder'),
  },
  defaultBrowser: {
    status: () => ipcRenderer.invoke('browser:defaultStatus'),
    make: () => ipcRenderer.invoke('browser:makeDefault'),
  },
  keybinds: {
    set: (id, value) => ipcRenderer.invoke('keybinds:set', id, value),
    reset: () => ipcRenderer.invoke('keybinds:reset'),
    recording: (on) => ipcRenderer.send('keybinds:recording', on),
  },
  clearSiteData: () => ipcRenderer.invoke('data:clearSiteData'),
  suggest: (q) => ipcRenderer.invoke('suggest', q),
  setSidebar: (open) => ipcRenderer.send('ui:sidebar', open),
  setOverlay: (on, full) => ipcRenderer.send('ui:overlay', on, full),
  setPanel: (mode) => ipcRenderer.send('ui:panel', mode),
  claudeAiHome: () => ipcRenderer.send('claudeai:home'),
  copyPage: () => ipcRenderer.invoke('page:copy'),
  setFindBar: (open) => ipcRenderer.send('ui:findbar', open),
  find: (text, opts) => ipcRenderer.send('find', text, opts),
  capture: () => ipcRenderer.invoke('capture'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  showFile: (p) => ipcRenderer.send('show-file', p),
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    saveKey: (key) => ipcRenderer.invoke('auth:saveKey', key),
    clearKey: () => ipcRenderer.invoke('auth:clearKey'),
    login: (profile) => ipcRenderer.invoke('auth:login', profile),
    logout: () => ipcRenderer.invoke('auth:logout'),
    test: () => ipcRenderer.invoke('auth:test'),
    planStatus: () => ipcRenderer.invoke('auth:planStatus'),
    planLogin: () => ipcRenderer.invoke('auth:planLogin'),
    planInstall: () => ipcRenderer.invoke('auth:planInstall'),
  },
  chats: {
    create: () => ipcRenderer.invoke('chats:create'),
    send: (id, payload) => ipcRenderer.invoke('chats:send', id, payload),
    stop: (id) => ipcRenderer.send('chats:stop', id),
    list: () => ipcRenderer.invoke('chats:list'),
    open: (id) => ipcRenderer.invoke('chats:open', id),
    remove: (id) => ipcRenderer.invoke('chats:remove', id),
    clear: () => ipcRenderer.invoke('chats:clear'),
  },
  attachments: {
    add: (file) => ipcRenderer.invoke('attachments:add', file),
    link: (url) => ipcRenderer.invoke('attachments:link', url),
    wait: (id) => ipcRenderer.invoke('attachments:wait', id),
    pick: () => ipcRenderer.invoke('attachments:pick'),
    remove: (id) => ipcRenderer.invoke('attachments:remove', id),
  },
  features: {
    set: (id, on) => ipcRenderer.invoke('features:set', id, on),
    remove: (id) => ipcRenderer.invoke('features:remove', id),
    detail: (id) => ipcRenderer.invoke('features:detail', id),
    add: () => ipcRenderer.invoke('features:add'),
  },
  market: (hash) => ipcRenderer.send('market:open', hash),
  claudeCode: {
    status: () => ipcRenderer.invoke('cc:status'),
    enable: (on) => ipcRenderer.invoke('cc:enable', on),
    connect: () => ipcRenderer.invoke('cc:connect'),
    handoff: (instruction, pick) => ipcRenderer.invoke('cc:handoff', instruction, pick),
  },
  copy: (text) => ipcRenderer.send('copy', text),
  ask: (question) => ipcRenderer.invoke('ask', question),
  importer: {
    sources: () => ipcRenderer.invoke('import:sources'),
    run: (opts) => ipcRenderer.invoke('import:run', opts),
    html: () => ipcRenderer.invoke('import:html'),
    folder: () => ipcRenderer.invoke('import:folder'),
  },
});
