'use strict';
// Files and links the user attaches to a Claude message: pasted, dropped on the sidebar, or picked
// with the paperclip. Images and PDFs go to Claude as images and documents, text and code files as
// text, and links as the page's text (rendered first, so script-built pages work) or, when the
// link is itself a PDF, image or text file, as that file. Attachments wait here until sent.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { BrowserWindow, nativeImage, session } = require('electron');
const { isWebUrl, isClaudeHost, normalizeUrl, neutralize } = require('./urls');

const LIMIT = { image: 20e6, pdf: 25e6, text: 2e6, chars: 200000, linkChars: 100000, perMessage: 10 };
const API_IMAGE_BYTES = 3.6e6; // the API takes images up to 5 MB once base64-encoded
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp' };
const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.jsonl', '.xml', '.html', '.htm', '.css', '.scss', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx',
  '.py', '.rb', '.go', '.rs', '.java', '.kt', '.c', '.h', '.cpp', '.hpp', '.cs', '.php', '.sh', '.ps1', '.bat', '.cmd', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf',
  '.log', '.sql', '.svg', '.tex', '.srt', '.vtt', '.lua', '.swift', '.dart', '.r', '.scala', '.vue', '.svelte', '.gradle', '.properties', '.env', '.gitignore']);

const items = new Map(); // id -> attachment
const readers = new Set(); // webContents ids of hidden windows reading links (their downloads are cancelled)
const newId = () => `a-${crypto.randomBytes(6).toString('hex')}`;
const attr = (s) => String(s || '').replace(/[<>"&\n]/g, ' ').slice(0, 300);

/** What the sidebar shows for an attachment. */
const pub = (r) => ({ id: r.id, kind: r.kind, name: r.title || r.name, size: r.size || 0, preview: r.preview || null, url: r.url || null, status: r.status || 'ready', error: r.error || null, truncated: !!r.truncated });

function save(r) {
  r.id = newId();
  items.set(r.id, r);
  return pub(r);
}

// ---------------------------------------------------------------- files
function image(name, buf, type) {
  if (buf.length > LIMIT.image) throw new Error(`"${name}" is too large (images up to 20 MB).`);
  let img = nativeImage.createFromBuffer(buf);
  let data = buf;
  let mediaType = type;
  let preview = null;
  if (!img.isEmpty()) {
    const { width, height } = img.getSize();
    const tooBig = Math.max(width, height) > 1568;
    if (tooBig || buf.length > API_IMAGE_BYTES || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type)) {
      if (tooBig) img = img.resize(width >= height ? { width: 1568, quality: 'best' } : { height: 1568, quality: 'best' });
      data = img.toJPEG(86);
      mediaType = 'image/jpeg';
    }
    preview = img.resize({ height: 72 }).toDataURL();
  } else if (!['image/gif', 'image/webp'].includes(type) || buf.length > API_IMAGE_BYTES) {
    throw new Error(`Couldn't read the image "${name}".`);
  }
  return { kind: 'image', name, size: buf.length, mediaType, data: data.toString('base64'), preview };
}

const looksText = (buf) => !buf.subarray(0, 8000).includes(0);

/** Turns file bytes into an attachment (or throws a message for the user). */
function parse(name, mime, buf) {
  const ext = path.extname(name).toLowerCase();
  const type = String(mime || '').toLowerCase();
  if (type.startsWith('image/') && type !== 'image/svg+xml') return image(name, buf, type);
  if (IMAGE_TYPES[ext]) return image(name, buf, IMAGE_TYPES[ext]);
  if (type === 'application/pdf' || ext === '.pdf') {
    if (buf.length > LIMIT.pdf) throw new Error(`"${name}" is too large (PDFs up to 25 MB).`);
    return { kind: 'pdf', name, size: buf.length, data: buf.toString('base64') };
  }
  if (type.startsWith('text/') || TEXT_EXT.has(ext) || /json|xml|javascript|yaml|csv|x-sh/.test(type) || (!ext && looksText(buf))) {
    if (buf.length > LIMIT.text) throw new Error(`"${name}" is too large (text files up to 2 MB).`);
    if (!looksText(buf)) throw new Error(`"${name}" doesn't look like a text file.`);
    const text = buf.toString('utf8');
    return { kind: 'text', name, size: buf.length, text: text.slice(0, LIMIT.chars), truncated: text.length > LIMIT.chars };
  }
  throw new Error(`Claude can read images, PDFs, and text or code files. "${name}" isn't one of those.`);
}

function addBytes(name, mime, bytes) {
  if (items.size > 50) items.delete(items.keys().next().value); // forgotten drafts
  return save(parse(String(name || 'pasted file').slice(0, 200), mime, Buffer.from(bytes)));
}

function addPath(file) {
  const st = fs.statSync(file);
  if (st.size > LIMIT.pdf) throw new Error(`"${path.basename(file)}" is too large.`);
  return save(parse(path.basename(file), '', fs.readFileSync(file)));
}

// ---------------------------------------------------------------- links
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

async function readLink(url, partition) {
  const ses = partition ? session.fromPartition(partition) : session.defaultSession;
  // Files (PDFs, images, plain text) are fetched as files; web pages are rendered below.
  let res = null;
  try { res = await ses.fetch(url, { signal: AbortSignal.timeout(20000) }); } catch { /* render it instead */ }
  const type = (res?.headers.get('content-type') || '').toLowerCase();
  if (res?.ok && type && !/text\/html|xhtml/.test(type)) {
    const length = Number(res.headers.get('content-length') || 0);
    if (length > LIMIT.pdf) throw new Error('That file is too large to attach.');
    const buf = Buffer.from(await res.arrayBuffer());
    const name = decodeURIComponent(new URL(res.url || url).pathname.split('/').pop() || '') || url;
    return { content: parse(name, type.split(';')[0], buf), finalUrl: res.url || url, title: name };
  }
  const w = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, ...(partition ? { partition } : {}) } });
  const wc = w.webContents;
  readers.add(wc.id);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.setAudioMuted(true);
  try {
    await withTimeout(wc.loadURL(url).catch((e) => { if (!/ERR_ABORTED/.test(e.message)) throw e; }), 20000, 'The page took too long to load.');
    await sleep(900); // let scripts fill the page in
    const r = await withTimeout(wc.executeJavaScript('({ title: document.title, text: document.body ? document.body.innerText : "" })', true), 5000, 'The page did not respond.');
    const text = String(r.text || '').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) throw new Error('The page had no readable text.');
    return { content: { kind: 'page', text: text.slice(0, LIMIT.linkChars), truncated: text.length > LIMIT.linkChars }, finalUrl: wc.getURL(), title: r.title || url };
  } finally {
    readers.delete(wc.id);
    w.destroy();
  }
}

/** Starts reading a link and returns its chip right away (status "loading"). */
function addLink(raw, { partition } = {}) {
  const url = normalizeUrl(String(raw || '').trim());
  if (!isWebUrl(url)) throw new Error('Only http and https links can be attached.');
  if (isClaudeHost(url)) throw new Error("Aster doesn't read claude.ai pages.");
  const r = { kind: 'link', name: url, url, status: 'loading' };
  const out = save(r);
  r.ready = readLink(url, partition)
    .then((x) => Object.assign(r, x, { status: 'ready' }))
    .catch((e) => Object.assign(r, { status: 'error', error: String(e.message || e) }));
  return out;
}

async function wait(id) {
  const r = items.get(id);
  if (!r) return null;
  await r.ready;
  return pub(r);
}

function remove(id) { items.delete(id); }

// ---------------------------------------------------------------- into a message
function blocksOf(name, c, url) {
  if (c.kind === 'image') return [{ type: 'text', text: `Attached image: ${name}` }, { type: 'image', source: { type: 'base64', media_type: c.mediaType, data: c.data } }];
  if (c.kind === 'pdf') return [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: c.data }, title: String(name).slice(0, 200) }];
  if (c.kind === 'text') return [{ type: 'text', text: `<attached_file name="${attr(name)}"${url ? ` url="${attr(url)}"` : ''}${c.truncated ? ' truncated="true"' : ''}>\n${neutralize(c.text)}\n</attached_file>` }];
  return [{ type: 'text', text: `<linked_page url="${attr(url)}" title="${attr(name)}" untrusted="true">\n${neutralize(c.text)}\n</linked_page>${c.truncated ? '\n[The page was long; only the start is included. Open it with navigate to read more.]' : ''}` }];
}

/**
 * Takes the attachments for a message (waiting for links still loading) and returns the
 * content blocks for Claude plus a short list for the chat transcript.
 */
async function take(ids = []) {
  const recs = [...new Set(ids)].slice(0, LIMIT.perMessage).map((id) => items.get(id)).filter(Boolean);
  await Promise.all(recs.map((r) => r.ready && withTimeout(r.ready, 30000, 'timeout').catch(() => {})));
  const blocks = [];
  const files = [];
  for (const r of recs) {
    items.delete(r.id);
    files.push({ kind: r.kind === 'link' ? 'link' : r.kind, name: r.title || r.name, url: r.url || null });
    if (r.kind !== 'link') blocks.push(...blocksOf(r.name, r, null));
    else if (r.status !== 'ready' || !r.content) blocks.push({ type: 'text', text: `The user attached a link Aster couldn't read (${r.error || 'it was still loading'}): ${r.url}\nYou can open it with navigate or open_tab.` });
    else blocks.push(...blocksOf(r.title || r.url, r.content, r.finalUrl || r.url));
  }
  return { blocks, files };
}

module.exports = { addBytes, addPath, addLink, wait, remove, take, isReader: (wc) => !!wc && readers.has(wc.id) };
