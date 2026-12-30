/* 라이브 배포 URL 검증: HTTP 200 · PWA 파일 · Service Worker 활성화 → 오프라인 새로고침 · 실제 플레이
 * 사용: node test/live-check.js [https://holdem-gto-play.netlify.app]
 */
'use strict';
const pw = require('/workspace/.npm/_npx/fc547a91186bf919/node_modules/playwright');
const fs = require('fs');
const path = require('path');

const URL = (process.argv[2] || process.env.LIVE_URL || 'https://holdem-gto-play.netlify.app').replace(/\/+$/, '') + '/';
const SHOT_DIR = path.join(__dirname, '..', 'screens');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const results = [];
let failed = 0;
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail: detail == null ? '' : String(detail) });
  if (!cond) { failed++; console.log('  ✗ ' + name + (detail != null ? ' — ' + detail : '')); }
  else console.log('  ✓ ' + name);
}
async function heroClick(page) {
  const b = await page.$('#actionZone [data-act="call"], #actionZone [data-act="check"]');
  if (b) { await b.click(); await page.waitForTimeout(200); return 'passive'; }
  const o = await page.$('#actionZone [data-act="openbet"]');
  if (o) {
    await o.click(); await page.waitForTimeout(120);
    const c = await page.$('#actionZone [data-act="confirmbet"]');
    if (c) { await c.click(); await page.waitForTimeout(250); return 'agg'; }
  }
  const f = await page.$('#actionZone [data-act="fold"]');
  if (f) { await f.click(); await page.waitForTimeout(200); return 'fold'; }
  return null;
}

(async () => {
  // 1) HTTP 상태 점검
  for (const p of ['', 'sw.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'robots.txt', 'sitemap.xml']) {
    const res = await fetch(URL + p);
    check('HTTP 200 ' + (p || '/'), res.status === 200, res.status + ' ' + res.headers.get('content-type'));
  }
  const html = await (await fetch(URL)).text();
  check('라이브 HTML에 canonical·og:url', html.indexOf('<link rel="canonical" href="' + URL + '"') >= 0 && html.indexOf('og:url" content="' + URL + '"') >= 0);
  check('라이브 HTML에 PWA 메타(manifest·apple-touch-icon)', html.indexOf('rel="manifest"') >= 0 && html.indexOf('apple-touch-icon') >= 0);
  const man = await (await fetch(URL + 'manifest.json')).json();
  check('manifest: standalone·아이콘 3종', man.display === 'standalone' && man.icons.length >= 3 && !!man.short_name, man.display + ' / ' + man.short_name);

  const browser = await pw.chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__GTO__ && window.__GTO__.phase === 'hero', null, { timeout: 15000 });
  await page.waitForFunction(() => window.__GTO__.swState.status === 'ready', null, { timeout: 15000 });
  const badge = await page.textContent('#offlineBadge');
  check('라이브: SW 활성화 → "오프라인 준비 완료" 배지', /오프라인 준비 완료/.test(badge), badge);
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    const k = keys.find((x) => x.indexOf('holdem-gto-play-') === 0);
    const c = await caches.open(k);
    return { key: k, paths: (await c.keys()).map((r) => new URL(r.url).pathname) };
  });
  check('라이브: 캐시에 index/manifest/아이콘 저장', ['/index.html', '/manifest.json', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'].every((u) => cached.paths.indexOf(u) >= 0), cached.key + ' → ' + cached.paths.join(','));
  await page.screenshot({ path: path.join(SHOT_DIR, 'live-mobile-online.png') });

  // 2) 라이브에서 실제 한 결정
  await heroClick(page);
  await page.waitForFunction(() => window.__GTO__.sheetKind === 'feedback', null, { timeout: 5000 });
  const fc = await page.evaluate(() => {
    const card = document.querySelector('#sheet .fb-card');
    return { ok: !!card, grade: !!card.querySelector('.grade'), freq: card.querySelectorAll('.freqbar .freqseg').length, reasons: card.querySelectorAll('.reasons li').length };
  });
  check('라이브: 즉시 코칭 카드 표시', fc.ok && fc.grade && fc.freq >= 1 && fc.reasons >= 2, JSON.stringify(fc));
  await page.screenshot({ path: path.join(SHOT_DIR, 'live-mobile-feedback.png') });
  await page.click('#sheet [data-act="continue"]');
  await page.waitForTimeout(200);

  // 3) 오프라인(비행기 모드) 새로고침 — 라이브 URL 그대로
  const errsBefore = errs.length;
  await ctx.setOffline(true);
  let reloadErr = null;
  try { await page.reload({ waitUntil: 'domcontentloaded', timeout: 20000 }); } catch (e) { reloadErr = e.message; }
  check('라이브 오프라인 새로고침 로드', !reloadErr, reloadErr || '');
  if (!reloadErr) {
    await page.waitForFunction(() => window.__GTO__ && window.__GTO__.phase === 'hero', null, { timeout: 15000 });
    check('라이브 오프라인: 앱 실행·히어로 차례 도달', true);
    await page.waitForFunction(() => window.__GTO__.swState.status === 'ready', null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(300);
    const ob = await page.textContent('#offlineBadge');
    check('라이브 오프라인: "오프라인 준비 완료" 배지', /오프라인 준비 완료/.test(ob), ob);
    const swStatus = await page.evaluate(() => fetch('./sw.js').then((r) => r.status).catch(() => -1));
    check('라이브 오프라인: sw.js 캐시 응답 200', swStatus === 200, swStatus);
    await page.screenshot({ path: path.join(SHOT_DIR, 'live-mobile-offline.png') });
    await heroClick(page);
    await page.waitForFunction(() => window.__GTO__.sheetKind === 'feedback', null, { timeout: 5000 });
    const fc2 = await page.evaluate(() => !!document.querySelector('#sheet .fb-card .grade'));
    check('라이브 오프라인: 코칭 카드 정상 생성', fc2);
    await page.click('#sheet [data-act="continue"]');
    // 핸드가 끝날 때까지 진행
    let guard = 0;
    while (guard++ < 80) {
      const s = await page.evaluate(() => ({ phase: window.__GTO__.phase, sheet: window.__GTO__.sheetKind }));
      if (s.sheet === 'handover') { await page.click('#sheet [data-act="next-hand"]'); break; }
      if (s.sheet === 'feedback') { await page.click('#sheet [data-act="continue"]'); await page.waitForTimeout(120); continue; }
      if (s.phase === 'hero') { await heroClick(page); continue; }
      await page.waitForTimeout(150);
    }
    const st = await page.evaluate(() => window.__GTO__.S.stats);
    check('라이브 오프라인: 핸드 완료·통계 저장', st.hands >= 1 && st.decisions >= 1, JSON.stringify({ hands: st.hands, decisions: st.decisions }));
  }
  const offlineErrs = errs.slice(errsBefore).filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e));
  check('라이브 오프라인: 콘솔·페이지 에러 0', offlineErrs.length === 0, offlineErrs.slice(0, 3).join(' | '));
  const onlineErrs = errs.slice(0, errsBefore);
  check('라이브 온라인: 콘솔·페이지 에러 0', onlineErrs.length === 0, onlineErrs.slice(0, 3).join(' | '));

  await ctx.setOffline(false);
  await browser.close();
  const total = results.length, passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(SHOT_DIR, 'live-check-result.json'), JSON.stringify({ url: URL, total, passed, failed: total - passed, results }, null, 2));
  console.log('\n=== LIVE RESULT: ' + passed + '/' + total + ' passed ===');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(2); });
