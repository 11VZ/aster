'use strict';
const {
  app, BrowserWindow, WebContentsView, ipcMain, Menu, session, protocol, shell, dialog, nativeTheme, clipboard,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// Dev smoke tests run in a throwaway profile so they never touch the real one.
if (process.env.ASTER_SELFTEST) app.setPath('userData', path.join(process.env.ASTER_SELFTEST, 'profile'));

protocol.registerSchemesAsPrivileged([
  { scheme: 'aster', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
]);

const store = require('./store');
const auth = require('./auth');
const importer = require('./importer');
const claudeCode = require('./claude-code');
const claudePlan = require('./claude-plan');
const wallpapers = require('./wallpapers');
const keybinds = require('./keybinds');
const features = require('./features');
const chats = require('./chats');
const attachments = require('./attachments');
const defaultBrowser = require('./default-browser');
const downloads = require('./downloads');
const prompts = require('./prompts');
const market = require('./market');

// A link or .html file Windows (or another app) asked Aster to open at launch.
let launchUrl = defaultBrowser.urlFromArgs(process.argv);
const { ACCENTS, SECTIONS } = require('./settings-schema');
const { Assistant } = require('./assistant');
const { resolveInput, searchUrl, normalizeUrl, ENGINES, looksLikeUrl, isWebUrl, isClaudeHost } = require('./urls');

const isMac = process.platform === 'darwin';
const SRC = path.join(__dirname, '..');
const TAB_H = 40;
const TOOL_H = 46;
const TOP = TAB_H + TOOL_H;
const FIND_H = 42;
const BAR_H = 32; // bookmarks bar (matches #bmbar in styles.css)
const INSET = 6;
const NEWTAB = 'aster://newtab/';

let win = null;
let tabs = [];
let activeId = null;
let nextId = 1;
const closed = [];
const ui = { sidebar: false, sidebarWidth: 420, overlay: false, fullOverlay: false, findBar: false, panel: 'aster', htmlFs: null, htmlFsOwnsWindow: false };
const PANEL_PARTITION = 'persist:claudeai';
// Private tabs share one in-memory session: nothing is written to disk, and its cookies and
// storage are cleared when the last private tab closes.
const PRIVATE_PARTITION = 'aster-private';
const SB_HEAD = 46; // sidebar header height (matches .sb-head in styles.css)
let claudeView = null; // claude.ai side panel

// ---------------------------------------------------------------- helpers
const tabById = (id) => tabs.find((t) => t.id === id);
const activeTab = () => tabById(activeId);
const activeWC = () => activeTab()?.view.webContents;
const send = (ch, data) => { if (win && !win.isDestroyed()) win.webContents.send(ch, data); };
const uiEvent = (type, extra = {}) => send('ui', { type, ...extra });
// Menu shortcuts may fire while a tab or the claude.ai panel has keyboard focus.
const focusUi = (type, extra) => {
  if (ui.htmlFs != null) { // the page covers the whole window: leave HTML fullscreen first
    const id = ui.htmlFs;
    tabById(id)?.view.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
    leaveHtmlFullscreen(id);
  }
  if (win && !win.isDestroyed()) win.webContents.focus();
  uiEvent(type, extra);
};

function errorTarget(url) {
  if (!url || !url.startsWith('aster://error')) return null;
  try { return new URL(url).searchParams.get('u'); } catch { return null; }
}
function realUrl(t) {
  const u = t.view.webContents.getURL() || t.url || '';
  return errorTarget(u) || u;
}
function displayUrl(t) {
  const u = realUrl(t);
  return u.startsWith('aster://newtab') ? '' : u;
}

function tabInfo(t) {
  const wc = t.view.webContents;
  const url = realUrl(t);
  return {
    id: t.id,
    title: t.title || displayUrl(t) || 'New Tab',
    url: displayUrl(t),
    favicon: t.favicon,
    loading: t.loading,
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    bookmarked: store.isBookmarked(url),
    internal: url.startsWith('aster:'),
    secure: url.startsWith('https:'),
    private: !!t.private,
    claude: busyTabs.has(t.id), // a running Claude task is working in this tab
  };
}
let busyTabs = new Set();
let tabsTimer = null;
function sendTabs() {
  if (tabsTimer) return;
  tabsTimer = setTimeout(() => {
    tabsTimer = null;
    send('tabs', { tabs: tabs.map(tabInfo), activeId, bar: barVisible() });
    saveSession();
  }, 16);
}

// ---------------------------------------------------------------- layout
const isNewTab = (t) => !!t && realUrl(t).startsWith('aster://newtab');
function barVisible() {
  const mode = store.getSettings().bookmarkBar;
  return mode === 'always' || (mode === 'newtab' && isNewTab(activeTab()));
}
const chromeTop = () => TOP + (barVisible() ? BAR_H : 0);

function layout() {
  if (!win || win.isDestroyed()) return;
  const { width, height } = win.getContentBounds();
  const sw = ui.sidebar ? ui.sidebarWidth : 0;
  const chrome = chromeTop();
  const top = chrome + (ui.findBar ? FIND_H : 0);
  const bounds = {
    x: INSET, y: top,
    width: Math.max(0, width - sw - INSET * 2), height: Math.max(0, height - top - INSET),
  };
  const htmlFs = ui.htmlFs != null && ui.htmlFs === activeId;
  for (const t of tabs) {
    const show = t.id === activeId && (htmlFs || !ui.overlay);
    t.view.setVisible(show);
    if (show) {
      t.view.setBorderRadius(htmlFs ? 0 : 10);
      t.view.setBounds(htmlFs ? { x: 0, y: 0, width, height } : bounds);
    } else if (t.id !== activeId) {
      t.view.setBounds(bounds); // background tabs keep a real size, so Claude can lay out and capture them
    }
  }
  if (claudeView) {
    const show = ui.sidebar && ui.panel === 'claudeai' && !ui.fullOverlay && !htmlFs;
    claudeView.setVisible(show);
    if (show) {
      claudeView.setBounds({
        x: width - sw, y: chrome + SB_HEAD,
        width: Math.max(0, sw - INSET), height: Math.max(0, height - chrome - SB_HEAD - INSET),
      });
    }
  }
  prompts.refresh();
}

// ---------------------------------------------------------------- claude.ai side panel
// The real claude.ai web app in the sidebar. The user signs in there like in any
// browser tab, so it runs on their own Claude plan. Aster never reads, scripts or
// automates this view, and never touches its cookies.
const CLAUDE_AI = 'https://claude.ai/new';
// Sign-in providers that claude.ai opens as popups.
const IDP_POPUP_HOSTS = new Set(['accounts.google.com', 'appleid.apple.com', 'login.microsoftonline.com', 'login.live.com']);
const httpsHost = (url) => { try { const u = new URL(url); return u.protocol === 'https:' ? u.hostname.toLowerCase() : null; } catch { return null; } };

function ensureClaudeView() {
  if (claudeView || !win) return claudeView;
  // Separate session: the panel's claude.ai sign-in is never visible to tabs, tools or the MCP bridge.
  claudeView = new WebContentsView({ webPreferences: { partition: PANEL_PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true } });
  claudeView.setBorderRadius(10);
  claudeView.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#262624' : '#faf9f5');
  const wc = claudeView.webContents;
  const guard = (e, url) => {
    // The panel stays on https. Enterprise SSO may visit other https hosts; the UI shows that origin.
    if (!httpsHost(url)) { e.preventDefault(); if (isWebUrl(url)) createTab(url); }
  };
  wc.on('will-navigate', guard);
  wc.on('will-redirect', (e, url) => {
    if (e.isMainFrame === false) { if (!httpsHost(url)) e.preventDefault(); return; }
    guard(e, url);
  });
  const reportOrigin = () => {
    const host = httpsHost(wc.getURL()) || '';
    uiEvent('panel-origin', { host, trusted: isClaudeHost(wc.getURL()) });
  };
  wc.on('did-navigate', reportOrigin);
  wc.on('did-navigate-in-page', reportOrigin);
  wc.setWindowOpenHandler(({ url, disposition }) => {
    const host = httpsHost(url);
    if (host && isClaudeHost(url)) { wc.loadURL(url).catch(() => {}); return { action: 'deny' }; }
    if (disposition === 'new-window' && host && IDP_POPUP_HOSTS.has(host)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, autoHideMenuBar: true, webPreferences: { partition: PANEL_PARTITION, sandbox: true, contextIsolation: true } } };
    }
    if (isWebUrl(url)) createTab(url);
    return { action: 'deny' };
  });
  wc.on('did-create-window', (child) => hardenPopup(child));
  signInIdentity(wc);
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.linkURL) {
      if (isClaudeHost(p.linkURL)) items.push({ label: 'Open Link', click: () => wc.loadURL(p.linkURL).catch(() => {}) });
      else if (isWebUrl(p.linkURL)) items.push({ label: 'Open Link in New Tab', click: () => createTab(p.linkURL) });
      items.push({ label: 'Copy Link Address', click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    }
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    else items.push({ role: 'copy', enabled: !!p.selectionText }, { label: 'Reload claude.ai', click: () => wc.reload() });
    Menu.buildFromTemplate(items).popup({ window: win });
  });
  wc.on('did-fail-load', (_e, code, desc, _url, isMain) => {
    if (isMain && code !== -3) uiEvent('toast', { text: `claude.ai didn't load: ${desc}` });
  });
  win.contentView.addChildView(claudeView);
  wc.loadURL(CLAUDE_AI).catch(() => {});
  return claudeView;
}

// Popup windows have no address bar: show the origin in the title and keep them on the web.
function hardenPopup(child) {
  const cwc = child.webContents;
  signInIdentity(cwc); // "Sign in with Google" popups
  const origin = () => {
    const o = cwc.mainFrame?.origin;
    if (o && o !== 'null') { try { return new URL(o).host || o; } catch { /* fall through */ } }
    try { return new URL(cwc.getURL()).host || '(unknown site)'; } catch { return '(unknown site)'; }
  };
  const retitle = () => { if (!child.isDestroyed()) child.setTitle(`${origin()} — ${cwc.getTitle()}`); };
  retitle();
  cwc.on('page-title-updated', (e) => { e.preventDefault(); retitle(); });
  cwc.on('did-navigate', retitle);
  cwc.on('dom-ready', retitle);
  const guard = (e, url) => { if (!isWebUrl(url)) e.preventDefault(); };
  cwc.on('will-navigate', guard);
  cwc.on('will-redirect', guard);
  cwc.setWindowOpenHandler(({ url }) => { if (isWebUrl(url)) createTab(url); return { action: 'deny' }; });
}

function setPanel(mode) {
  ui.panel = mode === 'claudeai' ? 'claudeai' : 'aster';
  store.setSettings({ sidebarPanel: ui.panel });
  if (ui.panel === 'claudeai') ensureClaudeView();
  layout();
  if (ui.panel === 'claudeai' && ui.sidebar) claudeView?.webContents.focus();
}

// Puts the current page on the clipboard for the user to paste into claude.ai themselves.
async function pageForClipboard() {
  const ctx = await browserApi.pageContext(true);
  if (!ctx.url || ctx.restricted) return null;
  const quote = (s) => ['"""', s, '"""'].join('\n');
  const parts = [`${ctx.title}\n${ctx.url}`];
  if (ctx.selection) parts.push(`Selected text:\n${quote(ctx.selection)}`);
  else if (ctx.text) parts.push(`Page text:\n${quote(ctx.text.slice(0, 100000))}`);
  clipboard.writeText(parts.join('\n\n'));
  return { selection: !!ctx.selection, chars: (ctx.selection || ctx.text || '').length };
}

// ---------------------------------------------------------------- tabs
function createTab(url = NEWTAB, { active = true, index, private: priv = false } = {}) {
  if (!win) createWindow();
  const view = new WebContentsView({
    webPreferences: {
      preload: path.join(SRC, 'preload', 'page.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true,
      ...(priv ? { partition: PRIVATE_PARTITION } : {}),
    },
  });
  view.setBorderRadius(10);
  view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1f1e1c' : '#ffffff');
  const tab = { id: nextId++, view, title: '', url, favicon: null, loading: true, private: priv };
  if (index == null || index > tabs.length) tabs.push(tab); else tabs.splice(index, 0, tab);
  win.contentView.addChildView(view);
  wireTab(tab);
  view.webContents.loadURL(url).catch(() => {});
  if (active) activateTab(tab.id); else { layout(); sendTabs(); }
  return tab;
}

// ---------------------------------------------------------------- picture in picture
// Switch away from a tab that is playing a video and the video pops out into Chromium's floating
// Picture-in-Picture window (drag it anywhere, resize it, it stays on top of other apps); come back
// to the tab and it goes back in. Alt+P (or right-click a video) does it by hand.
const PIP_AUTO = `(() => {
  if (document.pictureInPictureElement) return 'already';
  const v = [...document.querySelectorAll('video')].filter((x) => !x.paused && !x.ended && x.readyState > 2 && !x.disablePictureInPicture
    && !x.muted && x.volume > 0 && x.offsetWidth * x.offsetHeight > 60000 && (x.duration > 20 || !isFinite(x.duration)))
    .sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight)[0];
  return v ? v.requestPictureInPicture().then(() => 'ok', (e) => 'err ' + e.message) : 'none';
})()`;
const PIP_TOGGLE = `(() => {
  if (document.pictureInPictureElement) return document.exitPictureInPicture().then(() => 'exited', () => 'err');
  const score = (x) => (x.paused ? 0 : 1e9) + x.offsetWidth * x.offsetHeight;
  const v = [...document.querySelectorAll('video')].filter((x) => !x.disablePictureInPicture && x.readyState > 0).sort((a, b) => score(b) - score(a))[0];
  return v ? v.requestPictureInPicture().then(() => 'ok', (e) => 'err ' + e.message) : 'none';
})()`;
const PIP_EXIT = "document.pictureInPictureElement ? document.exitPictureInPicture().then(() => 'exited', () => 'err') : 'none'";
let pipTabId = null;
// Videos often live in frames (embedded players), so try every frame. userGesture lets the page enter PiP.
async function inFrames(wc, code) {
  if (!wc || wc.isDestroyed()) return 'none';
  for (const f of wc.mainFrame.framesInSubtree) {
    try { const r = await f.executeJavaScript(code, true); if (['ok', 'already', 'exited'].includes(r)) return r; } catch { /* frame gone */ }
  }
  return 'none';
}
async function autoPip(t) {
  if (!t || !store.getSettings().autoPip) return;
  const r = await inFrames(t.view.webContents, PIP_AUTO);
  if (r === 'ok' || r === 'already') pipTabId = t.id;
}
async function leavePip(t) {
  if (!t || pipTabId !== t.id) return;
  pipTabId = null;
  await inFrames(t.view.webContents, PIP_EXIT);
}
async function togglePip(t = activeTab()) {
  if (!t) return;
  const r = await inFrames(t.view.webContents, PIP_TOGGLE);
  if (r === 'ok') pipTabId = t.id;
  else if (r === 'exited') pipTabId = null;
  else uiEvent('toast', { text: 'There is no video on this page to pop out.' });
}

function activateTab(id) {
  const t = tabById(id);
  if (!t) return false;
  if (ui.htmlFs != null && ui.htmlFs !== id) {
    tabById(ui.htmlFs)?.view.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
    leaveHtmlFullscreen(ui.htmlFs);
  }
  const prev = activeTab();
  if (prev && prev.id !== id) autoPip(prev);
  leavePip(t);
  activeId = id;
  layout();
  sendTabs();
  const u = t.view.webContents.getURL();
  if (u && !u.startsWith(NEWTAB)) t.view.webContents.focus();
  return true;
}

function leaveHtmlFullscreen(id) {
  if (ui.htmlFs !== id) return;
  ui.htmlFs = null;
  if (ui.htmlFsOwnsWindow && win && win.isFullScreen()) win.setFullScreen(false);
  ui.htmlFsOwnsWindow = false;
  layout();
}

function closeTab(id) {
  const i = tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  leaveHtmlFullscreen(id);
  const t = tabs[i];
  const url = realUrl(t);
  if (url && !url.startsWith('aster:') && !t.private) closed.push(url);
  tabs.splice(i, 1);
  win.contentView.removeChildView(t.view);
  t.view.webContents.close();
  if (t.private && !tabs.some((x) => x.private)) forgetPrivate();
  if (pipTabId === t.id) pipTabId = null;
  if (!tabs.length) { createTab(); focusUi('focus-omnibox'); return; }
  if (activeId === id) activateTab(tabs[Math.min(i, tabs.length - 1)].id);
  else sendTabs();
}

function newTabAndFocus(url, priv = false) {
  createTab(url || NEWTAB, { private: priv });
  if (!url) focusUi('focus-omnibox');
}

// The last private tab closed: clear the private session and private Claude chats.
function forgetPrivate() {
  downloads.dropPrivate();
  const ses = session.fromPartition(PRIVATE_PARTITION);
  ses.clearStorageData().catch(() => {});
  ses.clearCache().catch(() => {});
  chats.dropPrivate();
  claudePlan.purge(PRIVATE_WORKDIR()).catch(() => {});
}
const PRIVATE_WORKDIR = () => path.join(app.getPath('userData'), 'claude-code-private');

function wireTab(tab) {
  const wc = tab.view.webContents;
  // Private tabs leave no history and no remembered favicons.
  const history = (url) => { if (!tab.private && /^https?:/i.test(url)) store.addHistory(url, wc.getTitle()); };
  wc.on('did-start-loading', () => { tab.loading = true; sendTabs(); });
  wc.on('did-stop-loading', () => { tab.loading = false; sendTabs(); });
  wc.on('page-title-updated', (_e, title) => {
    tab.title = title;
    const u = wc.getURL();
    if (!tab.private && /^https?:/i.test(u)) store.setHistoryTitle(u, title);
    sendTabs();
  });
  wc.on('page-favicon-updated', (_e, favs) => { tab.favicon = (favs && favs[0]) || null; if (!tab.private) rememberFavicon(wc.getURL(), tab.favicon); sendTabs(); });
  wc.on('dom-ready', () => { if (!tab.private) features.applyToPage(wc); });
  wc.on('did-navigate', (_e, url) => {
    tab.url = url;
    tab.favicon = null;
    if (url.startsWith('aster:')) tab.title = '';
    history(url);
    if (tab.id === activeId) layout(); // the bookmarks bar may follow the new tab page
    sendTabs();
  });
  wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) { tab.url = url; history(url); sendTabs(); } });
  wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
    if (!isMain || code === -3 || url.startsWith('aster:')) return;
    wc.loadURL(`aster://error/?u=${encodeURIComponent(url)}&c=${code}&d=${encodeURIComponent(desc)}`).catch(() => {});
  });
  const internalGuard = (e, url) => {
    if (url.startsWith('aster:') && !wc.getURL().startsWith('aster:')) e.preventDefault();
  };
  wc.on('will-navigate', internalGuard);
  wc.on('will-redirect', internalGuard);
  wc.on('did-create-window', (child) => hardenPopup(child));
  signInIdentity(wc); // tabs
  wc.on('did-start-navigation', (e) => { // marketplace share links open in Aster's marketplace page
    const to = e.isMainFrame && !e.isSameDocument && market.pageFor(e.url);
    if (to) setImmediate(() => { if (!wc.isDestroyed()) wc.loadURL(to).catch(() => {}); });
  });
  wc.on('enter-html-full-screen', () => {
    ui.htmlFs = tab.id;
    if (win && !win.isFullScreen()) { ui.htmlFsOwnsWindow = true; win.setFullScreen(true); }
    layout();
  });
  wc.on('leave-html-full-screen', () => leaveHtmlFullscreen(tab.id));
  wc.setWindowOpenHandler(({ url, disposition }) => {
    if (url.startsWith('aster:') && !wc.getURL().startsWith('aster:')) return { action: 'deny' };
    if (disposition === 'new-window') {
      // Real popups (e.g. "Sign in with Google") keep window.opener working.
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 700, autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, ...(tab.private ? { partition: PRIVATE_PARTITION } : {}) } } };
    }
    createTab(url, { active: disposition !== 'background-tab', index: tabs.indexOf(tab) + 1, private: tab.private });
    return { action: 'deny' };
  });
  wc.on('context-menu', (_e, p) => contextMenu(tab, p));
  wc.on('found-in-page', (_e, r) => send('find-result', { active: r.activeMatchOrdinal, total: r.matches }));
  wc.on('render-process-gone', () => { tab.title = 'Page crashed — reload to retry'; tab.loading = false; sendTabs(); });
}

function contextMenu(tab, p) {
  const wc = tab.view.webContents;
  const items = [];
  const short = (s) => (s.length > 32 ? `${s.slice(0, 32)}…` : s);
  if (p.linkURL) {
    items.push(
      { label: 'Open Link in New Tab', click: () => createTab(p.linkURL, { active: false, index: tabs.indexOf(tab) + 1, private: tab.private }) },
      ...(tab.private ? [] : [{ label: 'Open Link in Private Tab', click: () => createTab(p.linkURL, { active: false, index: tabs.indexOf(tab) + 1, private: true }) }]),
      { label: 'Copy Link Address', click: () => clipboard.writeText(p.linkURL) },
      { type: 'separator' },
    );
  }
  if (p.mediaType === 'video') {
    items.push({ label: 'Picture in Picture', click: () => togglePip(tab) }, { type: 'separator' });
  }
  if (p.mediaType === 'image' && p.srcURL) {
    items.push(
      { label: 'Open Image in New Tab', click: () => createTab(p.srcURL, { active: false }) },
      { label: 'Copy Image', click: () => wc.copyImageAt(p.x, p.y) },
      { type: 'separator' },
    );
  }
  if (p.selectionText) {
    const sel = p.selectionText.trim();
    items.push(
      { label: `Ask Claude about “${short(sel)}”`, click: () => uiEvent('ask', { text: `Explain this: "${sel.slice(0, 2000)}"` }) },
      { label: `Search for “${short(sel)}”`, click: () => createTab(searchUrl(sel, store.getSettings().searchEngine)) },
      { role: 'copy' },
      { type: 'separator' },
    );
  }
  if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }, { type: 'separator' });
  items.push(
    { label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
    { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
    { label: 'Reload', click: () => reload(tab) },
    { type: 'separator' },
    { label: 'Summarize Page with Claude', click: () => uiEvent('ask', { text: 'Summarize this page.' }) },
    { label: 'Send Page to Claude Code…', click: () => handoffToClaudeCode('') },
    { label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) },
  );
  Menu.buildFromTemplate(items).popup({ window: win });
}

function reload(t = activeTab()) {
  if (!t) return;
  const wc = t.view.webContents;
  const target = errorTarget(wc.getURL());
  if (target) wc.loadURL(target).catch(() => {}); else wc.reload();
}

function navigate(input, alt = false, tabId) {
  const r = resolveInput(input, store.getSettings(), alt);
  if (!r) return null;
  if (r.type === 'url') {
    const t = (tabId && tabById(tabId)) || activeTab() || createTab();
    t.view.webContents.loadURL(r.url).catch(() => {});
    t.view.webContents.focus();
  }
  return r;
}

async function pageContextOf(t, includeText) {
  if (!t) return {};
  const url = displayUrl(t);
  if (!url || url.startsWith('aster:')) return { title: 'Start page', url: '' };
  const wc = t.view.webContents;
  if (!isWebUrl(wc.getURL()) || isClaudeHost(wc.getURL())) return { title: wc.getTitle(), url, restricted: true };
  let r = {};
  try {
    const code = `(() => ({ sel: String(window.getSelection() || '').trim().slice(0, 8000), text: ${includeText ? "document.body ? document.body.innerText : ''" : "''"} }))()`;
    r = await Promise.race([wc.executeJavaScript(code, true), new Promise((res) => setTimeout(() => res({}), 4000))]);
  } catch { /* page not scriptable */ }
  return { title: wc.getTitle(), url, selection: r.sel || '', text: (r.text || '').replace(/\n{3,}/g, '\n\n') };
}

const background = () => !!store.getSettings().claudeBackground;

// Aster's own tools (app-tools.js). In background mode Claude never puts Settings or a new tab
// in front of you.
const appHooks = {
  applySettings: (patch) => applySettings(patch),
  openSettings: (section, setting) => { if (background()) return false; focusUi('open-settings', { section, setting }); return true; },
  showNewTab: () => { if (background()) return false; if (!isNewTab(activeTab())) createTab(NEWTAB); return true; },
  refreshFeatures: () => applyFeatures(),
  captureHome: (wallpaperId) => captureHome(wallpaperId),
  refreshWallpapers: () => {
    send('settings', uiSettings());
    for (const t of tabs) if (t.view.webContents.getURL().startsWith('aster://')) t.view.webContents.send('page:refresh');
  },
};

// A picture of the home screen (the new tab page) as the user sees it, optionally with another
// wallpaper, rendered in a hidden window so nothing on screen changes.
async function captureHome(wallpaperId) {
  const w = new BrowserWindow({
    show: false, width: 1280, height: 800, backgroundColor: '#0b0b10',
    webPreferences: { preload: path.join(SRC, 'preload', 'page.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  try {
    await w.loadURL(`${NEWTAB}${wallpaperId ? `?wallpaper=${encodeURIComponent(wallpaperId)}` : ''}`);
    await new Promise((r) => setTimeout(r, 2200)); // let the wallpaper animate in
    return await w.webContents.capturePage();
  } finally { w.destroy(); }
}

// Browser surface for the Claude Code bridge and the clipboard helper: the tab you're looking at.
const browserApi = {
  activeWC,
  listTabs: () => tabs.map((t) => ({ id: t.id, title: t.title || 'New Tab', url: displayUrl(t), active: t.id === activeId })),
  switchTab: (id) => activateTab(id),
  openTab: (url) => createTab(url).view.webContents,
  pageContext: (includeText) => pageContextOf(activeTab(), includeText),
  app: appHooks,
};

// Browser surface for one Claude chat. Each chat works in its own tab (the one you were on when
// you asked), so several can run at once and keep going when you switch tabs. In background
// mode it never switches your tab: new pages open in background tabs instead.
function taskBrowser(chat) {
  const tab = () => tabById(chat.tabId) || null;
  const bind = (t) => { chat.tabId = t.id; t.view.webContents.setBackgroundThrottling(false); sendTabs(); };
  return {
    activeWC: () => tab()?.view.webContents || null,
    listTabs: () => tabs.map((t) => ({
      id: t.id, title: t.title || 'New Tab', url: displayUrl(t), active: t.id === chat.tabId,
      ...(t.id === activeId ? { userIsViewing: true } : {}), ...(t.private ? { private: true } : {}),
    })),
    switchTab: (id) => { const t = tabById(id); if (!t) return false; bind(t); if (!background()) activateTab(id); return true; },
    openTab: (url) => {
      const from = tab();
      const t = createTab(url, { active: !background(), private: !!from?.private, index: from ? tabs.indexOf(from) + 1 : undefined });
      bind(t);
      return t.view.webContents;
    },
    // Background mode: don't navigate away from the page you're looking at; use a new background tab.
    navigationTarget: () => {
      const t = tab();
      if (!t || !background() || t.id !== activeId) return t?.view.webContents || null;
      const nt = createTab('about:blank', { active: false, private: !!t.private, index: tabs.indexOf(t) + 1 });
      bind(nt);
      return nt.view.webContents;
    },
    pageContext: (includeText) => pageContextOf(tab(), includeText),
    app: appHooks,
  };
}

// ---------------------------------------------------------------- settings
// Settings the aster:// pages (new tab, library) show.
const PAGE_KEYS = new Set(['wallpaper', 'wallpaperDim', 'newtabShortcuts', 'newtabClock', 'accent', 'omniboxDefault', 'searchEngine']);

function uiSettings() {
  return {
    ...store.getSettings(),
    engines: Object.fromEntries(Object.entries(ENGINES).map(([k, v]) => [k, v.name])),
    version: app.getVersion(),
    accents: ACCENTS,
    sections: SECTIONS,
    wallpapers: wallpapers.list(),
    defaultDownloadDir: app.getPath('downloads'),
    commands: keybinds.COMMANDS,
    features: features.list(),
    featureUiCss: features.uiCss(),
    sharedUiCss: features.uiCss(true),
    featureButtons: features.buttons(),
  };
}

function pageSettings(sender) {
  const s = store.getSettings();
  return {
    private: !!tabs.find((t) => t.view.webContents === sender)?.private,
    omniboxDefault: s.omniboxDefault,
    engine: ENGINES[s.searchEngine]?.name || 'Google',
    wallpaper: wallpapers.exists(s.wallpaper) ? s.wallpaper : 'none',
    wallpaperRev: wallpapers.list().find((w) => w.id === s.wallpaper)?.rev || 0,
    wallpaperDim: s.wallpaperDim,
    shortcuts: s.newtabShortcuts,
    clock: s.newtabClock,
    accent: ACCENTS[s.accent] || ACCENTS.clay,
  };
}

/** The one place settings change, from the Settings window or from Claude's tools. */
// (A chat whose model or sign-in changed starts fresh context on its next message: see assistant.js.)
function applySettings(patch) {
  const before = store.getSettings();
  const s = store.setSettings(patch);
  const changed = Object.keys(patch).filter((k) => before[k] !== s[k]);
  if (!changed.length) return uiSettings();
  if (changed.includes('theme')) nativeTheme.themeSource = s.theme;
  if (changed.includes('bookmarkBar')) { layout(); sendTabs(); }
  if (changed.includes('saveTabs')) { if (s.saveTabs) saveSession({ now: true }); else forgetSession(); }
  if (changed.includes('keybinds') || changed.includes('bookmarkBar')) buildMenu();
  const out = uiSettings();
  send('settings', out);
  if (changed.some((k) => PAGE_KEYS.has(k))) {
    for (const t of tabs) if (t.view.webContents.getURL().startsWith('aster://')) t.view.webContents.send('page:refresh');
  }
  return out;
}

// Features changed: swap their styles on open pages (scripts apply from the next page load)
// and update the browser UI (style tweaks, toolbar buttons).
function applyFeatures() {
  for (const t of tabs) if (!t.private && /^https?:/i.test(t.view.webContents.getURL())) features.applyCss(t.view.webContents);
  send('settings', uiSettings());
}

/** Turns a feature on or off. Code, and anything made by someone else, is shown and confirmed first. */
async function setFeature(id, on) {
  const f = features.detail(id);
  if (!f) return false;
  if (on && !f.enabled && (f.shared || f.js)) {
    const from = f.by === 'market' ? `${f.market?.by || 'Someone'} shared this in the marketplace.` : f.by === 'file' ? 'This came from a file.' : f.by === 'claude' ? 'Claude made this for you.' : '';
    const yes = await prompts.confirm({ icon: 'puzzle', title: `Turn on “${f.name}”?`, detail: `${from} Only turn it on if you trust it. Here is everything it does:`.trim(), rows: features.explain(f), ok: 'Turn on' });
    const now = features.detail(id);
    if (!yes || !now || now.updated !== f.updated) return false; // changed while you were reading
  }
  features.setEnabled(id, on);
  applyFeatures();
  return true;
}

// ---------------------------------------------------------------- bookmarks bar
// Aster's own bookmarks (no folder) plus the bar folder of imported browsers
// ("Chrome/Bookmarks bar", "Edge/Favorites bar", "Firefox/Bookmarks Toolbar").
const BAR_FOLDER = /^(bookmarks bar|bookmark bar|bookmark_bar|bookmarks toolbar|toolbar|favorites bar|favourites bar)$/i;
const favicons = () => store.loadData('favicons', {});
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };
function rememberFavicon(pageUrl, icon) {
  const host = hostOf(pageUrl);
  if (!host || !icon || !/^https?:/i.test(icon)) return;
  const map = favicons();
  if (map[host] === icon) return;
  const keys = Object.keys(map);
  if (keys.length > 2000) delete map[keys[0]];
  map[host] = icon;
  store.saveData('favicons');
}

function barPath(folder) {
  const parts = String(folder || '').split('/');
  const i = parts.findIndex((p) => BAR_FOLDER.test(p.trim()));
  return i < 0 ? null : { root: parts.slice(0, i + 1).join('/'), rest: parts.slice(i + 1) };
}
const barLink = (b) => ({ type: 'link', id: b.id, title: b.title || b.url, url: b.url, favicon: favicons()[hostOf(b.url)] || null });

function bookmarkBarItems() {
  const items = [];
  const folders = new Set();
  const all = store.bookmarks();
  for (const b of all) {
    const p = b.folder ? barPath(b.folder) : null;
    if (!p) continue;
    if (!p.rest.length) items.push(barLink(b));
    else {
      const key = `${p.root}/${p.rest[0]}`;
      if (!folders.has(key)) { folders.add(key); items.push({ type: 'folder', name: p.rest[0], path: key }); }
    }
  }
  for (const b of all.filter((x) => !x.folder).sort((a, b) => (a.added || 0) - (b.added || 0))) items.push(barLink(b));
  return { items, total: all.length };
}

function openBookmark(url, newTab) {
  if (!isWebUrl(url) && !/^file:/i.test(url)) return;
  if (newTab || !activeTab()) createTab(url, { active: newTab !== 'background' });
  else { activeWC().loadURL(url).catch(() => {}); activeWC().focus(); }
}

// Folder contents as native menus: they draw above the web page, which DOM menus can't.
function folderMenu(folderPath) {
  const inside = store.bookmarks().filter((b) => b.folder === folderPath || b.folder?.startsWith(`${folderPath}/`));
  const subs = new Map();
  const links = [];
  for (const b of inside) {
    if (b.folder === folderPath) links.push(b);
    else { const name = b.folder.slice(folderPath.length + 1).split('/')[0]; if (!subs.has(name)) subs.set(name, `${folderPath}/${name}`); }
  }
  const items = [...subs.entries()].map(([name, p]) => ({ label: name, submenu: folderMenu(p) }));
  for (const b of links.slice(0, 300)) items.push({ label: (b.title || b.url).slice(0, 70), click: () => openBookmark(b.url) });
  if (links.length > 1) items.push({ type: 'separator' }, { label: `Open all ${Math.min(links.length, 20)} in new tabs`, click: () => links.slice(0, 20).forEach((b) => createTab(b.url, { active: false })) });
  return items.length ? items : [{ label: '(empty)', enabled: false }];
}

function popup(items, x, y) {
  if (!win || !items.length) return;
  Menu.buildFromTemplate(items).popup({ window: win, x: Math.round(x), y: Math.round(y) });
}

function bookmarkContextMenu(id) {
  const b = store.bookmarks().find((x) => x.id === id);
  const barModes = [['always', 'Always'], ['newtab', 'Only on the new tab page'], ['never', 'Never']].map(([v, label]) => ({
    label, type: 'radio', checked: store.getSettings().bookmarkBar === v, click: () => applySettings({ bookmarkBar: v }),
  }));
  const items = [];
  if (b) {
    items.push(
      { label: 'Open', click: () => openBookmark(b.url) },
      { label: 'Open in New Tab', click: () => openBookmark(b.url, 'background') },
      { label: 'Copy Link Address', click: () => clipboard.writeText(b.url) },
      { type: 'separator' },
      { label: 'Remove Bookmark', click: () => { store.removeBookmark(b.id); sendTabs(); } },
      { type: 'separator' },
    );
  }
  items.push({ label: 'Show Bookmarks Bar', submenu: barModes }, { label: 'Bookmark Manager', click: () => createTab('aster://library/#bookmarks') });
  return items;
}

// ---------------------------------------------------------------- saved tabs
// With "Save tabs on close" on, the open tabs are written shortly after every change (so a crash
// or power cut loses little) and once more as the window closes; they reopen on the next start.
let sessionFrozen = false; // the window is closing: its tabs are going away, keep the last save
let sessionTimer = null;
function saveSession({ now = false } = {}) {
  clearTimeout(sessionTimer);
  const write = () => {
    if (sessionFrozen || !win || win.isDestroyed() || !store.getSettings().saveTabs) return;
    const keep = tabs.filter((t) => !t.private && /^(https?|file):/i.test(realUrl(t)));
    store.saveData('session', { urls: keep.map(realUrl).slice(0, 50), active: keep.indexOf(activeTab()) });
    if (now) store.flush('session');
  };
  if (now) write(); else sessionTimer = setTimeout(write, 1500);
}
function forgetSession() {
  store.saveData('session', { urls: [], active: -1 });
  store.flush('session');
}
function restoreSession() {
  const { urls = [], active = -1 } = store.loadData('session', {});
  if (!store.getSettings().saveTabs || !urls.length) return false;
  const pick = Math.max(0, Math.min(active, urls.length - 1));
  urls.forEach((u, i) => createTab(u, { active: i === pick }));
  return true;
}

// ---------------------------------------------------------------- protocol (aster://)
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const VENDOR = {
  '/vendor/marked.js': () => path.join(SRC, '..', 'node_modules', 'marked', 'lib', 'marked.umd.js'),
  '/vendor/purify.js': () => path.join(SRC, '..', 'node_modules', 'dompurify', 'dist', 'purify.min.js'),
};
function registerProtocol() {
  // Private tabs have their own session, which needs its own handler for aster:// pages.
  const handle = (fn) => { protocol.handle('aster', fn); session.fromPartition(PRIVATE_PARTITION).protocol.handle('aster', fn); };
  handle(async (req) => {
    const u = new URL(req.url);
    let base;
    let file;
    const p = decodeURIComponent(u.pathname);
    if (u.host === 'wallpaper') return wallpapers.serve(p);
    if (u.host === 'market' && p.startsWith('/thumb/')) return market.thumb(p.slice(7));
    if (u.host === 'ui') {
      base = path.join(SRC, 'renderer');
      file = VENDOR[p] ? VENDOR[p]() : path.join(base, p);
      if (VENDOR[p]) base = path.dirname(file);
    } else {
      base = path.join(SRC, 'pages');
      file = path.join(base, p === '/' ? `${u.host}.html` : p);
    }
    if (!path.resolve(file).startsWith(path.resolve(base))) return new Response('Forbidden', { status: 403 });
    try {
      const data = await fs.promises.readFile(file);
      return new Response(data, { headers: { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

// ---------------------------------------------------------------- passkeys (macOS Touch ID)
// Signed Mac builds made by scripts/build-mac.js with your Apple team carry a keychain-access-groups
// entitlement and write its group into the packaged package.json as webauthnKeychainGroup. Then
// sites can create and use passkeys stored for Aster on this Mac and unlocked with Touch ID.
// Unsigned builds don't have the entitlement, so this stays off there.
function setupTouchIdPasskeys() {
  if (process.platform !== 'darwin' || typeof app.configureWebAuthn !== 'function') return;
  let group = '';
  try { group = String(require('../../package.json').webauthnKeychainGroup || ''); } catch { /* no package.json */ }
  if (!group) return;
  try {
    app.configureWebAuthn({ touchID: { keychainAccessGroup: group, promptReason: 'sign in to $1' } });
  } catch (e) { console.error('Touch ID passkeys are unavailable:', e); }
}

// ---------------------------------------------------------------- session
// Google sign-in ("This browser or app may not be secure"): Google turns away Electron browsers
// that disguise themselves (as Firefox, or as plain Chrome, which is what Aster shows elsewhere) but
// accepts Electron's own, unmodified user agent with Chromium's own client hints. So Google's sign-in
// hosts see Aster's real identity, in request headers and in the page, and nothing else changes.
let electronUA = ''; // Electron's untouched user agent, captured at startup before Aster trims it
const SIGNIN_HOSTS = new Set(['accounts.google.com', 'accounts.youtube.com']);
const isGoogleSignIn = (url) => { try { return SIGNIN_HOSTS.has(new URL(url).hostname); } catch { return false; } };
// The page's navigator.userAgent has to agree with the header, so switch the tab's user agent as
// it goes to (and leaves) a sign-in page. Used for tabs, popups and the claude.ai panel.
function signInIdentity(wc) {
  wc.on('did-start-navigation', (e, legacyUrl, legacyInPlace, legacyMain) => {
    const url = e?.url ?? legacyUrl;
    const main = e?.isMainFrame ?? legacyMain;
    const sameDoc = e?.isSameDocument ?? legacyInPlace;
    if (!main || sameDoc || !electronUA || wc.isDestroyed()) return;
    const want = isGoogleSignIn(url) ? electronUA : app.userAgentFallback;
    if (wc.getUserAgent() !== want) wc.setUserAgent(want);
  });
}

const permissionAnswers = new Map();
function setupSession(ses) {
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (['fullscreen', 'clipboard-sanitized-write', 'pointerLock'].includes(permission)) return callback(true);
    if (!win || wc === win.webContents) return callback(false);
    const url = details.requestingUrl || '';
    let origin = url;
    try { origin = new URL(url).origin; } catch { /* keep raw */ }
    let what = permission;
    let target = '';
    let key = `${origin}|${permission}`;
    if (permission === 'media') {
      const types = [...(details.mediaTypes || [])].sort();
      what = types.length === 1 ? (types[0] === 'video' ? 'camera' : 'microphone') : 'camera and microphone';
      key += `|${types.join(',')}`;
    } else if (permission === 'openExternal') {
      target = details.externalURL || '';
      try { const u = new URL(target); target = `${u.protocol}${u.host ? `//${u.host}` : ''}`; } catch { /* keep raw */ }
      target = `another app (${target.slice(0, 60)})`;
      key += `|${target}`;
    }
    const remember = permission !== 'openExternal';
    if (remember && permissionAnswers.has(key)) return callback(permissionAnswers.get(key));
    prompts.site({ wc, url, what, target, key }).then((answer) => {
      if (remember && answer) permissionAnswers.set(key, answer === 'allow'); // closing it without choosing isn't an answer
      callback(answer === 'allow');
    });
  });
  // Passkeys: when a site lets you pick from saved passkeys (Touch ID on a Mac, or a security key),
  // ask which one. Without a listener Electron cancels those sign-ins.
  ses.on('select-webauthn-account', async (_e, details, callback) => {
    let picked = null;
    try {
      const accounts = Array.isArray(details?.accounts) ? details.accounts : [];
      if (accounts.length === 1) picked = accounts[0].credentialId; // Touch ID still asks you to confirm
      else if (accounts.length > 1) {
        const shown = accounts.slice(0, 8);
        const answer = await prompts.ask({
          kind: 'dialog', icon: 'key', title: `Sign in to ${details.relyingPartyId || 'this site'}`, detail: 'Which passkey do you want to use?',
          choices: shown.map((a, i) => ({ id: `k${i}`, label: a.displayName || a.name || 'Passkey', detail: a.displayName && a.name !== a.displayName ? a.name : '' })),
          buttons: [{ id: 'cancel', label: 'Cancel' }],
        });
        picked = /^k\d$/.test(answer || '') ? shown[Number(answer.slice(1))].credentialId : null;
      }
    } finally {
      if (picked) callback(picked); else callback();
    }
  });
  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const h = details.requestHeaders;
    // Do Not Track / Global Privacy Control, when the user turned it on.
    if (store.getSettings().doNotTrack) { h.DNT = '1'; h['Sec-GPC'] = '1'; }
    if (electronUA && isGoogleSignIn(details.url)) {
      for (const k of Object.keys(h)) if (/^user-agent$/i.test(k)) delete h[k];
      h['User-Agent'] = electronUA; // client hints stay Chromium's own, which match it
    }
    callback({ requestHeaders: h });
  });
  ses.on('will-download', (_e, item, wc) => {
    if (attachments.isReader(wc)) { item.cancel(); return; } // a hidden window reading an attached link
    const s = store.getSettings();
    const dir = s.downloadDir && fs.existsSync(s.downloadDir) ? s.downloadDir : app.getPath('downloads');
    const ext = path.extname(item.getFilename());
    const stem = path.basename(item.getFilename(), ext);
    let target = path.join(dir, item.getFilename());
    for (let i = 1; fs.existsSync(target); i++) target = path.join(dir, `${stem} (${i})${ext}`);
    if (s.askWhereToSave) item.setSaveDialogOptions({ defaultPath: target });
    else item.setSavePath(target);
    const rec = downloads.track(item, { private: ses === session.fromPartition(PRIVATE_PARTITION), path: s.askWhereToSave ? '' : target });
    uiEvent('download-started', { id: rec.id });
    item.once('done', (_ev, state) => {
      const saved = item.getSavePath() || target;
      if (state === 'completed') downloaded.add(saved);
      if (state === 'completed') uiEvent('toast', { text: `Downloaded ${path.basename(saved)}`, action: 'Open', download: rec.id });
      else if (state === 'interrupted') uiEvent('toast', { text: `Download failed: ${path.basename(saved)}`, action: 'Downloads', downloads: true });
    });
  });
}
const downloaded = new Set(); // files "Show" may reveal

// ---------------------------------------------------------------- window
function titleBarColors() {
  const dark = nativeTheme.shouldUseDarkColors;
  return { color: dark ? '#191817' : '#efede8', symbolColor: dark ? '#d9d6cf' : '#3b3a37', height: TAB_H };
}

function createWindow() {
  sessionFrozen = false;
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 760, minHeight: 500, show: false, title: 'Aster',
    backgroundColor: titleBarColors().color,
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 16, y: 14 } } : { titleBarOverlay: titleBarColors() }),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(SRC, 'preload', 'ui.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true,
    },
  });
  win.loadURL('aster://ui/index.html');
  win.once('ready-to-show', () => win.show());
  for (const ev of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) win.on(ev, layout);
  win.on('enter-full-screen', () => uiEvent('fullscreen', { value: true }));
  win.on('leave-full-screen', () => {
    if (ui.htmlFs != null) {
      const id = ui.htmlFs;
      tabById(id)?.view.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
      ui.htmlFsOwnsWindow = false;
      leaveHtmlFullscreen(id);
    }
    uiEvent('fullscreen', { value: false });
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) createTab(url);
    return { action: 'deny' };
  });
  win.webContents.on('did-finish-load', () => {
    // A fresh UI starts with the sidebar, overlays and find bar closed: match it.
    ui.panel = store.getSettings().sidebarPanel === 'claudeai' ? 'claudeai' : 'aster';
    ui.sidebar = false;
    ui.overlay = false;
    ui.fullOverlay = false;
    if (ui.findBar) activeWC()?.stopFindInPage('clearSelection');
    ui.findBar = false;
    layout();
    if (!tabs.length) {
      const restored = restoreSession();
      if (launchUrl) { createTab(launchUrl); launchUrl = null; } else if (!restored) { createTab(); focusUi('focus-omnibox'); }
    } else sendTabs();
  });
  win.on('close', () => { saveSession({ now: true }); sessionFrozen = true; });
  win.on('closed', () => {
    for (const t of tabs) { try { t.view.webContents.close(); } catch { /* already gone */ } }
    try { claudeView?.webContents.close(); } catch { /* already gone */ }
    const hadPrivate = tabs.some((t) => t.private);
    prompts.reset();
    win = null;
    claudeView = null;
    tabs = [];
    activeId = null;
    Object.assign(ui, { sidebar: false, overlay: false, fullOverlay: false, findBar: false, htmlFs: null, htmlFsOwnsWindow: false });
    chats.stopAll();
    if (hadPrivate) forgetPrivate();
  });
}

// ---------------------------------------------------------------- menu
function buildMenu() {
  const wcDo = (fn) => () => { const wc = activeWC(); if (wc) fn(wc); };
  const zoom = (d) => wcDo((wc) => wc.setZoomLevel(d === 0 ? 0 : wc.getZoomLevel() + d));
  const tabSwitch = (delta) => () => {
    if (!tabs.length) return;
    const i = tabs.findIndex((t) => t.id === activeId);
    activateTab(tabs[(i + delta + tabs.length) % tabs.length].id);
  };
  const s = store.getSettings();
  const k = (id) => keybinds.accel(id, s.keybinds); // the user's shortcut for a command (undefined = none)
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'New Tab', accelerator: k('newTab'), click: () => newTabAndFocus() },
        { label: 'New Private Tab', accelerator: k('newPrivateTab'), click: () => newTabAndFocus(undefined, true) },
        { label: 'Reopen Closed Tab', accelerator: k('reopenTab'), click: () => { const u = closed.pop(); if (u) createTab(u); } },
        { label: 'Close Tab', accelerator: k('closeTab'), click: () => { if (activeId) closeTab(activeId); } },
        { type: 'separator' },
        { label: 'Import Bookmarks & History…', click: () => focusUi('open-import') },
        { label: 'Send Page to Claude Code…', accelerator: k('sendToClaudeCode'), click: () => handoffToClaudeCode('') },
        { label: 'Settings…', accelerator: k('settings'), click: () => focusUi('open-settings') },
        { label: 'Keyboard Shortcuts…', click: () => focusUi('open-settings', { section: 'shortcuts' }) },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit' }]),
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Open Location', accelerator: k('focusAddressBar'), click: () => focusUi('focus-omnibox') },
        { label: 'Toggle Claude', accelerator: k('toggleClaude'), click: () => (ui.sidebar ? uiEvent('toggle-sidebar') : focusUi('toggle-sidebar')) },
        { label: 'Copy Page for claude.ai', accelerator: k('copyForClaudeAi'), click: () => uiEvent('copy-page') },
        { label: 'Find in Page', accelerator: k('find'), click: () => focusUi('find') },
        { type: 'separator' },
        { label: 'Reload', accelerator: k('reload'), click: () => reload() },
        { label: 'Hard Reload', accelerator: k('hardReload'), click: wcDo((wc) => wc.reloadIgnoringCache()) },
        { label: 'Picture in Picture', accelerator: k('pictureInPicture'), click: () => togglePip() },
        { label: 'Home', accelerator: k('goHome'), click: () => { const wc = activeWC(); if (wc) wc.loadURL(NEWTAB).catch(() => {}); else createTab(); } },
        { type: 'separator' },
        { label: 'Zoom In', accelerator: k('zoomIn'), click: zoom(0.5) },
        { label: 'Zoom Out', accelerator: k('zoomOut'), click: zoom(-0.5) },
        { label: 'Actual Size', accelerator: k('zoomReset'), click: zoom(0) },
        { type: 'separator' },
        { label: 'Developer Tools', accelerator: k('devTools'), click: wcDo((wc) => wc.toggleDevTools()) },
        { label: 'Developer Tools (Browser UI)', click: () => win?.webContents.openDevTools({ mode: 'detach' }) },
        { role: 'togglefullscreen', ...(k('fullscreen') ? { accelerator: k('fullscreen') } : { registerAccelerator: false }) },
      ],
    },
    {
      label: 'History',
      submenu: [
        { label: 'Back', accelerator: k('back'), click: wcDo((wc) => wc.navigationHistory.goBack()) },
        { label: 'Forward', accelerator: k('forward'), click: wcDo((wc) => wc.navigationHistory.goForward()) },
        ...(isMac ? [] : [
          { label: 'Back', accelerator: 'Alt+Left', visible: false, click: wcDo((wc) => wc.navigationHistory.goBack()) },
          { label: 'Forward', accelerator: 'Alt+Right', visible: false, click: wcDo((wc) => wc.navigationHistory.goForward()) },
        ]),
        { type: 'separator' },
        { label: 'Show All History', accelerator: k('showHistory'), click: () => createTab('aster://library/#history') },
        { label: 'Downloads', accelerator: k('downloads'), click: () => focusUi('open-downloads') },
      ],
    },
    {
      label: 'Bookmarks',
      submenu: [
        { label: 'Bookmark This Page', accelerator: k('bookmarkPage'), click: () => toggleBookmark() },
        { label: 'Show All Bookmarks', accelerator: k('showBookmarks'), click: () => createTab('aster://library/#bookmarks') },
        { label: 'Show Bookmarks Bar', type: 'checkbox', checked: s.bookmarkBar !== 'never', accelerator: k('toggleBookmarkBar'), click: () => applySettings({ bookmarkBar: store.getSettings().bookmarkBar === 'never' ? 'always' : 'never' }) },
      ],
    },
    {
      label: 'Tab',
      submenu: [
        { label: 'Next Tab', accelerator: k('nextTab'), click: tabSwitch(1) },
        { label: 'Previous Tab', accelerator: k('prevTab'), click: tabSwitch(-1) },
        { label: 'Next Tab', accelerator: isMac ? 'Cmd+Alt+Right' : 'Ctrl+PageDown', visible: false, click: tabSwitch(1) },
        { label: 'Previous Tab', accelerator: isMac ? 'Cmd+Alt+Left' : 'Ctrl+PageUp', visible: false, click: tabSwitch(-1) },
        { type: 'separator' },
        ...Array.from({ length: 9 }, (_, i) => ({
          label: i === 8 ? 'Last Tab' : `Tab ${i + 1}`,
          accelerator: `CmdOrCtrl+${i + 1}`,
          click: () => { const t = i === 8 ? tabs[tabs.length - 1] : tabs[i]; if (t) activateTab(t.id); },
        })),
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function toggleBookmark() {
  const t = activeTab();
  if (!t) return false;
  const url = realUrl(t);
  if (!/^(https?|file):/i.test(url)) return false;
  const on = store.toggleBookmark(url, t.title);
  sendTabs();
  uiEvent('toast', { text: on ? 'Bookmarked' : 'Bookmark removed' });
  return on;
}

// ---------------------------------------------------------------- Claude Code hand-off
async function handoffToClaudeCode(instruction, pick = false) {
  let dir = store.getSettings().claudeCodeDir;
  if (pick || !dir || !fs.existsSync(dir)) {
    const r = await dialog.showOpenDialog(win, { title: 'Open Claude Code in which project folder?', buttonLabel: 'Open Claude Code', properties: ['openDirectory', 'createDirectory'], defaultPath: dir || app.getPath('home') });
    if (r.canceled) return { ok: false, canceled: true };
    dir = r.filePaths[0];
  }
  const res = await claudeCode.handoff({ dir, instruction });
  uiEvent('toast', { text: res.ok ? `Opened Claude Code in ${path.basename(res.dir)}${res.cliFound ? '' : ' (claude CLI not found on PATH)'}` : `Couldn't open Claude Code: ${res.error}` });
  return res;
}

// ---------------------------------------------------------------- IPC: browser UI
function setupIpc() {
  ipcMain.on('tab:new', (_e, url, priv) => newTabAndFocus(url && /^https?:/i.test(url) ? url : undefined, !!priv));
  ipcMain.on('tab:new-menu', (_e, x, y) => popup([
    { label: 'New Tab', accelerator: keybinds.accel('newTab', store.getSettings().keybinds), click: () => newTabAndFocus() },
    { label: 'New Private Tab', accelerator: keybinds.accel('newPrivateTab', store.getSettings().keybinds), click: () => newTabAndFocus(undefined, true) },
  ], x, y));
  ipcMain.on('tab:close', (_e, id) => closeTab(id));
  ipcMain.on('tab:activate', (_e, id) => activateTab(id));
  ipcMain.handle('nav:go', (_e, input, alt) => navigate(input, !!alt));
  ipcMain.on('nav:search', (_e, q) => navigate(searchUrl(q, store.getSettings().searchEngine)));
  ipcMain.on('nav:back', () => activeWC()?.navigationHistory.goBack());
  ipcMain.on('nav:forward', () => activeWC()?.navigationHistory.goForward());
  ipcMain.on('nav:reload', () => reload());
  ipcMain.on('nav:stop', () => activeWC()?.stop());
  ipcMain.handle('bookmark:toggle', () => toggleBookmark());
  ipcMain.handle('suggest', (_e, q) => ({ matches: store.suggest(q, 6), isUrl: looksLikeUrl(String(q || '').trim()) }));
  ipcMain.on('ui:sidebar', (_e, open) => {
    ui.sidebar = !!open;
    if (ui.sidebar && ui.panel === 'claudeai') ensureClaudeView();
    layout();
    if (ui.sidebar && ui.panel === 'claudeai') claudeView?.webContents.focus();
  });
  ipcMain.on('ui:overlay', (_e, on, full) => { ui.overlay = !!on; ui.fullOverlay = !!on && !!full; layout(); });
  ipcMain.on('ui:panel', (_e, mode) => setPanel(mode));
  ipcMain.on('claudeai:home', () => { ensureClaudeView()?.webContents.loadURL(CLAUDE_AI).catch(() => {}); });
  ipcMain.handle('page:copy', () => pageForClipboard());
  ipcMain.on('ui:findbar', (_e, open) => {
    ui.findBar = !!open;
    layout();
    if (!open) activeWC()?.stopFindInPage('clearSelection');
  });
  ipcMain.on('find', (_e, text, opts = {}) => {
    const wc = activeWC();
    if (!wc) return;
    if (text) wc.findInPage(text, { forward: opts.forward !== false, findNext: !!opts.findNext });
    else wc.stopFindInPage('clearSelection');
  });
  ipcMain.handle('capture', async () => {
    const wc = activeWC();
    if (!wc || ui.overlay) return null;
    try {
      const img = await wc.capturePage();
      return img.isEmpty() ? null : `data:image/jpeg;base64,${img.toJPEG(70).toString('base64')}`;
    } catch { return null; }
  });
  // Yes/no questions from Aster's own interface and pages.
  const question = (_e, q) => prompts.confirm({ icon: String(q?.icon || ''), title: String(q?.title || ''), detail: String(q?.detail || ''), ok: String(q?.ok || 'OK'), danger: !!q?.danger });
  ipcMain.handle('ask', question);
  ipcMain.handle('settings:get', () => uiSettings());
  ipcMain.handle('settings:set', (_e, patch) => applySettings(patch || {}));
  ipcMain.on('nav:home', () => { const wc = activeWC(); if (wc) wc.loadURL(NEWTAB).catch(() => {}); else createTab(); });
  ipcMain.handle('bookmarkbar:items', () => bookmarkBarItems());
  ipcMain.on('bookmarkbar:open', (_e, url, newTab) => openBookmark(String(url || ''), newTab ? 'background' : false));
  ipcMain.on('bookmarkbar:folder', (_e, folderPath, x, y) => popup(folderMenu(String(folderPath || '')), x, y));
  ipcMain.on('bookmarkbar:overflow', (_e, entries, x, y) => {
    const byId = new Map(store.bookmarks().map((b) => [b.id, b]));
    const items = (Array.isArray(entries) ? entries : []).slice(0, 300).map((it) => (it.type === 'folder'
      ? { label: String(it.name || ''), submenu: folderMenu(String(it.path || '')) }
      : byId.has(it.id) ? { label: (byId.get(it.id).title || byId.get(it.id).url).slice(0, 70), click: () => openBookmark(byId.get(it.id).url) } : null)).filter(Boolean);
    popup(items, x, y);
  });
  ipcMain.on('bookmarkbar:context', (_e, id, x, y) => popup(bookmarkContextMenu(String(id || '')), x, y));
  ipcMain.handle('wallpaper:add', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Add a wallpaper', properties: ['openFile'], filters: [{ name: 'Wallpapers', extensions: ['html', 'htm', 'gif', 'png', 'jpg', 'jpeg', 'webp', 'avif', 'svg', 'mp4', 'webm'] }] });
    if (r.canceled) return null;
    const w = wallpapers.importFile(r.filePaths[0]);
    applySettings({ wallpaper: w.id });
    return w;
  });
  ipcMain.handle('wallpaper:remove', (_e, id) => {
    const ok = wallpapers.remove(String(id || ''));
    if (ok && store.getSettings().wallpaper === id) applySettings({ wallpaper: 'none' });
    else if (ok) send('settings', uiSettings());
    return ok;
  });
  ipcMain.handle('keybinds:set', (_e, id, value) => {
    try {
      const r = keybinds.assign(store.getSettings().keybinds, { [String(id)]: value === null ? null : String(value ?? '') });
      return { ok: true, moved: r.moved, settings: applySettings({ keybinds: r.overrides }) };
    } catch (e) { return { ok: false, error: e.message }; }
  });
  ipcMain.handle('keybinds:reset', () => applySettings({ keybinds: {} }));
  // While a new shortcut is being typed in Settings, menu shortcuts must not fire.
  ipcMain.on('keybinds:recording', (_e, on) => { if (on) Menu.setApplicationMenu(null); else buildMenu(); });
  ipcMain.handle('browser:defaultStatus', () => defaultBrowser.status());
  ipcMain.handle('browser:makeDefault', () => defaultBrowser.makeDefault());
  ipcMain.handle('downloads:choose', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Download folder', properties: ['openDirectory', 'createDirectory'], defaultPath: store.getSettings().downloadDir || app.getPath('downloads') });
    return r.canceled ? uiSettings() : applySettings({ downloadDir: r.filePaths[0] });
  });
  ipcMain.handle('data:clearSiteData', async () => {
    const yes = await prompts.confirm({
      icon: 'cookie', title: 'Clear cookies and site data?', ok: 'Clear', danger: true,
      detail: 'This signs you out of websites in your tabs and removes their stored data and cache. It can\'t be undone. Your claude.ai panel sign-in, bookmarks and history are kept.',
    });
    if (!yes) return false;
    await session.defaultSession.clearStorageData();
    await session.defaultSession.clearCache();
    return true;
  });
  ipcMain.handle('auth:status', () => auth.status());
  ipcMain.handle('auth:saveKey', (_e, key) => auth.saveApiKey(key));
  ipcMain.handle('auth:clearKey', () => auth.clearApiKey());
  ipcMain.handle('auth:login', (_e, profile) => auth.oauthLogin(profile));
  ipcMain.handle('auth:logout', () => auth.oauthLogout());
  ipcMain.handle('auth:test', () => new Assistant({ browser: browserApi, emit: () => {} }).test());
  ipcMain.handle('auth:planStatus', () => claudePlan.status());
  ipcMain.handle('auth:planLogin', () => claudePlan.openLoginTerminal());
  ipcMain.handle('auth:planInstall', () => claudePlan.openInstallTerminal());
  // Claude chats (several can run at once) and chat history.
  ipcMain.handle('chats:create', () => chats.create());
  ipcMain.handle('chats:send', (_e, id, payload) => chats.send(String(id), payload || {}));
  ipcMain.on('chats:stop', (_e, id) => chats.stop(String(id)));
  ipcMain.handle('chats:list', () => chats.list());
  ipcMain.handle('chats:open', (_e, id) => chats.open(String(id)));
  ipcMain.handle('chats:remove', (_e, id) => chats.remove(String(id)));
  ipcMain.handle('chats:clear', () => chats.clearHistory());
  // Files and links attached to a Claude message.
  const cleanError = (fn) => async (...args) => { try { return { ok: true, item: await fn(...args) }; } catch (e) { return { ok: false, error: String(e.message || e) }; } };
  ipcMain.handle('attachments:add', cleanError((_e, f) => attachments.addBytes(f?.name, f?.type, f?.data)));
  ipcMain.handle('attachments:link', cleanError((_e, url) => attachments.addLink(url, { partition: activeTab()?.private ? PRIVATE_PARTITION : undefined })));
  ipcMain.handle('attachments:wait', (_e, id) => attachments.wait(String(id)));
  ipcMain.handle('attachments:remove', (_e, id) => attachments.remove(String(id)));
  ipcMain.handle('attachments:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Attach files for Claude', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Images, PDFs, text and code', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'pdf', 'txt', 'md', 'csv', 'json', 'html', 'xml', 'js', 'ts', 'py', 'css', 'yml', 'yaml', 'log', 'sql'] }, { name: 'All files', extensions: ['*'] }] });
    if (r.canceled) return [];
    return r.filePaths.slice(0, 10).map((p) => { try { return { ok: true, item: attachments.addPath(p) }; } catch (e) { return { ok: false, error: e.message }; } });
  });
  // Claude-made features.
  ipcMain.handle('features:set', async (_e, id, enabled) => { await setFeature(String(id), !!enabled); return uiSettings(); });
  ipcMain.handle('features:add', async () => { try { return { ok: true, item: await market.openFile() }; } catch (e) { return { ok: false, error: e.message }; } });
  ipcMain.on('market:open', (_e, hash) => createTab(`aster://market/#${String(hash || '').replace(/[^\w=:-]/g, '')}`));
  ipcMain.handle('features:remove', (_e, id) => { features.remove(String(id)); applyFeatures(); return uiSettings(); });
  ipcMain.handle('features:detail', (_e, id) => features.detail(String(id)));
  const saveWallpaper = async (id) => {
    const w = wallpapers.exportInfo(String(id || ''));
    if (!w) return false;
    const r = await dialog.showSaveDialog(win, { title: 'Share wallpaper', defaultPath: path.join(app.getPath('downloads'), w.fileName), buttonLabel: 'Save', filters: [{ name: 'Wallpaper', extensions: [w.ext.slice(1)] }] });
    if (r.canceled || !r.filePath) return false;
    await wallpapers.exportTo(String(id), r.filePath);
    downloaded.add(r.filePath);
    return r.filePath;
  };
  ipcMain.handle('wallpaper:export', (_e, id) => saveWallpaper(id));
  market.init({ win: () => win, applySettings, setFeature, refresh: () => appHooks.refreshWallpapers(), saveWallpaper: async (id) => { const f = await saveWallpaper(id); return f ? path.basename(f) : false; } });
  ipcMain.handle('import:sources', () => importer.detect());
  ipcMain.handle('import:run', (_e, opts) => importer.run(opts.ids, opts));
  ipcMain.handle('import:html', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Import bookmarks file', filters: [{ name: 'Bookmarks HTML', extensions: ['html', 'htm'] }], properties: ['openFile'] });
    return r.canceled ? null : importer.importHtml(r.filePaths[0]);
  });
  ipcMain.handle('import:folder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose a browser profile folder', properties: ['openDirectory', 'showHiddenFiles'] });
    return r.canceled ? null : importer.addCustom(r.filePaths[0]);
  });
  ipcMain.handle('history:clear', () => { store.clearHistory(); return true; });
  ipcMain.handle('cc:status', () => claudeCode.status());
  ipcMain.handle('cc:enable', (_e, on) => claudeCode.setEnabled(on));
  ipcMain.handle('cc:connect', () => claudeCode.connect());
  ipcMain.handle('cc:handoff', (_e, instruction, pick) => handoffToClaudeCode(String(instruction || ''), !!pick));
  ipcMain.on('copy', (_e, text) => clipboard.writeText(String(text || '')));
  ipcMain.on('open-external', (_e, url) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); });
  ipcMain.on('show-file', (_e, p) => { if (typeof p === 'string' && (downloaded.has(p) || downloads.paths().has(p))) shell.showItemInFolder(p); });
  // Downloads panel and page.
  const retryDownload = (url, priv) => { if (/^(https?|data|blob):/i.test(url)) session.fromPartition(priv ? PRIVATE_PARTITION : '').downloadURL(url); };
  ipcMain.handle('downloads:list', () => downloads.all());
  ipcMain.handle('downloads:action', (_e, id, act) => downloads.action(String(id), String(act), { win, retry: retryDownload }));
  ipcMain.handle('downloads:clear', () => { downloads.clearFinished(); return downloads.all(); });
  ipcMain.on('downloads:page', () => createTab('aster://library/#downloads'));
  ipcMain.on('downloads:folder', () => {
    const dir = store.getSettings().downloadDir;
    shell.openPath(dir && fs.existsSync(dir) ? dir : app.getPath('downloads'));
  });

  // IPC from internal pages (aster://newtab, aster://library) only: never their frames (wallpapers).
  const page = (ch, fn) => ipcMain.handle(ch, (e, ...args) => {
    const url = e.senderFrame?.url || '';
    if (!url.startsWith('aster://') || url.startsWith('aster://wallpaper') || e.senderFrame?.parent) throw new Error('Not allowed');
    return fn(e, ...args);
  });
  const senderTab = (e) => tabs.find((t) => t.view.webContents === e.sender);
  page('page:submit', (e, q, alt) => {
    const r = navigate(q, !!alt, senderTab(e)?.id);
    if (r?.type === 'ask') uiEvent('ask', { text: r.text });
    return r;
  });
  page('page:open', (e, url) => { const t = senderTab(e); if (t && /^https?:/i.test(url)) t.view.webContents.loadURL(normalizeUrl(url)).catch(() => {}); });
  page('page:bookmarks', () => store.bookmarks());
  page('page:removeBookmark', (_e, id) => { store.removeBookmark(id); sendTabs(); });
  page('page:history', (_e, q) => store.searchHistory(q, 400));
  page('page:removeHistory', (_e, url) => store.removeHistory(url));
  page('page:clearHistory', () => store.clearHistory());
  page('page:downloads', () => downloads.all().filter((d) => !d.private));
  page('page:downloadAction', (_e, id, act) => downloads.action(String(id), String(act), { win, retry: (url) => session.defaultSession.downloadURL(url) }));
  page('page:clearDownloads', () => { downloads.clearFinished(); return true; });
  page('page:topSites', () => store.topSites(8));
  page('page:openImport', () => focusUi('open-import'));
  page('page:openSettings', (_e, section) => focusUi('open-settings', { section: SECTIONS[section] ? section : '' }));
  page('page:claudeCode', () => handoffToClaudeCode(''));
  page('page:settings', (e) => pageSettings(e.sender));
  page('page:ask', question);
  page('page:market', (e, action, arg) => {
    if (new URL(e.senderFrame.url).host !== 'market') throw new Error('Not allowed');
    return market.handle(String(action), arg);
  });
}

// ---------------------------------------------------------------- app lifecycle
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (!win) createWindow();
    else { if (win.isMinimized()) win.restore(); win.focus(); }
    const url = defaultBrowser.urlFromArgs(argv);
    if (url && win) createTab(url);
  });

  app.whenReady().then(() => {
    setupTouchIdPasskeys();
    electronUA = app.userAgentFallback; // kept for Google sign-in (see signInIdentity)
    app.userAgentFallback = app.userAgentFallback.replace(/\s(Electron|Aster|aster-browser)\/\S+/gi, '');
    nativeTheme.themeSource = store.getSettings().theme || 'system';
    nativeTheme.on('updated', () => {
      if (win && !isMac) win.setTitleBarOverlay(titleBarColors());
      if (win) win.setBackgroundColor(titleBarColors().color);
    });
    registerProtocol();
    setupSession(session.defaultSession);
    setupSession(session.fromPartition(PANEL_PARTITION));
    setupSession(session.fromPartition(PRIVATE_PARTITION));
    setupIpc();
    prompts.init({
      win: () => win, activeWC: () => activeWC() || null, tabWCs: () => tabs.map((t) => t.view.webContents),
      top: () => chromeTop() + (ui.findBar ? FIND_H : 0), fullscreen: () => ui.htmlFs != null && ui.htmlFs === activeId,
      accent: () => {
        const c = (ACCENTS[store.getSettings().accent] || ACCENTS.clay)[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'];
        return { '--accent': c, '--accent-soft': `${c}26` };
      },
      restoreFocus: () => { if (win && !win.isDestroyed()) (ui.overlay ? win.webContents : activeWC() || win.webContents).focus(); },
    });
    buildMenu();
    let chatsTimer = null;
    chats.init({
      browserFor: (chat) => taskBrowser(chat),
      emit: (ev) => send('assistant:event', ev),
      activeTabId: () => activeId,
      tabIsPrivate: (id) => !!tabById(id)?.private,
      workDir: path.join(app.getPath('userData'), 'claude-code'),
      privateWorkDir: PRIVATE_WORKDIR(),
      changed: () => {
        clearTimeout(chatsTimer);
        chatsTimer = setTimeout(() => {
          busyTabs = chats.busyTabs();
          // Tabs Claude is working in keep running at full speed while in the background.
          for (const t of tabs) t.view.webContents.setBackgroundThrottling(!busyTabs.has(t.id));
          send('chats', chats.list());
          sendTabs();
        }, 30);
      },
    });
    claudePlan.purge(PRIVATE_WORKDIR()).catch(() => {}); // leftovers from a private chat if Aster crashed
    defaultBrowser.register().catch(() => {}); // so Aster is listed in Windows' Default apps
    downloads.init({
      onChange: () => {
        send('downloads', downloads.all());
        for (const t of tabs) if (t.view.webContents.getURL().startsWith('aster://library')) t.view.webContents.send('page:refresh');
      },
    });
    store.onChange('bookmarks', () => send('bookmarks-changed'));
    app.on('before-quit', () => { saveSession({ now: true }); chats.saveAll(); });
    app.on('will-quit', () => {
      if (store.getSettings().clearHistoryOnExit) { store.clearHistory(); store.flushAll(); }
    });
    claudeCode.init({ browser: browserApi, version: app.getVersion(), notify: (n) => uiEvent('toast', n) });
    createWindow();
    app.on('activate', () => { if (!win) createWindow(); });
    if (process.env.ASTER_SELFTEST) {
      require('./selftest')(process.env.ASTER_SELFTEST, {
        activeWC, browserApi, uiEvent, navigate: (q) => navigate(q), pageContext: () => browserApi.pageContext(true),
        setPanel: (mode) => { uiEvent('set-panel', { mode }); setPanel(mode); }, claudeView: () => claudeView, copyPage: () => pageForClipboard(),
      });
    }
  });

  app.on('window-all-closed', () => { if (!isMac) app.quit(); });
}
