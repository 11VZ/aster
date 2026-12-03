'use strict';
// Windows: register Aster as a web browser for this user, so it shows up in Settings → Apps →
// Default apps (and in "Open with"). Windows only lets the user choose the default browser, so
// "Make default" opens Aster's page in Default apps, where they click "Set default".
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { app, shell } = require('electron');

const NAME = 'Aster';
const CLIENT = `Software\\Clients\\StartMenuInternet\\${NAME}`;
const URL_PROGID = 'AsterURL';
const HTML_PROGID = 'AsterHTML';
const APP_ID = 'dev.aster.browser';
const run = (args) => new Promise((resolve) => execFile('reg', args, { windowsHide: true }, (err, out) => resolve(err ? null : String(out))));

// "--" ends Chromium's switch parsing, so text in a link can never be read as a command-line switch.
const openCommand = () => `"${process.execPath}" -- "%1"`;

function regFile() {
  const exe = process.execPath;
  const s = (v) => `"${String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const key = (k, values) => `[HKEY_CURRENT_USER\\${k}]\r\n${Object.entries(values).map(([n, v]) => `${n === '' ? '@' : s(n)}=${s(v)}`).join('\r\n')}\r\n`;
  const progId = (id, label, extra = {}) => [
    key(`Software\\Classes\\${id}`, { '': label, AppUserModelId: APP_ID, ...extra }),
    key(`Software\\Classes\\${id}\\Application`, { ApplicationName: NAME, ApplicationIcon: `${exe},0`, ApplicationDescription: 'A minimal, Claude-powered web browser', AppUserModelId: APP_ID }),
    key(`Software\\Classes\\${id}\\DefaultIcon`, { '': `${exe},0` }),
    key(`Software\\Classes\\${id}\\shell\\open\\command`, { '': openCommand() }),
  ].join('\r\n');
  return [
    'Windows Registry Editor Version 5.00\r\n',
    key(CLIENT, { '': NAME }),
    key(`${CLIENT}\\Capabilities`, { ApplicationName: NAME, ApplicationDescription: 'A minimal, Claude-powered web browser', ApplicationIcon: `${exe},0` }),
    key(`${CLIENT}\\Capabilities\\StartMenu`, { StartMenuInternet: NAME }),
    key(`${CLIENT}\\Capabilities\\URLAssociations`, { http: URL_PROGID, https: URL_PROGID }),
    key(`${CLIENT}\\Capabilities\\FileAssociations`, { '.htm': HTML_PROGID, '.html': HTML_PROGID, '.xhtml': HTML_PROGID, '.shtml': HTML_PROGID }),
    key(`${CLIENT}\\DefaultIcon`, { '': `${exe},0` }),
    key(`${CLIENT}\\shell\\open\\command`, { '': `"${exe}"` }),
    key('Software\\RegisteredApplications', { [NAME]: `${CLIENT}\\Capabilities` }),
    progId(URL_PROGID, 'Aster URL', { 'URL Protocol': '' }),
    progId(HTML_PROGID, 'Aster HTML Document'),
  ].join('\r\n');
}

/** Registers (or re-registers after an update moved the exe). Installed copies on Windows only. */
async function register({ force = false } = {}) {
  if (process.platform !== 'win32' || !app.isPackaged) return false;
  if (!force) {
    const cur = await run(['query', `HKCU\\Software\\Classes\\${URL_PROGID}\\shell\\open\\command`, '/ve']);
    if (cur && cur.includes(process.execPath)) return true; // already registered for this copy
  }
  const file = path.join(os.tmpdir(), `aster-register-${process.pid}.reg`);
  fs.writeFileSync(file, `﻿${regFile()}`, 'utf16le');
  const ok = (await run(['import', file])) !== null;
  fs.rm(file, { force: true }, () => {});
  return ok;
}

/** { supported, isDefault, current } where current is the ProgId Windows opens https links with. */
async function status() {
  if (process.platform !== 'win32') return { supported: false };
  // Newer Windows 11 records the choice under UserChoiceLatest\ProgId; older builds under UserChoice.
  const base = 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https';
  const latest = await run(['query', `${base}\\UserChoiceLatest\\ProgId`, '/v', 'ProgId']);
  const out = latest && /ProgId\s+REG_SZ/.test(latest) ? latest : await run(['query', `${base}\\UserChoice`, '/v', 'ProgId']);
  const current = (/ProgId\s+REG_SZ\s+(\S+)/.exec(out || '') || [])[1] || '';
  const names = { MSEdgeHTM: 'Microsoft Edge', ChromeHTML: 'Google Chrome', FirefoxURL: 'Firefox', BraveHTML: 'Brave', [URL_PROGID]: 'Aster' };
  return { supported: app.isPackaged, isDefault: current === URL_PROGID, current: names[current] || (/^FirefoxURL/.test(current) ? 'Firefox' : current.replace(/(HTML|URL|HTM)$/i, '') || 'another browser') };
}

/** Registers Aster, then opens its page in Windows Settings → Default apps. */
async function makeDefault() {
  if (process.platform !== 'win32') return { ok: false, error: 'Only on Windows for now.' };
  if (!app.isPackaged) return { ok: false, error: 'Install Aster first (this is a development copy).' };
  await register({ force: true });
  await shell.openExternal(`ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(NAME)}`);
  return { ok: true };
}

/** A link or .html file Windows (or another app) asked Aster to open. */
function urlFromArgs(argv) {
  const i = argv.indexOf('--');
  for (const a of i >= 0 ? argv.slice(i + 1) : argv.slice(1)) {
    if (/^https?:\/\//i.test(a)) return a;
    if (/\.(x?html?|shtml)$/i.test(a) && fs.existsSync(a)) return require('node:url').pathToFileURL(path.resolve(a)).href;
  }
  return null;
}

module.exports = { register, status, makeDefault, urlFromArgs };
