'use strict';
// "Claude plan" sign-in for the assistant: Aster runs the user's own Claude Code (`claude -p`),
// which is signed in with their Claude Pro or Max plan. Claude Code keeps its own login; Aster
// never reads, stores or forwards it. Aster's tab tools reach Claude Code through a private MCP
// server on 127.0.0.1 (random port and token each time Aster starts).
// No Electron imports here, so this module can be exercised with plain Node.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { TOOLS, READ_ONLY, validateInput, describe, runTool } = require('./browser-tools');

const fsp = fs.promises;
const isWin = process.platform === 'win32';
const SERVER = 'aster'; // tools show up in Claude Code as mcp__aster__read_page, …
const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

// ---------------------------------------------------------------- finding Claude Code
// The prompt goes in on stdin, so on Windows only claude.exe or npm's claude.cmd (cmd.exe
// passes stdin through), never the claude.ps1 shim.
function findClaude() {
  if (process.env.ASTER_CLAUDE_PATH) return process.env.ASTER_CLAUDE_PATH;
  const home = os.homedir();
  const names = isWin ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const extra = [path.join(home, '.local', 'bin'), path.join(home, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  if (isWin) extra.push(path.join(process.env.APPDATA || '', 'npm'), path.join(process.env.LOCALAPPDATA || '', 'Programs', 'claude'));
  const dirs = (process.env.PATH || '').split(path.delimiter).concat(extra).filter(Boolean);
  for (const n of names) {
    for (const d of dirs) {
      const p = path.join(d, n);
      try { fs.accessSync(p, isWin ? fs.constants.F_OK : fs.constants.X_OK); return p; } catch { /* next */ }
    }
  }
  return null;
}

function cliEnv(bin) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    // These outrank the plan login (API billing), or make Claude Code think it is nested in another session.
    if (['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SIMPLE'].includes(k)
      || k.startsWith('CLAUDE_CODE_USE_')) delete env[k];
  }
  // GUI apps on macOS get a minimal PATH; an npm-installed `claude` needs `node` next to it.
  const dirs = [path.dirname(bin)];
  try { dirs.push(path.dirname(fs.realpathSync(bin))); } catch { /* ignore */ }
  if (!isWin) dirs.push('/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin'));
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  env[key] = [...dirs, env[key] || ''].join(path.delimiter);
  return env;
}

// Through cmd.exe only fixed arguments go on the command line (anything from a page goes on stdin).
// cmd /s strips one outer pair of quotes, so the whole command gets its own pair.
const cmdArg = (a) => (a === '' ? '""' : /[\s"&|<>^()]/.test(a) ? `"${a.replace(/"/g, '')}"` : a);
function spawnClaude(bin, args, opts) {
  if (isWin && /\.cmd$/i.test(bin)) {
    return spawn('cmd.exe', ['/d', '/s', '/c', `""${bin}" ${args.map(cmdArg).join(' ')}"`], { ...opts, windowsHide: true, windowsVerbatimArguments: true });
  }
  return spawn(bin, args, { ...opts, windowsHide: true });
}

function killTree(child) {
  if (child.exitCode !== null || child.signalCode) return;
  if (isWin) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  else child.kill('SIGTERM');
}

function capture(bin, args, timeout = 20000) {
  return new Promise((resolve) => {
    const child = spawnClaude(bin, args, { env: cliEnv(bin), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => killTree(child), timeout);
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    child.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out, err: e.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

/** { installed, path, version, loggedIn, plan, authMethod, detail } */
async function status() {
  const bin = findClaude();
  if (!bin) return { installed: false, path: null, version: null, loggedIn: false, plan: false, authMethod: 'none', detail: '' };
  const [v, a] = await Promise.all([capture(bin, ['--version']), capture(bin, ['auth', 'status'])]);
  const version = (v.out.match(/\d+\.\d+\.\d+/) || [null])[0];
  // `claude auth status` prints JSON and exits 0 when signed in. "claude.ai" means a Claude plan login.
  let j = {};
  try { j = JSON.parse(a.out); } catch { /* older versions print text */ }
  const authMethod = j.authMethod || (a.code === 0 ? 'unknown' : 'none');
  const loggedIn = a.code === 0 && j.loggedIn !== false && authMethod !== 'none';
  const sub = typeof j.subscriptionType === 'string' && j.subscriptionType ? `${j.subscriptionType[0].toUpperCase()}${j.subscriptionType.slice(1)} plan` : '';
  return { installed: true, path: bin, version, loggedIn, plan: loggedIn && authMethod === 'claude.ai', authMethod, detail: [j.email, sub].filter(Boolean).join(' · ') };
}

/** For Settings → Test connection. */
async function check() {
  const st = await status();
  if (!st.installed) return { ok: false, message: "Claude Code isn't installed on this computer. Use Install Claude Code, then Check again." };
  if (!st.loggedIn) return { ok: false, message: 'Claude Code is installed but not signed in. Use Sign in to Claude, then Check again.' };
  if (!st.plan) return { ok: false, message: `Claude Code is signed in with ${st.authMethod}, which bills the API instead of your Claude plan. Sign in with your Claude account.` };
  return { ok: true, message: `Connected through Claude Code ${st.version || ''}${st.detail ? ` · ${st.detail}` : ''}.` };
}

// ---------------------------------------------------------------- terminals
const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const onPath = (cmd) => (process.env.PATH || '').split(path.delimiter).some((d) => { try { fs.accessSync(path.join(d, cmd), fs.constants.X_OK); return true; } catch { return false; } });

function linuxTerminal(script) {
  const terms = [['x-terminal-emulator', ['-e', script]], ['gnome-terminal', ['--', script]], ['konsole', ['-e', script]], ['xfce4-terminal', ['-x', script]], ['kitty', [script]], ['alacritty', ['-e', script]], ['wezterm', ['start', '--', script]], ['xterm', ['-e', script]]];
  const t = terms.find(([cmd]) => onPath(cmd));
  if (!t) return false;
  spawn(t[0], t[1], { detached: true, stdio: 'ignore' }).unref();
  return true;
}

function shellScript(name, body) {
  const file = path.join(os.tmpdir(), `${name}.${process.platform === 'darwin' ? 'command' : 'sh'}`);
  fs.writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  return file;
}

/** A terminal window where the user signs in to Claude Code with their Claude account. */
function openLoginTerminal() {
  const bin = findClaude();
  if (!bin) return { ok: false, needsCli: true };
  if (isWin) {
    spawn('cmd.exe', ['/c', 'start', '"Claude Code sign-in"', 'cmd.exe', '/k', `"${bin}" auth login`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
    return { ok: true };
  }
  const script = shellScript('aster-claude-login', `echo "Sign in to Claude Code with your Claude account, then go back to Aster."\n${shq(bin)} auth login\nexec bash`);
  if (process.platform === 'darwin') { spawn('open', ['-a', 'Terminal', script], { detached: true, stdio: 'ignore' }).unref(); return { ok: true }; }
  return linuxTerminal(script) ? { ok: true } : { ok: false, error: `No terminal found. Run: ${bin} auth login` };
}

/** A terminal window running Anthropic's official Claude Code installer. */
function openInstallTerminal() {
  if (isWin) {
    spawn('cmd.exe', ['/c', 'start', '"Install Claude Code"', 'powershell.exe', '-NoExit', '-NoProfile', '-Command',
      '"irm https://claude.ai/install.ps1 | iex; Write-Host; Write-Host Done. Go back to Aster and press Check again."'], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
    return { ok: true };
  }
  const script = shellScript('aster-install-claude-code', 'echo "Installing Claude Code (official installer from claude.ai)..."\ncurl -fsSL https://claude.ai/install.sh | bash\necho\necho "Done. Go back to Aster and press Check again."\nexec bash');
  if (process.platform === 'darwin') { spawn('open', ['-a', 'Terminal', script], { detached: true, stdio: 'ignore' }).unref(); return { ok: true }; }
  return linuxTerminal(script) ? { ok: true } : { ok: false, error: 'No terminal found. Run: curl -fsSL https://claude.ai/install.sh | bash' };
}

// ---------------------------------------------------------------- tool server (MCP over HTTP)
let server = null; // Promise<{ url }>
// Several requests can run at once (one per chat). Each gets its own token, and the token
// tells the server which request a tool call belongs to: { mode, browser, emit, signal }.
const runs = new Map();

const toolsFor = (mode) => TOOLS.filter((t) => mode === 'agent' || READ_ONLY.has(t.name));

function toMcp(out) {
  if (typeof out === 'string') return [{ type: 'text', text: out }];
  return out.map((b) => (b.type === 'image'
    ? { type: 'image', data: b.source.data, mimeType: b.source.media_type }
    : { type: 'text', text: b.text }));
}

async function callTool(run, name, args) {
  const fail = (text) => ({ content: [{ type: 'text', text }], isError: true });
  if (!run) return fail('Aster is not running a request right now.');
  if (run.signal?.aborted) return fail('Cancelled by the user.');
  if (!READ_ONLY.has(name) && run.mode !== 'agent') return fail('Browser actions are disabled in Ask mode. Ask the user to switch to Agent mode.');
  const id = crypto.randomUUID();
  run.emit({ type: 'tool-start', id, name, label: describe(name, args) });
  try {
    const invalid = validateInput(name, args);
    if (invalid) throw new Error(`Invalid input: ${invalid} Received: ${JSON.stringify(args).slice(0, 300)}`);
    const out = await runTool(run.browser, name, args);
    const summary = typeof out === 'string' && !/^(read_page|list_|get_)/.test(name) ? out.split('\n')[0].slice(0, 140) : '';
    run.emit({ type: 'tool-end', id, ok: true, summary });
    return { content: toMcp(out) };
  } catch (e) {
    const msg = String(e?.message || e);
    run.emit({ type: 'tool-end', id, ok: false, summary: msg.slice(0, 160) });
    return fail(msg);
  }
}

async function rpc(run, msg) {
  const p = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return {
        protocolVersion: SUPPORTED.includes(p.protocolVersion) ? p.protocolVersion : SUPPORTED[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'aster-browser', version: '1' },
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools: toolsFor(run.mode).map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) };
    case 'tools/call':
      if (!TOOLS.some((t) => t.name === p.name)) throw Object.assign(new Error(`Unknown tool: ${p.name}`), { code: -32602 });
      return callTool(run, p.name, p.arguments || {});
    default:
      throw Object.assign(new Error(`Method not found: ${msg.method}`), { code: -32601 });
  }
}

function startServer() {
  if (server) return server;
  const s = http.createServer((req, res) => {
    const reply = (code, body, headers = {}) => {
      res.writeHead(code, { 'content-type': 'application/json', ...headers });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };
    // Only local, non-browser clients holding a running request's token.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return reply(403, { error: 'bad host' });
    if (req.headers.origin) return reply(403, { error: 'browser origins are not allowed' });
    const m = /^Bearer ([A-Za-z0-9_-]{32})$/.exec(req.headers.authorization || '');
    const run = m && runs.get(m[1]);
    if (!run) return reply(401, { error: 'unauthorized' });
    if (!req.url.startsWith('/mcp')) return reply(404, { error: 'not found' });
    if (req.method === 'DELETE') return reply(200, {});
    if (req.method !== 'POST') return reply(405, { error: 'method not allowed' }, { allow: 'POST, DELETE' });
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 4e6) req.destroy(); else chunks.push(c); });
    req.on('end', async () => {
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
        return reply(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      }
      const batch = Array.isArray(body) ? body : [body];
      const out = [];
      for (const m of batch) {
        if (m?.id === undefined || m.id === null) continue; // notification
        try { out.push({ jsonrpc: '2.0', id: m.id, result: await rpc(run, m) }); } catch (e) {
          out.push({ jsonrpc: '2.0', id: m.id, error: { code: e.code || -32603, message: e.message } });
        }
      }
      if (!out.length) return reply(202);
      return reply(200, Array.isArray(body) ? out : out[0]);
    });
  });
  // navigate/open_tab can take a while; don't let Node cut a tool call off.
  s.requestTimeout = 0;
  s.timeout = 0;
  server = new Promise((resolve, reject) => {
    s.once('error', (e) => { server = null; reject(e); });
    s.listen(0, '127.0.0.1', () => { s.unref(); resolve({ url: `http://127.0.0.1:${s.address().port}/mcp` }); });
  });
  return server;
}

// ---------------------------------------------------------------- running a request
// Links from a WebSearch result, wherever this Claude Code version puts them.
function searchSources(msg) {
  const out = [];
  const seen = new Set();
  const add = (url, title) => { if (/^https?:\/\//i.test(url) && !seen.has(url) && out.length < 8) { seen.add(url); out.push({ url, title: title || url }); } };
  const walk = (v, depth) => {
    if (!v || depth > 6) return;
    if (Array.isArray(v)) v.forEach((x) => walk(x, depth + 1));
    else if (typeof v === 'object') {
      if (typeof v.url === 'string') add(v.url, v.title);
      else Object.values(v).forEach((x) => walk(x, depth + 1));
    } else if (typeof v === 'string') {
      for (const m of v.matchAll(/"title":"((?:[^"\\]|\\.)*)","url":"(https?:\/\/[^"]+)"/g)) add(m[2], m[1]);
    }
  };
  walk(msg.tool_use_result, 0);
  if (!out.length) walk(msg.message?.content, 0);
  return out;
}

/**
 * Runs one request through `claude -p` and streams Aster assistant events to emit():
 * text-start/text, thinking-start/thinking, search, sources, tool-start/tool-end, error.
 * Resolves with { sessionId, isError, result, subtype } or { aborted: true }.
 */
async function run({ browser, content, prompt, system, sessionId, model, effort, webSearch, mode, workDir, emit, signal }) {
  // The message goes in as one stream-json user message, so it can carry images and PDFs.
  const blocks = content || [{ type: 'text', text: String(prompt || '') }];
  const bin = findClaude();
  if (!bin) throw Object.assign(new Error("Claude Code isn't installed on this computer. Install it in Settings → Claude account → Claude plan."), { code: 'NO_AUTH' });
  const srv = await startServer();
  const token = crypto.randomBytes(24).toString('base64url'); // this request's key to the tool server
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'aster-plan-'));
  const mcpFile = path.join(tmp, 'mcp.json');
  const systemFile = path.join(tmp, 'system.md');
  await fsp.writeFile(mcpFile, JSON.stringify({ mcpServers: { [SERVER]: { type: 'http', url: srv.url, headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 });
  await fsp.writeFile(systemFile, system, { mode: 0o600 });
  // An empty folder, so no project's CLAUDE.md, .mcp.json or hooks get loaded.
  await fsp.mkdir(workDir, { recursive: true });

  const builtIn = webSearch ? ['WebSearch'] : [];
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--mcp-config', mcpFile, '--strict-mcp-config',
    '--tools', builtIn.join(','), // no Bash, Read, Edit, …; MCP tools are unaffected
    '--allowedTools', [`mcp__${SERVER}__*`, ...builtIn].join(','),
    '--system-prompt-file', systemFile,
  ];
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  if (sessionId) args.push('--resume', sessionId);

  runs.set(token, { mode, browser, emit, signal });
  const child = spawnClaude(bin, args, { cwd: workDir, env: cliEnv(bin), stdio: ['pipe', 'pipe', 'pipe'] });
  const onAbort = () => killTree(child);
  signal?.addEventListener('abort', onAbort, { once: true });
  child.stdin.on('error', () => {}); // it may exit before reading everything
  child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: blocks } })}\n`, 'utf8');

  let session = sessionId || null;
  let result = null;
  let stderr = '';
  let buf = '';
  let streamed = false; // this message arrived as partial events, so skip its final copy
  const searches = new Map(); // block index -> { id, json }
  const searchIds = new Set();
  const composing = new Map(); // block index -> { name, bytes }: a tool call Claude is still writing
  let lastCompose = 0;
  let lastBeat = 0;

  const onLine = (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.session_id) session = msg.session_id;
    // Anything from Claude Code means it's alive: the sidebar uses this to tell "slow" from "stuck".
    if (Date.now() - lastBeat > 1500) { lastBeat = Date.now(); emit({ type: 'activity' }); }
    // Long thinking (high effort) is otherwise silent between chunks: pass on Claude Code's running count.
    if (msg.type === 'system' && msg.subtype === 'thinking_tokens' && Number.isFinite(msg.estimated_tokens)) emit({ type: 'thinking-progress', tokens: msg.estimated_tokens });
    if (msg.type === 'system' && /retry/i.test(msg.subtype || '')) {
      emit({ type: 'status', text: `Claude's servers are busy: retrying${msg.attempt ? ` (attempt ${msg.attempt}${msg.max_retries ? ` of ${msg.max_retries}` : ''})` : ''}…` });
    }
    if (msg.type === 'system' && msg.subtype === 'init') {
      const s = (msg.mcp_servers || []).find((x) => x.name === SERVER);
      if (!s || (s.status && s.status !== 'connected')) emit({ type: 'error', message: `Claude Code couldn't reach Aster's browser tools (${s ? s.status : 'not loaded'}).` });
    } else if (msg.type === 'stream_event') {
      const e = msg.event || {};
      if (e.type === 'message_start') { streamed = false; searches.clear(); composing.clear(); }
      if (e.type === 'content_block_start') {
        streamed = true;
        const b = e.content_block || {};
        if (b.type === 'text') emit({ type: 'text-start' });
        else if (b.type === 'thinking') emit({ type: 'thinking-start' });
        else if (b.type === 'tool_use' && b.name === 'WebSearch') { searches.set(e.index, { id: b.id, json: '' }); searchIds.add(b.id); }
        else if (b.type === 'tool_use') {
          const name = String(b.name || '').replace(`mcp__${SERVER}__`, '');
          composing.set(e.index, { name, bytes: 0 });
          emit({ type: 'compose', name, bytes: 0 });
        }
      } else if (e.type === 'content_block_delta') {
        const d = e.delta || {};
        if (d.type === 'text_delta') emit({ type: 'text', text: d.text });
        else if (d.type === 'thinking_delta') emit({ type: 'thinking', text: d.thinking });
        else if (d.type === 'input_json_delta' && searches.has(e.index)) searches.get(e.index).json += d.partial_json;
        else if (d.type === 'input_json_delta' && composing.has(e.index)) {
          const c = composing.get(e.index);
          c.bytes += (d.partial_json || '').length;
          if (Date.now() - lastCompose > 400) { lastCompose = Date.now(); emit({ type: 'compose', name: c.name, bytes: c.bytes }); }
        }
      } else if (e.type === 'content_block_stop' && searches.has(e.index)) {
        let query = '';
        try { query = JSON.parse(searches.get(e.index).json || '{}').query || ''; } catch { /* partial */ }
        emit({ type: 'search', name: 'web_search', query });
        searches.delete(e.index);
      }
    } else if (msg.type === 'assistant' && !streamed && !msg.parent_tool_use_id) {
      // This Claude Code version sent no partial messages: show the finished text instead.
      for (const b of msg.message?.content || []) {
        if (b.type === 'text' && b.text) { emit({ type: 'text-start' }); emit({ type: 'text', text: b.text }); }
      }
    } else if (msg.type === 'user') {
      const ids = (msg.message?.content || []).map((b) => b?.tool_use_id).filter(Boolean);
      if (ids.some((id) => searchIds.has(id))) {
        const items = searchSources(msg);
        if (items.length) emit({ type: 'sources', items });
      }
    } else if (msg.type === 'result') {
      result = msg;
    }
  };

  child.stderr.on('data', (c) => { stderr = (stderr + c).slice(-20000); });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) if (line.trim()) onLine(line);
  });

  const code = await new Promise((resolve) => {
    child.on('error', (e) => { stderr += e.message; resolve(-1); });
    child.on('close', resolve);
  });
  if (buf.trim()) onLine(buf);
  signal?.removeEventListener('abort', onAbort);
  runs.delete(token);
  fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});

  if (signal?.aborted) return { aborted: true, sessionId: session };
  if (!result) {
    const last = stderr.trim().split(/\r?\n/).pop() || `Claude Code exited with code ${code}.`;
    throw new Error(`Claude Code: ${last}`);
  }
  const isError = !!result.is_error || (typeof result.subtype === 'string' && result.subtype.startsWith('error'));
  return { sessionId: session, isError, result: typeof result.result === 'string' ? result.result : '', subtype: result.subtype };
}

/** Deletes what Claude Code saved for one working folder (used for private chats). */
async function purge(dir) {
  const bin = findClaude();
  if (!bin || !fs.existsSync(dir)) return false;
  return (await capture(bin, ['purge', '--yes', dir], 30000)).code === 0;
}

module.exports = { findClaude, status, check, run, purge, openLoginTerminal, openInstallTerminal, SERVER };
