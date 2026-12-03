'use strict';
// Tiny JSON-file persistence for settings, secrets, bookmarks and history.
const { app, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DEFAULTS = {
  authMode: 'apikey', // 'apikey' | 'oauth' | 'claudecode' (Claude plan through the user's Claude Code)
  oauthProfile: '',
  baseURL: '',
  model: 'claude-opus-5-5',
  effort: 'auto', // 'auto' picks low/medium/high/xhigh per message (effort.js)
  webSearch: true,
  omniboxDefault: 'claude', // 'claude' | 'search'
  searchEngine: 'google',
  theme: 'system',
  assistantMode: 'agent', // 'agent' | 'ask'
  sidebarPanel: 'aster', // 'aster' (built-in assistant) | 'claudeai' (claude.ai web app)
  claudeCodeBridge: false,
  claudeCodeConnected: false,
  claudeCodeDir: '',
  accent: 'clay',
  showHomeButton: false,
  bookmarkBar: 'always', // 'always' | 'newtab' | 'never'
  wallpaper: 'none', // 'none', a built-in id, or a custom one (see wallpapers.js)
  wallpaperDim: 25,
  newtabShortcuts: true,
  newtabClock: true,
  saveTabs: false, // save open tabs on close and reopen them on start
  keybinds: {}, // shortcut overrides, see keybinds.js
  doNotTrack: false,
  clearHistoryOnExit: false,
  askWhereToSave: false,
  downloadDir: '',
  includePageByDefault: true,
  claudeBackground: false, // Claude works in background tabs and never takes over the screen
  autoPip: true, // pop playing videos out into a floating window when you switch tabs
  showThinking: true,
};

const cache = {};
const timers = {};
const listeners = {};
function onChange(name, fn) { (listeners[name] ||= []).push(fn); }
const dir = () => app.getPath('userData');
const file = (name) => path.join(dir(), `${name}.json`);

function load(name, fallback) {
  if (!(name in cache)) {
    try { cache[name] = JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { cache[name] = fallback; }
  }
  return cache[name];
}
function flush(name) {
  clearTimeout(timers[name]);
  delete timers[name];
  try {
    fs.mkdirSync(dir(), { recursive: true });
    const tmp = file(name) + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache[name]));
    fs.renameSync(tmp, file(name));
  } catch (e) { console.error('store write failed', name, e); }
}
function save(name) {
  clearTimeout(timers[name]);
  timers[name] = setTimeout(() => flush(name), 400);
  for (const fn of listeners[name] || []) { try { fn(); } catch (e) { console.error(e); } }
}
function flushAll() { for (const n of Object.keys(timers)) flush(n); }
app.on('will-quit', flushAll);

// ---------- settings ----------
function getSettings() {
  const raw = load('settings', {});
  const s = { ...DEFAULTS, ...raw };
  if (!('saveTabs' in raw) && raw.startup === 'restore') s.saveTabs = true; // 0.2.0's "Continue where you left off"
  return s;
}
function setSettings(patch = {}) {
  const cur = load('settings', {});
  for (const [k, v] of Object.entries(patch)) if (k in DEFAULTS) cur[k] = v;
  cache.settings = cur;
  save('settings');
  return getSettings();
}

// ---------- secrets (OS keychain-backed via safeStorage) ----------
function setSecret(key, value) {
  const s = load('secrets', {});
  s[key] = safeStorage.isEncryptionAvailable()
    ? { enc: safeStorage.encryptString(value).toString('base64') }
    : { plain: value };
  cache.secrets = s;
  flush('secrets');
}
function getSecret(key) {
  const e = load('secrets', {})[key];
  if (!e) return null;
  try { return e.enc ? safeStorage.decryptString(Buffer.from(e.enc, 'base64')) : e.plain; } catch { return null; }
}
function deleteSecret(key) {
  const s = load('secrets', {});
  delete s[key];
  flush('secrets');
}

// ---------- bookmarks ----------
const bookmarks = () => load('bookmarks', []);
const isBookmarked = (url) => !!url && bookmarks().some((b) => b.url === url);
function toggleBookmark(url, title) {
  const list = bookmarks();
  const i = list.findIndex((b) => b.url === url);
  if (i >= 0) { list.splice(i, 1); save('bookmarks'); return false; }
  list.unshift({ id: crypto.randomUUID(), title: title || url, url, folder: '', added: Date.now() });
  save('bookmarks');
  return true;
}
function addBookmark(url, title) {
  if (isBookmarked(url)) return false;
  bookmarks().unshift({ id: crypto.randomUUID(), title: title || url, url, folder: '', added: Date.now() });
  save('bookmarks');
  return true;
}
function removeBookmark(id) {
  const list = bookmarks();
  const i = list.findIndex((b) => b.id === id);
  if (i >= 0) { list.splice(i, 1); save('bookmarks'); }
}

// ---------- small extra documents (wallpapers, favicons, last session) ----------
const loadData = (name, fallback) => load(name, fallback);
const saveData = (name, value) => { if (value !== undefined) cache[name] = value; save(name); };
function importBookmarks(items) {
  const list = bookmarks();
  const have = new Set(list.map((b) => b.url));
  let n = 0;
  for (const it of items) {
    if (!it || !it.url || have.has(it.url) || !/^(https?|ftp|file):/i.test(it.url)) continue;
    have.add(it.url);
    list.push({ id: crypto.randomUUID(), title: it.title || it.url, url: it.url, folder: it.folder || '', added: it.added || Date.now() });
    n++;
  }
  save('bookmarks');
  return n;
}

// ---------- history ----------
let index = null;
function history() {
  const h = load('history', []);
  if (!index) index = new Map(h.map((e) => [e.url, e]));
  return h;
}
function trim() {
  const h = cache.history;
  if (h.length > 30000) {
    h.sort((a, b) => b.last - a.last);
    h.length = 25000;
    index = new Map(h.map((e) => [e.url, e]));
  }
}
function addHistory(url, title) {
  const h = history();
  let e = index.get(url);
  if (e) { e.visits++; e.last = Date.now(); if (title) e.title = title; }
  else { e = { url, title: title || '', visits: 1, last: Date.now() }; h.push(e); index.set(url, e); }
  trim();
  save('history');
}
function setHistoryTitle(url, title) {
  history();
  const e = index.get(url);
  if (e && title) { e.title = title; save('history'); }
}
function importHistory(items) {
  const h = history();
  let n = 0;
  for (const it of items) {
    if (!it || !/^https?:/i.test(it.url || '')) continue;
    const e = index.get(it.url);
    if (e) {
      e.visits = Math.max(e.visits || 0, it.visits || 1);
      e.last = Math.max(e.last || 0, it.last || 0);
      if (!e.title && it.title) e.title = it.title;
    } else {
      const ne = { url: it.url, title: it.title || '', visits: it.visits || 1, last: it.last || 0 };
      h.push(ne); index.set(it.url, ne); n++;
    }
  }
  trim();
  save('history');
  return n;
}
const tokens = (q) => String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
const matches = (e, words) => {
  const hay = `${e.title || ''} ${e.url}`.toLowerCase();
  return words.every((w) => hay.includes(w));
};
function searchHistory(q, limit = 300) {
  const words = tokens(q);
  const res = words.length ? history().filter((e) => matches(e, words)) : history().slice();
  res.sort((a, b) => b.last - a.last);
  return res.slice(0, limit);
}
function removeHistory(url) {
  const h = history();
  const i = h.findIndex((e) => e.url === url);
  if (i >= 0) { h.splice(i, 1); index.delete(url); save('history'); }
}
function clearHistory() { cache.history = []; index = new Map(); save('history'); }
function topSites(n = 8) {
  const byHost = new Map();
  for (const e of history()) {
    let host;
    try { host = new URL(e.url).hostname.replace(/^www\./, ''); } catch { continue; }
    const cur = byHost.get(host);
    if (!cur || e.visits > cur.visits) byHost.set(host, { ...e, host, visits: (cur?.visits || 0) + e.visits });
  }
  return [...byHost.values()].sort((a, b) => b.visits - a.visits).slice(0, n)
    .map((e) => ({ title: e.title || e.host, url: `https://${new URL(e.url).host}/`, host: e.host }));
}
function suggest(q, n = 6) {
  const words = tokens(q);
  if (!words.length) return [];
  const now = Date.now();
  const strip = (u) => u.toLowerCase().replace(/^https?:\/\/(www\.)?/, '');
  const score = (e, bm) => (bm ? 40 : 0) + Math.min(e.visits || 0, 50) * 2
    + (strip(e.url).startsWith(words[0]) ? 80 : 0)
    + Math.max(0, 30 - (now - (e.last || 0)) / 86400000);
  const c = [];
  for (const b of bookmarks()) if (matches(b, words)) c.push({ title: b.title, url: b.url, kind: 'bookmark', s: score(b, true) });
  for (const e of history()) if (matches(e, words)) c.push({ title: e.title || e.url, url: e.url, kind: 'history', s: score(e, false) });
  c.sort((a, b) => b.s - a.s);
  const seen = new Set();
  const out = [];
  for (const x of c) {
    if (seen.has(x.url)) continue;
    seen.add(x.url);
    out.push({ title: x.title, url: x.url, kind: x.kind });
    if (out.length >= n) break;
  }
  return out;
}

module.exports = {
  DEFAULTS, getSettings, setSettings, setSecret, getSecret, deleteSecret, onChange, loadData, saveData, flush,
  bookmarks, isBookmarked, toggleBookmark, addBookmark, removeBookmark, importBookmarks,
  addHistory, setHistoryTitle, importHistory, searchHistory, removeHistory, clearHistory, topSites, suggest, flushAll,
};
