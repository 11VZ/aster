'use strict';
// What a shared feature or wallpaper may contain. This exact file is used twice: by the marketplace
// server (aster-market/rules.js) and by Aster itself (aster/src/main/market-rules.js), because Aster
// must not have to trust the server. test.js fails if the two copies differ.

const LIMITS = { name: 60, description: 300, css: 100 * 1024, js: 200 * 1024, uiCss: 50 * 1024, label: 24, prompt: 2000, sites: 50 };
const MB = 1024 * 1024;
const MAX_HTML = 400 * 1024;
const FILES = { // wallpaper files: what they are, and the first bytes they must have
  '.html': { kind: 'html', max: MAX_HTML, ok: (b) => !b.includes(0) },
  '.png': { kind: 'image', max: 25 * MB, ok: (b) => b.subarray(0, 4).toString('latin1') === '\x89PNG' },
  '.jpg': { kind: 'image', max: 25 * MB, ok: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  '.gif': { kind: 'image', max: 50 * MB, ok: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8' },
  '.webp': { kind: 'image', max: 25 * MB, ok: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
  '.avif': { kind: 'image', max: 25 * MB, ok: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
  '.mp4': { kind: 'video', max: 50 * MB, ok: (b) => b.subarray(4, 8).toString('latin1') === 'ftyp' },
  '.webm': { kind: 'video', max: 50 * MB, ok: (b) => b.readUInt32BE(0) === 0x1a45dfa3 },
};

/** One line (or paragraph) of plain text: no control characters or text-direction tricks. */
function text(v, max, field, { lines = false, required = false } = {}) {
  if (v == null) v = '';
  if (typeof v !== 'string') throw new Error(`${field} must be text.`);
  v = v.normalize('NFC').replace(/\r\n?/g, '\n').replace(lines ? /(?!\n)\p{Cc}/gu : /[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\p{Bidi_Control}/gu, '').trim();
  if (required && !v) throw new Error(`${field} is empty.`);
  if (v.length > max) throw new Error(`${field} is too long (limit ${max} characters).`);
  return v;
}

function code(v, max, field) {
  if (v == null || v === '') return '';
  if (typeof v !== 'string') throw new Error(`${field} must be text.`);
  if (v.length > max) throw new Error(`${field} is too long (limit ${Math.round(max / 1024)} KB).`);
  return v;
}

/** "*" or a real site such as youtube.com/watch. Refuses patterns that quietly match far more than they say. */
function site(raw) {
  let s = String(raw).trim().toLowerCase();
  if (s === '*' || s === 'all' || s === '<all_urls>') return '*';
  s = s.replace(/^(\*|https?):\/\//, '').replace(/^\*\./, '').replace(/^www\./, '');
  const [host, ...rest] = s.split('/');
  const h = host.replace(/:\d+$/, '');
  const ok = s.length <= 200 && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) && !/^(co|com|net|org|gov|edu|ac|or|ne)\.[a-z]{2}$/.test(h);
  if (!ok) throw new Error(`"${String(raw).slice(0, 60)}" isn't a site this can be limited to. Use a name like youtube.com, or * for every site.`);
  const p = rest.join('/').replace(/\*+$/, '');
  if (/[^\x21-\x7e]/.test(p)) throw new Error(`The path in "${String(raw).slice(0, 60)}" has characters that aren't allowed.`);
  return p ? `${h}/${p}` : h;
}

/** CSS from a stranger may not load anything from the internet: that can leak what is on the page. */
function cssProblem(css) {
  if (!css) return '';
  // CSS allows escapes such as \75rl( for url(, so undo them before looking.
  const s = css.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\r\n\f])|([\s\S]))/gi, (_m, hex, nl, ch) => {
    if (hex) { const n = parseInt(hex, 16); return n && n <= 0x10ffff ? String.fromCodePoint(n) : '?'; }
    return nl ? '' : ch;
  }).toLowerCase();
  if (s.includes('@import')) return 'uses @import';
  if (/(^|[^a-z0-9_])(-webkit-)?(image-set|image|src)\s*\(/.test(s)) return 'uses image-set(), image() or src()';
  const re = /url\s*\(\s*["']?\s*/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (!/^(data:|#)/.test(s.slice(re.lastIndex, re.lastIndex + 5))) return 'loads something from the internet with url()';
  }
  return '';
}

/** Checks a shared feature and returns only the fields Aster knows. Throws with a readable reason. */
function feature(v) {
  if (!v || typeof v !== 'object') throw new Error('That isn\'t an Aster feature.');
  const f = {
    sites: [...new Set((Array.isArray(v.sites) ? v.sites : []).slice(0, LIMITS.sites).map(site))],
    css: code(v.css, LIMITS.css, 'The site CSS'),
    js: code(v.js, LIMITS.js, 'The JavaScript'),
    uiCss: code(v.uiCss, LIMITS.uiCss, 'The Aster CSS'),
    button: null,
  };
  if (v.button) {
    const label = text(v.button.label, LIMITS.label, 'The button name', { required: true });
    f.button = { label, prompt: text(v.button.prompt, LIMITS.prompt, 'The button message', { lines: true, required: true }) };
  }
  if (!f.css && !f.js && !f.uiCss && !f.button) throw new Error('This feature doesn\'t do anything.');
  if ((f.css || f.js) && !f.sites.length) throw new Error('This feature doesn\'t say which sites it changes.');
  if (!f.css && !f.js) f.sites = [];
  for (const [name, css] of [['site CSS', f.css], ['Aster CSS', f.uiCss]]) {
    const p = cssProblem(css);
    if (p) throw new Error(`The ${name} ${p}. Shared features can't do that, because it can leak what's on a page. Use data: images instead.`);
  }
  return f;
}

/** Name and description, used for both features and wallpapers. */
const about = (v) => ({
  name: text(v.name, LIMITS.name, 'The name', { required: true }),
  description: text(v.description, LIMITS.description, 'The description'),
});

/** Checks the start of a wallpaper file against its type. `head` is at least 16 bytes when the file is that long. */
function fileProblem(ext, size, head) {
  const t = FILES[ext];
  if (!t) return 'Wallpapers can be HTML, PNG, JPG, GIF, WebP, AVIF, MP4 or WebM files.';
  if (size > t.max) return `That file is too large to share (limit ${t.max < MB ? `${t.max / 1024} KB` : `${t.max / MB} MB`}).`;
  if (head && (head.length < 4 || !t.ok(head))) return `That file isn't really a ${ext.slice(1).toUpperCase()} file.`;
  return '';
}

module.exports = { LIMITS, FILES, text, site, cssProblem, feature, about, fileProblem };
