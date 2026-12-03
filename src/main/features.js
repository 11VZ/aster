'use strict';
// Features Claude adds to Aster (or the user, through Claude). A feature can:
//  - change websites: CSS and/or JavaScript for the sites it lists. JavaScript runs on page load in
//    an isolated world (it sees the page's DOM but not the page's scripts, and never Aster itself);
//  - restyle Aster's own interface with CSS;
//  - add a toolbar button that sends a saved prompt to Claude.
// A feature with JavaScript is saved switched off: the user reviews it and turns it on in Settings.
// Private tabs never run features.
// Features from other people (the marketplace, or a file) always start switched off, whatever they do,
// and their toolbar buttons only write the message: you send it yourself.
const crypto = require('node:crypto');
const store = require('./store');

const WORLD = 1001; // isolated JavaScript world for feature scripts
const LIMITS = { name: 60, description: 300, css: 100 * 1024, js: 200 * 1024, uiCss: 50 * 1024, label: 24, prompt: 2000, sites: 50 };
const all = () => store.loadData('features', []);
const save = () => store.saveData('features');
const isShared = (f) => f.by === 'market' || f.by === 'file';
const inserted = new Map(); // webContents id -> CSS keys from insertCSS, so styles can be swapped

function siteMatch(url, sites) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  return (sites || []).some((raw) => {
    const p = String(raw).trim().toLowerCase();
    if (p === '*' || p === '<all_urls>' || p === 'all') return true;
    const [hp, ...rest] = p.replace(/^\*?:?\/\//, '').replace(/^https?:\/\//, '').split('/');
    const h = hp.replace(/^\*\./, '').replace(/^www\./, '').replace(/:\d+$/, '');
    if (!h) return false;
    const prefix = rest.length ? `/${rest.join('/').replace(/\*+$/, '')}` : '';
    return (host === h || host.endsWith(`.${h}`)) && (!prefix || u.pathname.startsWith(prefix));
  });
}

const str = (v, max, field) => {
  if (v == null || v === '') return '';
  if (typeof v !== 'string') throw new Error(`${field} must be text.`);
  if (v.length > max) throw new Error(`${field} is too long (limit ${max} characters).`);
  return v;
};

/** Checks and cleans what Claude sent. Returns a feature without id/enabled/by. */
function clean(spec, base = {}) {
  const f = { ...base };
  if ('name' in spec) f.name = str(spec.name, LIMITS.name, 'name').trim();
  if ('description' in spec) f.description = str(spec.description, LIMITS.description, 'description').trim();
  if ('sites' in spec) {
    const sites = Array.isArray(spec.sites) ? spec.sites : typeof spec.sites === 'string' ? spec.sites.split(/[\s,]+/) : [];
    f.sites = sites.map((s) => String(s).trim()).filter(Boolean).slice(0, LIMITS.sites);
  }
  if ('css' in spec) f.css = str(spec.css, LIMITS.css, 'css');
  if ('js' in spec) f.js = str(spec.js, LIMITS.js, 'js');
  if ('ui_css' in spec) f.uiCss = str(spec.ui_css, LIMITS.uiCss, 'ui_css');
  if ('button_label' in spec || 'button_prompt' in spec) {
    const label = str(spec.button_label ?? f.button?.label ?? '', LIMITS.label, 'button_label').trim();
    const prompt = str(spec.button_prompt ?? f.button?.prompt ?? '', LIMITS.prompt, 'button_prompt').trim();
    f.button = label && prompt ? { label, prompt } : null;
  }
  if (!f.name) throw new Error('A feature needs a name.');
  if (!f.css && !f.js && !f.uiCss && !f.button) throw new Error('A feature needs css or js (for websites), ui_css (for Aster itself), or a button.');
  if ((f.css || f.js) && !(f.sites || []).length) throw new Error('List the sites the css/js runs on, e.g. ["youtube.com"] or ["*"] for every site.');
  return f;
}

const summary = (f) => ({
  id: f.id, name: f.name, description: f.description || '', enabled: f.enabled, by: f.by, sites: f.sites || [],
  has: { pageCss: !!f.css, pageJs: !!f.js, uiCss: !!f.uiCss, button: !!f.button },
  button: f.button || null, updated: f.updated, shared: isShared(f), ...(f.market ? { market: f.market } : {}),
});
const list = () => all().map(summary);
const get = (id) => all().find((f) => f.id === id) || null;
const detail = (id) => { const f = get(id); return f ? { ...summary(f), css: f.css || '', js: f.js || '', uiCss: f.uiCss || '' } : null; };

function create(spec, by = 'claude') {
  const f = clean(spec);
  const feature = { id: `f-${crypto.randomBytes(5).toString('hex')}`, ...f, enabled: !f.js, by, created: Date.now(), updated: Date.now() };
  all().push(feature);
  save();
  return summary(feature);
}

function update(id, spec) {
  const list_ = all();
  const i = list_.findIndex((f) => f.id === id);
  if (i < 0) throw new Error(`No feature with id "${id}". Call list_features.`);
  const before = list_[i];
  const f = clean(spec, before);
  // New code, or code that runs on other sites than you agreed to, needs your OK again.
  const jsChanged = (f.js || '') !== (before.js || '') || (!!f.js && JSON.stringify(f.sites) !== JSON.stringify(before.sites));
  list_[i] = { ...before, ...f, enabled: jsChanged && f.js ? false : before.enabled, updated: Date.now() };
  save();
  return { ...summary(list_[i]), needsApproval: jsChanged && !!f.js };
}

/** Adds (or updates) a feature made by someone else, already checked by market-rules.js. It starts off. */
function install({ name, description, sites, css, js, uiCss, button }, { by, market = null }) {
  const f = { name, description, sites, css, js, uiCss, button };
  const list_ = all();
  const i = market ? list_.findIndex((x) => x.market?.id === market.id) : -1;
  const code = (x) => JSON.stringify([x.sites, x.css, x.js, x.uiCss, x.button]);
  const feature = i < 0
    ? { id: `f-${crypto.randomBytes(5).toString('hex')}`, ...f, enabled: false, by, created: Date.now() }
    : { ...list_[i], ...f, enabled: list_[i].enabled && code(list_[i]) === code(f) };
  Object.assign(feature, { updated: Date.now(), ...(market ? { market } : {}) });
  if (i < 0) list_.push(feature); else list_[i] = feature;
  save();
  return summary(feature);
}

/** What a feature does, in plain words with its code, for the question before it is turned on. */
function explain(f) {
  const sites = (f.sites || []).includes('*') ? 'every website' : (f.sites || []).join(', ');
  const rows = [];
  if (f.js) rows.push({ high: true, title: `Runs its own code on ${sites}`, text: 'It can see and change everything on those pages, including what you type there and accounts you are signed in to.', code: f.js });
  if (f.css) rows.push({ title: `Changes how ${sites} looks`, code: f.css });
  if (f.uiCss) rows.push({ title: 'Changes how Aster looks', text: isShared(f) ? 'It could also hide or disguise parts of Aster, such as the address bar. It pauses while Settings is open, so you can always turn it off there.' : '', code: f.uiCss });
  if (f.button) rows.push({ title: `Adds a “${f.button.label}” button for Claude`, text: `It ${isShared(f) ? 'writes this message, which you then send yourself' : 'sends this message'}:\n“${f.button.prompt}”` });
  return rows;
}

function remove(id) {
  const list_ = all();
  const i = list_.findIndex((f) => f.id === id);
  if (i < 0) return false;
  list_.splice(i, 1);
  save();
  return true;
}

function setEnabled(id, on) {
  const f = get(id);
  if (!f) return false;
  f.enabled = !!on;
  f.updated = Date.now();
  save();
  return true;
}

const enabled = () => all().filter((f) => f.enabled);
const uiCss = (shared) => enabled().filter((f) => f.uiCss && isShared(f) === !!shared).map((f) => `/* ${f.name.replace(/\*\//g, '')} */\n${f.uiCss}`).join('\n');
const buttons = () => enabled().filter((f) => f.button).map((f) => ({ id: f.id, label: f.button.label, prompt: f.button.prompt, shared: isShared(f) }));

/** Applies enabled features to a page that just loaded (styles and scripts). */
function applyToPage(wc) {
  const url = wc.getURL();
  const matching = enabled().filter((f) => (f.css || f.js) && siteMatch(url, f.sites));
  applyCss(wc, matching);
  for (const f of matching.filter((x) => x.js)) {
    const name = JSON.stringify(f.name);
    wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `(() => { try {\n${f.js}\n} catch (e) { console.error('[Aster feature ' + ${name} + ']', e); } })();` }]).catch(() => {});
  }
}

/** Swaps feature styles on an open page (scripts only change on the next load). */
function applyCss(wc, matching = enabled().filter((f) => f.css && siteMatch(wc.getURL(), f.sites))) {
  if (!inserted.has(wc.id)) { const id = wc.id; wc.once('destroyed', () => inserted.delete(id)); }
  for (const key of inserted.get(wc.id) || []) wc.removeInsertedCSS(key).catch(() => {});
  inserted.set(wc.id, []);
  for (const f of matching.filter((x) => x.css)) {
    wc.insertCSS(f.css).then((key) => inserted.get(wc.id)?.push(key)).catch(() => {});
  }
}

module.exports = { list, get, detail, install, explain, create, update, remove, setEnabled, uiCss, buttons, applyToPage, applyCss, siteMatch };
