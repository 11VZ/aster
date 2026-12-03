'use strict';
// Dev-only smoke test: ASTER_SELFTEST=<dir> npm start
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

module.exports = function selftest(outDir, hooks) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const snap = async (name) => { try { await snap2(name); } catch (e) { fs.appendFileSync(path.join(outDir, 'selftest.log'), `snap ${name} failed: ${e.message}\n`); } };
  const snap2 = async (name) => {
    const win = BrowserWindow.getAllWindows()[0];
    const ui = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, `${name}-ui.png`), ui.toPNG());
    const wc = hooks.activeWC();
    if (wc) { const img = await wc.capturePage(); if (!img.isEmpty()) fs.writeFileSync(path.join(outDir, `${name}-tab.png`), img.toPNG()); }
  };
  (async () => {
    const log = (...a) => fs.appendFileSync(path.join(outDir, 'selftest.log'), `${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`);
    try {
      await sleep(2500);
      await snap('1-start');
      const importer = require('./importer');
      const sources = importer.detect();
      log('sources', sources.map((s) => `${s.browser} | ${s.profile} | ${s.kind} | ${JSON.stringify(s.has)}`));
      log('html-parse', importer.parseBookmarkHtml('<DL><p><DT><H3>Bar</H3><DL><p><DT><A HREF="https://example.com/" ADD_DATE="1700000000">Ex &amp; ample</A></DL><p></DL>'));
      hooks.navigate('example.com');
      await sleep(3000);
      hooks.uiEvent('toggle-sidebar');
      await sleep(800);
      await snap('2-page-sidebar');
      const ctx = await hooks.pageContext();
      log('pageContext', { title: ctx.title, url: ctx.url, textLen: (ctx.text || '').length });
      const tools = require('./browser-tools');
      const read = await tools.runTool(hooks.browserApi, 'read_page', {});
      log('read_page', read.slice(0, 600));
      const tryTool = async (name, input) => { try { return `OK ${String(await tools.runTool(hooks.browserApi, name, input)).slice(0, 80)}`; } catch (e) { return `REFUSED ${e.message.slice(0, 90)}`; } };
      log('guard file', await tryTool('navigate', { url: 'file:///etc/hosts' }));
      log('guard viewsrc', await tryTool('open_tab', { url: 'view-source:https://example.com' }));
      log('guard claude', await tryTool('open_tab', { url: 'https://claude.ai/recents' }));
      await hooks.activeWC().executeJavaScript(`document.body.insertAdjacentHTML('beforeend', '<input id=pw type=password><input id=cc autocomplete=cc-number><input id=ok>'); document.getElementById('pw').focus(); true`, true);
      log('guard pw key', await tryTool('press_key', { key: 'a' }));
      await hooks.activeWC().executeJavaScript(`document.getElementById('ok').focus(); true`, true);
      log('normal key', await tryTool('press_key', { key: 'a' }));
      const rp = await tryTool('read_page', {});
      log('read_page sensitive marker', /must fill this in/.test(await tools.runTool(hooks.browserApi, 'read_page', {})));
      const cc = require('./claude-code');
      const st = await cc.setEnabled(true);
      log('bridge', { running: st.running, endpoint: st.endpoint, claude: !!st.claudePath });
      const tok = require('./store').getSecret('mcpToken');
      const call = async (body, auth = true) => {
        const r = await fetch(st.endpoint, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(auth ? { authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) });
        return `${r.status} ${(await r.text()).slice(0, 300)}`;
      };
      log('mcp noauth', await call({ jsonrpc: '2.0', id: 0, method: 'ping' }, false));
      log('mcp init', await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }));
      log('mcp notif', await call({ jsonrpc: '2.0', method: 'notifications/initialized' }));
      log('mcp list', (await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).slice(0, 160));
      log('mcp page', await call({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_active_page', arguments: {} } }));
      log('mcp bad', await call({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'click', arguments: { element_id: 'x' } } }));
      await cc.setEnabled(false);
      hooks.setPanel('claudeai');
      await sleep(6000);
      await snap('2b-claudeai-panel');
      const cv = hooks.claudeView();
      if (cv) { log('claudeai', cv.webContents.getURL(), JSON.stringify(cv.getBounds()), cv.getVisible ? cv.getVisible() : ''); const im = await cv.webContents.capturePage(); if (!im.isEmpty()) fs.writeFileSync(path.join(outDir, '2b-claudeai-view.png'), im.toPNG()); }
      log('copyPage', await hooks.copyPage());
      hooks.setPanel('aster');
      await sleep(500);
      hooks.uiEvent('open-settings');
      await sleep(1500);
      await snap('3-settings');
      hooks.uiEvent('open-import');
      await sleep(1500);
      await snap('4-import');
      log('done');
    } catch (e) { log('ERROR', e.stack || String(e)); }
    app.exit(0);
  })();
};
