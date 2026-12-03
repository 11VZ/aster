'use strict';
// The marketplace page. Names, descriptions and code come from strangers: everything is drawn as plain text.
const $ = (id) => document.getElementById(id);
const el = (tag, cls = '', text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const btn = (label, fn, cls = '') => { const b = el('button', `btn ${cls}`.trim(), label); b.type = 'button'; b.onclick = () => busy(b, fn); return b; };
const view = $('view');
let me = null;
let ready = true;
let turn = 0; // ignores answers for a view the user already left

class Problem extends Error {}
async function ask(action, arg) {
  const r = await window.aster.market(action, arg);
  if (!r.ok) throw new Problem(r.error);
  return r.data;
}
function say(text, bad = false) {
  $('msg').textContent = text || '';
  $('msg').className = bad ? 'bad' : '';
  $('msg').hidden = !text;
  if (text) $('msg').scrollIntoView({ block: 'nearest' });
}
async function busy(b, fn) {
  if (b.disabled) return;
  const label = b.textContent;
  b.disabled = true;
  try { say(''); await fn(b); } catch (e) { say(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), true); } finally { b.disabled = false; if (b.textContent.endsWith('…')) b.textContent = label; }
}
const plural = (n, one) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

const PUZZLE = '<svg viewBox="0 0 20 20"><path d="M8 4.500a1.700 1.700 0 0 1 3.400 0V5.500H15v3.600h-1a1.700 1.700 0 0 0 0 3.400h1V16H4.500v-3.500h1a1.700 1.700 0 0 0 0-3.400h-1V5.500H8z"/></svg>';
const WAVE = '<svg viewBox="0 0 20 20"><rect x="2.500" y="4" width="15" height="12" rx="2"/><path d="m3 13.500 4-4 3.500 3.500 2.500-2 4 3"/></svg>';
function picture(i) {
  const p = el('div', `pic ${i.kind}`);
  if (i.thumb) { const img = el('img'); img.src = i.thumb; img.alt = ''; img.loading = 'lazy'; img.onerror = () => { img.remove(); p.innerHTML = WAVE; }; p.append(img); } else p.innerHTML = i.kind === 'feature' ? PUZZLE : WAVE;
  return p;
}
function does(rows, title = 'What it does') {
  const box = el('div', 'does');
  box.append(el('h3', '', title));
  for (const r of rows || []) {
    const row = el('div', `row${r.high ? ' high' : ''}`);
    row.append(el('div', 't', r.title));
    if (r.text) row.append(el('div', 'x', r.text));
    if (r.code) { const d = el('details'); d.append(el('summary', '', 'Show code'), el('pre', '', r.code)); row.append(d); }
    box.append(row);
  }
  return box;
}
function empty(title, text, ...more) {
  const e = el('div', 'empty');
  e.append(el('h2', '', title), el('div', '', text));
  if (more.length) { const a = el('div', 'acts'); a.style.justifyContent = 'center'; a.append(...more); e.append(a); }
  return e;
}

// ---------------------------------------------------------------- browsing
function card(i) {
  const c = el('button', 'card');
  const inner = el('div', 'in');
  const m = el('div', 'm');
  m.append(el('span', '', `${i.by} · ${plural(i.installs, 'install')}`));
  if (i.installed) m.append(el('b', '', i.installed.old ? 'Update' : 'Added'));
  inner.append(el('div', 'n', i.name), el('div', 'd', i.description), m);
  c.append(picture(i), inner);
  c.onclick = () => { location.hash = `item=${i.id}`; };
  return c;
}
async function showList(kind, t) {
  const q = $('q').value.trim();
  const grid = el('div', 'cards');
  const more = btn('Show more', () => load(), 'more');
  let page = 0;
  async function load() {
    const r = await ask('list', { kind, q, sort: $('sort').value, page: page++ });
    if (t !== turn) return;
    grid.append(...r.items.map(card));
    more.hidden = !r.more;
    if (page === 1) {
      if (r.items.length) view.replaceChildren(grid, more);
      else if (q) view.replaceChildren(empty('Nothing found', 'Try other words.'));
      else view.replaceChildren(empty('Nothing here yet', kind === 'wallpaper' ? 'Be the first to share a wallpaper: Settings → New tab → Share.' : 'Be the first to share something: Settings → Features → Share.'));
    }
  }
  await load();
}

async function showItem(id, t) {
  const i = await ask('get', id);
  if (t !== turn) return;
  document.title = i.name;
  const left = el('div');
  const right = el('div');
  const acts = el('div', 'acts');
  right.append(el('h2', '', i.name), el('div', 'meta', `${i.kind === 'feature' ? 'Feature' : 'Wallpaper'} by ${i.by} · ${plural(i.installs, 'install')}`));
  if (i.description) right.append(el('p', '', i.description));

  const redraw = () => { if (t === turn) route(); };
  if (i.problem) say(i.problem, true);
  else if (!i.installed || i.installed.old) {
    acts.append(btn(i.installed ? 'Update' : i.kind === 'feature' ? 'Add to Aster' : 'Add and use', async (b) => {
      b.textContent = 'Adding…';
      const r = await ask('install', i.id);
      if (i.kind === 'wallpaper') { redraw(); say(`“${i.name}” is now your wallpaper.`); return; }
      const on = r.enabled || await ask('turnOn', r.id);
      redraw();
      say(on ? `“${i.name}” is on.` : `“${i.name}” is added, but still off. Turn it on here or in Settings → Features.`);
    }, 'primary big'));
  }
  if (i.installed && !i.installed.old) {
    if (i.kind === 'feature' && !i.installed.enabled) acts.append(btn('Turn on', async () => { if (await ask('turnOn', i.installed.id)) { redraw(); say(`“${i.name}” is on.`); } }, 'primary big'));
    else acts.append(Object.assign(btn(i.kind === 'feature' ? 'On' : 'Added', () => {}, 'big'), { disabled: true }));
  }
  right.append(acts);
  const links = el('div', 'linkrow');
  const plain = (label, fn) => { const b = el('button', '', label); b.onclick = () => busy(b, fn); return b; };
  links.append(plain('Copy link', async () => { await ask('copy', i.link); say('Link copied. It opens in Aster.'); }), plain('Report', async () => reportForm(i, right)));
  right.append(links);

  const pic = picture(i);
  left.append(pic);
  if (i.kind === 'feature') left.replaceChildren(does(i.does));
  else if (!i.problem) {
    ask('preview', i.id).then((src) => {
      if (t !== turn) return;
      const f = el('iframe');
      f.setAttribute('sandbox', 'allow-scripts');
      f.tabIndex = -1;
      f.src = src;
      f.onload = () => { f.style.opacity = '1'; };
      pic.append(f);
    }).catch((e) => { if (t === turn) say(e.message, true); });
  }
  const one = el('div', 'one');
  one.append(left, right);
  view.replaceChildren(one);
}
function reportForm(i, into) {
  if (into.querySelector('form')) return;
  const f = el('form', 'form');
  f.style.marginTop = '16px';
  const text = el('textarea');
  text.placeholder = 'What is wrong with it?';
  text.maxLength = 300;
  const send = el('button', 'btn', 'Send report');
  f.append(text, send);
  f.onsubmit = (e) => { e.preventDefault(); busy(send, async () => { await ask('report', { id: i.id, reason: text.value }); f.remove(); say('Thanks, the report was sent.'); }); };
  into.append(f);
  text.focus();
}

// ---------------------------------------------------------------- sharing your own
function field(label, input) { const l = el('label', 'f', label); l.append(input); return l; }
function linkBox(link) {
  const d = el('div', 'share-link');
  const i = el('input');
  i.readOnly = true;
  i.value = link;
  i.onfocus = () => i.select();
  d.append(i, btn('Copy', async (b) => { await ask('copy', link); b.textContent = 'Copied'; }, 'primary'));
  return d;
}
async function showShare(kind, id, t) {
  const it = await ask('local', { kind, id });
  if (t !== turn) return;
  const left = el('div');
  const right = el('div', 'form');
  if (it.src) {
    const pic = el('div', 'pic');
    const f = el('iframe');
    f.setAttribute('sandbox', 'allow-scripts');
    f.tabIndex = -1;
    f.src = it.src;
    pic.append(f);
    left.append(pic);
  } else if (it.does) left.append(does(it.does, 'What people will see'));
  const save = btn('Save as a file instead', async () => { const f = await ask('saveFile', { kind, id }); if (f) say(`Saved as ${f}. Send it to anyone: they add it with “Add from file…”.`); }, 'big');
  right.append(el('h2', '', `Share “${it.name}”`));
  const one = el('div', 'one');
  one.append(left, right);
  if (it.foreign && ready) {
    right.append(el('div', '', `${it.foreign} made this. Anyone who opens this link in Aster can add it too:`), linkBox(it.link));
    view.replaceChildren(one);
    return;
  }
  const blocked = it.problem || (!ready && 'The marketplace isn\'t set up in this version of Aster yet.');
  if (blocked) {
    right.append(el('div', '', blocked));
    if (!it.problem || kind === 'wallpaper') right.append(save);
    view.replaceChildren(one);
    return;
  }
  const name = el('input');
  name.value = it.name;
  name.maxLength = 60;
  const desc = el('textarea');
  desc.value = it.description;
  desc.maxLength = 300;
  desc.placeholder = 'Say in a sentence what it does';
  const who = el('input');
  who.value = me?.name || '';
  who.maxLength = 40;
  who.placeholder = 'The name people will see';
  const pick = (value, title, text, on) => {
    const l = el('label', 'pick');
    const r = el('input');
    Object.assign(r, { type: 'radio', name: 'vis', value, checked: on });
    const d = el('div');
    d.append(el('b', '', title), el('span', '', text));
    l.append(r, d);
    return l;
  };
  right.append(field('Name', name), field('Description', desc), field('Your publisher name', who),
    pick('public', 'In the marketplace', it.review && !me?.owner ? 'Anyone can find it. Features that run code are checked first, so it may take a while to show up.' : 'Anyone can find it.', true),
    pick('link', 'Only with the link', 'It isn\'t listed. You choose who gets the link.', false));
  const acts = el('div', 'acts');
  acts.style.margin = '0';
  acts.append(btn(it.itemId ? 'Update' : 'Share', async (b) => {
    b.textContent = kind === 'wallpaper' ? 'Uploading…' : 'Sharing…';
    if (!who.value.trim()) throw new Problem('Choose a publisher name first.');
    if (who.value.trim() !== me?.name) me = await ask('setName', who.value);
    const done = await ask('publish', { kind, id, name: name.value, description: desc.value, visibility: right.querySelector('[name=vis]:checked').value });
    if (t !== turn) return;
    right.replaceChildren(el('h2', '', 'It\'s shared'), el('div', '', done.waiting ? 'It shows up in the marketplace once it has been checked. The link works right away.' : done.visibility === 'link' ? 'Anyone with this link can add it in Aster.' : 'It\'s in the marketplace now. You can also send people this link.'), linkBox(done.link));
  }, 'primary big'), save);
  right.append(acts);
  view.replaceChildren(one);
}

// ---------------------------------------------------------------- my items, review
function listRow(i, note, ...buttons) {
  const r = el('div', 'item');
  const main = el('div', 'main');
  const name = el('div', 't', i.name);
  name.onclick = () => { location.hash = `item=${i.id}`; };
  main.append(name, el('div', 'u', note));
  for (const why of i.reasons || []) main.append(el('div', 'u', `Report: ${why}`));
  const acts = el('div', 'acts');
  acts.append(...buttons);
  r.append(picture(i), main, acts);
  return r;
}
async function showMine(t) {
  const add = btn('Add a feature from a file…', async () => { const f = await ask('openFile'); if (f) say(`Added “${f.name}”. It's off until you turn it on in Settings → Features.`); });
  if (!me) { view.replaceChildren(empty('You haven\'t shared anything yet', 'Open Settings → Features, or your wallpapers, and click Share on one you like.', add)); return; }
  const { items } = await ask('mine');
  if (t !== turn) return;
  if (!items.length) { view.replaceChildren(empty('You haven\'t shared anything yet', 'Open Settings → Features, or your wallpapers, and click Share on one you like.', add)); return; }
  const box = el('div', 'rows');
  for (const i of items) {
    const where = i.visibility === 'link' ? 'Only with the link' : i.waiting ? 'Waiting to be checked' : 'In the marketplace';
    box.append(listRow(i, `${where} · ${plural(i.installs, 'install')}`,
      btn('Copy link', async (b) => { await ask('copy', i.link); b.textContent = 'Copied'; }),
      btn(i.visibility === 'link' ? 'List in marketplace' : 'Only with the link', async () => { await ask('edit', { id: i.id, visibility: i.visibility === 'link' ? 'public' : 'link' }); route(); }),
      btn('Delete', async () => {
        if (!await window.aster.ask({ icon: 'trash', title: `Remove “${i.name}” from the marketplace?`, detail: 'Its link stops working. People who already added it keep it, and so do you.', ok: 'Remove', danger: true })) return;
        await ask('remove', i.id);
        route();
      }, 'bad')));
  }
  box.append(el('div', 'meta', `You share as ${me.name}. Your publisher ID is ${me.id}.`));
  view.replaceChildren(box);
}
async function showReview(t) {
  const { items } = await ask('review');
  if (t !== turn) return;
  if (!items.length) { view.replaceChildren(empty('Nothing to review', 'New features that run code, and anything people report, show up here.')); return; }
  const box = el('div', 'rows');
  for (const i of items) {
    const decide = (action) => async () => { await ask('decide', { id: i.id, action, version: i.version }); route(); };
    box.append(listRow(i, `${i.by} · version ${i.version}${i.reports ? ` · ${plural(i.reports, 'report')}` : ''}${i.waiting ? ' · not listed yet' : ''}`,
      btn('Look at it', () => { location.hash = `item=${i.id}`; }),
      btn('Approve', decide('approve'), 'primary'),
      btn('Remove', async () => { if (await window.aster.ask({ icon: 'trash', title: `Remove “${i.name}”?`, detail: 'It disappears from the marketplace for everyone.', ok: 'Remove', danger: true })) await decide('remove')(); }, 'bad'),
      btn('Block publisher', async () => { if (await window.aster.ask({ icon: 'alert', title: `Block ${i.by}?`, detail: 'Everything they shared is removed, and they can\'t share again with this name.', ok: 'Block', danger: true })) await decide('block')(); }, 'bad')));
  }
  view.replaceChildren(box);
}

// ---------------------------------------------------------------- which view (in the part of the address after #)
async function route() {
  const t = ++turn;
  const [key, value = ''] = decodeURIComponent(location.hash.slice(1)).split('=');
  const where = key === 'kind' ? value : ['mine', 'review'].includes(key) ? key : key ? null : '';
  document.title = 'Marketplace';
  $('tools').hidden = !['', 'feature', 'wallpaper'].includes(where);
  for (const b of $('nav').children) b.classList.toggle('on', b.dataset.view === where);
  say('');
  try {
    if (key === 'share') { const [kind, id] = value.split(':'); await showShare(kind, id, t); return; }
    if (!ready) { view.replaceChildren(empty('The marketplace isn\'t set up yet', 'This version of Aster doesn\'t have a marketplace server. You can still add features and wallpapers people send you as files, in Settings.')); return; }
    if (key === 'item') await showItem(value, t);
    else if (where === 'mine') await showMine(t);
    else if (where === 'review') await showReview(t);
    else await showList(where || '', t);
  } catch (e) {
    if (t !== turn) return;
    view.replaceChildren(empty('That didn\'t work', e.message, btn('Try again', () => start())));
  }
}
$('nav').onclick = (e) => { const b = e.target.closest('button'); if (b) location.hash = ['feature', 'wallpaper'].includes(b.dataset.view) ? `kind=${b.dataset.view}` : b.dataset.view; };
$('home').onclick = (e) => { e.preventDefault(); $('q').value = ''; if (location.hash.length > 1) location.hash = ''; else route(); };
let typing;
$('q').oninput = () => { clearTimeout(typing); typing = setTimeout(route, 250); };
$('sort').onchange = route;
addEventListener('hashchange', route);

async function start() {
  const s = await window.aster.settings();
  const soft = (hex, a) => `rgba(${[1, 3, 5].map((n) => parseInt(hex.slice(n, n + 2), 16)).join()},${a})`;
  const css = el('style');
  css.textContent = `:root{--accent:${s.accent.light};--accent-soft:${soft(s.accent.light, 0.12)}}@media (prefers-color-scheme: dark){:root{--accent:${s.accent.dark};--accent-soft:${soft(s.accent.dark, 0.16)}}}`;
  document.head.append(css);
  try { const r = await ask('status'); ready = r.ready; me = r.me; } catch { me = null; /* the view says what is wrong */ }
  $('nav').querySelector('[data-view=review]').hidden = !me?.owner;
  await route();
}
start();
