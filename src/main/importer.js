'use strict';
// Import bookmarks and history from Chromium-based browsers (Comet, Chrome, Edge,
// Brave, Arc, Vivaldi, Opera, ...), Firefox-based browsers, and bookmark HTML files.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('./store');

const HISTORY_LIMIT = 10000;
const home = os.homedir();
const custom = [];
let SQL = null;

async function sqlite() {
  if (!SQL) {
    const initSqlJs = require('sql.js');
    const wasmBinary = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm'));
    SQL = await initSqlJs({ wasmBinary });
  }
  return SQL;
}

const exists = (...p) => { try { return fs.existsSync(path.join(...p)); } catch { return false; } };
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const real = (p) => { try { return fs.realpathSync(p); } catch { return p; } };
const ls = (p) => { try { return fs.readdirSync(p); } catch { return []; } };

function chromiumCandidates() {
  const C = [];
  if (process.platform === 'darwin') {
    const as = (...s) => path.join(home, 'Library', 'Application Support', ...s);
    C.push(['Comet', as('Comet')], ['Comet', as('Perplexity', 'Comet')], ['Google Chrome', as('Google', 'Chrome')],
      ['Chrome Beta', as('Google', 'Chrome Beta')], ['Chrome Canary', as('Google', 'Chrome Canary')], ['Chromium', as('Chromium')],
      ['Microsoft Edge', as('Microsoft Edge')], ['Brave', as('BraveSoftware', 'Brave-Browser')], ['Arc', as('Arc', 'User Data')],
      ['Dia', as('Dia', 'User Data')], ['Vivaldi', as('Vivaldi')], ['Opera', as('com.operasoftware.Opera')],
      ['Opera GX', as('com.operasoftware.OperaGX')], ['Yandex', as('Yandex', 'YandexBrowser')]);
  } else if (process.platform === 'win32') {
    const L = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const R = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    C.push(['Comet', path.join(L, 'Perplexity', 'Comet', 'User Data')], ['Comet', path.join(L, 'Comet', 'User Data')],
      ['Google Chrome', path.join(L, 'Google', 'Chrome', 'User Data')], ['Chrome Beta', path.join(L, 'Google', 'Chrome Beta', 'User Data')],
      ['Chromium', path.join(L, 'Chromium', 'User Data')], ['Microsoft Edge', path.join(L, 'Microsoft', 'Edge', 'User Data')],
      ['Brave', path.join(L, 'BraveSoftware', 'Brave-Browser', 'User Data')], ['Vivaldi', path.join(L, 'Vivaldi', 'User Data')],
      ['Opera', path.join(R, 'Opera Software', 'Opera Stable')], ['Opera GX', path.join(R, 'Opera Software', 'Opera GX Stable')]);
    for (const d of ls(path.join(L, 'Packages'))) {
      if (/^TheBrowserCompany\.Arc/i.test(d)) C.push(['Arc', path.join(L, 'Packages', d, 'LocalCache', 'Local', 'Arc', 'User Data')]);
    }
  } else {
    const cfg = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    C.push(['Google Chrome', path.join(cfg, 'google-chrome')], ['Chrome Beta', path.join(cfg, 'google-chrome-beta')],
      ['Chromium', path.join(cfg, 'chromium')], ['Microsoft Edge', path.join(cfg, 'microsoft-edge')],
      ['Brave', path.join(cfg, 'BraveSoftware', 'Brave-Browser')], ['Vivaldi', path.join(cfg, 'vivaldi')],
      ['Opera', path.join(cfg, 'opera')], ['Comet', path.join(cfg, 'Comet')], ['Comet', path.join(cfg, 'comet')],
      ['Chromium (snap)', path.join(home, 'snap', 'chromium', 'common', 'chromium')],
      ['Chrome (flatpak)', path.join(home, '.var', 'app', 'com.google.Chrome', 'config', 'google-chrome')],
      ['Brave (flatpak)', path.join(home, '.var', 'app', 'com.brave.Browser', 'config', 'BraveSoftware', 'Brave-Browser')]);
  }
  return C;
}

// Find other Chromium browsers by their "Local State" file (two levels deep).
function scanChromium() {
  let roots;
  if (process.platform === 'darwin') roots = [path.join(home, 'Library', 'Application Support')];
  else if (process.platform === 'win32') roots = [process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')];
  else roots = [process.env.XDG_CONFIG_HOME || path.join(home, '.config')];
  const out = [];
  for (const root of roots) {
    for (const a of ls(root)) {
      const pa = path.join(root, a);
      if (!isDir(pa)) continue;
      for (const cand of [pa, path.join(pa, 'User Data')]) if (exists(cand, 'Local State')) out.push([a, cand]);
      for (const b of ls(pa)) {
        const pb = path.join(pa, b);
        for (const cand of [pb, path.join(pb, 'User Data')]) if (exists(cand, 'Local State')) out.push([b === 'User Data' ? a : `${a} ${b}`, cand]);
      }
    }
  }
  return out;
}

function chromiumProfiles(browser, dir) {
  let info = {};
  try { info = JSON.parse(fs.readFileSync(path.join(dir, 'Local State'), 'utf8'))?.profile?.info_cache || {}; } catch { /* none */ }
  let names = Object.keys(info);
  if (!names.length) names = ls(dir).filter((n) => n === 'Default' || /^Profile \d+$/.test(n));
  const out = [];
  const add = (p, profile) => {
    const has = { bookmarks: exists(p, 'Bookmarks'), history: exists(p, 'History') };
    if (has.bookmarks || has.history) out.push({ id: `chromium:${p}`, kind: 'chromium', browser, profile, path: p, has });
  };
  for (const n of names) add(path.join(dir, n), info[n]?.name || n);
  if (!out.length) add(dir, 'Default'); // Opera keeps the profile in the root folder
  return out;
}

function firefoxRoots() {
  if (process.platform === 'darwin') {
    const as = (...s) => path.join(home, 'Library', 'Application Support', ...s);
    return [['Firefox', as('Firefox')], ['Zen', as('zen')], ['LibreWolf', as('librewolf')], ['Waterfox', as('Waterfox')], ['Floorp', as('Floorp')]];
  }
  if (process.platform === 'win32') {
    const R = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [['Firefox', path.join(R, 'Mozilla', 'Firefox')], ['Zen', path.join(R, 'zen')], ['LibreWolf', path.join(R, 'librewolf')], ['Waterfox', path.join(R, 'Waterfox')], ['Floorp', path.join(R, 'Floorp')]];
  }
  return [['Firefox', path.join(home, '.mozilla', 'firefox')], ['Firefox (snap)', path.join(home, 'snap', 'firefox', 'common', '.mozilla', 'firefox')],
    ['Firefox (flatpak)', path.join(home, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox')], ['Zen', path.join(home, '.zen')], ['LibreWolf', path.join(home, '.librewolf')]];
}

function firefoxProfiles(browser, root) {
  const out = [];
  for (const base of [path.join(root, 'Profiles'), root]) {
    for (const d of ls(base)) {
      const p = path.join(base, d);
      if (exists(p, 'places.sqlite')) out.push({ id: `firefox:${p}`, kind: 'firefox', browser, profile: d.replace(/^[^.]+\./, ''), path: p, has: { bookmarks: true, history: true } });
    }
  }
  return out;
}

function inspectFolder(dir) {
  if (exists(dir, 'places.sqlite')) return [{ id: `firefox:${dir}`, kind: 'firefox', browser: path.basename(dir), profile: 'Selected folder', path: dir, has: { bookmarks: true, history: true } }];
  if (exists(dir, 'Local State')) return chromiumProfiles(path.basename(dir), dir);
  if (exists(dir, 'Bookmarks') || exists(dir, 'History')) {
    return [{ id: `chromium:${dir}`, kind: 'chromium', browser: path.basename(path.dirname(dir)), profile: path.basename(dir), path: dir, has: { bookmarks: exists(dir, 'Bookmarks'), history: exists(dir, 'History') } }];
  }
  return firefoxProfiles(path.basename(dir), dir);
}

function detect() {
  const seen = new Set();
  const out = [];
  const add = (s) => { const k = real(s.path); if (!seen.has(k)) { seen.add(k); out.push(s); } };
  custom.forEach(add);
  for (const [b, d] of chromiumCandidates()) if (isDir(d)) chromiumProfiles(b, d).forEach(add);
  // Unknown apps found by scanning must look like a browser (have bookmarks), to skip Electron apps.
  for (const [b, d] of scanChromium()) chromiumProfiles(b, d).filter((s) => s.has.bookmarks).forEach(add);
  for (const [b, d] of firefoxRoots()) if (isDir(d)) firefoxProfiles(b, d).forEach(add);
  return out;
}

function addCustom(dir) {
  const found = inspectFolder(dir);
  for (const f of found) if (!custom.some((c) => c.id === f.id)) custom.unshift(f);
  return found;
}

// ---------- readers ----------
const chromeTime = (us) => {
  const ms = Number(us) / 1000 - 11644473600000;
  return Number.isFinite(ms) && ms > 0 ? Math.round(ms) : Date.now();
};

async function openDb(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) {
    if (e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES') throw new Error('the database is locked — close that browser and try again');
    throw e;
  }
  // Open WAL-mode databases without their -wal file by marking them as rollback-journal.
  if (buf.length > 20 && buf[18] === 2) { buf[18] = 1; buf[19] = 1; }
  const S = await sqlite();
  return new S.Database(new Uint8Array(buf));
}

function rows(db, sql) {
  const st = db.prepare(sql);
  const out = [];
  while (st.step()) out.push(st.getAsObject());
  st.free();
  return out;
}

function chromiumBookmarks(dir, browser) {
  const f = path.join(dir, 'Bookmarks');
  if (!fs.existsSync(f)) return [];
  const data = JSON.parse(fs.readFileSync(f, 'utf8'));
  const out = [];
  const walk = (node, folder) => {
    if (!node) return;
    if (node.type === 'url') out.push({ title: node.name, url: node.url, folder, added: chromeTime(node.date_added) });
    else if (Array.isArray(node.children)) for (const c of node.children) walk(c, c.type === 'folder' ? `${folder}/${c.name}` : folder);
  };
  for (const [key, root] of Object.entries(data.roots || {})) {
    if (root && typeof root === 'object' && Array.isArray(root.children)) walk(root, `${browser}/${root.name || key}`);
  }
  return out;
}

async function chromiumHistory(dir) {
  const f = path.join(dir, 'History');
  if (!fs.existsSync(f)) return [];
  const db = await openDb(f);
  try {
    return rows(db, `SELECT url, title, visit_count, last_visit_time FROM urls WHERE hidden = 0 ORDER BY last_visit_time DESC LIMIT ${HISTORY_LIMIT}`)
      .map((r) => ({ url: r.url, title: r.title, visits: r.visit_count, last: chromeTime(r.last_visit_time) }));
  } finally { db.close(); }
}

async function firefoxBookmarks(dir, browser) {
  const db = await openDb(path.join(dir, 'places.sqlite'));
  try {
    const folders = new Map(rows(db, 'SELECT id, title, parent FROM moz_bookmarks WHERE type = 2').map((r) => [r.id, r]));
    const folderPath = (id) => {
      const parts = [];
      for (let cur = folders.get(id), i = 0; cur && i < 30; cur = folders.get(cur.parent), i++) if (cur.title) parts.unshift(cur.title);
      return parts.join('/');
    };
    return rows(db, "SELECT b.title AS title, p.url AS url, b.dateAdded AS added, b.parent AS parent FROM moz_bookmarks b JOIN moz_places p ON p.id = b.fk WHERE b.type = 1 AND p.url NOT LIKE 'place:%'")
      .map((r) => ({ title: r.title || r.url, url: r.url, folder: `${browser}/${folderPath(r.parent)}`, added: Math.round(Number(r.added) / 1000) || Date.now() }));
  } finally { db.close(); }
}

async function firefoxHistory(dir) {
  const db = await openDb(path.join(dir, 'places.sqlite'));
  try {
    return rows(db, `SELECT url, title, visit_count, last_visit_date FROM moz_places WHERE last_visit_date IS NOT NULL AND hidden = 0 ORDER BY last_visit_date DESC LIMIT ${HISTORY_LIMIT}`)
      .map((r) => ({ url: r.url, title: r.title, visits: r.visit_count, last: Math.round(Number(r.last_visit_date) / 1000) }));
  } finally { db.close(); }
}

async function run(ids, { bookmarks = true, history = true } = {}) {
  const all = detect();
  const res = { bookmarks: 0, history: 0, errors: [] };
  for (const id of ids || []) {
    const src = all.find((s) => s.id === id);
    if (!src) continue;
    const label = `${src.browser} (${src.profile})`;
    if (bookmarks) {
      try {
        const items = src.kind === 'chromium' ? chromiumBookmarks(src.path, src.browser) : await firefoxBookmarks(src.path, src.browser);
        res.bookmarks += store.importBookmarks(items);
      } catch (e) { res.errors.push(`${label} bookmarks: ${e.message}`); }
    }
    if (history) {
      try {
        const items = src.kind === 'chromium' ? await chromiumHistory(src.path) : await firefoxHistory(src.path);
        res.history += store.importHistory(items);
      } catch (e) { res.errors.push(`${label} history: ${e.message}`); }
    }
  }
  return res;
}

// Netscape bookmark file (exported by every major browser, including Safari and Comet).
const decode = (s) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).trim();

function parseBookmarkHtml(html) {
  const out = [];
  const stack = [];
  let pending = null;
  const re = /<DL[^>]*>|<\/DL>|<H3[^>]*>([\s\S]*?)<\/H3>|<A\s([^>]*)>([\s\S]*?)<\/A>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0].slice(0, 3).toUpperCase();
    if (tag === '<DL') { stack.push(pending || ''); pending = null; } else if (tag === '</D') stack.pop();
    else if (m[1] !== undefined) pending = decode(m[1]);
    else if (m[2] !== undefined) {
      const href = /HREF="([^"]*)"/i.exec(m[2]);
      const added = /ADD_DATE="(\d+)"/i.exec(m[2]);
      if (href) out.push({ url: decode(href[1]), title: decode(m[3]), folder: stack.filter(Boolean).join('/'), added: added ? Number(added[1]) * 1000 : Date.now() });
    }
  }
  return out;
}

function importHtml(file) {
  const items = parseBookmarkHtml(fs.readFileSync(file, 'utf8'));
  return { bookmarks: store.importBookmarks(items), history: 0, errors: items.length ? [] : ['No bookmarks found in that file.'] };
}

module.exports = { detect, addCustom, run, importHtml, parseBookmarkHtml, chromiumBookmarks, chromiumHistory, firefoxBookmarks, firefoxHistory };
