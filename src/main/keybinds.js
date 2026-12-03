'use strict';
// Keyboard shortcuts the user (or Claude, when asked) can change. Stored in settings.keybinds as
// overrides: { commandId: "CmdOrCtrl+Shift+X" } or "" for no shortcut. No Electron imports here.
const isMac = process.platform === 'darwin';

const COMMANDS = [
  { id: 'newTab', label: 'New tab', group: 'Tabs', key: 'CmdOrCtrl+T' },
  { id: 'newPrivateTab', label: 'New private tab', group: 'Tabs', key: 'CmdOrCtrl+Shift+N' },
  { id: 'reopenTab', label: 'Reopen closed tab', group: 'Tabs', key: 'CmdOrCtrl+Shift+T' },
  { id: 'closeTab', label: 'Close tab', group: 'Tabs', key: 'CmdOrCtrl+W' },
  { id: 'nextTab', label: 'Next tab', group: 'Tabs', key: 'Ctrl+Tab' },
  { id: 'prevTab', label: 'Previous tab', group: 'Tabs', key: 'Ctrl+Shift+Tab' },
  { id: 'focusAddressBar', label: 'Go to the address bar', group: 'Browsing', key: 'CmdOrCtrl+L' },
  { id: 'back', label: 'Back', group: 'Browsing', key: 'CmdOrCtrl+[' },
  { id: 'forward', label: 'Forward', group: 'Browsing', key: 'CmdOrCtrl+]' },
  { id: 'reload', label: 'Reload', group: 'Browsing', key: 'CmdOrCtrl+R' },
  { id: 'hardReload', label: 'Hard reload', group: 'Browsing', key: 'CmdOrCtrl+Shift+R' },
  { id: 'goHome', label: 'Home (new tab page)', group: 'Browsing', key: 'Alt+Home' },
  { id: 'find', label: 'Find in page', group: 'Browsing', key: 'CmdOrCtrl+F' },
  { id: 'pictureInPicture', label: 'Pop out video (picture in picture)', group: 'Browsing', key: 'Alt+P' },
  { id: 'zoomIn', label: 'Zoom in', group: 'Browsing', key: 'CmdOrCtrl+=' },
  { id: 'zoomOut', label: 'Zoom out', group: 'Browsing', key: 'CmdOrCtrl+-' },
  { id: 'zoomReset', label: 'Actual size', group: 'Browsing', key: 'CmdOrCtrl+0' },
  { id: 'fullscreen', label: 'Full screen', group: 'Browsing', key: isMac ? 'Ctrl+Cmd+F' : 'F11' },
  { id: 'toggleClaude', label: 'Open or close Claude', group: 'Claude', key: 'CmdOrCtrl+J' },
  { id: 'copyForClaudeAi', label: 'Copy page for claude.ai', group: 'Claude', key: 'CmdOrCtrl+Shift+C' },
  { id: 'sendToClaudeCode', label: 'Send page to Claude Code', group: 'Claude', key: 'CmdOrCtrl+Shift+K' },
  { id: 'bookmarkPage', label: 'Bookmark this page', group: 'Bookmarks & history', key: 'CmdOrCtrl+D' },
  { id: 'toggleBookmarkBar', label: 'Show or hide the bookmarks bar', group: 'Bookmarks & history', key: 'CmdOrCtrl+Shift+B' },
  { id: 'showBookmarks', label: 'All bookmarks', group: 'Bookmarks & history', key: 'CmdOrCtrl+Shift+O' },
  { id: 'showHistory', label: 'History', group: 'Bookmarks & history', key: 'CmdOrCtrl+Y' },
  { id: 'downloads', label: 'Downloads', group: 'Bookmarks & history', key: 'CmdOrCtrl+Shift+Y' },
  { id: 'settings', label: 'Settings', group: 'Other', key: 'CmdOrCtrl+,' },
  { id: 'devTools', label: 'Developer tools', group: 'Other', key: isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I' },
];
const BY_ID = new Map(COMMANDS.map((c) => [c.id, c]));

// Fixed shortcuts that stay as they are: switching to tab 1–9, the extra back/forward and
// tab keys, and text editing.
const FIXED = new Map([
  ...Array.from({ length: 9 }, (_, i) => [`CmdOrCtrl+${i + 1}`, `Go to tab ${i + 1}`]),
  ['Alt+Left', 'Back'], ['Alt+Right', 'Forward'], ['Ctrl+PageDown', 'Next tab'], ['Ctrl+PageUp', 'Previous tab'],
  ...['Z', 'X', 'C', 'V', 'A'].map((k) => [`CmdOrCtrl+${k}`, 'Text editing']), ['CmdOrCtrl+Shift+Z', 'Text editing'],
]);

const MODS = ['CmdOrCtrl', 'Cmd', 'Ctrl', 'Alt', 'Shift', 'Super'];
const NAMED = ['Plus', 'Space', 'Tab', 'Backspace', 'Delete', 'Insert', 'Enter', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown', 'Escape',
  'numadd', 'numsub', 'nummult', 'numdiv', 'numdec', ...Array.from({ length: 10 }, (_, i) => `num${i}`), ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`)];
const ALIASES = { return: 'Enter', esc: 'Escape', arrowup: 'Up', arrowdown: 'Down', arrowleft: 'Left', arrowright: 'Right', del: 'Delete' };
function keyName(k) {
  if (/^[a-z0-9]$/i.test(k)) return k.toUpperCase();
  if (/^[=\-[\];',./\\`]$/.test(k)) return k;
  return NAMED.find((n) => n.toLowerCase() === k.toLowerCase()) || ALIASES[k.toLowerCase()] || null;
}

/** "Shift+cmdorctrl+t" -> "CmdOrCtrl+Shift+T"; throws if it isn't a usable shortcut. */
function normalize(accel) {
  const parts = String(accel || '').split('+').map((p) => p.trim()).filter(Boolean);
  if (String(accel).endsWith('++')) parts.push('Plus');
  if (!parts.length) throw new Error('Empty shortcut.');
  const key = parts.pop();
  const name = keyName(key);
  if (!name) throw new Error(`"${key}" isn't a key Aster can use in a shortcut.`);
  const mods = [];
  for (const p of parts) {
    const m = MODS.find((x) => x.toLowerCase() === p.toLowerCase())
      || ({ command: 'Cmd', commandorcontrol: 'CmdOrCtrl', control: 'Ctrl', option: 'Alt', meta: 'Super' })[p.toLowerCase()];
    if (!m) throw new Error(`"${p}" isn't a modifier key (use CmdOrCtrl, Ctrl, Alt, Shift).`);
    if (!mods.includes(m)) mods.push(m);
  }
  mods.sort((a, b) => MODS.indexOf(a) - MODS.indexOf(b));
  if (!mods.length && !/^F\d+$/.test(name)) throw new Error('Add Ctrl, Alt or another modifier key, so typing still works (F1–F24 can be used alone).');
  if (mods.length === 1 && mods[0] === 'Shift' && !/^F\d+$/.test(name)) throw new Error('Shift alone would get in the way of typing: add Ctrl or Alt.');
  const out = [...mods, name].join('+');
  if (FIXED.has(out)) throw new Error(`${out} is reserved for ${FIXED.get(out)}.`);
  return out;
}

const effective = (overrides = {}) => Object.fromEntries(COMMANDS.map((c) => [c.id, c.id in overrides ? overrides[c.id] : c.key]));
const accel = (id, overrides = {}) => effective(overrides)[id] || undefined;

/**
 * Applies { id: accel | "" | null } (null = back to default) on top of the current overrides.
 * A shortcut taken from another command is removed from it. Returns { overrides, moved }.
 */
function assign(current = {}, changes = {}) {
  const overrides = { ...current };
  const moved = [];
  for (const [id, value] of Object.entries(changes)) {
    const c = BY_ID.get(id);
    if (!c) throw new Error(`Unknown shortcut command "${id}".`);
    let v = value === null ? null : value === '' ? '' : normalize(value);
    if (v === c.key) v = null; // back to the default: no override needed
    if (v === null) delete overrides[id]; else overrides[id] = v;
    const mine = v === null ? c.key : v;
    if (!mine) continue;
    for (const [other, a] of Object.entries(effective(overrides))) {
      if (other !== id && a === mine) { overrides[other] = ''; moved.push({ id: other, label: BY_ID.get(other).label, accel: mine }); }
    }
  }
  return { overrides, moved };
}

module.exports = { COMMANDS, FIXED, normalize, effective, accel, assign };
