'use strict';
// The marketplace: features and wallpapers people share. Aster only talks to the marketplace server
// (its address is "marketUrl" in package.json); it never sees the database behind it.
//
// Nothing the server sends is trusted: every feature goes through market-rules.js again here, files
// are checked against the hash shown when you opened the item, and shared features start switched off.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app, net, dialog, clipboard, BrowserWindow } = require('electron');
const store = require('./store');
const rules = require('./market-rules');
const features = require('./features');
const wallpapers = require('./wallpapers');

const BASE = (() => {
  let url = (!app.isPackaged && process.env.ASTER_MARKET_URL) || '';
  if (!url) { try { url = require('../../package.json').marketUrl || ''; } catch { /* no package.json */ } }
  url = String(url).replace(/\/+$/, '');
  return /^https:\/\/[^/]+$/.test(url) || (!app.isPackaged && /^http:\/\/127\.0\.0\.1:\d+$/.test(url)) ? url : '';
})();
const ID = /^[a-z0-9]{10}$/;
const cache = new Map(); // item id -> what the user is looking at: that, and nothing newer, is what gets installed
let hooks = null; // { win, applySettings, refresh, setFeature }
const cacheDir = () => path.join(app.getPath('userData'), 'market-cache');
const published = () => store.loadData('market', {}); // feature or wallpaper id here -> item id there

function init(h) {
  hooks = h;
  fs.rm(cacheDir(), { recursive: true, force: true }, () => {});
}

// ---------------------------------------------------------------- talking to the server
async function api(method, url, { json, body, auth = false, timeout = 20000 } = {}) {
  if (!BASE) throw new Error('The marketplace isn\'t set up in this version of Aster yet.');
  const headers = {};
  if (json) headers['content-type'] = 'application/json';
  const key = auth && store.getSecret('marketKey');
  if (key) headers.authorization = `Bearer ${key}`;
  let r;
  try {
    r = await net.fetch(BASE + url, { method, headers, body: json ? JSON.stringify(json) : body, credentials: 'omit', signal: AbortSignal.timeout(timeout) });
  } catch { throw new Error('The marketplace can\'t be reached right now. Try again in a minute.'); }
  if (/^application\/json/.test(r.headers.get('content-type') || '')) {
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(String(d.error || 'The marketplace had a problem.').slice(0, 300)), { status: r.status });
    return d;
  }
  if (!r.ok) throw Object.assign(new Error('The marketplace had a problem. Try again in a minute.'), { status: r.status });
  return r;
}

const str = (v, n) => String(v ?? '').slice(0, n);
/** One item from the server, with only the fields and types Aster expects. */
function tidy(i) {
  if (!i || !ID.test(i.id) || !['feature', 'wallpaper'].includes(i.kind)) return null;
  const here = i.kind === 'feature' ? features.list().find((f) => f.market?.id === i.id) : wallpapers.list().find((w) => w.market?.id === i.id);
  const out = {
    id: i.id, kind: i.kind, name: str(i.name, 60), description: str(i.description, 300), by: str(i.by, 40),
    version: Number(i.version) || 1, installs: Number(i.installs) || 0, updated: Number(i.updated) || 0,
    thumb: i.thumb ? `aster://market/thumb/${i.id}?v=${encodeURIComponent(str(i.thumb, 20))}` : '',
    link: `${BASE}/i/${i.id}`,
    installed: here ? { id: here.id, enabled: !!here.enabled, old: here.market.version < (Number(i.version) || 1) } : null,
  };
  if (i.kind === 'feature') Object.assign(out, { sites: (Array.isArray(i.sites) ? i.sites : []).slice(0, 50).map((s) => str(s, 200)), has: { pageCss: !!i.has?.pageCss, pageJs: !!i.has?.pageJs, uiCss: !!i.has?.uiCss, button: !!i.has?.button } });
  else Object.assign(out, { ext: str(i.ext, 6), size: Number(i.size) || 0, sha256: str(i.sha256, 64) });
  if ('visibility' in i) Object.assign(out, { visibility: i.visibility === 'link' ? 'link' : 'public', waiting: !!i.waiting, reports: Number(i.reports) || 0 });
  if (Array.isArray(i.reasons)) out.reasons = i.reasons.slice(0, 10).map((r) => str(r, 300));
  return out;
}
const tidyList = (d) => (Array.isArray(d.items) ? d.items : []).map(tidy).filter(Boolean);

async function thumb(id) {
  if (!ID.test(id)) return new Response('Not found', { status: 404 });
  try {
    const r = await api('GET', `/v1/items/${id}/thumb`, { auth: true });
    const b = Buffer.from(await r.arrayBuffer());
    if (b.length > 1e6 || rules.fileProblem('.jpg', b.length, b)) throw new Error('not a picture');
    return new Response(b, { headers: { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400' } });
  } catch { return new Response('Not found', { status: 404 }); }
}

/** A share link opened in a tab shows the item in the marketplace page instead. */
function pageFor(url) {
  const m = BASE && url.startsWith(`${BASE}/i/`) ? url.slice(BASE.length + 3).replace(/[?#].*$/, '') : '';
  return ID.test(m) ? `aster://market/#item=${m}` : null;
}

// ---------------------------------------------------------------- looking at and installing things
async function get(id) {
  if (!ID.test(id)) throw new Error('That isn\'t a marketplace item.');
  const raw = await api('GET', `/v1/items/${id}`);
  const item = tidy(raw);
  if (!item) throw new Error('That isn\'t a marketplace item.');
  let feature = null;
  if (item.kind === 'feature') {
    try { feature = rules.feature(raw.feature); Object.assign(item, rules.about(item), { does: features.explain({ ...feature, by: 'market' }) }); } catch (e) { item.problem = `Aster won't install this: ${e.message}`; }
  } else item.problem = rules.fileProblem(item.ext, item.size);
  cache.set(id, { item, feature });
  return item;
}
const looked = (id) => { const c = cache.get(id); if (!c) throw new Error('Open it again first.'); if (c.item.problem) throw new Error(c.item.problem); return c; };

/** Downloads a wallpaper's file once, and only accepts exactly what the item said it is. */
async function fetchFile({ item }) {
  const file = path.join(cacheDir(), `${item.id}-${item.version}${item.ext}`);
  if (!fs.existsSync(file)) {
    const r = await api('GET', `/v1/items/${item.id}/file`, { timeout: 300000 });
    const b = Buffer.from(await r.arrayBuffer());
    if (b.length !== item.size || crypto.createHash('sha256').update(b).digest('hex') !== item.sha256) throw new Error('This was changed after you opened it. Reload the page and look at it again.');
    const bad = rules.fileProblem(item.ext, b.length, b.subarray(0, 64));
    if (bad) throw new Error(bad);
    await fs.promises.mkdir(cacheDir(), { recursive: true });
    await fs.promises.writeFile(file, b);
  }
  return file;
}

async function preview(id) {
  const c = looked(id);
  return wallpapers.preview(`preview-${id}-${c.item.version}`, await fetchFile(c), c.item.ext);
}

async function install(id) {
  const c = looked(id);
  const market = { id, version: c.item.version, by: c.item.by };
  let out;
  if (c.feature) out = features.install({ ...c.feature, name: c.item.name, description: c.item.description }, { by: 'market', market });
  else {
    out = wallpapers.importShared(await fetchFile(c), { name: c.item.name, market });
    hooks.applySettings({ wallpaper: out.id });
  }
  hooks.refresh();
  if (!published()[out.id]) api('POST', `/v1/items/${id}/installed`, { json: {} }).catch(() => {});
  return { ...out, kind: c.item.kind };
}

// ---------------------------------------------------------------- sharing your own
/** The wallpaper by itself (never the new tab page, which shows your sites), drawn in a hidden window. */
async function picture(id) {
  const w = new BrowserWindow({ show: false, width: 1280, height: 800, backgroundColor: '#0b0b10', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  try {
    await w.loadURL(`aster://wallpaper/${encodeURIComponent(id)}`);
    await new Promise((r) => setTimeout(r, 2500));
    const img = (await w.webContents.capturePage()).resize({ width: 960, quality: 'good' });
    for (const q of [82, 65, 45]) { const b = img.toJPEG(q); if (b.length < 450 * 1024) return b; }
    return img.resize({ width: 480 }).toJPEG(60);
  } finally { w.destroy(); }
}

/** What would be shared, and whether it can be. */
async function mineLocal({ kind, id }) {
  if (kind === 'feature') {
    const f = features.detail(String(id));
    if (!f) throw new Error('That feature is gone.');
    const out = { kind, id: f.id, name: f.name, description: f.description, itemId: published()[f.id] || '', foreign: f.market?.by || '', link: f.market ? `${BASE}/i/${f.market.id}` : '' };
    try { out.does = features.explain({ ...rules.feature(f), by: 'market' }); } catch (e) { out.problem = e.message; }
    out.review = !!f.js;
    return out;
  }
  const w = wallpapers.fileOf(String(id));
  if (!w) throw new Error('That wallpaper is gone.');
  const out = { kind: 'wallpaper', id: w.id, name: w.name, description: '', itemId: published()[w.id] || '', foreign: w.market?.by || '', link: w.market ? `${BASE}/i/${w.market.id}` : '' };
  if (w.builtIn) out.problem = 'Everyone with Aster already has this one.';
  else out.problem = rules.fileProblem(w.ext, fs.statSync(w.file).size, fs.readFileSync(w.file).subarray(0, 64));
  out.src = `aster://wallpaper/${encodeURIComponent(w.id)}`;
  return out;
}

async function publish({ kind, id, name, description, visibility }) {
  const about = { ...rules.about({ name, description }), visibility: visibility === 'link' ? 'link' : 'public' };
  const it = await mineLocal({ kind, id });
  if (it.problem) throw new Error(it.problem);
  if (it.foreign) throw new Error(`This was made by ${it.foreign}. Share their link instead.`);
  const save = async (extra) => {
    if (it.itemId) {
      try { return await api('PATCH', `/v1/items/${it.itemId}`, { auth: true, json: { ...about, ...extra } }); } catch (e) { if (e.status !== 404) throw e; } // deleted there: share it as new
    }
    return api('POST', '/v1/items', { auth: true, json: { kind: it.kind, ...about, ...extra } });
  };
  let item;
  if (it.kind === 'feature') item = await save({ feature: rules.feature(features.detail(it.id)) });
  else {
    const w = wallpapers.fileOf(it.id);
    const data = await fs.promises.readFile(w.file);
    const jpg = await picture(it.id);
    const draft = await save({});
    try {
      await api('PUT', `/v1/items/${draft.id}/thumb`, { auth: true, body: jpg, timeout: 60000 });
      const sha256 = crypto.createHash('sha256').update(data).digest('hex');
      item = draft.sha256 === sha256 ? draft : await api('PUT', `/v1/items/${draft.id}/file?ext=${w.ext}&size=${data.length}&sha256=${sha256}`, { auth: true, body: data, timeout: 900000 });
    } catch (e) {
      if (draft.id !== it.itemId) api('DELETE', `/v1/items/${draft.id}`, { auth: true }).catch(() => {});
      throw e;
    }
  }
  published()[it.id] = item.id;
  store.saveData('market', published());
  return tidy(item);
}

const fileName = (s) => str(s, 60).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Feature';
async function saveFile({ kind, id }) {
  if (kind !== 'feature') return hooks.saveWallpaper(String(id));
  const f = features.detail(String(id));
  const data = { aster: 'feature', name: f.name, description: f.description, ...rules.feature(f) };
  const r = await dialog.showSaveDialog(hooks.win(), { title: 'Save feature', defaultPath: path.join(app.getPath('downloads'), `${fileName(f.name)}.aster.json`), filters: [{ name: 'Aster feature', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return false;
  await fs.promises.writeFile(r.filePath, JSON.stringify(data, null, 2));
  return path.basename(r.filePath);
}
/** Adds a feature from a file someone sent you. Like marketplace ones, it starts switched off. */
async function openFile() {
  const r = await dialog.showOpenDialog(hooks.win(), { title: 'Add a feature', properties: ['openFile'], filters: [{ name: 'Aster feature', extensions: ['json'] }] });
  return r.canceled ? null : importFeature(r.filePaths[0]);
}
function importFeature(file) {
  if (fs.statSync(file).size > 2e6) throw new Error('That file is too large to be an Aster feature.');
  let d;
  try { d = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { /* handled below */ }
  if (d?.aster !== 'feature') throw new Error('That file isn\'t an Aster feature.');
  const f = features.install({ ...rules.feature(d), ...rules.about(d) }, { by: 'file' });
  hooks.refresh();
  return f;
}

// ---------------------------------------------------------------- what the marketplace page can ask for
async function me() {
  if (!store.getSecret('marketKey')) return null;
  try { const m = await api('GET', '/v1/me', { auth: true }); return { id: str(m.id, 12), name: str(m.name, 40), owner: !!m.owner }; } catch (e) { if (e.status === 401) return null; throw e; }
}
const actions = {
  status: async () => ({ ready: !!BASE, me: BASE ? await me() : null }),
  list: async (a) => {
    const p = new URLSearchParams({ kind: str(a?.kind, 10), q: str(a?.q, 100), sort: str(a?.sort, 10), page: String(Number(a?.page) || 0) });
    const d = await api('GET', `/v1/items?${p}`);
    return { items: tidyList(d), more: !!d.more };
  },
  get: (a) => get(str(a, 20)),
  preview: (a) => preview(str(a, 20)),
  install: (a) => install(str(a, 20)),
  turnOn: async (a) => hooks.setFeature(str(a, 40), true),
  report: async (a) => { await api('POST', `/v1/items/${ID.test(a?.id) ? a.id : 'x'}/report`, { json: { reason: rules.text(a?.reason, 300, 'The reason', { required: true }) } }); return true; },
  setName: async (a) => {
    if (!store.getSecret('marketKey')) store.setSecret('marketKey', crypto.randomBytes(32).toString('base64url'));
    await api('POST', '/v1/me', { auth: true, json: { name: rules.text(a, 40, 'The name', { required: true }) } });
    return me();
  },
  local: (a) => mineLocal(a || {}),
  publish: (a) => publish(a || {}),
  saveFile: (a) => saveFile(a || {}),
  openFile: () => openFile(),
  mine: async () => ({ items: tidyList(await api('GET', '/v1/mine', { auth: true })) }),
  edit: async (a) => tidy(await api('PATCH', `/v1/items/${ID.test(a?.id) ? a.id : 'x'}`, { auth: true, json: { visibility: a?.visibility } })),
  remove: async (a) => {
    if (!ID.test(a)) throw new Error('That isn\'t a marketplace item.');
    await api('DELETE', `/v1/items/${a}`, { auth: true });
    for (const [k, v] of Object.entries(published())) if (v === a) delete published()[k];
    store.saveData('market', published());
    return true;
  },
  review: async () => ({ items: tidyList(await api('GET', '/v1/review', { auth: true })) }),
  decide: async (a) => { await api('POST', `/v1/items/${ID.test(a?.id) ? a.id : 'x'}/review`, { auth: true, json: { action: str(a?.action, 10), version: Number(a?.version) || 0 } }); return true; },
  copy: (a) => { clipboard.writeText(str(a, 300)); return true; },
};
async function handle(action, arg) {
  if (!Object.hasOwn(actions, action)) return { ok: false, error: 'Unknown action.' };
  try { return { ok: true, data: await actions[action](arg) }; } catch (e) { return { ok: false, error: e.message, status: e.status }; }
}

module.exports = { init, handle, thumb, pageFor, openFile, importFeature };
