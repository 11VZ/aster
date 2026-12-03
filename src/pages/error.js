'use strict';
const p = new URLSearchParams(location.search);
const url = p.get('u') || '';
document.getElementById('url').textContent = url;
document.getElementById('code').textContent = `${p.get('d') || 'Error'} (${p.get('c') || ''})`;
document.title = `${(() => { try { return new URL(url).hostname; } catch { return 'Page'; } })()} — can't be reached`;
document.getElementById('retry').onclick = () => { if (/^https?:/i.test(url)) location.href = url; };
