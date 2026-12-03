'use strict';
// Authentication for Claude:
//  - API key: stored encrypted with the OS keychain (Electron safeStorage).
//  - OAuth: sign in to your Claude Platform (Console) account through the official
//    Anthropic CLI (`ant auth login`). The CLI stores an OAuth profile under
//    ~/.config/anthropic (or %APPDATA%\Anthropic) that the Anthropic SDK resolves
//    and refreshes automatically.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { shell, safeStorage } = require('electron');
const AnthropicSDK = require('@anthropic-ai/sdk');
const store = require('./store');

const Anthropic = AnthropicSDK.default || AnthropicSDK.Anthropic || AnthropicSDK;
const isWin = process.platform === 'win32';

function findAnt() {
  const exe = isWin ? 'ant.exe' : 'ant';
  const extra = [
    '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin',
    path.join(os.homedir(), 'go', 'bin'), path.join(os.homedir(), '.local', 'bin'), path.join(os.homedir(), 'bin'),
  ];
  if (isWin) extra.push(path.join(process.env.LOCALAPPDATA || '', 'Programs', 'ant'), path.join(process.env.ProgramFiles || 'C:\\Program Files', 'ant'));
  for (const d of (process.env.PATH || '').split(path.delimiter).concat(extra)) {
    if (!d) continue;
    const p = path.join(d, exe);
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch { /* keep looking */ }
  }
  return null;
}

// Child env without static credentials, so the OAuth profile is what gets used.
function profileEnv() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return env;
}

function run(bin, args, timeout = 15000) {
  return new Promise((resolve) => {
    execFile(bin, args, { env: profileEnv(), timeout }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, out: `${stdout || ''}${stderr || ''}`.trim() });
    });
  });
}

const maskKey = (k) => (k ? `${k.slice(0, 10)}…${k.slice(-4)}` : null);

async function status() {
  const s = store.getSettings();
  const key = store.getSecret('apiKey');
  const ant = findAnt();
  let oauthStatus = null;
  if (ant) {
    const args = ['auth', 'status'];
    if (s.oauthProfile) args.push('--profile', s.oauthProfile);
    oauthStatus = (await run(ant, args, 8000)).out.slice(0, 1500);
  }
  return { mode: s.authMode, hasKey: !!key, keyHint: maskKey(key), encrypted: safeStorage.isEncryptionAvailable(), antPath: ant, oauthStatus, profile: s.oauthProfile };
}

function saveApiKey(key) {
  key = String(key || '').trim();
  if (!key) throw new Error('Enter an API key.');
  store.setSecret('apiKey', key);
  store.setSettings({ authMode: 'apikey' });
  return status();
}

function clearApiKey() {
  store.deleteSecret('apiKey');
  return status();
}

let loginChild = null;
function oauthLogin(profile) {
  const ant = findAnt();
  if (!ant) return Promise.resolve({ ok: false, needsCli: true });
  if (loginChild) loginChild.kill();
  const args = ['auth', 'login'];
  if (profile) args.push('--profile', profile);
  return new Promise((resolve) => {
    const child = spawn(ant, args, { env: profileEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    loginChild = child;
    let out = '';
    let opened = false;
    const onData = (d) => {
      out += d.toString();
      // The CLI opens the browser itself; if it only prints the URL, open it for the user.
      const m = /(https:\/\/[^\s"']+)/.exec(out);
      if (m && !opened) {
        opened = true;
        setTimeout(() => { if (loginChild === child && /print|open|visit|browser/i.test(out)) shell.openExternal(m[1]).catch(() => {}); }, 2500);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => child.kill(), 5 * 60 * 1000);
    child.on('error', (e) => { clearTimeout(timer); loginChild = null; resolve({ ok: false, error: e.message }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      loginChild = null;
      if (code === 0) {
        store.setSettings({ authMode: 'oauth', oauthProfile: profile || '' });
        resolve({ ok: true, output: out.trim().slice(-600) });
      } else {
        resolve({ ok: false, error: out.trim().slice(-600) || `Sign-in did not complete (exit ${code}).` });
      }
    });
  });
}

async function oauthLogout() {
  const ant = findAnt();
  const s = store.getSettings();
  if (ant) {
    const args = ['auth', 'logout'];
    if (s.oauthProfile) args.push('--profile', s.oauthProfile);
    await run(ant, args);
  }
  store.setSettings({ authMode: 'apikey' });
  return status();
}

function authError(msg) {
  const e = new Error(msg);
  e.code = 'NO_AUTH';
  return e;
}

function createClient() {
  const s = store.getSettings();
  const common = { maxRetries: 2, timeout: 10 * 60 * 1000 };
  if (s.baseURL) common.baseURL = s.baseURL;
  if (s.authMode === 'oauth') {
    // Use the `ant auth login` OAuth profile. Passing null keeps the SDK from
    // reading ANTHROPIC_API_KEY / ANTHROPIC_AUTH_TOKEN from the environment.
    if (s.oauthProfile) return new Anthropic({ ...common, profile: s.oauthProfile });
    return new Anthropic({ ...common, apiKey: null, authToken: null });
  }
  const key = store.getSecret('apiKey');
  if (!key) throw authError('Add your Anthropic API key or sign in with OAuth in Settings to use Claude.');
  return new Anthropic({ ...common, apiKey: key });
}

module.exports = { Anthropic, status, saveApiKey, clearApiKey, oauthLogin, oauthLogout, createClient, findAnt };
