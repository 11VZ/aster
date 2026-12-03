'use strict';
const api = window.aster;
const list = document.getElementById('list');
const search = document.getElementById('search');
let view = ['#history', '#downloads'].includes(location.hash) ? location.hash.slice(1) : 'bookmarks';
const TITLES = { bookmarks: 'Bookmarks', history: 'History', downloads: 'Downloads' };
let bookmarks = [];

const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const when = (t) => {
  if (!t) return '';
  const d = new Date(t);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString();
};

function row(item, meta, onDelete) {
  const r = el('div', 'item');
  const av = el('div', 'avatar', host(item.url).charAt(0).toUpperCase());
  const main = el('a', 'main');
  main.href = item.url;
  main.append(el('div', 't', item.title || item.url), el('div', 'u', item.url));
  const del = el('button', 'del', '✕');
  del.title = 'Remove';
  del.onclick = async () => { await onDelete(); r.remove(); };
  r.append(av, main, el('span', 'meta', meta), del);
  return r;
}

async function render() {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  document.getElementById('title').textContent = TITLES[view];
  const clear = document.getElementById('clear');
  clear.hidden = view === 'bookmarks';
  clear.textContent = view === 'downloads' ? 'Clear list' : 'Clear history';
  document.title = TITLES[view];
  const q = search.value.trim().toLowerCase();
  if (view === 'downloads') { await renderDownloads(q); return; }
  list.replaceChildren();
  if (view === 'history') {
    const items = await api.history(q);
    if (!items.length) { list.append(el('div', 'empty', q ? 'No matching history.' : 'No history yet.')); return; }
    for (const it of items) list.append(row(it, when(it.last), () => api.removeHistory(it.url)));
    return;
  }
  bookmarks = await api.bookmarks();
  const words = q.split(/\s+/).filter(Boolean);
  const items = bookmarks.filter((b) => words.every((w) => `${b.title} ${b.url} ${b.folder}`.toLowerCase().includes(w)));
  if (!items.length) { list.append(el('div', 'empty', q ? 'No matching bookmarks.' : 'No bookmarks yet. Press ⌘/Ctrl+D on any page, or import them from another browser.')); return; }
  let folder = null;
  for (const b of items.slice(0, 2000)) {
    if (b.folder !== folder) { folder = b.folder; if (folder) list.append(el('div', 'folder', folder.replace(/\//g, ' › '))); }
    list.append(row(b, '', () => api.removeBookmark(b.id)));
  }
}

// ---------------- downloads
const size = (n) => (!n ? '0 B' : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
function dlStatus(d) {
  if (d.state === 'progressing') return `${size(d.received)}${d.total ? ` of ${size(d.total)}` : ''}${d.speed > 0 ? ` · ${size(d.speed)}/s` : ''}`;
  if (d.state === 'paused') return `Paused · ${size(d.received)}${d.total ? ` of ${size(d.total)}` : ''}`;
  if (d.state === 'completed') return d.exists === false ? 'Deleted or moved' : size(d.total || d.received);
  return d.state === 'cancelled' ? 'Cancelled' : 'Failed';
}
async function renderDownloads(q) {
  const words = q.split(/\s+/).filter(Boolean);
  const items = (await api.downloads()).filter((d) => words.every((w) => `${d.filename} ${d.url}`.toLowerCase().includes(w)));
  if (view !== 'downloads') return;
  if (!items.length) { list.replaceChildren(el('div', 'empty', q ? 'No matching downloads.' : 'No downloads yet.')); return; }
  list.replaceChildren(...items.map((d) => {
    const r = el('div', `item dl ${d.state}${d.exists === false ? ' gone' : ''}`);
    const ext = (d.filename || '').includes('.') ? d.filename.split('.').pop().slice(0, 4).toUpperCase() : 'FILE';
    const main = el('div', 'main');
    const name = el(d.state === 'completed' && d.exists !== false ? 'a' : 'div', 't', d.filename || 'download');
    if (name.tagName === 'A') { name.href = '#'; name.title = 'Open'; name.onclick = async (e) => { e.preventDefault(); const res = await api.downloadAction(d.id, 'open'); if (res && !res.ok && res.error) alert(res.error); }; }
    main.append(name, el('div', 'u', `${host(d.url)} · ${dlStatus(d)}`));
    if (d.state === 'progressing' || d.state === 'paused') {
      const bar = el('div', 'bar');
      const fill = el('i');
      fill.style.width = d.total ? `${Math.min(100, (d.received / d.total) * 100)}%` : '30%';
      bar.append(fill);
      main.append(bar);
    }
    const acts = el('div', 'acts');
    const btn = (label, act) => { const b = el('button', 'btn', label); b.onclick = async () => { const res = await api.downloadAction(d.id, act); if (res && !res.ok && res.error) alert(res.error); render(); }; return b; };
    if (d.state === 'progressing') acts.append(btn('Pause', 'pause'), btn('Cancel', 'cancel'));
    else if (d.state === 'paused') acts.append(btn('Resume', 'resume'), btn('Cancel', 'cancel'));
    else if (d.state === 'completed' && d.exists !== false) acts.append(btn('Show in folder', 'show'));
    else acts.append(btn('Try again', 'retry'));
    if (d.state !== 'progressing' && d.state !== 'paused') { const x = btn('✕', 'remove'); x.className = 'del'; x.title = 'Remove from list (the file stays)'; acts.append(x); }
    r.append(el('div', 'avatar ext', ext), main, el('span', 'meta', when(d.started)), acts);
    return r;
  }));
}

document.querySelectorAll('.tabs button').forEach((b) => { b.onclick = () => { view = b.dataset.view; location.hash = view; render(); }; });
let t;
search.addEventListener('input', () => { clearTimeout(t); t = setTimeout(render, 120); });
document.getElementById('import').onclick = () => api.openImport();
document.getElementById('clear').onclick = async () => {
  if (view === 'downloads') { await api.clearDownloads(); render(); return; }
  if (!await api.ask({ icon: 'trash', title: 'Clear all browsing history?', detail: 'This can\'t be undone.', ok: 'Clear', danger: true })) return;
  await api.clearHistory();
  render();
};
// Live progress while the Downloads tab is open.
let refreshTimer = null;
api.onRefresh(() => { if (view === 'downloads' && !refreshTimer) refreshTimer = setTimeout(() => { refreshTimer = null; render(); }, 400); });
window.addEventListener('focus', render);
render();

// Accent color from Settings.
async function accent() {
  const a = (await api.settings()).accent;
  if (!a) return;
  const soft = (hex, alpha) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${alpha})`;
  let css = document.getElementById('accent-css');
  if (!css) { css = document.createElement('style'); css.id = 'accent-css'; document.head.append(css); }
  css.textContent = `:root{--accent:${a.light};--accent-soft:${soft(a.light, 0.12)}}@media (prefers-color-scheme: dark){:root{--accent:${a.dark};--accent-soft:${soft(a.dark, 0.16)}}}`;
}
api.onRefresh(accent);
accent();
