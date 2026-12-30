/* PWA 아이콘 생성 (Playwright Chromium으로 SVG → PNG 렌더)
 * 실행: node tools/make_icons.js  → src/icons/{icon-512,icon-192,apple-touch-icon}.png
 */
'use strict';
const pw = require('/workspace/.npm/_npx/fc547a91186bf919/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, '..', 'src', 'icons');
fs.mkdirSync(OUT, { recursive: true });

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%">
  <defs>
    <radialGradient id="bg" cx="50%" cy="36%" r="78%">
      <stop offset="0" stop-color="#22865b"/>
      <stop offset="0.45" stop-color="#125a3a"/>
      <stop offset="1" stop-color="#06170f"/>
    </radialGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff4c9"/>
      <stop offset="0.42" stop-color="#eccb72"/>
      <stop offset="1" stop-color="#a67c1a"/>
    </linearGradient>
    <filter id="sh" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="8" stdDeviation="10" flood-color="#000" flood-opacity="0.45"/>
    </filter>
  </defs>
  <rect width="512" height="512" fill="url(#bg)"/>
  <g opacity="0.5">
    <circle cx="256" cy="256" r="236" fill="none" stroke="#ffffff" stroke-opacity="0.06" stroke-width="2"/>
  </g>
  <rect x="24" y="24" width="464" height="464" rx="92" fill="none" stroke="#6f5322" stroke-width="20"/>
  <rect x="24" y="24" width="464" height="464" rx="92" fill="none" stroke="url(#gold)" stroke-width="9"/>
  <g filter="url(#sh)">
    <path d="M256 86 C 250 86 244 89 240 95 C 206 142 148 186 116 232 C 90 270 96 316 130 334 C 156 348 190 340 208 314 C 214 305 218 295 220 285 C 222 322 212 356 190 384 L 322 384 C 300 356 290 322 292 285 C 294 295 298 305 304 314 C 322 340 356 348 382 334 C 416 316 422 270 396 232 C 364 186 306 142 272 95 C 268 89 262 86 256 86 Z" fill="url(#gold)"/>
  </g>
  <text x="256" y="462" font-family="Arial, Helvetica, 'DejaVu Sans', sans-serif" font-size="58" font-weight="900" fill="#f5d48a" text-anchor="middle" letter-spacing="9">GTO</text>
</svg>`;

const page_html = (size) => `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:${size}px;height:${size}px;overflow:hidden;background:#06170f;}svg{display:block}</style></head><body>${svg}</body></html>`;

(async () => {
  const browser = await pw.chromium.launch();
  const targets = [['icon-512.png', 512], ['icon-192.png', 192], ['apple-touch-icon.png', 180]];
  for (const [name, size] of targets) {
    const ctx = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    await page.setContent(page_html(size), { waitUntil: 'load' });
    await page.screenshot({ path: path.join(OUT, name), clip: { x: 0, y: 0, width: size, height: size } });
    await ctx.close();
    console.log('wrote', name, size + 'x' + size);
  }
  await browser.close();
})();
