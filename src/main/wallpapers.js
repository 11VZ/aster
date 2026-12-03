'use strict';
// New tab wallpapers: built-in animated ones, files the user adds (HTML, images, GIFs, videos),
// and HTML ones Claude writes. Each is served at aster://wallpaper/<id> with a CSP that blocks
// all network access, and the new tab page shows it in a sandboxed iframe (opaque origin), so
// wallpaper code can't reach Aster, the page around it, or the internet.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { app, net } = require('electron');
const store = require('./store');

const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src aster: data: blob:; media-src aster: data: blob:; font-src data:";
const MAX_HTML = 400 * 1024;
const MAX_FILE = 200 * 1024 * 1024;
const KINDS = { '.html': 'html', '.htm': 'html', '.gif': 'image', '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.avif': 'image', '.svg': 'image', '.mp4': 'video', '.webm': 'video' };

const dir = () => path.join(app.getPath('userData'), 'wallpapers');
const custom = () => store.loadData('wallpapers', []);
const doc = (style, body) => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden}${style}</style></head><body>${body}</body></html>`;
const STILL = "const still=matchMedia('(prefers-reduced-motion: reduce)').matches;";

// ---------------------------------------------------------------- built-in
const PRESETS = [
  {
    id: 'aurora',
    name: 'Aurora',
    // Soft light drawn at half resolution: it is blurry by design, so this keeps it cheap.
    html: doc('body{background:#070b18}canvas{width:100%;height:100%;display:block;filter:blur(18px) saturate(1.15)}', `<canvas id="c"></canvas><script>${STILL}
const c=document.getElementById('c'),x=c.getContext('2d');let w,h;
function rs(){w=c.width=Math.ceil(innerWidth/2);h=c.height=Math.ceil(innerHeight/2);}rs();addEventListener('resize',rs);
const B=[{h:150,s:1.0,r:.55},{h:185,s:.8,r:.5},{h:265,s:.65,r:.62},{h:120,s:.9,r:.42},{h:300,s:.55,r:.5}];
function f(t){t=t/1000;x.globalCompositeOperation='source-over';x.fillStyle='#070b18';x.fillRect(0,0,w,h);x.globalCompositeOperation='lighter';
B.forEach((b,i)=>{const px=w*(.5+.38*Math.sin(t*.07*b.s+i*1.7)),py=h*(.42+.28*Math.cos(t*.05*b.s+i*2.3)),R=Math.max(w,h)*b.r;
const g=x.createRadialGradient(px,py,0,px,py,R);g.addColorStop(0,'hsla('+(b.h+25*Math.sin(t*.03+i))+',85%,55%,.5)');g.addColorStop(1,'hsla(0,0%,0%,0)');x.fillStyle=g;x.fillRect(0,0,w,h);});
if(!still)requestAnimationFrame(f);}requestAnimationFrame(f);</script>`),
  },
  {
    id: 'starfield',
    name: 'Starfield',
    html: doc('body{background:radial-gradient(ellipse at 50% 120%,#1b2350 0%,#090b1a 55%,#04050c 100%)}canvas{width:100%;height:100%;display:block}', `<canvas id="c"></canvas><script>${STILL}
const c=document.getElementById('c'),x=c.getContext('2d');let w,h,d,S=[],shoot=null;
function rs(){d=Math.min(devicePixelRatio||1,2);w=c.width=innerWidth*d;h=c.height=innerHeight*d;
S=Array.from({length:Math.round(innerWidth*innerHeight/3500)},()=>({x:Math.random()*w,y:Math.random()*h,z:Math.random(),p:Math.random()*6.3}));}
rs();addEventListener('resize',rs);let mx=0,my=0;addEventListener('message',e=>{const m=e.data||{};if(m.type==='aster-pointer'){mx=m.x/innerWidth-.5;my=m.y/innerHeight-.5;}
if(m.type==='aster-click'){shoot={x:m.x*d-w*.12,y:m.y*d-h*.06,l:0};}});
function f(t){t/=1000;x.clearRect(0,0,w,h);
for(const s of S){s.x-=(.03+s.z*.12)*d;if(s.x<0)s.x+=w;const a=.35+.65*Math.abs(Math.sin(t*(.6+s.z)+s.p));
const r=(.4+s.z*1.3)*d;x.fillStyle='rgba(225,232,255,'+a+')';x.beginPath();x.arc(s.x-mx*s.z*30*d,s.y-my*s.z*30*d,r,0,6.3);x.fill();}
if(!shoot&&Math.random()<.004)shoot={x:Math.random()*w,y:Math.random()*h*.5,l:0};
if(shoot){shoot.l+=.02;const L=shoot.l,sx=shoot.x+L*w*.35,sy=shoot.y+L*h*.18,g=x.createLinearGradient(sx,sy,sx-120*d,sy-60*d);
g.addColorStop(0,'rgba(255,255,255,'+(1-L)+')');g.addColorStop(1,'rgba(255,255,255,0)');x.strokeStyle=g;x.lineWidth=1.5*d;x.beginPath();x.moveTo(sx,sy);x.lineTo(sx-120*d,sy-60*d);x.stroke();if(L>=1)shoot=null;}
if(!still)requestAnimationFrame(f);}requestAnimationFrame(f);</script>`),
  },
  {
    id: 'waves',
    name: 'Waves',
    html: doc('body{background:linear-gradient(180deg,#0f1b3d 0%,#23306b 45%,#5b3f7a 75%,#b5627a 100%)}canvas{width:100%;height:100%;display:block}', `<canvas id="c"></canvas><script>${STILL}
const c=document.getElementById('c'),x=c.getContext('2d');let w,h,d;
function rs(){d=Math.min(devicePixelRatio||1,2);w=c.width=innerWidth*d;h=c.height=innerHeight*d;}rs();addEventListener('resize',rs);
const L=[{y:.62,a:.035,k:1.6,s:.18,c:'rgba(120,150,255,.18)'},{y:.7,a:.03,k:2.3,s:-.25,c:'rgba(160,120,230,.22)'},{y:.78,a:.025,k:3.1,s:.32,c:'rgba(230,140,170,.22)'},{y:.86,a:.02,k:4.2,s:-.4,c:'rgba(20,24,60,.55)'}];
function f(t){t/=1000;x.clearRect(0,0,w,h);for(const l of L){x.beginPath();x.moveTo(0,h);
for(let i=0;i<=64;i++){const px=i/64*w,py=h*(l.y+l.a*Math.sin(i/64*Math.PI*l.k+t*l.s)+l.a*.5*Math.sin(i/64*Math.PI*l.k*2.1-t*l.s*1.3));x.lineTo(px,py);}
x.lineTo(w,h);x.closePath();x.fillStyle=l.c;x.fill();}if(!still)requestAnimationFrame(f);}requestAnimationFrame(f);</script>`),
  },
  {
    id: 'gradient',
    name: 'Gradient flow',
    html: doc('body{background:linear-gradient(120deg,#1d2a4a,#3a2d5f,#6d3b62,#a55a4c,#2b5560,#1d2a4a);background-size:400% 400%;animation:g 40s ease-in-out infinite}@keyframes g{0%{background-position:0% 50%}50%{background-position:100% 50%}100%{background-position:0% 50%}}@media (prefers-reduced-motion:reduce){body{animation:none}}', ''),
  },
  {
    id: 'fireflies',
    name: 'Fireflies',
    html: doc('body{background:radial-gradient(ellipse at 50% 100%,#1c3326 0%,#0d1a14 50%,#060b09 100%)}canvas{width:100%;height:100%;display:block}', `<canvas id="c"></canvas><script>${STILL}
const c=document.getElementById('c'),x=c.getContext('2d');let w,h,d,P=[];
const spr=document.createElement('canvas');spr.width=spr.height=64;const sx=spr.getContext('2d'),g=sx.createRadialGradient(32,32,0,32,32,32);
g.addColorStop(0,'rgba(255,245,180,1)');g.addColorStop(.25,'rgba(230,240,120,.55)');g.addColorStop(1,'rgba(200,230,90,0)');sx.fillStyle=g;sx.fillRect(0,0,64,64);
function rs(){d=Math.min(devicePixelRatio||1,2);w=c.width=innerWidth*d;h=c.height=innerHeight*d;
P=Array.from({length:Math.round(Math.min(110,innerWidth*innerHeight/14000))},()=>({x:Math.random()*w,y:Math.random()*h,vx:0,vy:0,p:Math.random()*100,r:(6+Math.random()*10)*d}));}
rs();addEventListener('resize',rs);let mx=-1e9,my=-1e9;addEventListener('message',e=>{const m=e.data||{};if(m.type==='aster-pointer'){mx=m.x*d;my=m.y*d;}
if(m.type==='aster-click'){const cx=m.x*d,cy=m.y*d;for(const q of P){const dx=q.x-cx,dy=q.y-cy,dd=Math.hypot(dx,dy)||1;if(dd<320*d){q.vx+=dx/dd*7*d;q.vy+=dy/dd*7*d;q.p=Math.PI/2-t0*1.3;}}}});let t0=0;
function f(t){t/=1000;t0=t;x.clearRect(0,0,w,h);x.globalCompositeOperation='lighter';
for(const q of P){q.vx+=Math.sin(t*.4+q.p)*.012*d;q.vy+=Math.cos(t*.33+q.p*1.3)*.012*d;const dx=mx-q.x,dy=my-q.y,dd=Math.hypot(dx,dy);
if(dd<220*d&&dd>1){q.vx+=dx/dd*.03*d;q.vy+=dy/dd*.03*d;}q.vx*=.97;q.vy*=.97;q.x=(q.x+q.vx+w)%w;q.y=(q.y+q.vy+h)%h;
const a=Math.max(0,Math.sin(t*1.3+q.p))**2;x.globalAlpha=.15+.85*a;x.drawImage(spr,q.x-q.r,q.y-q.r,q.r*2,q.r*2);}
x.globalAlpha=1;x.globalCompositeOperation='source-over';if(!still)requestAnimationFrame(f);}requestAnimationFrame(f);</script>`),
  },
  {
    id: 'lava',
    name: 'Lava lamp',
    html: doc('body{background:#160d1c}.b{position:absolute;border-radius:50%;filter:blur(70px);opacity:.75;mix-blend-mode:screen;will-change:transform}'
      + '.b1{width:46vmax;height:46vmax;background:#ff6a3d;left:-8vmax;top:10vh;animation:m1 34s ease-in-out infinite alternate}'
      + '.b2{width:38vmax;height:38vmax;background:#c2309a;right:-6vmax;top:-10vh;animation:m2 41s ease-in-out infinite alternate}'
      + '.b3{width:34vmax;height:34vmax;background:#5b3fd1;left:30vw;bottom:-14vh;animation:m3 37s ease-in-out infinite alternate}'
      + '.b4{width:26vmax;height:26vmax;background:#ffb347;left:55vw;top:30vh;animation:m1 29s ease-in-out infinite alternate-reverse}'
      + '@keyframes m1{to{transform:translate(28vw,-18vh) scale(1.15)}}@keyframes m2{to{transform:translate(-30vw,30vh) scale(.9)}}@keyframes m3{to{transform:translate(-18vw,-40vh) scale(1.2)}}'
      + '@media (prefers-reduced-motion:reduce){.b{animation:none}}', '<div class="b b1"></div><div class="b b2"></div><div class="b b3"></div><div class="b b4"></div>'),
  },
];

// ---------------------------------------------------------------- the list
function list() {
  return [
    ...PRESETS.map((p) => ({ id: p.id, name: p.name, kind: 'html', by: 'aster' })),
    ...custom().map((m) => ({ id: m.id, name: m.name, kind: m.kind, by: m.by, rev: m.updated || m.created || 0, ...(m.market ? { market: m.market } : {}) })),
  ];
}

/** The HTML of a wallpaper, so Claude can read and edit it. */
function source(id) {
  const p = PRESETS.find((x) => x.id === id);
  if (p) return { id, name: p.name, builtIn: true, html: p.html };
  const m = custom().find((x) => x.id === id);
  if (!m) throw new Error(`No wallpaper with id "${id}". Call list_wallpapers.`);
  if (m.kind !== 'html') throw new Error(`"${m.name}" is ${m.kind === 'video' ? 'a video' : 'an image'} file, not code. Make a new HTML wallpaper with create_wallpaper instead.`);
  return { id, name: m.name, builtIn: false, html: fs.readFileSync(path.join(dir(), `${m.id}.html`), 'utf8') };
}

/** Saves an edited HTML wallpaper (one the user or Claude made; built-in ones are copied instead). */
function updateHtml(id, html, name) {
  if (PRESETS.some((x) => x.id === id)) throw new Error('Built-in wallpapers can\'t be changed. Save your edit as a new one with create_wallpaper (it is applied right away).');
  const m = custom().find((x) => x.id === id);
  if (!m) throw new Error(`No wallpaper with id "${id}".`);
  if (m.kind !== 'html') throw new Error(`"${m.name}" is an image or video file, not code.`);
  html = String(html || '');
  if (!html.trim()) throw new Error('The wallpaper HTML is empty.');
  if (Buffer.byteLength(html) > MAX_HTML) throw new Error(`The wallpaper HTML is too large (limit ${MAX_HTML / 1024} KB).`);
  if (!/<html[\s>]/i.test(html)) html = doc('', html);
  fs.writeFileSync(path.join(dir(), `${m.id}.html`), html);
  if (name) m.name = cleanName(name, m.name);
  m.updated = Date.now();
  store.saveData('wallpapers');
  return { id: m.id, name: m.name };
}
const exists = (id) => id === 'none' || PRESETS.some((p) => p.id === id) || custom().some((m) => m.id === id);
const newId = () => `w-${crypto.randomBytes(5).toString('hex')}`;
const cleanName = (s, fallback) => String(s || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 60) || fallback;

/** Saves HTML Claude (or the user) wrote. */
function createHtml(name, html, by = 'claude') {
  html = String(html || '');
  if (!html.trim()) throw new Error('The wallpaper HTML is empty.');
  if (Buffer.byteLength(html) > MAX_HTML) throw new Error(`The wallpaper HTML is too large (limit ${MAX_HTML / 1024} KB).`);
  if (!/<html[\s>]/i.test(html)) html = doc('', html); // a fragment: give it a document around it
  const id = newId();
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(path.join(dir(), `${id}.html`), html);
  custom().push({ id, name: cleanName(name, 'My wallpaper'), kind: 'html', ext: '.html', by, created: Date.now() });
  store.saveData('wallpapers');
  return { id, name: cleanName(name, 'My wallpaper') };
}

/** Copies a file the user picked (HTML, image, GIF or video) into Aster's wallpapers. */
function importFile(file) {
  const ext = path.extname(file).toLowerCase();
  const kind = KINDS[ext];
  if (!kind) throw new Error('Pick an HTML file, an image or GIF, or an MP4/WebM video.');
  const size = fs.statSync(file).size;
  if (size > (kind === 'html' ? MAX_HTML : MAX_FILE)) throw new Error('That file is too large for a wallpaper.');
  const id = newId();
  fs.mkdirSync(dir(), { recursive: true });
  fs.copyFileSync(file, path.join(dir(), `${id}${ext}`));
  const name = cleanName(path.basename(file, ext), 'My wallpaper');
  custom().push({ id, name, kind, ext, by: 'you', created: Date.now() });
  store.saveData('wallpapers');
  return { id, name };
}

// ---------------------------------------------------------------- the marketplace
const previews = new Map(); // wallpapers being looked at, not added: id -> { id, kind, ext, file }
function preview(id, file, ext) {
  previews.set(id, { id, kind: KINDS[ext], ext, file });
  return `aster://wallpaper/${id}`;
}
/** Adds a wallpaper from the marketplace, or updates the copy you have. */
function importShared(file, { name, market }) {
  const ext = path.extname(file).toLowerCase();
  const list_ = custom();
  let m = list_.find((x) => x.market?.id === market.id);
  fs.mkdirSync(dir(), { recursive: true });
  if (m && m.ext !== ext) fs.rmSync(path.join(dir(), `${m.id}${m.ext}`), { force: true });
  if (!m) { m = { id: newId(), by: 'market', created: Date.now() }; list_.push(m); }
  Object.assign(m, { name: cleanName(name, 'Wallpaper'), kind: KINDS[ext], ext, market, updated: Date.now() });
  fs.copyFileSync(file, path.join(dir(), `${m.id}${ext}`));
  store.saveData('wallpapers');
  return { id: m.id, name: m.name };
}
/** Where a wallpaper's file is, to share it. */
function fileOf(id) {
  const p = PRESETS.find((x) => x.id === id);
  if (p) return { id, name: p.name, builtIn: true };
  const m = custom().find((x) => x.id === id);
  return m ? { id, name: m.name, market: m.market, ext: { '.htm': '.html', '.jpeg': '.jpg' }[m.ext] || m.ext, file: path.join(dir(), `${m.id}${m.ext}`) } : null;
}

// Sharing: a wallpaper is one file (HTML, image or video) that "Add from file…" can import.
const safeName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Wallpaper';
function exportInfo(id) {
  const p = PRESETS.find((x) => x.id === id);
  if (p) return { fileName: `${safeName(p.name)}.html`, ext: '.html' };
  const m = custom().find((x) => x.id === id);
  return m ? { fileName: `${safeName(m.name)}${m.ext}`, ext: m.ext } : null;
}
async function exportTo(id, dest) {
  const p = PRESETS.find((x) => x.id === id);
  if (p) return fs.promises.writeFile(dest, p.html);
  const m = custom().find((x) => x.id === id);
  if (!m) throw new Error('No such wallpaper.');
  return fs.promises.copyFile(path.join(dir(), `${m.id}${m.ext}`), dest);
}

function remove(id) {
  const all = custom();
  const i = all.findIndex((m) => m.id === id);
  if (i < 0) return false;
  const [m] = all.splice(i, 1);
  fs.rm(path.join(dir(), `${m.id}${m.ext}`), { force: true }, () => {});
  store.saveData('wallpapers');
  return true;
}

// ---------------------------------------------------------------- aster://wallpaper/<id>[/media]
const html = (body) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP, 'cache-control': 'no-store' } });

async function serve(pathname) {
  const [, id, sub] = pathname.split('/');
  const preset = PRESETS.find((p) => p.id === id);
  if (preset) return html(preset.html);
  const m = previews.get(id) || custom().find((x) => x.id === id);
  if (!m) return new Response('Not found', { status: 404 });
  const file = m.file || path.join(dir(), `${m.id}${m.ext}`);
  if (sub === 'media' && m.kind !== 'html') return net.fetch(pathToFileURL(file).toString());
  if (m.kind === 'html') {
    try { return html(await fs.promises.readFile(file)); } catch { return new Response('Not found', { status: 404 }); }
  }
  const src = `aster://wallpaper/${m.id}/media`;
  const media = m.kind === 'video' ? `<video src="${src}" autoplay muted loop playsinline></video>` : `<img src="${src}" alt="">`;
  return html(doc('body{background:#000}img,video{width:100%;height:100%;object-fit:cover;display:block}', media));
}

module.exports = { preview, importShared, fileOf, list, exists, source, updateHtml, createHtml, importFile, remove, serve, exportInfo, exportTo, PRESETS };
