'use strict';
/* global marked, DOMPurify */
const A = window.aster;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const svg = (path, cls = '') => `<svg viewBox="0 0 16 16" class="${cls}">${path}</svg>`;
const ICON = {
  search: svg('<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/>'),
  globe: svg('<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.6 1.7 2.3 3.5 2.3 5.5S9.6 11.8 8 13.5C6.4 11.8 5.7 10 5.7 8S6.4 4.2 8 2.5"/>'),
  lock: svg('<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7"/>'),
  spark: svg('<path d="M8 1.5c.4 3.3 1.9 4.8 5 5.1v.8c-3.1.3-4.6 1.8-5 5.1h-.8c-.4-3.3-1.9-4.8-5.2-5.1v-.8c3.3-.3 4.8-1.8 5.2-5.1z"/>', 'spark'),
  clock: svg('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/>'),
  star: svg('<path d="m8 2 1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3 4.3 13.3l.8-4.1L2 6.3l4.2-.5z"/>'),
  check: svg('<path d="m3.5 8.5 3 3 6-7"/>'),
  x: svg('<path d="m4 4 8 8M12 4l-8 8"/>'),
  arrow: svg('<path d="M3 8h10M9 4l4 4-4 4"/>'),
  folder: svg('<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/>'),
  mask: svg('<path d="M2 7.5c1.5-.8 3.8-1.3 6-1.3s4.5.5 6 1.3M3.5 7.2 4.6 3.5h6.8l1.1 3.7"/><circle cx="5" cy="10.5" r="2"/><circle cx="11" cy="10.5" r="2"/><path d="M7 10.3c.6-.4 1.4-.4 2 0"/>', 'mask'),
  lock2: svg('<rect x="3.5" y="7" width="9" height="6.5" rx="1.5"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7"/>'),
};
const MODELS = [
  ['claude-opus-5-5', 'Claude Opus 5.5'],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
  ['claude-haiku-5-5', 'Claude Haiku 5.5'],
  ['claude-fable-5-2', 'Claude Fable 5.2'],
];

document.body.classList.add(`platform-${A.platform}`);
let state = { tabs: [], activeId: null };
let settings = {};
let sidebarOpen = false;
let running = false;
let includePage = true;

const activeTab = () => state.tabs.find((t) => t.id === state.activeId);

// ================================================================ overlay (hides the web view)
const overlayReasons = new Set();
async function overlay(reason, on) {
  const before = overlayReasons.size > 0;
  if (on) overlayReasons.add(reason); else overlayReasons.delete(reason);
  const after = overlayReasons.size > 0;
  const stage = $('#stage');
  const dim = () => overlayReasons.has('modal') || overlayReasons.has('suggest'); // the downloads panel doesn't dim the page
  if (before === after) {
    if (after) { A.setOverlay(true, overlayReasons.has('modal')); stage.classList.toggle('dim', dim()); } // e.g. a modal opened while suggestions were up
    return;
  }
  if (after) {
    const shot = await A.capture();
    if (overlayReasons.size === 0) return;
    stage.style.backgroundImage = shot ? `url("${shot}")` : 'none';
    stage.classList.toggle('dim', dim());
    A.setOverlay(true, overlayReasons.has('modal'));
  } else {
    A.setOverlay(false);
    stage.classList.remove('dim');
    stage.style.backgroundImage = 'none';
  }
}

// ================================================================ tabs
A.on('tabs', (s) => {
  state = s;
  renderTabs();
  syncToolbar();
  const bar = !!s.bar;
  if (bar !== !$('#bmbar').hidden) {
    document.body.classList.toggle('bar-on', bar);
    $('#bmbar').hidden = !bar;
    if (bar) fitBookmarkBar();
  }
});

function favicon(t) {
  if (t.loading) return h('span', 'spinner');
  const letter = () => h('span', 'fav-ph', (t.title || '•').trim().charAt(0).toUpperCase());
  if (!t.favicon) return letter();
  const img = h('img', 'fav');
  img.src = t.favicon;
  img.onerror = () => img.replaceWith(letter());
  return img;
}

function renderTabs() {
  const el = $('#tabs');
  el.replaceChildren(...state.tabs.map((t) => {
    const d = h('div', `tab${t.id === state.activeId ? ' active' : ''}${t.private ? ' private' : ''}`);
    d.title = `${t.private ? 'Private tab · ' : ''}${t.url ? `${t.title}\n${t.url}` : t.title}${t.claude ? '\nClaude is working in this tab' : ''}`;
    const x = h('button', 'tab-close');
    x.innerHTML = ICON.x;
    x.title = 'Close tab';
    x.dataset.id = String(t.id);
    const extra = [];
    if (t.private) { const m = h('span'); m.innerHTML = ICON.mask; extra.push(m.firstElementChild); }
    if (t.claude) { const c = h('span'); c.innerHTML = ICON.spark.replace('class="spark"', 'class="spark claude-dot"'); extra.push(c.firstElementChild); }
    d.append(favicon(t), h('span', 'tab-title', t.title || 'New Tab'), ...extra, x);
    d.onmousedown = (e) => {
      if (e.button === 1) { e.preventDefault(); A.closeTab(t.id); } else if (e.button === 0 && !e.target.closest('.tab-close')) A.activateTab(t.id);
    };
    return d;
  }));
}

let omniEditing = false; // true only while the user has typed into the omnibox
let lastShown = { id: null, url: null };
function syncToolbar() {
  const t = activeTab();
  if (!t) return;
  const typing = omniEditing && document.activeElement === omni && document.hasFocus();
  if (lastShown.id !== t.id || (lastShown.url !== t.url && !typing)) omniEditing = false;
  lastShown = { id: t.id, url: t.url };
  $('#back').disabled = !t.canGoBack;
  $('#forward').disabled = !t.canGoForward;
  $('#reload').classList.toggle('loading', t.loading);
  $('#reload').title = t.loading ? 'Stop' : 'Reload';
  const star = $('#star');
  star.hidden = !t.url || t.internal;
  star.classList.toggle('on', !!t.bookmarked);
  star.title = t.bookmarked ? 'Remove bookmark' : 'Bookmark this page';
  if (!omniEditing) omni.value = t.url;
  $('#omni-icon').innerHTML = t.private ? ICON.mask : t.secure ? ICON.lock : t.url ? ICON.globe : ICON.search;
  $('#omni-icon').title = t.private ? 'Private tab: no history, cookies cleared when the last private tab closes' : '';
  document.body.classList.toggle('private-tab', !!t.private);
  document.title = t.title || 'Aster';
  updateContextChip();
}

$('#newtab').onclick = () => A.newTab();
$('#newtab').oncontextmenu = (e) => { e.preventDefault(); A.newTabMenu(e.clientX, e.clientY); };
$('#newtab').title = 'New tab (right-click for a private tab)';
$('#tabs').addEventListener('pointerup', (e) => {
  const x = e.target.closest('.tab-close');
  if (x && e.button === 0) { e.stopPropagation(); A.closeTab(Number(x.dataset.id)); }
});
$('#back').onclick = () => A.back();
$('#forward').onclick = () => A.forward();
$('#reload').onclick = () => (activeTab()?.loading ? A.stop() : A.reload());
$('#star').onclick = () => A.toggleBookmark();
$('#home').onclick = () => A.home();

// ================================================================ downloads
let dls = [];
let dlAutoClose = null;
const fmtBytes = (n) => (!n ? '0 B' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const hostOfUrl = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const DL_ICON = {
  open: svg('<path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 9.5v3a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3"/>'),
  folder: svg('<path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z"/>'),
  pause: svg('<path d="M5.5 3.5v9M10.5 3.5v9"/>'),
  resume: svg('<path d="M5 3.5 12 8l-7 4.5z"/>'),
  cancel: svg('<path d="m4 4 8 8M12 4l-8 8"/>'),
  retry: svg('<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5"/>'),
};
function dlStatus(d) {
  const host = hostOfUrl(d.url);
  if (d.state === 'progressing') {
    const left = d.total && d.speed > 0 ? Math.round((d.total - d.received) / d.speed) : null;
    return `${fmtBytes(d.received)}${d.total ? ` of ${fmtBytes(d.total)}` : ''}${d.speed > 0 ? ` · ${fmtBytes(d.speed)}/s` : ''}${left != null ? ` · ${left < 60 ? `${left}s` : `${Math.ceil(left / 60)} min`} left` : ''}`;
  }
  if (d.state === 'paused') return `Paused · ${fmtBytes(d.received)}${d.total ? ` of ${fmtBytes(d.total)}` : ''}`;
  if (d.state === 'completed') return d.exists === false ? 'Deleted or moved' : `${fmtBytes(d.total || d.received)}${host ? ` · ${host}` : ''}`;
  if (d.state === 'cancelled') return 'Cancelled';
  return 'Failed: the download was interrupted';
}
function dlButtons(d) {
  const b = (act, title, extra = '') => { const el = h('button', `icon-btn small ${extra}`); el.innerHTML = DL_ICON[act === 'show' ? 'folder' : act]; el.title = title; el.dataset.act = act; return el; };
  const out = [];
  if (d.state === 'progressing') out.push(b('pause', 'Pause'), b('cancel', 'Cancel'));
  else if (d.state === 'paused') out.push(b('resume', 'Resume'), b('cancel', 'Cancel'));
  else if (d.state === 'completed' && d.exists !== false) out.push(b('show', 'Show in folder', 'hover-only'));
  else out.push(b('retry', 'Try again'));
  if (d.state !== 'progressing' && d.state !== 'paused') { const x = b('remove', 'Remove from list (the file stays)', 'hover-only'); x.innerHTML = ICON.x; out.push(x); }
  return out;
}
function dlRow(d) {
  const ext = (d.filename || '').split('.').pop().slice(0, 4).toUpperCase();
  const row = h('div', `dl-item ${d.state}${d.state === 'completed' && d.exists !== false ? ' openable' : ''}${d.exists === false ? ' gone' : ''}${d.state === 'interrupted' ? ' failed' : ''}${d.risky ? ' risky' : ''}`);
  row.dataset.id = d.id;
  row.title = d.state === 'completed' && d.exists !== false ? `Open ${d.filename}${d.risky ? ' (a program: Aster asks first)' : ''}` : d.url;
  const main = h('div', 'dl-main');
  main.append(h('div', 'dl-name', d.filename || 'download'), h('div', 'dl-sub', dlStatus(d)));
  if (d.state === 'progressing' || d.state === 'paused') {
    const bar = h('div', `dl-bar${d.total ? '' : ' indeterminate'}`);
    const fill = h('i');
    fill.style.width = d.total ? `${Math.min(100, (d.received / d.total) * 100)}%` : '30%';
    bar.append(fill);
    main.append(bar);
  }
  const acts = h('div', 'dl-acts');
  acts.append(...dlButtons(d));
  row.append(h('div', 'dl-ext', ext && ext.length <= 4 && (d.filename || '').includes('.') ? ext : 'FILE'), main, acts);
  return row;
}
function renderDownloads() {
  const btn = $('#dl-btn');
  btn.hidden = !dls.length;
  const active = dls.filter((d) => d.state === 'progressing' || d.state === 'paused');
  btn.classList.toggle('active', active.length > 0);
  const total = active.reduce((s, d) => s + (d.total || 0), 0);
  const got = active.reduce((s, d) => s + (d.received || 0), 0);
  const frac = total ? got / total : active.length ? 0.15 : 0;
  btn.querySelector('.dl-prog').style.strokeDashoffset = String(81.7 * (1 - frac));
  btn.title = active.length ? `Downloading ${active.length} file${active.length === 1 ? '' : 's'}${total ? ` · ${Math.round(frac * 100)}%` : ''} (Ctrl+Shift+Y)` : 'Downloads (Ctrl+Shift+Y)';
  if ($('#dl-panel').hidden) return;
  const list = $('#dl-list');
  const shown = dls.slice(0, 30);
  list.replaceChildren(...(shown.length ? shown.map(dlRow) : [h('div', 'dl-empty', 'Files you download show up here.')]));
}
function placeDownloads() {
  const r = $('#dl-btn').hidden ? $('#menu-btn').getBoundingClientRect() : $('#dl-btn').getBoundingClientRect();
  const panel = $('#dl-panel');
  panel.style.top = `${Math.round(r.bottom + 6)}px`;
  panel.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right - 8))}px`;
}
async function openDownloads({ auto = false } = {}) {
  clearTimeout(dlAutoClose);
  dls = await A.downloads.list();
  $('#dl-panel').hidden = false;
  placeDownloads();
  renderDownloads();
  overlay('downloads', true);
  // Opened by a new download: close by itself unless the pointer is on it.
  if (auto) dlAutoClose = setTimeout(() => { if (!$('#dl-panel').matches(':hover')) closeDownloads(); }, 5000);
}
function closeDownloads() {
  clearTimeout(dlAutoClose);
  if ($('#dl-panel').hidden) return;
  $('#dl-panel').hidden = true;
  overlay('downloads', false);
}
$('#dl-btn').onclick = () => ($('#dl-panel').hidden ? openDownloads() : closeDownloads());
$('#dl-panel').addEventListener('mouseenter', () => clearTimeout(dlAutoClose));
document.addEventListener('mousedown', (e) => {
  if (!$('#dl-panel').hidden && !e.target.closest('#dl-panel, #dl-btn')) closeDownloads();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#dl-panel').hidden) closeDownloads(); });
window.addEventListener('resize', () => { if (!$('#dl-panel').hidden) placeDownloads(); });
$('#dl-list').addEventListener('click', async (e) => {
  const row = e.target.closest('.dl-item');
  if (!row) return;
  const btn = e.target.closest('[data-act]');
  const d = dls.find((x) => x.id === row.dataset.id);
  const act = btn ? btn.dataset.act : d?.state === 'completed' && d.exists !== false ? 'open' : null;
  if (!act) return;
  const r = await A.downloads.action(row.dataset.id, act);
  if (r && !r.ok && r.error) toast(r.error);
  if (act === 'open' && r?.ok) closeDownloads();
});
$('#dl-page').onclick = () => { closeDownloads(); A.downloads.page(); };
$('#dl-folder').onclick = () => { closeDownloads(); A.downloads.folder(); };
$('#dl-clear').onclick = async () => { dls = await A.downloads.clear(); renderDownloads(); };
A.on('downloads', (list) => { dls = list; renderDownloads(); });
A.downloads.list().then((list) => { dls = list; renderDownloads(); });
$('#menu-btn').onclick = () => openSettings();

// ================================================================ bookmarks bar
let barItems = [];
async function loadBookmarkBar() {
  barItems = (await A.bookmarkBar.items()).items;
  renderBookmarkBar();
}
function barIcon(it) {
  if (it.type === 'folder') { const s = h('span'); s.innerHTML = ICON.folder; return s.firstElementChild; }
  const letter = () => h('span', 'fav-ph', (it.title || '•').trim().charAt(0).toUpperCase());
  if (!it.favicon) return letter();
  const img = h('img');
  img.src = it.favicon;
  img.onerror = () => img.replaceWith(letter());
  return img;
}
function renderBookmarkBar() {
  const box = $('#bm-items');
  if (!barItems.length) {
    const hint = h('div', 'bm-hint', 'Bookmark pages with ☆ to see them here. ');
    const imp = h('button', '', 'Import bookmarks');
    imp.onclick = () => openImport();
    hint.append(imp);
    box.replaceChildren(hint);
    $('#bm-more').hidden = true;
    return;
  }
  box.replaceChildren(...barItems.map((it, i) => {
    const b = h('button', `bm${it.type === 'folder' ? ' folder' : ''}`);
    b.dataset.i = String(i);
    b.title = it.type === 'folder' ? it.name : `${it.title}\n${it.url}`;
    b.append(barIcon(it), h('span', '', it.type === 'folder' ? it.name : it.title));
    return b;
  }));
  fitBookmarkBar();
}
// Buttons that don't fit go into the » menu.
function fitBookmarkBar() {
  const box = $('#bm-items');
  const more = $('#bm-more');
  const btns = [...box.querySelectorAll('.bm')];
  btns.forEach((b) => b.classList.remove('off'));
  more.hidden = true;
  if ($('#bmbar').hidden || !btns.length) return;
  const firstOut = () => { const right = box.getBoundingClientRect().right + 0.5; return btns.findIndex((b) => b.getBoundingClientRect().right > right); };
  if (firstOut() < 0) return;
  more.hidden = false;
  btns.slice(firstOut()).forEach((b) => b.classList.add('off'));
}
const barItemOf = (el) => { const b = el.closest('.bm[data-i]'); return b ? barItems[Number(b.dataset.i)] : null; };
$('#bm-items').addEventListener('click', (e) => {
  const it = barItemOf(e.target);
  if (!it) return;
  if (it.type === 'folder') { const r = e.target.closest('.bm').getBoundingClientRect(); A.bookmarkBar.folder(it.path, r.left, r.bottom + 2); }
  else A.bookmarkBar.open(it.url, e.ctrlKey || e.metaKey || e.shiftKey);
});
$('#bm-items').addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
$('#bm-items').addEventListener('auxclick', (e) => { const it = barItemOf(e.target); if (e.button === 1 && it?.type === 'link') A.bookmarkBar.open(it.url, true); });
$('#bmbar').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const it = barItemOf(e.target);
  A.bookmarkBar.context(it?.type === 'link' ? it.id : '', e.clientX, e.clientY);
});
$('#bm-more').onclick = () => {
  const r = $('#bm-more').getBoundingClientRect();
  const entries = $$('#bm-items .bm.off').map((b) => barItems[Number(b.dataset.i)])
    .map((it) => (it.type === 'folder' ? { type: 'folder', name: it.name, path: it.path } : { type: 'link', id: it.id }));
  A.bookmarkBar.overflow(entries, r.left, r.bottom + 2);
};
new ResizeObserver(() => fitBookmarkBar()).observe($('#bmbar'));
A.on('bookmarks-changed', loadBookmarkBar);
$('#tabstrip').addEventListener('dblclick', (e) => { if (e.target.id === 'tabstrip' || e.target.classList.contains('drag-fill')) A.newTab(); });

// ================================================================ omnibox + suggestions
const omni = $('#omnibox');
const sugg = { items: [], index: 0, seq: 0, q: '' };

omni.addEventListener('focus', () => requestAnimationFrame(() => omni.select()));
omni.addEventListener('blur', () => setTimeout(() => {
  if (document.activeElement === omni && document.hasFocus()) return;
  hideSuggestions(); // typed text stays until the tab navigates, is switched, or Escape is pressed
  if (omni.value.trim() === (activeTab()?.url || '')) omniEditing = false;
}, 150));
omni.addEventListener('input', () => { omniEditing = true; updateSuggestions(); });
omni.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const item = sugg.items.length ? sugg.items[sugg.index] : null;
    submitOmnibox(item, e.altKey);
  } else if (e.key === 'Escape') {
    hideSuggestions();
    omni.value = activeTab()?.url || '';
    omni.blur();
  } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && sugg.items.length) {
    e.preventDefault();
    sugg.index = (sugg.index + (e.key === 'ArrowDown' ? 1 : -1) + sugg.items.length) % sugg.items.length;
    renderSuggestions();
  }
});

async function updateSuggestions() {
  const q = omni.value.trim();
  const seq = ++sugg.seq;
  if (!q) return hideSuggestions();
  const { matches, isUrl } = await A.suggest(q);
  if (seq !== sugg.seq || omni.value.trim() !== q) return;
  const engine = settings.engines?.[settings.searchEngine] || 'Google';
  const items = [];
  if (isUrl) items.push({ kind: 'go', text: q, isDefault: true });
  else {
    const ask = { kind: 'ask', text: q };
    const search = { kind: 'search', text: q, engine };
    if (settings.omniboxDefault === 'search') items.push({ ...search, isDefault: true }, ask); else items.push({ ...ask, isDefault: true }, search);
  }
  for (const m of matches) items.push({ kind: m.kind, title: m.title, url: m.url });
  sugg.q = q;
  sugg.items = items;
  sugg.index = 0;
  renderSuggestions();
  $('#suggestions').hidden = false;
  overlay('suggest', true);
}

function renderSuggestions() {
  const box = $('#suggestions');
  box.replaceChildren(...sugg.items.map((it, i) => {
    const row = h('div', `sugg ${it.kind}${i === sugg.index ? ' sel' : ''}`);
    const ic = h('span', 's-ic');
    const main = h('span', 's-main');
    let hint = '';
    if (it.kind === 'ask') { ic.innerHTML = ICON.spark; main.append(document.createTextNode(it.text)); hint = 'Ask Claude'; }
    else if (it.kind === 'search') { ic.innerHTML = ICON.search; main.append(document.createTextNode(it.text)); hint = `Search ${it.engine}`; }
    else if (it.kind === 'go') { ic.innerHTML = ICON.arrow; main.append(document.createTextNode(it.text)); hint = 'Open'; }
    else {
      ic.innerHTML = it.kind === 'bookmark' ? ICON.star : ICON.clock;
      main.append(document.createTextNode(it.title || it.url), h('span', 's-url', it.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 80)));
    }
    row.append(ic, main, h('span', 's-hint', hint));
    row.onmousedown = (e) => { e.preventDefault(); submitOmnibox(it, e.altKey); };
    row.onmousemove = () => { if (sugg.index !== i) { sugg.index = i; renderSuggestions(); } };
    return row;
  }));
}

function hideSuggestions() {
  sugg.items = [];
  sugg.seq++;
  $('#suggestions').hidden = true;
  overlay('suggest', false);
}

async function submitOmnibox(item, alt) {
  const text = omni.value.trim();
  const fresh = item && sugg.q === text; // rows may lag behind the latest keystroke
  hideSuggestions();
  omniEditing = false;
  omni.blur();
  if (!text) return;
  if (fresh && item.url) return A.go(item.url);
  if (fresh && !item.isDefault && (item.kind === 'ask' || item.kind === 'search')) {
    const kind = alt ? (item.kind === 'ask' ? 'search' : 'ask') : item.kind;
    return kind === 'ask' ? ask(text) : A.search(text);
  }
  // Default row, or stale rows: let main classify (URL / ask / search, Alt flips ask and search).
  const r = await A.go(text, alt);
  if (r?.type === 'ask') ask(r.text);
}

// ================================================================ find in page
function openFind() {
  $('#findbar').hidden = false;
  document.body.classList.add('find-open');
  A.setFindBar(true);
  const input = $('#find-input');
  input.focus();
  input.select();
  if (input.value) A.find(input.value, { findNext: false });
}
function closeFind() {
  $('#findbar').hidden = true;
  document.body.classList.remove('find-open');
  $('#find-count').textContent = '';
  A.setFindBar(false);
}
$('#find-input').addEventListener('input', (e) => A.find(e.target.value, { findNext: false }));
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') A.find(e.target.value, { forward: !e.shiftKey, findNext: true });
  if (e.key === 'Escape') closeFind();
});
$('#find-next').onclick = () => A.find($('#find-input').value, { forward: true, findNext: true });
$('#find-prev').onclick = () => A.find($('#find-input').value, { forward: false, findNext: true });
$('#find-close').onclick = closeFind;
A.on('find-result', (r) => { $('#find-count').textContent = r.total ? `${r.active} of ${r.total}` : 'No matches'; });

// ================================================================ toast
let toastTimer;
function toast(text, action, onAction) {
  const t = $('#toast');
  t.replaceChildren(h('span', '', text));
  if (action) { const b = h('button', '', action); b.onclick = onAction; t.append(b); }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4000);
}

// ================================================================ sidebar / chat
const chat = $('#chat');
const prompt = $('#prompt');

function setSidebar(open) {
  sidebarOpen = open;
  $('#sidebar').hidden = !open;
  document.body.classList.toggle('sidebar-open', open);
  A.setSidebar(open);
  if (open && settings.sidebarPanel !== 'claudeai') setTimeout(() => prompt.focus(), 30);
}

function setPanel(mode, persist = true) {
  settings.sidebarPanel = mode;
  document.body.classList.toggle('panel-claudeai', mode === 'claudeai');
  $$('#panel-seg button').forEach((b) => b.classList.toggle('on', b.dataset.panel === mode));
  if (persist) A.setPanel(mode);
}
$$('#panel-seg button').forEach((b) => { b.onclick = () => setPanel(b.dataset.panel); });
async function copyPageForClaude() {
  const r = await A.copyPage();
  if (!r) { toast('Open a web page first'); return; }
  toast(r.selection ? 'Selection copied, with the page title and link. Paste it into claude.ai.' : 'Page copied. Paste it into claude.ai.');
}
$('#sb-copy').onclick = copyPageForClaude;
$('#sb-home').onclick = () => A.claudeAiHome();
$('#assistant-toggle').onclick = () => setSidebar(!sidebarOpen);
$('#sb-close').onclick = () => setSidebar(false);
function clearChat() {
  $$('.msg', chat).forEach((m) => m.remove());
  $('#empty').hidden = false;
  turn = null;
}
// A new chat leaves the current one running: several Claude tasks can work at once.
function newChat() {
  currentChat = null;
  clearChat();
  setRunning(false);
  updatePrivateNote(false);
  showChatsPanel(false);
  prompt.focus();
}
$('#sb-new').onclick = newChat;
$$('.quick button').forEach((b) => { b.onclick = () => ask(b.dataset.q); });

function updateContextChip() {
  const chip = $('#ctx-chip');
  const t = activeTab();
  chip.textContent = t && t.url && !t.internal ? `📄 ${t.title || t.url}` : '';
  chip.classList.toggle('on', includePage);
  chip.title = includePage ? 'Claude can see this page (click to exclude it)' : 'This page is excluded (click to include it)';
}
$('#ctx-chip').onclick = () => { includePage = !includePage; updateContextChip(); };

function setMode(mode) {
  settings.assistantMode = mode;
  $$('#mode-seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
}
$$('#mode-seg button').forEach((b) => { b.onclick = () => { setMode(b.dataset.mode); A.setSettings({ assistantMode: b.dataset.mode }); }; });

prompt.addEventListener('input', autosize);
function autosize() { prompt.style.height = 'auto'; prompt.style.height = `${Math.min(prompt.scrollHeight, 180)}px`; }
prompt.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!running) ask(prompt.value, { attach: true }); }
});
$('#send').onclick = () => { if (running) A.chats.stop(currentChat); else ask(prompt.value, { attach: true }); };

// ---------------- attachments: paste, drop, or the paperclip
const pending = []; // attachments waiting in the composer: { id, kind, name, size, preview, url, status }
const LINK = /^(https?:\/\/|www\.)[^\s<>"]+\.[^\s<>"]+$/i;
const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
function renderTray() {
  const tray = $('#attach-tray');
  tray.hidden = !pending.length;
  tray.replaceChildren(...pending.map((a) => {
    const chip = h('div', `att k-${a.kind}${a.status === 'loading' ? ' loading' : ''}${a.status === 'error' ? ' error' : ''}`);
    chip.title = a.error || a.url || a.name;
    if (a.preview) { const img = h('img'); img.src = a.preview; chip.append(img); } else chip.append(h('span', 'att-ic', a.status === 'loading' ? '' : FILE_ICON[a.kind] || '📎'));
    if (a.status === 'loading') chip.querySelector('.att-ic')?.append(h('span', 'spinner'));
    const main = h('div', 'att-main');
    main.append(h('div', 'att-name', a.name), h('div', 'att-sub', a.status === 'error' ? (a.error || "Couldn't read it") : a.status === 'loading' ? 'Reading the page…' : a.kind === 'link' ? (a.url || '').replace(/^https?:\/\/(www\.)?/, '').slice(0, 60) : kb(a.size)));
    const x = h('button', 'att-x');
    x.innerHTML = ICON.x;
    x.title = 'Remove';
    x.onclick = () => { const i = pending.indexOf(a); if (i >= 0) pending.splice(i, 1); A.attachments.remove(a.id); renderTray(); };
    chip.append(main, x);
    return chip;
  }));
}
function addResult(r) {
  if (!r.ok) { toast(r.error); return null; }
  if (pending.length >= 10) { toast('Up to 10 attachments per message.'); A.attachments.remove(r.item.id); return null; }
  pending.push(r.item);
  renderTray();
  return r.item;
}
async function attachFiles(files) {
  for (const f of [...files].slice(0, 10)) {
    if (f.size > 25e6) { toast(`"${f.name}" is too large to attach.`); continue; }
    const data = new Uint8Array(await f.arrayBuffer());
    addResult(await A.attachments.add({ name: f.name || (f.type.startsWith('image/') ? 'Pasted image.png' : 'Pasted file'), type: f.type, data }));
  }
}
async function attachLink(url) {
  if (pending.some((a) => a.url === url)) return;
  const item = addResult(await A.attachments.link(url));
  if (!item) return;
  const done = await A.attachments.wait(item.id);
  if (done) { Object.assign(item, done); renderTray(); }
}
function linksIn(text) {
  const parts = String(text || '').trim().split(/\s+/).filter(Boolean);
  return parts.length && parts.length <= 10 && parts.every((p) => LINK.test(p)) ? parts : [];
}
prompt.addEventListener('paste', (e) => {
  const dt = e.clipboardData;
  if (dt.files.length) { e.preventDefault(); attachFiles(dt.files); return; }
  const links = linksIn(dt.getData('text/plain'));
  if (links.length) { e.preventDefault(); links.forEach(attachLink); } // a pasted link becomes a chip; Claude gets the page
});
$('#attach-btn').onclick = async () => { for (const r of await A.attachments.pick()) addResult(r); prompt.focus(); };
// Drop files or links anywhere on the Claude panel.
const sidebarEl = $('#sidebar');
const dragKind = (dt) => [...dt.types].some((t) => t === 'Files' || t === 'text/uri-list' || t === 'text/plain');
sidebarEl.addEventListener('dragover', (e) => { if (!dragKind(e.dataTransfer) || document.body.classList.contains('panel-claudeai')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; sidebarEl.classList.add('dropping'); });
sidebarEl.addEventListener('dragleave', (e) => { if (!sidebarEl.contains(e.relatedTarget)) sidebarEl.classList.remove('dropping'); });
sidebarEl.addEventListener('drop', (e) => {
  sidebarEl.classList.remove('dropping');
  if (document.body.classList.contains('panel-claudeai')) return;
  e.preventDefault();
  const dt = e.dataTransfer;
  if (dt.files.length) attachFiles(dt.files);
  else {
    const links = linksIn((dt.getData('text/uri-list') || '').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).join(' ')) || [];
    (links.length ? links : linksIn(dt.getData('text/plain'))).forEach(attachLink);
  }
  showChatsPanel(false);
  prompt.focus();
});

function setRunning(on) {
  running = on;
  $('#send').classList.toggle('running', on);
  $('#send').title = on ? 'Stop' : 'Send (Enter)';
}

let turn = null;
let currentChat = null; // the chat shown in the sidebar (others may be running too)
let chatList = [];
function scrollChat() { chat.scrollTop = chat.scrollHeight; }

const FILE_ICON = { image: '🖼', pdf: '📕', text: '📄', link: '🔗', page: '🔗' };
function addUserMessage(text, ctx, files = []) {
  const m = h('div', 'msg user');
  if (ctx) m.append(h('div', 'ctx', `📄 ${ctx}`));
  if (files.length) {
    const row = h('div', 'msg-files');
    for (const f of files) {
      const chip = h('span', 'msg-file', `${FILE_ICON[f.kind] || '📎'} ${f.name || f.url || 'file'}`);
      chip.title = f.url || f.name || '';
      row.append(chip);
    }
    m.append(row);
  }
  m.append(h('div', 'bubble', text));
  chat.append(m);
}
function startTurn() {
  const a = h('div', 'msg assistant');
  const body = h('div', 'turn');
  // Live status: what Claude is doing right now and for how long, so "slow" is easy to tell from "stuck".
  const status = h('div', 'live-status');
  const dots = h('span', 'typing');
  dots.innerHTML = '<i></i><i></i><i></i>';
  status.append(dots, h('span', 'ls-text', 'Starting…'), h('span', 'ls-time'), h('span', 'ls-actions'));
  a.append(body, status);
  chat.append(a);
  turn = { body, typing: status, md: null, text: '', thinking: null, tools: new Map(), sources: null, seen: new Set() };
}
function finishTurn() {
  flushMarkdown();
  if (turn) { endThinking(); turn.typing.remove(); }
  turn = null;
  setRunning(false);
  if (retryText) { const t = retryText; retryText = null; setTimeout(() => ask(t), 80); }
}

// ---------------- live status of every running chat
const phases = new Map(); // chatId -> { label, since, last, started }
let pendingPhase = null; // a message whose chat is still being created
let lastAsk = null; // { chatId, text } for "Stop & retry"
let retryText = null;
const COMPOSING = { create_wallpaper: 'Writing the wallpaper code', update_wallpaper: 'Writing the wallpaper code', create_feature: 'Writing the feature', update_feature: 'Writing the feature', type_text: 'Getting text ready to type', update_settings: 'Choosing settings' };
function phaseLabel(ev) {
  switch (ev.type) {
    case 'thinking-start': case 'thinking': return 'Thinking';
    case 'text-start': case 'text': return 'Writing the answer';
    case 'tool-start': return ev.label;
    case 'tool-end': return 'Deciding what to do next';
    case 'search': return 'Searching the web';
    case 'compose': return `${COMPOSING[ev.name] || 'Preparing the next step'}${ev.bytes > 1500 ? ` · ${(ev.bytes / 1024).toFixed(1)} KB so far` : ''}`;
    case 'status': return ev.text;
    default: return null;
  }
}
function notePhase(chatId, ev) {
  if (ev.type === 'done') { phases.delete(chatId); return; }
  const now = Date.now();
  let p = phases.get(chatId);
  if (!p) { p = { label: 'Working', since: now, last: now, started: now }; phases.set(chatId, p); }
  p.last = now;
  // Thinking progress: Claude Code's token count, or (API) the streamed thinking itself.
  if (ev.type === 'thinking-start') { p.thinkChars = 0; p.thinkTokens = 0; p.thinkTail = ''; }
  if (ev.type === 'thinking') { p.thinkChars = (p.thinkChars || 0) + ev.text.length; p.thinkTail = (p.thinkTail + ev.text).slice(-400); }
  if (ev.type === 'thinking-progress') { p.thinkTokens = ev.tokens; if (!p.label.startsWith('Thinking')) { p.label = 'Thinking'; p.since = now; } return; }
  if (ev.type === 'effort') { p.effort = ev.effort; return; }
  const label = phaseLabel(ev);
  if (label && label !== p.label) {
    // The KB counter of a long write changes the text without being a new step.
    if (!(ev.type === 'compose' && p.label.split(' · ')[0] === label.split(' · ')[0])) p.since = now;
    p.label = label;
  }
}
const dur = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`; };
function renderLiveStatus() {
  if (!turn || !running) return;
  const p = (currentChat && phases.get(currentChat)) || pendingPhase;
  if (!p) return;
  const now = Date.now();
  const quiet = now - p.last;
  const inTool = /^(Reading|Clicking|Typing|Opening|New tab|Scrolling|Pressing|Waiting|Selecting|Going back|Taking|Looking|Switching)/.test(p.label);
  const thinking = p.label.startsWith('Thinking');
  // Higher effort can think quietly for a while between updates, so it gets more slack.
  const warnAt = thinking ? 45000 : inTool ? 30000 : 20000;
  const stuckAt = thinking ? 120000 : 60000;
  const el = turn.typing;
  const tokens = p.thinkTokens || Math.round((p.thinkChars || 0) / 4);
  const label = thinking && tokens ? `Thinking · ~${tokens.toLocaleString()} tokens` : p.label;
  el.classList.toggle('slow', quiet > warnAt);
  el.classList.toggle('stuck', quiet > stuckAt);
  el.querySelector('.ls-text').textContent = quiet > stuckAt ? `No response for ${dur(quiet)}. Claude may be stuck.` : `${label}${now - p.since > 2500 ? ` · ${dur(now - p.since)}` : ''}`;
  el.querySelector('.ls-time').textContent = quiet > warnAt && quiet <= stuckAt ? `no update for ${dur(quiet)}` : `${dur(now - p.started)} total${p.effort ? ` · ${EFFORT_LABEL[p.effort] || p.effort} effort` : ''}`;
  // The latest line of Claude's thinking, so long thinking visibly moves (unless thinking is hidden).
  let preview = el.querySelector('.ls-preview');
  const tail = thinking && settings.showThinking !== false ? (p.thinkTail || '').replace(/\s+/g, ' ').trim() : '';
  const line = tail ? tail.split(/(?<=[.!?:])\s+/).filter((s) => s.length > 3).pop() || tail : '';
  if (line && !preview) { preview = h('div', 'ls-preview'); el.append(preview); }
  if (preview) { preview.hidden = !line; preview.textContent = line.length > 140 ? `…${line.slice(-140)}` : line; }
  const actions = el.querySelector('.ls-actions');
  if (quiet > stuckAt && !actions.childElementCount) {
    const stop = h('button', 'link', 'Stop');
    stop.onclick = () => A.chats.stop(currentChat);
    const retry = h('button', 'link', 'Stop & retry');
    retry.onclick = () => { if (lastAsk?.chatId === currentChat) retryText = lastAsk.text; A.chats.stop(currentChat); };
    actions.append(stop, retry);
  } else if (quiet <= stuckAt && actions.childElementCount) actions.replaceChildren();
}
setInterval(() => {
  renderLiveStatus();
  if (!$('#chats-panel').hidden && chatList.some((c) => c.running)) renderChatList();
}, 1000);

// attach: send the files and links waiting in the composer (only for messages typed there).
async function ask(text, { attach = false } = {}) {
  text = String(text || '').trim();
  if (!text && !(attach && pending.length)) return;
  if (running) { toast('This chat is still working. Stop it, or start a new chat (it keeps running).'); return; }
  if (settings.sidebarPanel === 'claudeai') setPanel('aster');
  if (!sidebarOpen) setSidebar(true);
  showChatsPanel(false);
  $('#empty').hidden = true;
  prompt.value = '';
  autosize();
  const sent = attach ? pending.splice(0).filter((a) => a.status !== 'error') : [];
  renderTray();
  if (!text) text = 'Take a look at what I attached.';
  const t = activeTab();
  const ctx = includePage && t && t.url && !t.internal ? (t.title || t.url) : '';
  addUserMessage(text, ctx, sent);
  startTurn();
  scrollChat();
  setRunning(true);
  const start = Date.now();
  pendingPhase = { label: settings.authMode === 'claudecode' ? 'Starting Claude Code' : 'Waiting for Claude', since: start, last: start, started: start };
  if (sent.length && sent.some((a) => a.kind === 'link' && a.status === 'loading')) pendingPhase.label = 'Reading the attached links';
  renderLiveStatus();
  try {
    if (!currentChat) currentChat = (await A.chats.create()).id;
    phases.set(currentChat, pendingPhase);
    pendingPhase = null;
    lastAsk = { chatId: currentChat, text };
    await A.chats.send(currentChat, { text, mode: settings.assistantMode || 'agent', includePage, ctx, attachments: sent.map((a) => a.id) });
  } catch (e) { addError(cleanErr(e)); finishTurn(); }
}

// Shows a chat from history or a running one, replaying its transcript.
async function openChat(id) {
  const c = await A.chats.open(id);
  if (!c) { toast('That chat is gone.'); return; }
  if (settings.sidebarPanel === 'claudeai') setPanel('aster');
  if (!sidebarOpen) setSidebar(true);
  showChatsPanel(false);
  currentChat = c.id;
  clearChat();
  $('#empty').hidden = c.transcript.length > 0;
  c.transcript.forEach((entry, i) => {
    if (entry.role === 'user') { addUserMessage(entry.text, entry.ctx, entry.files || []); return; }
    startTurn();
    for (const it of entry.items) for (const ev of itemEvents(it)) handleEvent(ev, true);
    if (!(c.running && i === c.transcript.length - 1)) { endThinking(); turn.typing.remove(); turn = null; }
  });
  setRunning(!!c.running);
  updatePrivateNote(c.private);
  scrollChat();
}
function itemEvents(it) {
  switch (it.type) {
    case 'text': return [{ type: 'text-start' }, { type: 'text', text: it.text }];
    case 'thinking': return [{ type: 'thinking-start' }, { type: 'thinking', text: it.text }];
    case 'tool': return [{ type: 'tool-start', id: it.id, label: it.label }, ...(it.state === 'run' ? [] : [{ type: 'tool-end', id: it.id, ok: it.state === 'ok', summary: it.summary }])];
    case 'search': return [{ type: 'search', query: it.query }];
    case 'sources': return [{ type: 'sources', items: it.items }];
    case 'notice': return [{ type: 'notice', text: it.text }];
    case 'effort': return [{ type: 'effort', effort: it.effort, why: it.why, auto: it.auto }];
    case 'error': return [{ type: 'error', message: it.text }];
    default: return [];
  }
}

// ---------------- chats list (history and running tasks)
function showChatsPanel(on) {
  $('#chats-panel').hidden = !on;
  $('#sb-chats').classList.toggle('on', on);
  if (on) { renderChatList(); $('#chats-search').focus(); }
}
$('#sb-chats').onclick = () => showChatsPanel($('#chats-panel').hidden);
const shortWhen = (t) => {
  const d = new Date(t);
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
};
function dayGroup(t) {
  const d = new Date(t).toDateString();
  const y = new Date(Date.now() - 864e5).toDateString();
  if (d === new Date().toDateString()) return 'Today';
  if (d === y) return 'Yesterday';
  return Date.now() - t < 7 * 864e5 ? 'This week' : 'Older';
}
function renderChatList() {
  const q = $('#chats-search').value.trim().toLowerCase();
  const items = chatList.filter((c) => !q || c.title.toLowerCase().includes(q));
  const box = $('#chats-list');
  if (!items.length) { box.replaceChildren(h('div', 'cl-empty', q ? 'No chats match.' : 'No chats yet. Your conversations with Claude are kept here so you can come back to them.')); return; }
  const out = [];
  let group = null;
  for (const c of items) {
    const g = c.running ? 'Running now' : dayGroup(c.updated);
    if (g !== group) { group = g; out.push(h('div', 'cl-group', g)); }
    const row = h('div', `cl-item${c.id === currentChat ? ' on' : ''}`);
    row.dataset.id = c.id;
    const ic = h('span', 'cl-ic');
    if (c.running) ic.append(h('span', 'spinner')); else ic.innerHTML = c.private ? ICON.mask : ICON.spark;
    const main = h('div', 'cl-main');
    const p = c.running ? phases.get(c.id) : null;
    const quiet = p ? Date.now() - p.last : 0;
    const stuckAt = p?.label.startsWith('Thinking') ? 120000 : 60000;
    const live = p ? (quiet > stuckAt ? `No response for ${dur(quiet)}: may be stuck` : `${p.label} · ${dur(Date.now() - p.started)}`) : '';
    const sub = h('div', `cl-sub${quiet > stuckAt ? ' stuck' : ''}`, `${c.private ? 'Private · not saved · ' : ''}${live || (c.running ? 'Working…' : shortWhen(c.updated))}`);
    main.append(h('div', 'cl-title', c.title), sub);
    const del = h('button', 'cl-del');
    del.innerHTML = ICON.x;
    del.title = c.running ? 'Stop and delete' : 'Delete chat';
    del.dataset.del = c.id;
    row.append(ic, main, del);
    out.push(row);
  }
  box.replaceChildren(...out);
}
$('#chats-list').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) {
    e.stopPropagation();
    const id = del.dataset.del;
    await A.chats.remove(id);
    if (id === currentChat) { newChat(); showChatsPanel(true); }
    return;
  }
  const row = e.target.closest('.cl-item');
  if (row) openChat(row.dataset.id);
});
$('#chats-search').addEventListener('input', renderChatList);
$('#chats-search').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); showChatsPanel(false); } });
$('#chats-clear').onclick = async () => {
  if (!await A.ask({ icon: 'trash', title: 'Delete all saved chats?', detail: 'Chats that are running keep going. This can\'t be undone.', ok: 'Delete', danger: true })) return;
  await A.chats.clear();
};
function updateTaskBadge() {
  const n = chatList.filter((c) => c.running).length;
  const b = $('#task-count');
  b.hidden = !n;
  b.textContent = String(n);
  b.title = `${n} Claude task${n === 1 ? '' : 's'} running`;
}
function updatePrivateNote(on) { $('#chat-private').hidden = !on; }
A.on('chats', (list) => {
  chatList = list;
  if (!$('#chats-panel').hidden) renderChatList();
  updateTaskBadge();
  const cur = list.find((c) => c.id === currentChat);
  if (cur) updatePrivateNote(cur.private);
});

// Markdown is drawn at most once per frame while text streams in. The element and text are taken
// when the frame runs (not from the global turn), and finishTurn() flushes, so the end of a reply
// is never lost when "done" arrives before the next frame.
let paintTarget = null; // { md, text } waiting to be drawn
function paint(target) {
  if (!target?.md) return;
  target.md.innerHTML = DOMPurify.sanitize(marked.parse(target.text, { gfm: true, breaks: false }));
  const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 140;
  if (nearBottom) scrollChat();
}
function renderMarkdown(now) {
  if (now) { paint(turn); return; } // replaying a saved chat
  if (paintTarget && paintTarget.md !== turn.md) flushMarkdown(); // finish the previous text block first
  const queued = !!paintTarget;
  paintTarget = { md: turn.md, text: turn.text };
  if (!queued) requestAnimationFrame(flushMarkdown);
}
function flushMarkdown() { if (paintTarget) { const t = paintTarget; paintTarget = null; paint(t); } }

function endThinking() {
  const t = turn?.thinking;
  if (!t) return;
  t.el.classList.remove('live');
  const secs = t.started ? Math.round((Date.now() - t.started) / 1000) : 0;
  t.label.textContent = secs >= 2 ? `Thought for ${dur(secs * 1000)}` : 'Thought for a moment';
  if (!t.text.trim()) t.el.classList.add('empty'); // Claude Code doesn't share the thinking text: nothing to expand
  turn.thinking = null;
}

function addSources(items) {
  if (!turn) return;
  const fresh = items.filter((s) => s.url && !turn.seen.has(s.url));
  if (!fresh.length) return;
  if (!turn.sources) { turn.sources = h('div', 'sources'); turn.body.parentElement.insertBefore(turn.sources, turn.typing); }
  for (const s of fresh) {
    turn.seen.add(s.url);
    const a = h('a', '', s.title || new URL(s.url).hostname);
    a.href = s.url;
    a.title = s.url;
    turn.sources.append(a);
  }
}

function addError(message, isAuth) {
  const box = h('div', 'error-box', message);
  if (isAuth) {
    const b = h('button', 'btn', 'Open settings');
    b.onclick = () => openSettings();
    box.append(h('br'), b);
  }
  (turn?.body || chat).append(box);
  scrollChat();
}

// Events from every running chat arrive here; only the one on screen is drawn.
A.on('assistant:event', (ev) => {
  notePhase(ev.chatId, ev);
  if (ev.chatId === currentChat && turn) renderLiveStatus();
  if (['activity', 'compose', 'status', 'thinking-progress'].includes(ev.type)) return; // status only
  if (ev.chatId !== currentChat || (ev.type === 'done' && !sidebarOpen)) {
    if (ev.type === 'done') {
      const c = chatList.find((x) => x.id === ev.chatId);
      toast(`Claude finished “${(c?.title || 'a task').slice(0, 40)}”`, 'Show', () => openChat(ev.chatId));
    }
    if (ev.chatId !== currentChat) return;
  }
  handleEvent(ev);
});

function handleEvent(ev, replay = false) {
  if (!turn && ev.type !== 'done') return;
  switch (ev.type) {
    case 'thinking-start': {
      const d = h('details', 'thinking live');
      const s = h('summary');
      const label = h('span', '', 'Thinking…');
      s.append(label);
      const b = h('div', 't-body');
      d.append(s, b);
      turn.body.append(d);
      turn.thinking = { el: d, body: b, label, text: '', started: replay ? 0 : Date.now() };
      turn.md = null;
      break;
    }
    case 'thinking':
      if (turn.thinking) { turn.thinking.text += ev.text; turn.thinking.body.textContent = turn.thinking.text; }
      break;
    case 'text-start':
      endThinking();
      turn.md = h('div', 'md');
      turn.text = '';
      turn.body.append(turn.md);
      break;
    case 'text':
      if (!turn.md) { turn.md = h('div', 'md'); turn.text = ''; turn.body.append(turn.md); }
      turn.text += ev.text;
      renderMarkdown(replay);
      break;
    case 'tool-start': {
      endThinking();
      const c = h('div', 'chip');
      const ic = h('span', 'c-ic');
      ic.append(h('span', 'spinner'));
      const tx = h('span', 'c-text', ev.label);
      c.append(ic, tx);
      turn.body.append(c);
      turn.tools.set(ev.id, { c, ic, tx });
      turn.md = null;
      scrollChat();
      break;
    }
    case 'tool-end': {
      const t = turn.tools.get(ev.id);
      if (!t) break;
      t.c.classList.add(ev.ok ? 'ok' : 'err');
      t.ic.innerHTML = ev.ok ? ICON.check : ICON.x;
      if (ev.summary) t.tx.append(h('span', 'c-sum', ev.summary));
      break;
    }
    case 'search': {
      endThinking();
      const c = h('div', 'chip ok');
      const ic = h('span', 'c-ic');
      ic.innerHTML = ICON.search;
      c.append(ic, h('span', 'c-text', ev.query ? `Searched the web for “${ev.query}”` : 'Searched the web'));
      turn.body.append(c);
      turn.md = null;
      break;
    }
    case 'sources': addSources(ev.items); break;
    case 'cite': addSources([{ url: ev.url, title: ev.title }]); break;
    case 'notice': turn.body.append(h('div', 'notice', ev.text)); break;
    case 'effort': {
      // Which effort this reply used: auto's pick and why, or the fixed setting.
      const chip = h('div', `effort-chip e-${ev.effort}`, ev.auto ? `Auto effort: ${EFFORT_LABEL[ev.effort] || ev.effort}${ev.why ? ` · ${ev.why}` : ''}` : `${EFFORT_LABEL[ev.effort] || ev.effort} effort`);
      chip.title = ev.auto ? 'Auto picks the effort for each message. Change it with the effort menu at the top of the sidebar.' : 'Set in the effort menu at the top of the sidebar.';
      turn.body.prepend(chip);
      break;
    }
    case 'error': addError(ev.message, ev.auth); if (ev.auth) refreshAuthCta(); break;
    case 'done': finishTurn(); break;
    default:
  }
  if (turn && ev.type !== 'text') {
    const nearBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 140;
    if (nearBottom) scrollChat();
  }
}

chat.addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  if (/^https?:/i.test(a.href)) A.newTab(a.href);
});

// ================================================================ modals
function openModal(id) {
  $$('.modal-card').forEach((c) => { c.hidden = c.id !== id; });
  $('#modal').hidden = false;
  pauseSharedCss(true);
  overlay('modal', true);
}
// Interface styles made by strangers pause while a window like Settings is open, so they can't hide the way to turn them off.
function pauseSharedCss(on) { const el = $('#shared-ui-css'); if (el) el.disabled = on; }
function closeModal() {
  $('#modal').hidden = true;
  pauseSharedCss(false);
  overlay('modal', false);
  clearWallpaperPreviews(); // stop the preview animations
  stopRecording(false);
}
$$('.modal-close').forEach((b) => { b.onclick = closeModal; });
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden) closeModal(); });
document.addEventListener('click', (e) => {
  const l = e.target.closest('[data-href]');
  if (l) A.openExternal(l.dataset.href);
});

function fillModelSelect(sel) {
  sel.replaceChildren(...MODELS.map(([id, name]) => { const o = h('option', '', name); o.value = id; return o; }));
  if (settings.model && !MODELS.some(([id]) => id === settings.model)) { const o = h('option', '', settings.model); o.value = settings.model; sel.append(o); }
  sel.value = settings.model;
}

async function loadSettings() {
  settings = await A.getSettings();
  fillModelSelect($('#model-select'));
  setMode(settings.assistantMode || 'agent');
  setPanel(settings.sidebarPanel === 'claudeai' ? 'claudeai' : 'aster', false);
  includePage = settings.includePageByDefault !== false;
  $('#effort-select').value = settings.effort || 'auto';
  updateContextChip();
  applyAppearance();
  refreshAuthCta();
  loadBookmarkBar();
  chatList = await A.chats.list();
  updateTaskBadge();
}
$('#model-select').onchange = async (e) => { settings = { ...settings, ...(await A.setSettings({ model: e.target.value })) }; };
$('#effort-select').onchange = async (e) => { settings = { ...settings, ...(await A.setSettings({ effort: e.target.value })) }; syncSettingsUi(); };
const EFFORT_LABEL = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high' };

async function refreshAuthCta() {
  const st = await A.auth.status();
  $('#auth-cta').hidden = st.mode === 'oauth' || st.mode === 'claudecode' || st.hasKey;
}
$('#auth-cta-btn').onclick = () => openSettings();
$('#auth-cta-plan').onclick = async () => { await openSettings(); setAuthPane('claudecode'); };
$('#auth-cta-claudeai').onclick = () => setPanel('claudeai');

function setAuthPane(mode) {
  $$('#auth-seg button').forEach((b) => b.classList.toggle('on', b.dataset.auth === mode));
  $('#auth-apikey').hidden = mode !== 'apikey';
  $('#auth-oauth').hidden = mode !== 'oauth';
  $('#auth-claudecode').hidden = mode !== 'claudecode';
  if (mode === 'claudecode') checkPlan();
}
$$('#auth-seg button').forEach((b) => { b.onclick = () => setAuthPane(b.dataset.auth); });

// ---------------- Claude plan (through the user's own Claude Code)
let planCheck = 0;
async function checkPlan() {
  const n = ++planCheck;
  ['#plan-use', '#plan-login', '#plan-install'].forEach((s) => { $(s).hidden = true; });
  $('#plan-status').textContent = 'Looking for Claude Code…';
  const st = await A.auth.planStatus();
  if (n === planCheck) showPlanStatus(st);
}
function showPlanStatus(st) {
  const inUse = settings.authMode === 'claudecode';
  const use = $('#plan-use');
  const login = $('#plan-login');
  const install = $('#plan-install');
  let text;
  install.hidden = st.installed;
  login.hidden = !st.installed || st.plan;
  use.hidden = inUse || !st.loggedIn;
  use.className = `btn${st.plan ? ' primary' : ''}`;
  login.className = `btn${st.installed && !st.plan ? ' primary' : ''}`;
  if (!st.installed) text = "Claude Code isn't installed. Install opens a terminal with Anthropic's official installer; press Check again when it's done.";
  else if (!st.loggedIn) text = `Claude Code ${st.version || ''} is installed but not signed in. Sign in once in the terminal window with your Claude account, then come back here.`;
  else if (!st.plan) text = `Claude Code is signed in with ${st.authMethod}, which bills the API instead of a Claude plan. Sign in with your Claude account to use your subscription.`;
  else text = `${inUse ? 'In use' : 'Ready'}: Claude Code ${st.version || ''}${st.detail ? ` · ${st.detail}` : ''}`;
  $('#plan-status').textContent = text;
}
$('#plan-use').onclick = async () => {
  settings = { ...settings, ...(await A.setSettings({ authMode: 'claudecode' })) };
  refreshAuthCta();
  checkPlan();
  $('#test-result').textContent = 'Testing…';
  $('#test-result').textContent = (await A.auth.test()).message;
};
$('#plan-login').onclick = async () => {
  const r = await A.auth.planLogin();
  $('#test-result').textContent = r.ok ? 'Finish signing in in the terminal window, then come back here.' : (r.error || "Claude Code isn't installed.");
};
$('#plan-install').onclick = async () => {
  const r = await A.auth.planInstall();
  $('#test-result').textContent = r.ok ? 'Installing in the terminal window. Press Check again when it finishes.' : r.error;
};
$('#plan-check').onclick = () => checkPlan();
// Coming back from the sign-in or install terminal: check again.
window.addEventListener('focus', () => { if (!$('#modal').hidden && !$('#settings-card').hidden && !$('#auth-claudecode').hidden) checkPlan(); });

function showAuthStatus(st) {
  $('#key-status').textContent = st.hasKey
    ? `Saved key ${st.keyHint}${st.mode === 'apikey' ? ' · in use' : ''}${st.encrypted ? '' : ' · stored WITHOUT encryption (no system keychain available)'}`
    : (st.encrypted ? 'No key saved' : 'No key saved · this system has no keychain, so a saved key would not be encrypted');
  $('#clear-key').hidden = !st.hasKey;
  $('#ant-missing').hidden = !!st.antPath;
  const box = $('#oauth-status');
  box.hidden = !st.oauthStatus;
  box.textContent = st.oauthStatus ? `${st.mode === 'oauth' ? 'In use. ' : ''}ant auth status:\n${st.oauthStatus}` : '';
  $('#oauth-profile').value = st.profile || '';
}

// ---------------- Settings window
const settingsOpen = () => !$('#modal').hidden && !$('#settings-card').hidden;

async function openSettings(section, setting) {
  settings = await A.getSettings();
  $('#set-search').value = '';
  filterSettings('');
  $('#version').textContent = `Aster ${settings.version}`;
  $('#test-result').textContent = '';
  $('#api-key').value = '';
  $('#set-engine').replaceChildren(...Object.entries(settings.engines || {}).map(([k, v]) => { const o = h('option', '', v); o.value = k; return o; }));
  buildSwatches();
  setAuthPane(settings.authMode);
  openModal('settings-card');
  syncSettingsUi();
  goToSection(section, setting);
  showAuthStatus(await A.auth.status());
  showCcStatus(await A.claudeCode.status());
  refreshDefaultStatus();
}

// ---------------- default browser (Windows)
async function refreshDefaultStatus() {
  const st = await A.defaultBrowser.status();
  const row = $('#default-row');
  row.hidden = !st.supported && A.platform !== 'win32';
  $('#default-status').textContent = !st.supported ? 'Available in the installed app.'
    : st.isDefault ? 'Aster is your default browser: links from other apps open here.'
      : `${st.current || 'Another browser'} is your default browser. Windows asks you to confirm the change in Settings.`;
  $('#make-default').hidden = !!st.isDefault;
}
$('#make-default').onclick = async () => {
  const r = await A.defaultBrowser.make();
  if (!r.ok) { toast(r.error); return; }
  toast('In Windows Settings, click “Set default” next to Aster.');
};
window.addEventListener('focus', () => { if (settingsOpen()) refreshDefaultStatus(); });

// Puts every control with data-key in step with `settings`.
function syncSettingsUi() {
  if (!settingsOpen()) return;
  fillModelSelect($('#set-model'));
  $$('#set-body [data-key]').forEach((el) => {
    const v = settings[el.dataset.key];
    if (el.matches('input[type=checkbox]')) el.checked = !!v;
    else if (el.matches('input[type=range]')) el.value = String(v ?? 0);
    else if (el.matches('select, input')) { if (document.activeElement !== el) el.value = v ?? ''; }
    else if (el.matches('.seg, .swatches')) el.querySelectorAll('button[data-v]').forEach((b) => b.classList.toggle('on', b.dataset.v === String(v)));
  });
  $('#dim-val').textContent = `${settings.wallpaperDim}%`;
  $('#dl-dir').textContent = settings.downloadDir || `${settings.defaultDownloadDir || 'Downloads'} (default)`;
  $('#dl-reset').hidden = !settings.downloadDir;
  const bar = settings.bookmarkBar;
  $('#bar-show').checked = bar !== 'never';
  $('#bar-newtab').checked = bar === 'newtab';
  $('#bar-newtab').disabled = bar === 'never';
  $('#bar-newtab-row').classList.toggle('dimmed', bar === 'never');
  renderWallpapers();
  renderFeatures();
  if (!recording) renderShortcuts();
}

// ---------------- features
function renderFeatures() {
  const box = $('#feat-list');
  const list = settings.features || [];
  if (!list.length) {
    box.replaceChildren(h('p', 'sr-desc', 'No features yet. Ask Claude, for example: “add a button that translates the page”, “hide Shorts on YouTube”, “make my tabs rounder”, or “add a reading-time badge to articles”.'));
    return;
  }
  const open = new Set($$('.feat[data-open]', box).map((el) => el.dataset.id));
  box.replaceChildren(...list.map((f) => {
    const el = h('div', 'feat');
    el.dataset.id = f.id;
    const top = h('div', 'feat-top');
    const text = h('div', 'sr-text');
    text.append(h('div', 'sr-label', f.name));
    if (f.description) text.append(h('div', 'sr-desc', f.description));
    const chips = h('div', 'feat-chips');
    if (f.has.pageJs) chips.append(h('span', 'code', 'Runs code on websites'));
    if (f.has.pageCss) chips.append(h('span', '', 'Restyles websites'));
    if (f.has.pageJs || f.has.pageCss) chips.append(h('span', '', `Sites: ${f.sites.join(', ').slice(0, 80)}`));
    if (f.has.uiCss) chips.append(h('span', '', 'Restyles Aster'));
    if (f.has.button) chips.append(h('span', '', `Button: ${f.button.label}`));
    chips.append(h('span', '', f.by === 'claude' ? 'Made by Claude' : f.by === 'market' ? `By ${f.market?.by || 'someone'}, from the marketplace` : f.by === 'file' ? 'From a file' : 'Yours'));
    text.append(chips);
    if ((f.has.pageJs || f.shared) && !f.enabled) text.append(h('div', 'feat-off-note', 'Off until you turn it on. Aster shows you everything it does first.'));
    const sw = h('label', 'switch');
    const cb = h('input');
    cb.type = 'checkbox';
    cb.checked = f.enabled;
    cb.dataset.feat = f.id;
    sw.append(cb, h('span'));
    top.append(text, sw);
    const actions = h('div', 'feat-actions');
    const code = h('button', 'link', 'Show code');
    code.dataset.code = f.id;
    const del = h('button', 'link', 'Delete');
    del.dataset.fdel = f.id;
    const share = h('button', 'link', 'Share');
    share.dataset.fshare = f.id;
    actions.append(code, share, del);
    el.append(top, actions);
    if (open.has(f.id)) showFeatureCode(el, f.id);
    return el;
  }));
}
async function showFeatureCode(el, id) {
  el.dataset.open = '1';
  el.querySelector('[data-code]').textContent = 'Hide code';
  const f = await A.features.detail(id);
  el.querySelectorAll('pre').forEach((p) => p.remove());
  if (!f) return;
  const parts = [['Sites', f.sites.join('\n')], ['CSS for websites', f.css], ['JavaScript for websites', f.js], ['CSS for Aster', f.uiCss], ['Button prompt', f.button?.prompt]];
  for (const [label, body] of parts) if (body) el.append(h('pre', '', `${label}:\n${body}`));
}
$('#feat-list').addEventListener('change', async (e) => {
  const id = e.target.dataset?.feat;
  if (!id) return;
  settings = { ...settings, ...(await A.features.set(id, e.target.checked)) };
  syncSettingsUi();
});
$('#feat-list').addEventListener('click', async (e) => {
  const code = e.target.closest('[data-code]');
  if (code) {
    const el = code.closest('.feat');
    if (el.dataset.open) { delete el.dataset.open; code.textContent = 'Show code'; el.querySelectorAll('pre').forEach((p) => p.remove()); } else showFeatureCode(el, code.dataset.code);
    return;
  }
  const share = e.target.closest('[data-fshare]');
  if (share) { openMarket(`share=feature:${share.dataset.fshare}`); return; }
  const del = e.target.closest('[data-fdel]');
  if (del) {
    const f = (settings.features || []).find((x) => x.id === del.dataset.fdel);
    if (!await A.ask({ icon: 'trash', title: `Delete the feature “${f?.name}”?`, ok: 'Delete', danger: true })) return;
    settings = { ...settings, ...(await A.features.remove(del.dataset.fdel)) };
    syncSettingsUi();
  }
});
function openMarket(hash = '') { closeModal(); A.market(hash); }
$('#feat-market').onclick = () => openMarket('kind=feature');
$('#wall-market').onclick = () => openMarket('kind=wallpaper');
$('#feat-add').onclick = async () => {
  const r = await A.features.add();
  if (!r.ok) toast(r.error); else if (r.item) toast(`Added “${r.item.name}”. Turn it on when you're ready.`);
};
$('#feat-claude').onclick = () => {
  closeModal();
  setPanel('aster');
  if (!sidebarOpen) setSidebar(true);
  if (running) newChat();
  prompt.value = 'Add a feature to Aster: ';
  autosize();
  setTimeout(() => { prompt.focus(); prompt.setSelectionRange(prompt.value.length, prompt.value.length); }, 60);
};
$('#bar-show').onchange = (e) => saveSetting({ bookmarkBar: e.target.checked ? ($('#bar-newtab').checked ? 'newtab' : 'always') : 'never' });
$('#bar-newtab').onchange = (e) => saveSetting({ bookmarkBar: e.target.checked ? 'newtab' : 'always' });

// ---------------- keyboard shortcuts
const MAC = A.platform === 'darwin';
const KEY_LABEL = { CmdOrCtrl: MAC ? '⌘' : 'Ctrl', Cmd: '⌘', Ctrl: MAC ? '⌃' : 'Ctrl', Alt: MAC ? '⌥' : 'Alt', Shift: MAC ? '⇧' : 'Shift', Super: 'Win', Plus: '+', Up: '↑', Down: '↓', Left: '←', Right: '→', PageUp: 'Page Up', PageDown: 'Page Down', Escape: 'Esc', numadd: 'Num +', numsub: 'Num −', nummult: 'Num ×', numdiv: 'Num ÷', numdec: 'Num .' };
const keyLabel = (p) => KEY_LABEL[p] || (/^num\d$/.test(p) ? `Num ${p.slice(3)}` : p);
const splitAccel = (a) => (a.endsWith('++') ? [...a.slice(0, -2).split('+'), 'Plus'] : a.split('+'));
function keycaps(accel) {
  if (!accel) return [h('span', 'kb-none', 'None')];
  return splitAccel(accel).map((p) => h('kbd', '', keyLabel(p)));
}
const prettyAccel = (a) => (a ? splitAccel(a).map(keyLabel).join(MAC ? '' : '+') : 'none');
let recording = null; // { id, btn } while waiting for the new keys

function renderShortcuts() {
  const cmds = settings.commands || [];
  const over = settings.keybinds || {};
  const groups = [...new Set(cmds.map((c) => c.group))];
  $('#kb-list').replaceChildren(...groups.map((g) => {
    const block = h('div', 'kb-group');
    block.append(h('div', 'kb-title', g));
    for (const c of cmds.filter((x) => x.group === g)) {
      const changed = c.id in over;
      const cur = changed ? over[c.id] : c.key;
      const row = h('div', 'set-row kb-row');
      row.dataset.cmd = c.id;
      row.dataset.k = `shortcut keybind hotkey key ${prettyAccel(cur)}`;
      const text = h('div', 'sr-text');
      text.append(h('div', 'sr-label', c.label));
      if (changed) text.append(h('div', 'sr-desc', `Default: ${prettyAccel(c.key)}`));
      const ctl = h('div', 'sr-ctl');
      const keys = h('button', 'kb-keys');
      keys.title = 'Click, then press the new shortcut';
      keys.dataset.act = 'record';
      keys.append(...keycaps(cur));
      ctl.append(keys);
      if (changed) { const r = h('button', 'link', 'Reset'); r.dataset.act = 'reset'; ctl.append(r); }
      row.append(text, ctl);
      block.append(row);
    }
    return block;
  }));
  const q = $('#set-search').value;
  if (q) filterSettings(q);
}
function kbMessage(text, err) { const m = $('#kb-msg'); m.textContent = text; m.classList.toggle('err', !!err); }
function startRecording(id, btn) {
  stopRecording(false);
  recording = { id, btn };
  btn.classList.add('rec');
  btn.replaceChildren(h('span', 'kb-hint', 'Press keys…'));
  A.keybinds.recording(true); // menu shortcuts stay quiet while you type the new one
  kbMessage('Press the new shortcut. Esc cancels, Backspace removes the shortcut.');
}
function stopRecording(redraw = true) {
  if (!recording) return;
  recording = null;
  A.keybinds.recording(false);
  if (redraw) renderShortcuts();
}
async function saveShortcut(id, value) {
  const r = await A.keybinds.set(id, value);
  if (!r.ok) { kbMessage(r.error, true); return false; }
  settings = { ...settings, ...r.settings };
  const label = (settings.commands || []).find((c) => c.id === id)?.label || id;
  kbMessage(r.moved.length ? `${label} saved. That shortcut was taken, so it was removed from: ${r.moved.map((m) => m.label).join(', ')}.` : `${label}: ${value === null ? 'back to the default' : value ? prettyAccel(value) : 'no shortcut'}.`);
  return true;
}
const CODE_KEY = { Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`',
  Space: 'Space', Tab: 'Tab', Enter: 'Enter', NumpadEnter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Escape', NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec' };
function toAccel(e) {
  let key = null;
  if (/^[a-z]$/i.test(e.key)) key = e.key.toUpperCase(); // letters follow the keyboard layout, like menu shortcuts do
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^Numpad\d$/.test(e.code)) key = `num${e.code.slice(6)}`;
  else if (/^F([1-9]|1\d|2[0-4])$/.test(e.code)) key = e.code;
  else key = CODE_KEY[e.code] || null;
  if (!key) return null;
  const mods = [];
  if (MAC ? e.metaKey : e.ctrlKey) mods.push('CmdOrCtrl');
  if (MAC && e.ctrlKey) mods.push('Ctrl');
  if (!MAC && e.metaKey) mods.push('Super');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  return [...mods, key].join('+');
}
window.addEventListener('keydown', async (e) => {
  if (!recording) return;
  e.preventDefault();
  e.stopPropagation();
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key) || e.repeat) return;
  const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
  const { id } = recording;
  if (e.key === 'Escape' && plain) { stopRecording(); kbMessage('Cancelled.'); return; }
  const value = (e.key === 'Backspace' || e.key === 'Delete') && plain ? '' : toAccel(e);
  if (value === null) { kbMessage("That key can't be used in a shortcut. Try another, or press Esc.", true); return; }
  if (await saveShortcut(id, value)) stopRecording(); // on an error, keep listening for another try
}, true);
$('#kb-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.closest('.kb-row').dataset.cmd;
  if (btn.dataset.act === 'record') {
    if (recording?.id === id) { stopRecording(); return; }
    startRecording(id, btn);
  } else if (btn.dataset.act === 'reset') {
    stopRecording(false);
    await saveShortcut(id, null);
    renderShortcuts();
  }
});
$('#kb-reset-all').onclick = async () => {
  if (!await A.ask({ icon: 'keyboard', title: 'Reset all keyboard shortcuts?', detail: 'They go back to the ones Aster came with.', ok: 'Reset' })) return;
  stopRecording(false);
  settings = { ...settings, ...(await A.keybinds.reset()) };
  kbMessage('All shortcuts are back to their defaults.');
  renderShortcuts();
};

async function saveSetting(patch) {
  settings = { ...settings, ...(await A.setSettings(patch)) };
  syncSettingsUi();
}
const setBody = $('#set-body');
setBody.addEventListener('change', (e) => {
  const el = e.target;
  const k = el.dataset?.key;
  if (!k) return;
  if (el.type === 'checkbox') saveSetting({ [k]: el.checked });
  else if (el.type === 'range') saveSetting({ [k]: Number(el.value) });
  else saveSetting({ [k]: el.tagName === 'INPUT' ? el.value.trim() : el.value });
});
setBody.addEventListener('input', (e) => { if (e.target.dataset?.key === 'wallpaperDim') $('#dim-val').textContent = `${e.target.value}%`; });
setBody.addEventListener('click', (e) => {
  const b = e.target.closest('.seg[data-key] button[data-v], .swatches[data-key] button[data-v]');
  if (b) saveSetting({ [b.parentElement.dataset.key]: b.dataset.v });
});

function buildSwatches() {
  const box = $('#accent-swatches');
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  box.replaceChildren(...Object.entries(settings.accents || {}).map(([id, a]) => {
    const b = h('button');
    b.dataset.v = id;
    b.title = a.name;
    b.style.setProperty('--c', dark ? a.dark : a.light);
    return b;
  }));
}

// Section nav, scroll spy, "bring me to this setting". After a jump the chosen section stays
// selected until the user scrolls themselves.
let navPinned = false;
function setNav(sec) { $$('#set-nav button').forEach((b) => b.classList.toggle('on', b.dataset.sec === sec)); }
for (const ev of ['wheel', 'touchmove', 'mousedown', 'keydown']) setBody.addEventListener(ev, () => { navPinned = false; }, { passive: true });
function updateNav() {
  if (navPinned) return;
  const top = setBody.getBoundingClientRect().top;
  const secs = $$('.set-sec', setBody).filter((s) => !s.hidden);
  let cur = secs[0]?.dataset.sec;
  for (const s of secs) if (s.getBoundingClientRect().top - top <= 90) cur = s.dataset.sec;
  if (secs.length && setBody.scrollTop + setBody.clientHeight >= setBody.scrollHeight - 4 && setBody.scrollTop > 0) cur = secs[secs.length - 1].dataset.sec;
  setNav(cur);
}
setBody.addEventListener('scroll', updateNav, { passive: true });
$$('#set-nav button').forEach((b) => {
  b.onclick = () => {
    navPinned = true;
    setNav(b.dataset.sec);
    $(`#sec-${b.dataset.sec}`).scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
});
function goToSection(section, setting) {
  const row = setting ? $(`#set-body [data-key="${CSS.escape(setting)}"]`)?.closest('.set-row, .set-block') : null;
  const sec = section ? $(`#sec-${CSS.escape(section)}`) : null;
  if (!row && !sec) { setBody.scrollTop = 0; navPinned = false; updateNav(); return; }
  navPinned = true;
  setNav((row || sec).closest('.set-sec').dataset.sec);
  (row || sec).scrollIntoView({ block: row ? 'center' : 'start', behavior: 'instant' });
  if (row) { row.classList.remove('flash'); void row.offsetWidth; row.classList.add('flash'); }
}

function filterSettings(q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  let any = false;
  $$('.set-sec', setBody).forEach((sec) => {
    const title = sec.querySelector('h3').textContent.toLowerCase();
    let visible = 0;
    sec.querySelectorAll('.set-row, .card > .set-block, .card.set-block').forEach((r) => {
      const hay = `${title} ${r.textContent} ${r.dataset.k || ''} ${r.dataset.key || ''}`.toLowerCase();
      const ok = words.every((w) => hay.includes(w));
      r.hidden = !ok;
      if (ok) visible++;
    });
    sec.hidden = !visible;
    if (visible) any = true;
    sec.querySelectorAll('.kb-group').forEach((g) => { g.hidden = ![...g.querySelectorAll('.set-row')].some((r) => !r.hidden); });
  });
  $$('#set-nav button').forEach((b) => { b.hidden = $(`#sec-${b.dataset.sec}`).hidden; });
  $('#set-empty').hidden = any;
}
$('#set-search').addEventListener('input', (e) => { filterSettings(e.target.value); setBody.scrollTop = 0; navPinned = false; updateNav(); });
$('#set-search').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && e.target.value) { e.stopPropagation(); e.target.value = ''; filterSettings(''); updateNav(); }
});

// Wallpaper gallery: live previews in sandboxed frames, removed when Settings closes.
let wallSig = '';
function renderWallpapers() {
  const grid = $('#wall-grid');
  const list = [{ id: 'none', name: 'None', by: 'aster' }, ...(settings.wallpapers || [])];
  const sig = list.map((w) => `${w.id}:${w.name}:${w.rev || 0}`).join('|');
  if (sig !== wallSig) {
    wallSig = sig;
    grid.replaceChildren(...list.map((w) => {
      const tile = h('div', 'wall');
      tile.dataset.id = w.id;
      tile.tabIndex = 0;
      tile.setAttribute('role', 'button');
      tile.title = w.id === 'none' ? 'No wallpaper' : `Use “${w.name}”`;
      const thumb = h('div', 'thumb', w.id === 'none' ? 'No wallpaper' : '');
      if (w.id !== 'none') {
        const f = h('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        f.setAttribute('loading', 'lazy');
        f.tabIndex = -1;
        f.src = `aster://wallpaper/${encodeURIComponent(w.id)}${w.rev ? `?v=${w.rev}` : ''}`;
        thumb.append(f);
      }
      const name = h('div', 'w-name');
      name.append(h('span', '', w.name));
      if (w.by !== 'aster') name.append(h('span', `w-by ${w.by}`, w.by === 'claude' ? 'Claude' : w.by === 'market' ? w.market?.by || 'Marketplace' : 'Yours'));
      tile.append(thumb, name);
      if (w.id !== 'none') {
        const share = h('button', 'w-share', 'Share');
        share.title = w.by === 'aster' ? 'Save this wallpaper as a file' : 'Put it in the marketplace, get a link, or save it as a file';
        share.dataset.share = w.id;
        tile.append(share);
      }
      if (w.by !== 'aster') {
        const del = h('button', 'w-del');
        del.innerHTML = ICON.x;
        del.title = 'Delete this wallpaper';
        del.dataset.del = w.id;
        tile.append(del);
      }
      return tile;
    }));
  }
  grid.querySelectorAll('.wall').forEach((el) => el.classList.toggle('on', el.dataset.id === (settings.wallpaper || 'none')));
}
function clearWallpaperPreviews() { $('#wall-grid').replaceChildren(); wallSig = ''; }
$('#wall-grid').addEventListener('click', async (e) => {
  const share = e.target.closest('[data-share]');
  if (share) {
    e.stopPropagation();
    if ((settings.wallpapers || []).find((x) => x.id === share.dataset.share)?.by !== 'aster') { openMarket(`share=wallpaper:${share.dataset.share}`); return; }
    const saved = await A.wallpapers.share(share.dataset.share);
    if (saved) toast('Wallpaper saved. Send the file to anyone: they add it with “Add from file…”.', 'Show', () => A.showFile(saved));
    return;
  }
  const del = e.target.closest('[data-del]');
  if (del) {
    e.stopPropagation();
    const w = (settings.wallpapers || []).find((x) => x.id === del.dataset.del);
    if (w && await A.ask({ icon: 'trash', title: `Delete the wallpaper “${w.name}”?`, detail: 'This can\'t be undone.', ok: 'Delete', danger: true })) await A.wallpapers.remove(w.id);
    return;
  }
  const tile = e.target.closest('.wall');
  if (tile) saveSetting({ wallpaper: tile.dataset.id });
});
$('#wall-grid').addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.wall')) { e.preventDefault(); e.target.click(); } });
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
$('#wall-add').onclick = async () => {
  try { const w = await A.wallpapers.add(); if (w) toast(`Added “${w.name}” and set it as your wallpaper`); } catch (e) { toast(cleanErr(e)); }
};
$('#wall-claude').onclick = () => {
  closeModal();
  setPanel('aster');
  if (!sidebarOpen) setSidebar(true);
  prompt.value = 'Make me an animated wallpaper: ';
  autosize();
  setTimeout(() => { prompt.focus(); prompt.setSelectionRange(prompt.value.length, prompt.value.length); }, 60);
};
$('#dl-choose').onclick = async () => { settings = { ...settings, ...(await A.chooseDownloadDir()) }; syncSettingsUi(); };
$('#dl-reset').onclick = () => saveSetting({ downloadDir: '' });
$('#clear-sitedata').onclick = async () => { if (await A.clearSiteData()) toast('Cookies and site data cleared'); };

// ---------------- appearance: accent color, home button, thinking
const hexSoft = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;
function applyAppearance() {
  const a = settings.accents?.[settings.accent] || settings.accents?.clay;
  let css = $('#accent-css');
  if (!css) { css = h('style'); css.id = 'accent-css'; document.head.append(css); }
  css.textContent = a ? `:root{--accent:${a.light};--accent-soft:${hexSoft(a.light, 0.12)}}@media (prefers-color-scheme: dark){:root{--accent:${a.dark};--accent-soft:${hexSoft(a.dark, 0.16)}}}` : '';
  $('#home').hidden = !settings.showHomeButton;
  document.body.classList.toggle('hide-thinking', settings.showThinking === false);
  // Features: style tweaks for Aster itself, and toolbar buttons with saved prompts.
  let fcss = $('#feature-ui-css');
  if (!fcss) { fcss = h('style'); fcss.id = 'feature-ui-css'; document.head.append(fcss); }
  fcss.textContent = settings.featureUiCss || '';
  let scss = $('#shared-ui-css');
  if (!scss) { scss = h('style'); scss.id = 'shared-ui-css'; document.head.append(scss); }
  scss.textContent = settings.sharedUiCss || '';
  scss.disabled = !$('#modal').hidden;
  $('#qa-buttons').replaceChildren(...(settings.featureButtons || []).map((b) => {
    const el = h('button', 'pill qa');
    el.append(h('span', '', b.label));
    el.title = b.prompt;
    el.onclick = () => {
      if (running) newChat();
      if (!b.shared) { ask(b.prompt); return; }
      // Someone else wrote this message: show it, and let the user send it.
      setPanel('aster');
      if (!sidebarOpen) setSidebar(true);
      prompt.value = b.prompt;
      autosize();
      setTimeout(() => prompt.focus(), 60);
    };
    return el;
  }));
}
// Settings changed anywhere (this window, a page, or one of Claude's tools).
A.on('settings', (s) => {
  settings = { ...settings, ...s };
  applyAppearance();
  fillModelSelect($('#model-select'));
  $('#effort-select').value = settings.effort || 'auto';
  syncSettingsUi();
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (settingsOpen()) buildSwatches(); syncSettingsUi(); });

$('#save-key').onclick = async () => {
  try {
    const st = await A.auth.saveKey($('#api-key').value);
    $('#api-key').value = '';
    settings.authMode = 'apikey';
    showAuthStatus(st);
    refreshAuthCta();
    $('#test-result').textContent = 'Key saved. Testing…';
    const r = await A.auth.test();
    $('#test-result').textContent = r.message;
  } catch (e) { $('#test-result').textContent = e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
};
$('#api-key').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#save-key').click(); });
$('#clear-key').onclick = async () => { showAuthStatus(await A.auth.clearKey()); refreshAuthCta(); };
$('#oauth-login').onclick = async () => {
  const btn = $('#oauth-login');
  btn.disabled = true;
  btn.textContent = 'Waiting for browser…';
  $('#test-result').textContent = 'Complete the sign-in in your web browser.';
  const r = await A.auth.login($('#oauth-profile').value.trim());
  btn.disabled = false;
  btn.textContent = 'Sign in';
  if (r.needsCli) { $('#ant-missing').hidden = false; $('#test-result').textContent = ''; return; }
  $('#test-result').textContent = r.ok ? 'Signed in. Testing…' : `Sign-in failed: ${r.error}`;
  settings = await A.getSettings();
  showAuthStatus(await A.auth.status());
  refreshAuthCta();
  if (r.ok) $('#test-result').textContent = (await A.auth.test()).message;
};
$('#oauth-logout').onclick = async () => { showAuthStatus(await A.auth.logout()); settings = await A.getSettings(); refreshAuthCta(); };
$('#test-conn').onclick = async () => {
  $('#test-result').textContent = 'Testing…';
  const r = await A.auth.test();
  $('#test-result').textContent = r.message;
};
$('#open-import').onclick = () => openImport();
$('#clear-history').onclick = async () => {
  if (!await A.ask({ icon: 'trash', title: 'Clear all browsing history?', detail: 'This can\'t be undone.', ok: 'Clear', danger: true })) return;
  await A.clearHistory();
  toast('History cleared');
};

// ---------------- Claude Code
function showCcStatus(st) {
  $('#cc-enabled').checked = st.enabled;
  const parts = [];
  if (st.enabled) parts.push(st.running ? `Bridge running at ${st.endpoint}` : `Bridge not running${st.error ? `: ${st.error}` : ''}`);
  else parts.push('Bridge off');
  parts.push(st.claudePath ? (st.connected ? 'registered with Claude Code' : 'Claude Code found') : 'Claude Code CLI not found on PATH');
  if (st.dir) parts.push(`hand-off folder: ${st.dir}`);
  $('#cc-status').textContent = parts.join(' · ');
}
$('#cc-enabled').onchange = async (e) => showCcStatus(await A.claudeCode.enable(e.target.checked));
$('#cc-connect').onclick = async () => {
  $('#cc-status').textContent = 'Connecting…';
  const r = await A.claudeCode.connect();
  showCcStatus(r);
  if (r.needsCli) $('#cc-status').textContent += ' — install Claude Code, or run the copied setup command yourself.';
  else if (!r.ok) $('#cc-status').textContent += ` — ${r.error}`;
  else toast('Connected: Claude Code can now use Aster (restart open Claude Code sessions).');
};
$('#cc-copy').onclick = async () => { const st = await A.claudeCode.status(); A.copy(st.command); toast('Setup command copied — paste it in a terminal'); };
$('#cc-handoff').onclick = async () => { closeModal(); await A.claudeCode.handoff('', true); };
$('#sb-cc').onclick = async () => {
  const instruction = prompt.value.trim();
  const r = await A.claudeCode.handoff(instruction, false);
  if (r?.ok && instruction) { prompt.value = ''; autosize(); }
};

// ---------------- import
async function openImport() {
  openModal('import-card');
  $('#imp-result').hidden = true;
  renderSources(await A.importer.sources());
}
function renderSources(list) {
  const box = $('#import-list');
  if (!list.length) { box.replaceChildren(h('p', 'muted', 'No other browsers found. Try “From bookmarks file…” or “Choose profile folder…”.')); return; }
  box.replaceChildren(...list.map((s, i) => {
    const row = h('label', 'import-item');
    const cb = h('input');
    cb.type = 'checkbox';
    cb.value = s.id;
    cb.checked = i < 1;
    const main = h('div', 'ii-main');
    main.append(h('div', '', `${s.browser} — ${s.profile}`), h('div', 'ii-sub', s.path));
    const what = [s.has.bookmarks && 'bookmarks', s.has.history && 'history'].filter(Boolean).join(' · ');
    row.append(cb, main, h('span', 'ii-badge', what));
    return row;
  }));
}
function showImportResult(r) {
  if (!r) return;
  const box = $('#imp-result');
  box.hidden = false;
  box.textContent = `Imported ${r.bookmarks} new bookmark${r.bookmarks === 1 ? '' : 's'} and ${r.history} new history entr${r.history === 1 ? 'y' : 'ies'}.${r.errors?.length ? `\n\n${r.errors.join('\n')}` : ''}`;
}
$('#imp-run').onclick = async () => {
  const ids = $$('#import-list input:checked').map((c) => c.value);
  if (!ids.length) { showImportResult({ bookmarks: 0, history: 0, errors: ['Select at least one browser profile.'] }); return; }
  $('#imp-run').disabled = true;
  $('#imp-run').textContent = 'Importing…';
  try { showImportResult(await A.importer.run({ ids, bookmarks: $('#imp-bookmarks').checked, history: $('#imp-history').checked })); } finally {
    $('#imp-run').disabled = false;
    $('#imp-run').textContent = 'Import selected';
  }
};
$('#imp-html').onclick = async () => showImportResult(await A.importer.html());
$('#imp-folder').onclick = async () => {
  const found = await A.importer.folder();
  if (!found) return;
  if (!found.length) { showImportResult({ bookmarks: 0, history: 0, errors: ['No Chromium or Firefox profile data found in that folder.'] }); return; }
  renderSources(await A.importer.sources());
  found.forEach((f) => { const cb = $$('#import-list input').find((c) => c.value === f.id); if (cb) cb.checked = true; });
};

// ================================================================ events from main
A.on('ui', (ev) => {
  switch (ev.type) {
    case 'focus-omnibox': omni.focus(); omni.select(); break;
    case 'toggle-sidebar': setSidebar(!sidebarOpen); break;
    case 'open-settings': openSettings(ev.section, ev.setting); break;
    case 'open-import': openImport(); break;
    case 'ask': ask(ev.text); break;
    case 'find': openFind(); break;
    case 'copy-page': copyPageForClaude(); break;
    case 'set-panel': setPanel(ev.mode === 'claudeai' ? 'claudeai' : 'aster', false); break;
    case 'panel-origin': {
      const o = $('#panel-origin');
      o.textContent = ev.host && !ev.trusted ? `⚠ ${ev.host}` : '';
      o.title = ev.host && !ev.trusted ? `The panel is showing ${ev.host}, not claude.ai` : '';
      break;
    }
    case 'chat-reset':
      clearChat();
      toast(ev.reason === 'model' ? 'Model changed: started a new chat.' : 'Settings changed: started a new chat.');
      break;
    case 'toast': {
      const run = ev.download ? async () => { const r = await A.downloads.action(ev.download, 'open'); if (r && !r.ok && r.error) toast(r.error); }
        : ev.downloads ? () => openDownloads() : ev.path ? () => A.showFile(ev.path) : null;
      toast(ev.text, ev.action, run);
      break;
    }
    case 'open-downloads': openDownloads(); break;
    case 'download-started': {
      const b = $('#dl-btn');
      b.hidden = false;
      b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
      if (!overlayReasons.has('modal')) openDownloads({ auto: true }); // like other browsers: show the new download
      break;
    }
    case 'fullscreen': document.body.classList.toggle('fullscreen', ev.value); break;
    default:
  }
});

loadSettings();
