'use strict';
// Downloads: every file downloaded in Aster, with live progress for the toolbar panel and the
// Downloads page, and the usual actions (open, show in folder, pause, resume, cancel, retry,
// remove from the list). Downloads from private tabs are listed only until private tabs close.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { shell } = require('electron');
const store = require('./store');
const prompts = require('./prompts');

const MAX = 300;
// Programs and scripts: opening them runs code, so Aster asks first (like other browsers warn).
const RISKY = /\.(exe|msi|msix|appx|bat|cmd|com|scr|pif|ps1|vbs|vbe|js|jse|wsf|wsh|hta|jar|lnk|reg|cpl|dll|app|pkg|dmg|sh|command|run|appimage|deb|rpm)$/i;

const saved = () => store.loadData('downloads', []); // newest first
const memory = []; // private downloads: never written to disk
const live = new Map(); // id -> DownloadItem still in progress
let onChange = () => {};
let timer = null;

function init(opts) {
  onChange = opts.onChange || onChange;
  // A download that was running when Aster quit can't continue.
  let fixed = false;
  for (const d of saved()) if (d.state === 'progressing' || d.state === 'paused') { d.state = 'interrupted'; d.speed = 0; fixed = true; }
  if (fixed) store.saveData('downloads');
}

function changed(persist) {
  if (persist) {
    const list = saved();
    if (list.length > MAX) list.length = MAX;
    store.saveData('downloads');
  }
  if (timer) return;
  timer = setTimeout(() => { timer = null; onChange(); }, 200);
}

/** The list for the toolbar panel and the Downloads page. */
function all() {
  return [...memory, ...saved()].sort((a, b) => b.started - a.started).slice(0, MAX).map((d) => ({
    ...d,
    exists: d.state === 'completed' ? fs.existsSync(d.path) : undefined,
    risky: RISKY.test(d.filename || ''),
  }));
}

/** Starts tracking a new download (from session 'will-download'). */
function track(item, { private: priv = false, path: hint = '' } = {}) {
  const rec = {
    id: `d-${crypto.randomBytes(6).toString('hex')}`,
    url: item.getURL(), filename: item.getFilename(), path: hint, mime: item.getMimeType(),
    total: item.getTotalBytes(), received: 0, state: 'progressing', started: Date.now(), ended: 0, speed: 0, private: !!priv,
  };
  (priv ? memory : saved()).unshift(rec);
  live.set(rec.id, item);
  let lastBytes = 0;
  let lastTime = Date.now();
  item.on('updated', (_e, state) => {
    const now = Date.now();
    const got = item.getReceivedBytes();
    if (now - lastTime >= 700) { rec.speed = Math.max(0, (got - lastBytes) / ((now - lastTime) / 1000)); lastBytes = got; lastTime = now; }
    rec.received = got;
    rec.total = item.getTotalBytes();
    rec.path = item.getSavePath() || rec.path;
    if (rec.path) rec.filename = path.basename(rec.path);
    rec.state = state === 'interrupted' ? 'interrupted' : item.isPaused() ? 'paused' : 'progressing';
    changed(false);
  });
  item.once('done', (_e, state) => {
    rec.state = state; // completed | cancelled | interrupted
    rec.received = item.getReceivedBytes();
    rec.total = item.getTotalBytes() || rec.received;
    rec.path = item.getSavePath() || rec.path;
    if (rec.path) rec.filename = path.basename(rec.path);
    rec.ended = Date.now();
    rec.speed = 0;
    live.delete(rec.id);
    changed(!rec.private);
  });
  changed(!priv);
  return rec;
}

function find(id) { return memory.find((d) => d.id === id) || saved().find((d) => d.id === id) || null; }
function drop(rec) {
  for (const list of [memory, saved()]) { const i = list.indexOf(rec); if (i >= 0) list.splice(i, 1); }
}

/** act: open | show | pause | resume | cancel | retry | remove. retry(url, private) starts the download again. */
async function action(id, act, { win, retry } = {}) {
  const rec = find(id);
  if (!rec) return { ok: false, error: 'That download is no longer in the list.' };
  const item = live.get(id);
  switch (act) {
    case 'pause': item?.pause(); break;
    case 'resume': if (item?.canResume()) item.resume(); break;
    case 'cancel': item?.cancel(); break;
    case 'open': {
      if (rec.state !== 'completed' || !fs.existsSync(rec.path)) return { ok: false, error: 'The file was moved or deleted.' };
      if (RISKY.test(rec.path)) {
        const yes = await prompts.confirm({
          icon: 'alert', title: `Open “${rec.filename}”?`, ok: 'Open', danger: true,
          detail: `This is a program or script, so opening it runs it on your computer. Only open it if you trust where it came from: ${prompts.siteName(rec.url)}`,
        });
        if (!yes) return { ok: false, canceled: true };
      }
      const err = await shell.openPath(rec.path);
      return err ? { ok: false, error: err } : { ok: true };
    }
    case 'show':
      if (fs.existsSync(rec.path)) shell.showItemInFolder(rec.path);
      else if (rec.path && fs.existsSync(path.dirname(rec.path))) shell.openPath(path.dirname(rec.path));
      else return { ok: false, error: 'The file was moved or deleted.' };
      break;
    case 'retry':
      drop(rec);
      retry?.(rec.url, rec.private);
      break;
    case 'remove': // from the list only: the file stays on disk
      if (item) item.cancel();
      drop(rec);
      break;
    default: return { ok: false, error: `Unknown action ${act}` };
  }
  changed(!rec.private);
  return { ok: true };
}

/** Removes finished downloads from the list (files stay on disk). */
function clearFinished() {
  for (const list of [memory, saved()]) {
    for (let i = list.length - 1; i >= 0; i--) if (!live.has(list[i].id)) list.splice(i, 1);
  }
  changed(true);
}

function dropPrivate() {
  for (let i = memory.length - 1; i >= 0; i--) if (!live.has(memory[i].id)) memory.splice(i, 1);
  changed(false);
}

const paths = () => new Set(all().filter((d) => d.path).map((d) => d.path));

module.exports = { init, track, all, action, clearFinished, dropPrivate, paths };
