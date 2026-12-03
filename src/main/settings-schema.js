'use strict';
// What each setting may hold, where it lives in Settings, and which ones Claude may change.
// No Electron imports: Claude's tool definitions load this in plain Node too.
const { ENGINES } = require('./urls');
const { COMMANDS, FIXED, effective } = require('./keybinds');

const ACCENTS = {
  clay: { name: 'Clay', light: '#c9653f', dark: '#e0835d' },
  ocean: { name: 'Ocean', light: '#2f6fb3', dark: '#6aa5e6' },
  forest: { name: 'Forest', light: '#3f7d4e', dark: '#74b884' },
  violet: { name: 'Violet', light: '#7357c7', dark: '#a38bf0' },
  rose: { name: 'Rose', light: '#c2416b', dark: '#ec7ca0' },
  amber: { name: 'Amber', light: '#b26f12', dark: '#e3a64a' },
  graphite: { name: 'Graphite', light: '#4f4d49', dark: '#b8b5ad' },
};

const SECTIONS = {
  account: 'Claude account',
  assistant: 'Assistant',
  appearance: 'Appearance',
  newtab: 'New tab & wallpaper',
  browsing: 'Browsing',
  shortcuts: 'Keyboard shortcuts',
  features: 'Features',
  privacy: 'Privacy & data',
  downloads: 'Downloads',
  claudecode: 'Claude Code',
  advanced: 'Advanced',
};

// claude: true means Claude's update_settings tool may change it when the user asks.
// Sign-in, model, web search, Ask/Agent mode, file locations and data clearing stay with the user.
const SCHEMA = {
  theme: { section: 'appearance', type: 'enum', values: ['system', 'light', 'dark'], claude: true, help: 'Color theme.' },
  accent: { section: 'appearance', type: 'enum', values: Object.keys(ACCENTS), claude: true, help: 'Accent color for buttons, links and highlights.' },
  showHomeButton: { section: 'appearance', type: 'bool', claude: true, help: 'Show a home button (opens the new tab page) in the toolbar.' },
  bookmarkBar: { section: 'appearance', type: 'enum', values: ['always', 'newtab', 'never'], claude: true, help: 'When the bookmarks bar under the toolbar is shown.' },
  wallpaper: { section: 'newtab', type: 'wallpaper', claude: true, help: 'Wallpaper id for the new tab page (see list_wallpapers), or "none".' },
  wallpaperDim: { section: 'newtab', type: 'int', min: 0, max: 80, claude: true, help: 'How much the wallpaper is darkened behind the new tab page text, in percent.' },
  newtabShortcuts: { section: 'newtab', type: 'bool', claude: true, help: 'Show shortcut tiles (bookmarks and most visited sites) on the new tab page.' },
  newtabClock: { section: 'newtab', type: 'bool', claude: true, help: 'Show a clock and date on the new tab page.' },
  saveTabs: { section: 'browsing', type: 'bool', claude: true, help: 'Save the open tabs when Aster closes and reopen them next time.' },
  keybinds: { section: 'shortcuts', type: 'keybinds', claude: true, help: 'Keyboard shortcuts. Pass only the ones to change: {"commandId": "CmdOrCtrl+Shift+X"}, "" for no shortcut, or null for the default. Use CmdOrCtrl, Ctrl, Alt, Shift and key names like A, 5, F5, Left, PageUp, Space, Plus. A shortcut taken from another command is removed from it.' },
  autoPip: { section: 'browsing', type: 'bool', claude: true, help: 'When you switch away from a tab playing a video, pop the video out into a floating, draggable window that stays on top, and put it back when you return.' },
  omniboxDefault: { section: 'browsing', type: 'enum', values: ['claude', 'search'], claude: true, help: 'What Enter does with text in the address bar: ask Claude, or search the web.' },
  searchEngine: { section: 'browsing', type: 'enum', values: Object.keys(ENGINES), claude: true, help: 'Search engine for web searches from the address bar.' },
  doNotTrack: { section: 'privacy', type: 'bool', claude: true, help: 'Ask sites not to track or sell your data (Do Not Track and Global Privacy Control headers).' },
  clearHistoryOnExit: { section: 'privacy', type: 'bool', claude: false, help: 'Delete browsing history when Aster quits.' },
  askWhereToSave: { section: 'downloads', type: 'bool', claude: true, help: 'Ask where to save each download.' },
  downloadDir: { section: 'downloads', type: 'string', claude: false, help: 'Download folder.' },
  model: { section: 'assistant', type: 'string', claude: false, help: 'Claude model for the assistant.' },
  effort: { section: 'assistant', type: 'enum', values: ['auto', 'low', 'medium', 'high', 'xhigh'], claude: true, help: 'How much effort Claude puts into answers. "auto" picks per message: low for quick questions, higher for planning, code and multi-step tasks.' },
  webSearch: { section: 'assistant', type: 'bool', claude: false, help: 'Let Claude search the web.' },
  assistantMode: { section: 'assistant', type: 'enum', values: ['ask', 'agent'], claude: false, help: 'Ask (read-only) or Agent mode.' },
  claudeBackground: { section: 'assistant', type: 'bool', claude: true, help: 'Work in the background: Claude browses in background tabs and never switches your tab or opens Settings or pages in front of you, so you can keep working.' },
  includePageByDefault: { section: 'assistant', type: 'bool', claude: true, help: 'Share the current page with Claude by default in new messages.' },
  showThinking: { section: 'assistant', type: 'bool', claude: true, help: "Show Claude's thinking summaries in the chat." },
  baseURL: { section: 'advanced', type: 'string', claude: false, help: 'Claude API base URL.' },
};

/** Returns the cleaned value, or throws with a message saying what is allowed. */
function validate(key, value, { wallpaperExists = () => true } = {}) {
  const d = SCHEMA[key];
  if (!d) throw new Error(`Unknown setting "${key}".`);
  switch (d.type) {
    case 'bool':
      if (typeof value !== 'boolean') throw new Error(`"${key}" must be true or false.`);
      return value;
    case 'enum':
      if (!d.values.includes(value)) throw new Error(`"${key}" must be one of: ${d.values.join(', ')}.`);
      return value;
    case 'int': {
      const n = typeof value === 'string' && value.trim() ? Number(value) : value;
      if (!Number.isInteger(n) || n < d.min || n > d.max) throw new Error(`"${key}" must be a whole number from ${d.min} to ${d.max}.`);
      return n;
    }
    case 'wallpaper':
      if (typeof value !== 'string' || !wallpaperExists(value)) throw new Error(`"${key}" must be "none" or a wallpaper id from list_wallpapers.`);
      return value;
    case 'keybinds':
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`"${key}" must be an object like {"newTab": "CmdOrCtrl+T"}.`);
      return value; // merged and checked by keybinds.assign()
    default:
      if (typeof value !== 'string') throw new Error(`"${key}" must be text.`);
      return value.trim();
  }
}

/** The settings Claude may change, with current values and what is allowed. */
function forClaude(settings) {
  const out = {};
  for (const [key, d] of Object.entries(SCHEMA)) {
    if (!d.claude) continue;
    if (d.type === 'keybinds') {
      const now = effective(settings.keybinds || {});
      out[key] = { value: COMMANDS.map((c) => ({ id: c.id, label: c.label, shortcut: now[c.id] || '(none)', default: c.key })), reserved: [...FIXED.keys()], section: d.section, help: d.help };
      continue;
    }
    const allowed = d.type === 'enum' ? d.values : d.type === 'bool' ? [true, false] : d.type === 'int' ? `${d.min}–${d.max}` : 'see list_wallpapers';
    out[key] = { value: settings[key], allowed, section: d.section, help: d.help };
  }
  return out;
}

const userOnly = () => Object.keys(SCHEMA).filter((k) => !SCHEMA[k].claude);

module.exports = { ACCENTS, SECTIONS, SCHEMA, validate, forClaude, userOnly };
