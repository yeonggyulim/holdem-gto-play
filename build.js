/* 단일 index.html + PWA 자산 빌드
 * 사용: node build.js [https://사이트주소]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const root = __dirname;
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const url = String(process.argv[2] || process.env.SITE_URL || '').replace(/\/+$/, '');
const tpl = read('src/template.html');
const css = read('src/styles.css');
const engine = read('src/engine.js');
const app = read('src/app.js');

if (/<\/script/i.test(engine) || /<\/script/i.test(app)) {
  throw new Error('인라인 스크립트에 </script> 문자열이 있습니다.');
}
if (/https?:\/\//.test(css.replace(/\/\*[\s\S]*?\*\//g, ''))) {
  throw new Error('CSS에 외부 URL 참조가 있습니다(오프라인 원칙 위반).');
}

const headExtra = url
  ? [`<link rel="canonical" href="${url}/" />`, `<meta property="og:url" content="${url}/" />`].join('\n  ')
  : '';

let html = tpl
  .replace('<!--HEAD_EXTRA-->', () => headExtra)
  .replace('{{STYLES}}', () => css)
  .replace('{{ENGINE}}', () => engine)
  .replace('{{APP}}', () => app);

if (/\{\{(STYLES|ENGINE|APP)\}\}/.test(html)) throw new Error('치환되지 않은 플레이스홀더가 남았습니다.');

const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'index.html'), html);

const hash = crypto.createHash('sha1').update(html).digest('hex').slice(0, 8);
const sw = read('src/sw.js').replace('__BUILD__', hash);
fs.writeFileSync(path.join(dist, 'sw.js'), sw);
fs.copyFileSync(path.join(root, 'src/manifest.json'), path.join(dist, 'manifest.json'));

for (const f of ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png']) {
  const srcIcon = path.join(root, 'src/icons', f);
  if (!fs.existsSync(srcIcon)) throw new Error('아이콘 누락: ' + srcIcon + ' (tools/make_icons.js 먼저 실행)');
  fs.copyFileSync(srcIcon, path.join(dist, f));
}

fs.writeFileSync(path.join(dist, 'robots.txt'), url ? `User-agent: *\nAllow: /\n\nSitemap: ${url}/sitemap.xml\n` : 'User-agent: *\nAllow: /\n');

const sitemapPath = path.join(dist, 'sitemap.xml');
if (url) {
  fs.writeFileSync(
    sitemapPath,
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `  <url><loc>${url}/</loc><changefreq>monthly</changefreq><priority>1.0</priority></url>\n</urlset>\n`
  );
} else if (fs.existsSync(sitemapPath)) {
  fs.unlinkSync(sitemapPath);
}

console.log('built dist/index.html — ' + (Buffer.byteLength(html) / 1024).toFixed(1) + 'KB · sw cache=' + hash + (url ? ' · url=' + url : ' · canonical 없음'));
console.log('dist:', fs.readdirSync(dist).join(', '));
