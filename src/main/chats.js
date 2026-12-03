'use strict';
// Claude chats. Several can run at once: each has its own conversation and works in its own tab.
// Each chat records a transcript the sidebar can show again, and finished chats are kept in chat
// history on disk, except private chats (a chat becomes private once it works in a private tab).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { app } = require('electron');
const store = require('./store');
const { Assistant } = require('./assistant');
const attachments = require('./attachments');

const MAX_SAVED = 200;
const MAX_TEXT = 100000;
const dir = () => path.join(app.getPath('userData'), 'chats');
const file = (id) => path.join(dir(), `${id}.json`);
const index = () => store.loadData('chats', []); // [{ id, title, created, updated }], newest first
const validId = (id) => /^c-[0-9a-f]{12}$/.test(String(id));

let hooks = null; // { browserFor(chat), emit(ev), changed(), activeTabId(), tabIsPrivate(id), workDir, privateWorkDir }
const live = new Map(); // id -> chat

function init(h) { hooks = h; }

function makeChat({ id, title = '', created = Date.now(), updated, priv = false, transcript = [], state = null }) {
  const chat = { id, title, created, updated: updated || created, private: priv, transcript, tabId: null };
  chat.assistant = new Assistant({ browser: hooks.browserFor(chat), emit: (ev) => onEvent(chat, ev), workDir: priv ? hooks.privateWorkDir : hooks.workDir });
  if (state) chat.assistant.restore(state);
  live.set(id, chat);
  return chat;
}

const info = (c) => ({ id: c.id, title: c.title || 'New chat', created: c.created, updated: c.updated, running: c.assistant.running, private: c.private });

function create() {
  const c = makeChat({ id: `c-${crypto.randomBytes(6).toString('hex')}` });
  return info(c);
}

function load(id) {
  if (live.has(id)) return live.get(id);
  if (!validId(id)) return null;
  try {
    const d = JSON.parse(fs.readFileSync(file(id), 'utf8'));
    return makeChat({ id, title: d.title, created: d.created, updated: d.updated, transcript: d.transcript || [], state: d.state });
  } catch { return null; }
}

// ---------------------------------------------------------------- transcript
const cap = (s) => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s);
function record(items, ev) {
  const last = items[items.length - 1];
  switch (ev.type) {
    case 'text-start': items.push({ type: 'text', text: '' }); break;
    case 'text': if (last?.type === 'text') last.text = cap(last.text + ev.text); else items.push({ type: 'text', text: ev.text }); break;
    case 'thinking-start': items.push({ type: 'thinking', text: '' }); break;
    case 'thinking': if (last?.type === 'thinking') last.text = cap(last.text + ev.text); break;
    case 'tool-start': items.push({ type: 'tool', id: ev.id, label: ev.label, state: 'run' }); break;
    case 'tool-end': {
      const t = items.find((x) => x.type === 'tool' && x.id === ev.id);
      if (t) { t.state = ev.ok ? 'ok' : 'err'; t.summary = ev.summary || ''; }
      break;
    }
    case 'search': items.push({ type: 'search', query: ev.query || '' }); break;
    case 'sources': case 'cite': {
      let s = items.find((x) => x.type === 'sources');
      if (!s) { s = { type: 'sources', items: [] }; items.push(s); }
      for (const it of ev.type === 'cite' ? [{ url: ev.url, title: ev.title }] : ev.items || []) {
        if (it.url && !s.items.some((y) => y.url === it.url)) s.items.push({ url: it.url, title: it.title || '' });
      }
      break;
    }
    case 'notice': items.push({ type: 'notice', text: ev.text }); break;
    case 'effort': items.push({ type: 'effort', effort: ev.effort, why: ev.why || '', auto: !!ev.auto }); break;
    case 'error': items.push({ type: 'error', text: ev.message, auth: !!ev.auth }); break;
    default:
  }
}

function onEvent(chat, ev) {
  const turn = chat.transcript[chat.transcript.length - 1];
  if (turn?.role === 'assistant') record(turn.items, ev);
  hooks.emit({ ...ev, chatId: chat.id });
  if (ev.type === 'done') {
    for (const it of turn?.items || []) if (it.type === 'tool' && it.state === 'run') it.state = 'err';
    chat.updated = Date.now();
    persist(chat);
    hooks.changed();
  }
}

// ---------------------------------------------------------------- running
async function send(id, payload = {}) {
  const chat = load(id);
  if (!chat) throw new Error('That chat no longer exists.');
  if (chat.assistant.running) return;
  const text = String(payload.text || '').trim() || (payload.attachments?.length ? 'Take a look at what I attached.' : '');
  if (!text) return;
  chat.tabId = hooks.activeTabId(); // the tab you're on when you ask is the one Claude works in
  if (!chat.private && hooks.tabIsPrivate(chat.tabId)) makePrivate(chat);
  if (!chat.title) chat.title = text.replace(/\s+/g, ' ').slice(0, 80);
  // Attached files and links (links may still be loading).
  const { blocks, files } = await attachments.take(Array.isArray(payload.attachments) ? payload.attachments : []);
  chat.transcript.push({ role: 'user', text, ctx: String(payload.ctx || '').slice(0, 200), files, at: Date.now() });
  chat.transcript.push({ role: 'assistant', items: [] });
  chat.updated = Date.now();
  const run = chat.assistant.send({ text, mode: payload.mode, includePage: payload.includePage, attachments: blocks });
  hooks.changed(); // after send() started, so the chat shows as running
  await run;
}

// Once a chat touches a private tab it is never written to disk, and Claude Code keeps its
// session in a separate folder that is wiped when the last private tab closes.
function makePrivate(chat) {
  chat.private = true;
  removeSaved(chat.id);
  if (chat.assistant.hasHistory) chat.assistant.restore({}); // its Claude Code session lives in the normal folder
  chat.assistant.workDir = hooks.privateWorkDir;
}

function stop(id) { live.get(id)?.assistant.stop(); }
function stopAll() { for (const c of live.values()) c.assistant.stop(); }
const runningCount = () => [...live.values()].filter((c) => c.assistant.running).length;
const busyTabs = () => new Set([...live.values()].filter((c) => c.assistant.running && c.tabId != null).map((c) => c.tabId));

// ---------------------------------------------------------------- history
function persist(chat) {
  if (chat.private || !chat.transcript.length) return;
  try {
    fs.mkdirSync(dir(), { recursive: true });
    const tmp = `${file(chat.id)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ id: chat.id, title: chat.title, created: chat.created, updated: chat.updated, transcript: chat.transcript, state: chat.assistant.toJSON() }));
    fs.renameSync(tmp, file(chat.id));
  } catch (e) { console.error('chat save failed', e); return; }
  const idx = index();
  const entry = { id: chat.id, title: chat.title, created: chat.created, updated: chat.updated };
  const i = idx.findIndex((x) => x.id === chat.id);
  if (i >= 0) idx.splice(i, 1);
  idx.unshift(entry);
  while (idx.length > MAX_SAVED) {
    const old = idx.pop();
    fs.rm(file(old.id), { force: true }, () => {});
    if (!live.get(old.id)?.assistant.running) live.delete(old.id);
  }
  store.saveData('chats');
}
function saveAll() { for (const c of live.values()) if (c.transcript.length) persist(c); }

function removeSaved(id) {
  const idx = index();
  const i = idx.findIndex((x) => x.id === id);
  if (i >= 0) { idx.splice(i, 1); store.saveData('chats'); }
  if (validId(id)) fs.rm(file(id), { force: true }, () => {});
}

function list() {
  const out = new Map();
  for (const e of index()) out.set(e.id, { ...e, running: false, private: false });
  for (const c of live.values()) if (c.transcript.length) out.set(c.id, info(c));
  return [...out.values()].sort((a, b) => (b.running - a.running) || (b.updated - a.updated));
}

function open(id) {
  const c = load(id);
  return c ? { ...info(c), transcript: c.transcript } : null;
}

function remove(id) {
  const c = live.get(id);
  if (c) { c.assistant.stop(); live.delete(id); }
  removeSaved(id);
  hooks.changed();
}

function clearHistory() {
  for (const e of [...index()]) if (!live.get(e.id)?.assistant.running) { live.delete(e.id); removeSaved(e.id); }
  hooks.changed();
}

/** The last private tab closed: forget private chats that aren't running. */
function dropPrivate() {
  for (const [id, c] of live) if (c.private && !c.assistant.running) live.delete(id);
  hooks.changed();
}

module.exports = { init, create, send, stop, stopAll, list, open, remove, clearHistory, saveAll, dropPrivate, runningCount, busyTabs };
