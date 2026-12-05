// Copies the built-in pets into the extension so browser pets work even
// when the desktop app is closed. Run after `npm run sprites`.
import fs from 'node:fs';
import path from 'node:path';
import { loadPng, savePng, scale } from './extract-lib.mjs';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'extension/assets');
fs.mkdirSync(out, { recursive: true });
for (const id of ['kiara', 'eren']) {
  for (const f of ['atlas.png', 'pet.json', 'portrait.png']) fs.copyFileSync(path.join(root, 'assets/pets', id, f), path.join(out, `${id}-${f}`));
}
const portrait = loadPng(path.join(root, 'assets/pets/kiara/portrait.png'));
for (const size of [32, 128]) savePng(path.join(out, `icon-${size}.png`), scale(portrait, size / Math.max(portrait.width, portrait.height)));
console.log('extension assets updated');
