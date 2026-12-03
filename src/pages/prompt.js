'use strict';
// Draws one popup at a time. Everything shown is plain text: names and messages may come from strangers.
const ICONS = {
  bell: '<path d="M10 3a4.6 4.6 0 0 0-4.6 4.6c0 4-1.6 5.2-1.6 5.2h12.4s-1.6-1.200-1.600-5.200A4.600 4.600 0 0 0 10 3z"/><path d="M8.400 15.800a1.800 1.800 0 0 0 3.200 0"/>',
  pin: '<path d="M10 17.500s5.500-4.700 5.500-9A5.500 5.500 0 0 0 4.500 8.500c0 4.300 5.500 9 5.500 9z"/><circle cx="10" cy="8.400" r="1.900"/>',
  camera: '<rect x="2.500" y="5.500" width="10.500" height="9" rx="2"/><path d="m13 9 4.500-2.500v7L13 11"/>',
  mic: '<rect x="7.500" y="2.500" width="5" height="9" rx="2.500"/><path d="M4.800 9.500a5.200 5.200 0 0 0 10.400 0M10 14.700v2.800"/>',
  clipboard: '<rect x="4.500" y="4" width="11" height="13.500" rx="2"/><path d="M7.500 4a2.500 2 0 0 1 5 0v1.500h-5zM7.500 9.500h5M7.500 12.500h3.500"/>',
  screen: '<rect x="2.500" y="4" width="15" height="10" rx="1.800"/><path d="M7.500 17h5M10 14v3"/>',
  speaker: '<path d="M3.500 8v4h2.800l3.700 3V5L6.300 8zM13 7.500a3.500 3.500 0 0 1 0 5M15 5.500a6.300 6.300 0 0 1 0 9"/>',
  clock: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4.200l2.700 1.600"/>',
  music: '<path d="M8 14.500V5l8-1.500V13"/><circle cx="6" cy="14.500" r="2"/><circle cx="14" cy="13" r="2"/>',
  play: '<rect x="2.500" y="4" width="15" height="12" rx="2"/><path d="m8.500 7.500 4 2.500-4 2.500z"/>',
  cookie: '<path d="M10 3a7 7 0 1 0 7 7 2.800 2.800 0 0 1-3.300-3.300A2.800 2.800 0 0 1 10 3z"/><path d="M7.500 8.500h.01M8.500 13h.01M12 11.500h.01"/>',
  file: '<path d="M5.500 2.800h6l3.500 3.500v10.900h-9.500zM11.500 2.800v3.500H15"/>',
  keyboard: '<rect x="2" y="5.500" width="16" height="9" rx="1.800"/><path d="M5 8.500h.01M8 8.500h.01M11 8.500h.01M14.500 8.500h.01M6.500 11.700h7"/>',
  open: '<path d="M8 4.500H4.500v11h11V12M11.500 3.500h5v5M16.200 3.800 9.500 10.500"/>',
  lock: '<rect x="4.500" y="9" width="11" height="8" rx="2"/><path d="M7 9V6.500a3 3 0 0 1 6 0V9"/>',
  key: '<circle cx="7" cy="12.500" r="3.500"/><path d="m9.600 10 6.400-6.400M13 6.500l2 2"/>',
  trash: '<path d="M4 5.500h12M8 5.500V3.500h4v2M5.500 5.500l.700 11h7.600l.700-11M8.500 8.500v5M11.500 8.500v5"/>',
  alert: '<path d="M10 3.200 17.300 16H2.700zM10 8.200v3.600M10 13.800h.01"/>',
  puzzle: '<path d="M8 4.500a1.700 1.700 0 0 1 3.400 0V5.500H15v3.600h-1a1.700 1.700 0 0 0 0 3.400h1V16H4.500v-3.500h1a1.700 1.700 0 0 0 0-3.400h-1V5.500H8z"/>',
  x: '<path d="m4 4 12 12M16 4 4 16"/>',
};
const card = document.getElementById('card');
const h = (tag, cls = '', text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const icon = (name) => { const t = document.createElement('template'); t.innerHTML = `<svg viewBox="0 0 20 20" aria-hidden="true">${ICONS[name] || ICONS.lock}</svg>`; return t.content.firstChild; };
let cur = null;
let since = 0;

function answer(value) {
  // A popup that appears right where you were about to click must not take that click.
  if (!cur || performance.now() - since < (cur.kind === 'site' ? 450 : 150)) return;
  const { id } = cur;
  cur = null;
  popup.answer(id, value);
}
function button(b) {
  const el = h('button', b.style || '', b.label);
  el.type = 'button';
  el.onclick = () => answer(b.id);
  return el;
}
function iconBox(name) { const b = h('div', 'icon'); b.append(icon(name)); return b; }

function drawSite(s) {
  const head = h('div', 'head');
  const main = h('div');
  main.style.minWidth = '0';
  const who = h('div', 'who');
  who.append(h('b', '', s.site), h('span', '', 'wants to'));
  who.title = s.site;
  const text = h('div', 'text', s.text);
  text.id = 'title';
  main.append(who, text);
  head.append(iconBox(s.icon), main);
  const x = h('button', 'x');
  x.append(icon('x'));
  x.title = 'Not now';
  x.setAttribute('aria-label', 'Not now');
  x.onclick = () => answer('dismiss');
  const btns = h('div', 'btns');
  btns.append(...s.buttons.map(button));
  card.append(head, x);
  if (!s.secure) card.append(h('div', 'warn', 'Your connection to this site isn\'t secure.'));
  card.append(btns);
  if (s.note) card.append(h('div', 'note', s.note));
}

function drawDialog(s) {
  if (s.icon) card.append(iconBox(s.icon));
  const title = h('h1', '', s.title);
  title.id = 'title';
  card.append(title);
  if (s.detail) card.append(h('p', '', s.detail));
  if (s.rows?.length) {
    const box = h('div', 'scroll');
    for (const r of s.rows) {
      const row = h('div', `row${r.high ? ' high' : ''}`);
      const body = h('div', 'body');
      body.append(h('div', 't', r.title));
      if (r.text) body.append(h('div', 'd', r.text));
      if (r.code) { const d = h('details'); d.append(h('summary', '', 'Show code'), h('pre', '', r.code)); body.append(d); }
      row.append(h('div', 'dot'), body);
      box.append(row);
    }
    card.append(box);
    card.classList.add('wide');
  }
  if (s.choices?.length) {
    const box = h('div', 'choices');
    for (const c of s.choices) {
      const b = h('button', 'choice');
      const t = h('span', '', c.label);
      if (c.detail) t.append(h('small', '', c.detail));
      b.append(icon(c.icon || 'key'), t);
      b.onclick = () => answer(c.id);
      box.append(b);
    }
    card.append(box);
  }
  const btns = h('div', 'btns');
  btns.append(...s.buttons.map(button));
  card.append(btns);
  // Enter never confirms something that can't be undone.
  const focus = s.tone === 'danger' ? btns.firstChild : s.choices?.length ? card.querySelector('.choice') : btns.lastChild;
  setTimeout(() => focus?.focus({ focusVisible: false }), 0);
}

popup.onShow((s) => {
  cur = s;
  since = performance.now();
  if (s.accent) for (const [k, v] of Object.entries(s.accent)) document.documentElement.style.setProperty(k, v);
  document.documentElement.style.setProperty('--pad', `${s.pad}px`);
  document.body.className = s.kind;
  card.hidden = true;
  card.className = s.tone || '';
  card.replaceChildren();
  if (s.kind === 'site') drawSite(s); else drawDialog(s);
  void card.offsetWidth; // restart the entrance animation
  card.hidden = false;
  popup.size(s.id, card.offsetHeight);
});
new ResizeObserver(() => { if (cur && !card.hidden) popup.size(cur.id, card.offsetHeight); }).observe(card);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') answer('dismiss'); });
document.body.addEventListener('mousedown', (e) => { if (e.target === document.body && cur?.kind === 'dialog' && cur.tone !== 'danger') answer('dismiss'); });
