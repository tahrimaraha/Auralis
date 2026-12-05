import { loadPng, savePng } from './extract-lib.mjs';
import { PNG } from 'pngjs';
import fs from 'node:fs';
const [dir, out, bgHex = '3a7bd5'] = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
const imgs = files.map((f) => loadPng(`${dir}/${f}`));
const cols = 5, cw = Math.max(...imgs.map((i) => i.width)) + 10, ch = Math.max(...imgs.map((i) => i.height)) + 10;
const rows = Math.ceil(imgs.length / cols);
const m = new PNG({ width: cols * cw, height: rows * ch });
const bg = [0, 2, 4].map((i) => parseInt(bgHex.slice(i, i + 2), 16));
for (let i = 0; i < m.width * m.height; i++) { m.data[i * 4] = bg[0]; m.data[i * 4 + 1] = bg[1]; m.data[i * 4 + 2] = bg[2]; m.data[i * 4 + 3] = 255; }
imgs.forEach((im, n) => {
  const ox = (n % cols) * cw + 5, oy = Math.floor(n / cols) * ch + 5;
  for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
    const s = (y * im.width + x) * 4, a = im.data[s + 3] / 255; if (!a) continue;
    const d = ((oy + y) * m.width + ox + x) * 4;
    for (let c = 0; c < 3; c++) m.data[d + c] = im.data[s + c] * a + m.data[d + c] * (1 - a);
  }
});
savePng(out, m); console.log(files.join(' '));
