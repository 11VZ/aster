'use strict';

const ENGINES = {
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  kagi: { name: 'Kagi', url: 'https://kagi.com/search?q=%s' },
};

function searchUrl(q, engine) {
  return (ENGINES[engine] || ENGINES.google).url.replace('%s', encodeURIComponent(q));
}

const HOSTPORT = /^[^\s/?#:]+\.[^\s/?#:]+:\d+([/?#]|$)/i;

function looksLikeUrl(s) {
  if (/\s/.test(s)) return false;
  if (/^(https?|file|ftp|about|data|view-source|aster|chrome):/i.test(s)) return true;
  if (/^localhost(:\d+)?([/?#]|$)/i.test(s)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#]|$)/.test(s)) return true;
  if (/^\[[0-9a-f:]+\](:\d+)?([/?#]|$)/i.test(s)) return true;
  return /^[^\s/?#]+\.[a-z][a-z0-9-]{1,62}\.?(:\d+)?([/?#]|$)/i.test(s);
}

function normalizeUrl(s) {
  s = String(s || '').trim();
  if (/^(https?|file|ftp|about|data|view-source|aster|chrome):/i.test(s) && !HOSTPORT.test(s)) return s;
  const local = /^(localhost|127\.|10\.|192\.168\.|\[)/i.test(s);
  return `${local ? 'http' : 'https'}://${s}`;
}

// alt=true flips the default action (Ask Claude <-> web search)
function resolveInput(input, settings, alt = false) {
  const s = String(input || '').trim();
  if (!s) return null;
  if (looksLikeUrl(s)) return { type: 'url', url: normalizeUrl(s) };
  const askByDefault = settings.omniboxDefault !== 'search';
  if (askByDefault === !!alt) return { type: 'url', url: searchUrl(s, settings.searchEngine) };
  return { type: 'ask', text: s };
}

// Only ordinary web pages may be opened or read by Claude's tools.
function isWebUrl(u) {
  try { const p = new URL(u).protocol; return p === 'http:' || p === 'https:'; } catch { return false; }
}
// claude.ai and claude.com are never read, scripted or automated by Aster.
const CLAUDE_HOST = /(^|\.)(claude\.ai|claude\.com)$/i;
function isClaudeHost(u) {
  try { return CLAUDE_HOST.test(new URL(u).hostname.replace(/\.+$/, '')); } catch { return false; }
}
// Stop untrusted page text from closing the wrappers we put around it.
function neutralize(s) {
  return String(s || '').replace(/<(\/?)(page_text|browser_context|page_content|selected_text|linked_page|attached_file)\b/gi, '\u2039$1$2');
}

module.exports = { ENGINES, searchUrl, looksLikeUrl, normalizeUrl, resolveInput, isWebUrl, isClaudeHost, neutralize };
