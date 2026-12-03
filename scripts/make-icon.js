// Renders build/icon.png (1024x1024): warm rounded square with a white four-point spark.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const N = 1024, SS = 3;
const buf = Buffer.alloc(N * N * 4);
const R = N * 0.225, M = N * 0.06; // corner radius, margin
function inRoundRect(x, y) {
  const lo = M, hi = N - M;
  if (x < lo || x > hi || y < lo || y > hi) return false;
  const cx = Math.min(Math.max(x, lo + R), hi - R), cy = Math.min(Math.max(y, lo + R), hi - R);
  return (x - cx) ** 2 + (y - cy) ** 2 <= R * R;
}
function inSpark(x, y) { // astroid |x|^(2/3)+|y|^(2/3) <= r^(2/3)
  const r = N * 0.30, dx = Math.abs(x - N / 2) / r, dy = Math.abs(y - N / 2) / r;
  return Math.cbrt(dx * dx) + Math.cbrt(dy * dy) <= 1;
}
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    let bg = 0, fg = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const px = x + (sx + 0.5) / SS, py = y + (sy + 0.5) / SS;
      if (inRoundRect(px, py)) { bg++; if (inSpark(px, py)) fg++; }
    }
    const a = bg / (SS * SS), f = bg ? fg / bg : 0;
    const t = y / N; // vertical gradient
    const br = 226 - 30 * t, bgc = 128 - 36 * t, bb = 92 - 34 * t;
    const i = (y * N + x) * 4;
    buf[i] = Math.round(br + (255 - br) * f);
    buf[i + 1] = Math.round(bgc + (250 - bgc) * f);
    buf[i + 2] = Math.round(bb + (244 - bb) * f);
    buf[i + 3] = Math.round(a * 255);
  }
}
const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) { raw[y * (N * 4 + 1)] = 0; buf.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4); }
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
const out = path.join(__dirname, '..', 'build', 'icon.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, png);
console.log('wrote', out, png.length, 'bytes');
