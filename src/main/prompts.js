'use strict';
// Aster's popups: "this site wants to send notifications", "delete this?", "which passkey?".
// They live in a view of their own above the page and above Aster's interface, so neither a website
// nor a feature that restyles Aster can change, cover or imitate what they say.
//  - Site requests sit under the address bar and never interrupt: they wait for you to visit the tab
//    that asked, and go away by themselves when that page is left.
//  - Questions from Aster itself are centered, with the rest of the window dimmed.
const path = require('node:path');
const { WebContentsView, ipcMain } = require('electron');

const PAD = 28; // room around a site request for its shadow
const CARD = 372;
let host = null; // { win, activeWC, tabWCs, top, accent, fullscreen }
let view = null;
let ready = false;
let queue = [];
let shown = null; // the request on screen
let seq = 0;

function init(h) {
  host = h;
  const mine = (e) => view && e.sender === view.webContents;
  ipcMain.on('prompt:ready', (e) => { if (mine(e)) { ready = true; refresh(); } });
  ipcMain.on('prompt:answer', (e, id, value) => { if (mine(e)) finish(queue.find((r) => r.id === id), value); });
  ipcMain.on('prompt:size', (e, id, height) => {
    if (!mine(e) || shown?.id !== id) return;
    shown.height = Math.min(2000, Math.max(60, Math.round(Number(height) || 0)));
    place();
  });
}

/** Resolves to the id of the button or choice that was picked, or null when it was dismissed. */
function ask(spec) {
  const win = host?.win();
  if (!win || win.isDestroyed()) return Promise.resolve(null);
  const same = spec.key && queue.find((r) => r.spec.key === spec.key && r.spec.wc === spec.wc);
  if (same) return same.promise; // a page that asks again and again still gets one popup
  const r = { id: ++seq, spec, height: 0 };
  r.promise = new Promise((resolve) => { r.resolve = resolve; });
  if (spec.wc) {
    const gone = () => finish(r, null);
    const left = () => finish(r, null);
    spec.wc.once('destroyed', gone);
    spec.wc.on('did-navigate', left);
    r.off = () => { if (!spec.wc.isDestroyed()) { spec.wc.off('destroyed', gone); spec.wc.off('did-navigate', left); } };
  }
  queue.push(r);
  refresh();
  return r.promise;
}

/** A yes/no question from Aster. */
const confirm = async ({ ok = 'OK', danger = false, cancel = 'Cancel', ...spec }) => (await ask({
  kind: 'dialog', tone: danger ? 'danger' : '', ...spec,
  buttons: [{ id: 'cancel', label: cancel }, { id: 'ok', label: ok, style: danger ? 'danger' : 'primary' }],
})) === 'ok';

function finish(r, value) {
  if (!r || !queue.includes(r)) return;
  queue = queue.filter((x) => x !== r);
  r.off?.();
  const hadFocus = view && !view.webContents.isDestroyed() && view.webContents.isFocused();
  r.resolve(value == null || value === 'dismiss' ? null : String(value));
  refresh();
  if (hadFocus && !shown) host.restoreFocus();
}

/** What should be on screen now: a question from Aster first, then a request from the tab you're on. */
function next() {
  const open = queue.filter((r) => r.spec.kind === 'dialog');
  if (open.length) return open[0];
  const here = host.activeWC();
  const tabs = host.tabWCs();
  return queue.find((r) => !r.spec.wc || r.spec.wc === here || !tabs.includes(r.spec.wc)) || null;
}

function ensureView(win) {
  if (view && !view.webContents.isDestroyed()) return;
  ready = false;
  view = new WebContentsView({ webPreferences: { preload: path.join(__dirname, '..', 'preload', 'prompt.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  view.setBackgroundColor('#00000000');
  view.setVisible(false);
  const wc = view.webContents;
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('render-process-gone', () => { const v = view; view = null; shown = null; try { win.contentView.removeChildView(v); } catch { /* window closed */ } for (const r of [...queue]) finish(r, null); });
  win.contentView.addChildView(view);
  wc.loadURL('aster://prompt/').catch(() => {});
}

/** Called whenever tabs, the window size or the queue change. */
function refresh() {
  const win = host?.win();
  if (!win || win.isDestroyed()) return;
  const want = queue.length ? next() : null;
  if (!want && !view) return;
  if (want) ensureView(win);
  if (!ready) return;
  if (want !== shown) {
    shown = want;
    if (!want) view.setVisible(false);
    else {
      const { wc, key, ...spec } = want.spec;
      want.height = 0;
      place();
      view.webContents.send('prompt:show', { id: want.id, accent: host.accent(), pad: PAD, ...spec });
      if (want.spec.kind === 'dialog') view.webContents.focus();
    }
  } else if (shown) place();
}

function place() {
  const win = host.win();
  if (!shown || !win || win.isDestroyed()) return;
  const { width, height } = win.getContentBounds();
  if (shown.spec.kind === 'dialog') view.setBounds({ x: 0, y: 0, width, height });
  else {
    const top = host.fullscreen() ? 12 : host.top() + 6;
    const h = Math.min((shown.height || 220) + PAD * 2, height - top + PAD);
    view.setBounds({ x: Math.max(0, 14 - PAD), y: top - PAD, width: Math.min(CARD + PAD * 2, width), height: Math.max(80, h) });
  }
  const kids = win.contentView.children;
  if (kids[kids.length - 1] !== view) win.contentView.addChildView(view); // new tabs are added on top: stay above them
  view.setVisible(true);
}

/** The window closed: nobody can answer any more. */
function reset() {
  const open = queue;
  queue = [];
  shown = null;
  try { view?.webContents.close(); } catch { /* already gone */ }
  view = null;
  ready = false;
  for (const r of open) { r.off?.(); r.resolve(null); }
}

// ---------------------------------------------------------------- what sites can ask for
const WANTS = {
  notifications: ['bell', 'Send you notifications'],
  geolocation: ['pin', 'Know your location'],
  camera: ['camera', 'Use your camera'],
  microphone: ['mic', 'Use your microphone'],
  'camera and microphone': ['camera', 'Use your camera and microphone'],
  'clipboard-read': ['clipboard', 'See text and images you copied'],
  'display-capture': ['screen', 'See your screen'],
  'window-management': ['screen', 'Manage windows on all your screens'],
  'speaker-selection': ['speaker', 'Choose which speakers to use'],
  'idle-detection': ['clock', 'Know when you step away from this computer'],
  midi: ['music', 'Use your MIDI devices'],
  midiSysex: ['music', 'Control your MIDI devices'],
  mediaKeySystem: ['play', 'Play protected video and audio'],
  'storage-access': ['cookie', 'Use its own cookies while you are on this site'],
  'top-level-storage-access': ['cookie', 'Share its cookies with sites it embeds'],
  fileSystem: ['file', 'Open or change files you picked'],
  keyboardLock: ['keyboard', 'Receive keyboard shortcuts'],
  openExternal: ['open', 'Open another app'],
};

/** "example.com". The end of an address says who it really is, so long ones lose their start. */
function siteName(url) {
  try {
    const u = new URL(url);
    if (/^https?:$/.test(u.protocol)) { const h = u.host.replace(/^www\./, ''); return h.length > 32 ? `\u2026${h.slice(-31)}` : h; }
    if (u.protocol === 'file:') return 'A file on this computer';
    return u.origin === 'null' ? u.protocol : u.origin;
  } catch { return 'This site'; }
}

/** Resolves to 'allow', 'block' or null (dismissed). */
function site({ wc, url, what, target = '', key }) {
  const [icon, text] = WANTS[what] || ['lock', `Use ${String(what).slice(0, 60)}`];
  const app = what === 'openExternal';
  return ask({
    kind: 'site', wc, key, icon, site: siteName(url), secure: /^(https:|file:|http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/])/.test(url), text: app ? `Open ${target || 'another app'}` : text,
    note: app ? 'Aster asks every time a site wants to open another app.' : 'Remembered until you quit Aster.',
    buttons: [{ id: 'block', label: app ? 'Don\'t open' : 'Block' }, { id: 'allow', label: app ? 'Open' : 'Allow', style: 'primary' }],
  });
}

module.exports = { init, ask, confirm, site, refresh, reset, siteName };
