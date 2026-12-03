'use strict';
const api = window.aster;
const $ = (id) => document.getElementById(id);
const q = $('q');
let altHeld = false;
q.addEventListener('keydown', (e) => { altHeld = e.altKey; });
$('ask').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = q.value.trim();
  if (!v) return;
  api.submit(v, altHeld);
  q.value = '';
});
$('import').onclick = () => api.openImport();
$('settings').onclick = () => api.openSettings();
$('customize').onclick = () => api.openSettings('newtab');

function setAccent(a) {
  if (!a) return;
  let css = document.getElementById('accent-css');
  if (!css) { css = document.createElement('style'); css.id = 'accent-css'; document.head.append(css); }
  const soft = (hex, alpha) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${alpha})`;
  css.textContent = `:root{--accent:${a.light};--accent-soft:${soft(a.light, 0.12)}}@media (prefers-color-scheme: dark){:root{--accent:${a.dark};--accent-soft:${soft(a.dark, 0.16)}}}`;
}

// ---------------- clock
let clockTimer = null;
function tick() {
  const now = new Date();
  $('time').textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  $('date').textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
}
function showClock(on) {
  $('clock').hidden = !on;
  $('mark').hidden = on;
  clearInterval(clockTimer);
  if (on) { tick(); clockTimer = setInterval(tick, 1000); }
}

// ---------------- wallpaper
const wall = $('wall');
// ?wallpaper=<id> previews another wallpaper (used when Claude takes a picture of the home screen).
const previewId = new URLSearchParams(location.search).get('wallpaper');
function showWallpaper(id, dim, rev) {
  const on = !!id && id !== 'none';
  document.body.classList.toggle('walled', on);
  wall.hidden = !on;
  $('dim').hidden = !on;
  $('dim').style.opacity = String(Math.max(0, Math.min(80, Number(dim) || 0)) / 100);
  const src = on ? `aster://wallpaper/${encodeURIComponent(id)}${rev ? `?v=${rev}` : ''}` : 'about:blank';
  if (wall.dataset.src !== src) { wall.dataset.src = src; wall.src = src; }
}
// Wallpapers may react to the mouse: pass its position in (they can't read this page).
let pending = null;
addEventListener('pointermove', (e) => {
  if (wall.hidden) return;
  if (!pending) requestAnimationFrame(() => { wall.contentWindow?.postMessage({ type: 'aster-pointer', x: pending.x, y: pending.y }, '*'); pending = null; });
  pending = { x: e.clientX, y: e.clientY };
});
// Clicks on the wallpaper itself (not on the search box, tiles or links) go to it too.
addEventListener('pointerdown', (e) => {
  if (wall.hidden || e.button !== 0 || e.target.closest('a, button, input, form, .tile, .clock')) return;
  wall.contentWindow?.postMessage({ type: 'aster-click', x: e.clientX, y: e.clientY }, '*');
});

async function apply() {
  const s = await api.settings();
  $('hint').textContent = s.omniboxDefault === 'search'
    ? `Enter searches ${s.engine} · Alt/⌥ + Enter asks Claude`
    : `Enter asks Claude · Alt/⌥ + Enter searches ${s.engine}`;
  setAccent(s.accent);
  $('private').hidden = !s.private;
  document.body.classList.toggle('private', !!s.private);
  showWallpaper(previewId || s.wallpaper, s.wallpaperDim, previewId ? Date.now() : s.wallpaperRev);
  showClock(!!s.clock);
  $('tiles').hidden = !s.shortcuts;
}
api.onRefresh(apply);
apply();

function host(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } }
async function tiles() {
  const bms = (await api.bookmarks()).slice(0, 8);
  const items = bms.length >= 4 ? bms : [...bms, ...(await api.topSites())].slice(0, 8);
  const grid = $('tiles');
  const seen = new Set();
  for (const it of items) {
    if (seen.has(it.url)) continue;
    seen.add(it.url);
    const a = document.createElement('a');
    a.className = 'tile';
    a.href = it.url;
    const av = document.createElement('div');
    av.className = 'avatar';
    av.textContent = (host(it.url) || '?').charAt(0).toUpperCase();
    const label = document.createElement('span');
    label.textContent = it.title && it.title.length < 40 ? it.title : host(it.url);
    a.append(av, label);
    grid.append(a);
  }
}
tiles();
