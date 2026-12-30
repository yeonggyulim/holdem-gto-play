/* 실동작 검증: 로컬(내장 정적 서버) + Playwright Chromium
 * - 모바일 390×844 / 데스크톱 1280×800
 * - 코칭 피드백·핸드 히스토리 복사·포지션 필터·설정 토글·연속 진행
 * - PWA: Service Worker 활성화 → context.setOffline(true) 후 실제 오프라인 새로고침·플레이
 * 사용: node test/browser-check.js   (LIVE_URL=... 지정 시 라이브도 점검)
 */
'use strict';
const pw = require('/workspace/.npm/_npx/fc547a91186bf919/node_modules/playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DIST = path.join(__dirname, '..', 'dist');
const SHOT_DIR = path.join(__dirname, '..', 'screens');
fs.mkdirSync(SHOT_DIR, { recursive: true });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.json': 'application/manifest+json; charset=utf-8', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };

function startServer() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent(req.url.split('?')[0]);
      if (p === '/') p = '/index.html';
      const fp = path.join(DIST, p);
      if (!fp.startsWith(DIST) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(fp).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const results = [];
let failed = 0;
function check(name, cond, detail) {
  results.push({ name, ok: !!cond, detail: detail == null ? '' : String(detail) });
  if (!cond) { failed++; console.log('  ✗ ' + name + (detail != null ? ' — ' + detail : '')); }
}

async function waitHero(page, timeout = 12000) {
  await page.waitForFunction(() => window.__GTO__ && window.__GTO__.phase === 'hero', null, { timeout });
}
async function waitSheet(page, kind, timeout = 5000) {
  await page.waitForFunction((k) => window.__GTO__ && window.__GTO__.sheetKind === k, kind, { timeout });
}
async function snapState(page) {
  return page.evaluate(() => ({
    phase: window.__GTO__.phase, sheet: window.__GTO__.sheetKind,
    over: window.__GTO__.game.isHandOver(), hands: window.__GTO__.S.stats.hands,
    decisions: window.__GTO__.S.stats.decisions, stack: window.__GTO__.S.stats.heroStackU / 2,
    pos: window.__GTO__.game.state ? window.__GTO__.game.state.players[0].pos : null,
    street: window.__GTO__.game.state ? window.__GTO__.game.state.street : null,
    hasPanel: !!window.__GTO__.betPanel
  }));
}
async function checkFeedbackCard(page) {
  return page.evaluate(() => {
    const card = document.querySelector('#sheet .fb-card');
    if (!card) return { ok: false };
    return {
      ok: true,
      grade: !!card.querySelector('.grade'),
      gradeCls: (card.querySelector('.grade') || {}).className || '',
      freq: card.querySelectorAll('.freqbar .freqseg').length,
      legend: (card.querySelector('.freqlegend') || {}).textContent || '',
      stats: card.querySelectorAll('.statgrid .stat').length,
      reasons: card.querySelectorAll('.reasons li').length,
      ev: (card.querySelector('.fb-ev') || {}).textContent || ''
    };
  });
}

// 히어로 기본 액션 클릭: 콜/체크 우선 → 없으면(오픈 스팟) 베팅/레이즈 패널 확정 → 폴드
async function heroDefaultClick(page) {
  const b = await page.$('#actionZone [data-act="call"], #actionZone [data-act="check"]');
  if (b) { await b.click(); await page.waitForTimeout(180); return 'passive'; }
  const o = await page.$('#actionZone [data-act="openbet"]');
  if (o) {
    await o.click(); await page.waitForTimeout(110);
    const c = await page.$('#actionZone [data-act="confirmbet"]');
    if (c) { await c.click(); await page.waitForTimeout(220); return 'agg'; }
  }
  const f = await page.$('#actionZone [data-act="fold"]');
  if (f) { await f.click(); await page.waitForTimeout(180); return 'fold'; }
  return null;
}

// 한 핸드를 끝까지 진행. opts.raise=true면 가능한 첫 결정에서 베팅/레이즈 패널을 열어 사용.
async function playHand(page, opts) {
  opts = opts || {};
  let raised = false, feedbackShown = 0, guard = 0;
  while (guard++ < 120) {
    const s = await snapState(page);
    if (s.sheet === 'handover') {
      const hasNext = await page.$('#sheet [data-act="next-hand"]');
      check('핸드 종료 시트에 다음 핸드 버튼', !!hasNext);
      await page.click('#sheet [data-act="next-hand"]');
      await page.waitForTimeout(120);
      return { ok: true, feedbackShown };
    }
    if (s.sheet === 'feedback') {
      const fc = await checkFeedbackCard(page);
      check('코칭 카드: 등급 배지', fc.ok && fc.grade, fc.gradeCls);
      check('코칭 카드: 추천 빈도 바', fc.ok && fc.freq >= 1, fc.freq);
      check('코칭 카드: 스탯 그리드', fc.ok && fc.stats >= 1, fc.stats);
      check('코칭 카드: 이유 2줄 이상', fc.ok && fc.reasons >= 2, fc.reasons);
      check('코칭 카드: EV 손실 표시', fc.ok && /EV 손실/.test(fc.ev), fc.ev);
      feedbackShown++;
      await page.click('#sheet [data-act="continue"]');
      await page.waitForTimeout(120);
      continue;
    }
    if (s.phase === 'hero') {
      if (opts.raise && !raised) {
        const openBtn = await page.$('#actionZone [data-act="openbet"]');
        if (openBtn) {
          await openBtn.click();
          await page.waitForTimeout(120);
          const panel = await snapState(page);
          check('베팅 패널 열림', panel.hasPanel);
          const chips = await page.$$eval('.quickchips .qchip', (els) => els.map((e) => e.textContent));
          check('베팅 프리셋 칩 4~5개', chips.length >= 4, chips.join(','));
          const hasSlider = await page.$('#betSlider');
          check('베팅 슬라이더 존재', !!hasSlider);
          // 두 번째 프리셋 클릭 후 확정
          await page.click('.quickchips .qchip:nth-child(2)');
          await page.waitForTimeout(80);
          await page.click('#actionZone [data-act="confirmbet"]');
          raised = true;
          await page.waitForTimeout(200);
          continue;
        }
      }
      const did = await heroDefaultClick(page);
      if (did) continue;
    }
    await page.waitForTimeout(130);
  }
  return { ok: false };
}

function attachErrors(page, bucket) {
  page.on('pageerror', (e) => bucket.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') bucket.push('console: ' + m.text()); });
  page.on('requestfailed', (r) => bucket.push('requestfailed: ' + r.url()));
}

(async () => {
  const srv = await startServer();
  const BASE = 'http://127.0.0.1:' + srv.address().port + '/';
  const browser = await pw.chromium.launch();

  /* ============================================================
   * A. 모바일 390×844 — 기본 플레이 · 코칭 · 설정 · PWA
   * ============================================================ */
  const ctxM = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await ctxM.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE.replace(/\/$/, '') });
  const page = await ctxM.newPage();
  const errs = [];
  attachErrors(page, errs);
  const reqs = [];
  page.on('request', (r) => reqs.push(r.url()));
  await page.goto(BASE, { waitUntil: 'networkidle' });

  const meta = await page.evaluate(() => ({
    title: document.title,
    desc: (document.querySelector('meta[name="description"]') || {}).content || '',
    manifest: (document.querySelector('link[rel="manifest"]') || {}).getAttribute('href') || '',
    apple: (document.querySelector('link[rel="apple-touch-icon"]') || {}).getAttribute('href') || '',
    appleCap: (document.querySelector('meta[name="apple-mobile-web-app-capable"]') || {}).content || '',
    appleTitle: (document.querySelector('meta[name="apple-mobile-web-app-title"]') || {}).content || '',
    themeColor: (document.querySelector('meta[name="theme-color"]') || {}).content || '',
    statusBar: (document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]') || {}).content || '',
    og: (document.querySelector('meta[property="og:title"]') || {}).content || ''
  }));
  check('title에 홀덤 GTO', /홀덤 GTO/.test(meta.title), meta.title);
  check('meta description', meta.desc.length > 30);
  check('manifest 링크', meta.manifest === './manifest.json', meta.manifest);
  check('apple-touch-icon 링크(180)', meta.apple === './apple-touch-icon.png', meta.apple);
  check('iOS PWA meta 태그', meta.appleCap === 'yes' && meta.appleTitle === 'GTO 홀덤' && meta.statusBar === 'black-translucent');
  check('theme-color / og:title', !!meta.themeColor && /홀덤 GTO/.test(meta.og));

  // Service Worker 준비 대기
  await page.waitForFunction(() => window.__GTO__ && window.__GTO__.swState.status === 'ready', null, { timeout: 15000 });
  const badge = await page.textContent('#offlineBadge');
  check('오프라인 준비 완료 배지 표시', /오프라인 준비 완료/.test(badge), badge);
  const cacheKeys = await page.evaluate(() => caches.keys());
  check('SW 캐시 생성', cacheKeys.some((k) => k.indexOf('holdem-gto-play-') === 0), cacheKeys.join(','));
  const cachedUrls = await page.evaluate(async () => {
    const keys = await caches.keys();
    const c = await caches.open(keys.find((k) => k.indexOf('holdem-gto-play-') === 0));
    return (await c.keys()).map((r) => new URL(r.url).pathname);
  });
  check('캐시에 index/manifest/sw 아이콘 포함', ['/index.html', '/manifest.json', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'].every((u) => cachedUrls.indexOf(u) >= 0), cachedUrls.join(','));

  // 가로 오버플로 0
  const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, bw: document.body.scrollWidth }));
  check('모바일 가로 오버플로 0', overflow.sw <= overflow.iw && overflow.bw <= overflow.iw, JSON.stringify(overflow));

  await waitHero(page);
  await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-table.png') });
  const btns = await page.$$eval('#actionZone button', (els) => els.map((e) => e.textContent));
  check('히어로 차례 액션 버튼(폴드/콜|체크/레이즈|베팅)', btns.length >= 2, btns.join(' | '));

  // 설정 열기 → 자동 다음 핸드 끄기
  await page.click('#btnSettings');
  await waitSheet(page, 'settings');
  const setHtml = await page.textContent('#sheet');
  check('설정 시트: 코칭 모드·빌런 스타일·포지션·오프라인 안내', /즉시 코칭/.test(setHtml) && /루즈 어그레시브/.test(setHtml) && /포지션 집중/.test(setHtml) && /오프라인 PWA/.test(setHtml));
  await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-settings.png') });
  await page.click('#sheet [data-act="toggle"][data-key="autoNext"]');
  await page.waitForTimeout(100);
  const autoNext = await page.evaluate(() => window.__GTO__.S.settings.autoNext);
  check('자동 다음 핸드 토글 OFF', autoNext === false);
  await page.click('#sheet [data-act="close-sheet"]');
  await page.waitForTimeout(100);
  check('설정 시트 닫힘', (await page.evaluate(() => window.__GTO__.sheetKind)) === null);

  // 베팅 패널 스크린샷을 위해 핸드 하나 진행 중 열기
  let bpShot = false;
  {
    // 현재 히어로 차례: 베팅/레이즈 패널 열어 스크린샷 후 취소
    const openBtn = await page.$('#actionZone [data-act="openbet"]');
    if (openBtn) {
      await openBtn.click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-betpanel.png') });
      bpShot = true;
      await page.click('#actionZone [data-act="cancelbet"]');
      await page.waitForTimeout(100);
    }
  }
  check('베팅 패널 스크린샷', bpShot);

  // 피드백 시트 스크린샷 (첫 결정에서 콜/체크 → 즉시 코칭)
  await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-table-turn.png') });
  await heroDefaultClick(page);
  await waitSheet(page, 'feedback');
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-feedback.png') });
  const fc1 = await checkFeedbackCard(page);
  check('즉시 코칭 카드 표시', fc1.ok && fc1.grade && fc1.freq >= 1 && fc1.stats >= 1 && fc1.reasons >= 2, JSON.stringify(fc1));

  // 핸드 히스토리 복사
  await page.click('#sheet [data-act="copy"]');
  await page.waitForTimeout(250);
  const copied = await page.evaluate(() => window.__lastCopied || '');
  check('핸드 히스토리 복사 텍스트', /\[홀덤 GTO 플레이\] 핸드 #1/.test(copied) && /판정:|GTO 정확도|결과|—/.test(copied) && /에퀴티/.test(copied), copied.slice(0, 80));
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  check('클립보드에 실제 기록', clip === copied && clip.length > 50);
  const toastTxt = await page.textContent('#toast');
  check('복사 토스트 표시', /복사/.test(toastTxt), toastTxt);
  await page.click('#sheet [data-act="continue"]');
  await page.waitForTimeout(150);

  // 핸드 종료까지 진행 + 다음 핸드
  const h1 = await playHand(page);
  check('핸드 종료 → 다음 핸드 진행', h1.ok);
  const stats1 = await page.evaluate(() => window.__GTO__.S.stats);
  check('통계 누적(핸드·결정·등급)', stats1.hands >= 1 && stats1.decisions >= 1 && stats1.grades.reduce((a, b) => a + b, 0) === stats1.decisions, JSON.stringify({ hands: stats1.hands, decisions: stats1.decisions, grades: stats1.grades }));

  // 핸드 종료 시트 스크린샷: 한 핸드 진행하다 handover에서 멈추기
  {
    let guard = 0, shot = false;
    while (guard++ < 80 && !shot) {
      const s = await snapState(page);
      if (s.sheet === 'handover') { await page.waitForTimeout(120); await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-handover.png') }); shot = true; break; }
      if (s.sheet === 'feedback') { await page.click('#sheet [data-act="continue"]'); await page.waitForTimeout(120); continue; }
      if (s.phase === 'hero') {
        await heroDefaultClick(page);
        continue;
      }
      await page.waitForTimeout(110);
    }
    check('핸드 종료 시트 스크린샷', shot);
    if (shot) { await page.click('#sheet [data-act="next-hand"]'); await page.waitForTimeout(150); }
  }

  // 여러 핸드 진행 (레이즈 패널 포함)
  for (let i = 0; i < 3; i++) {
    const r = await playHand(page, { raise: i === 0 });
    check('핸드 연속 진행 #' + (i + 2), r.ok);
  }
  const stats2 = await page.evaluate(() => window.__GTO__.S.stats);
  check('여러 핸드 후 통계 증가', stats2.hands >= 4 && stats2.decisions >= 3, JSON.stringify({ hands: stats2.hands, decisions: stats2.decisions, streak: stats2.streak, best: stats2.bestStreak }));
  const tierTxt = await page.textContent('#tierBadge');
  check('티어 배지 표시', /루키|레귤러|샤크|GTO 마스터/.test(tierTxt), tierTxt);
  const statsRowTxt = await page.textContent('#statsRow');
  check('통계 줄(스택·세션·스트릭·정확도)', /스택/.test(statsRowTxt) && /세션/.test(statsRowTxt) && /정확도/.test(statsRowTxt), statsRowTxt.replace(/\s+/g, ' ').slice(0, 80));
  const overflow2 = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  check('플레이 중 가로 오버플로 0', overflow2.sw <= overflow2.iw, JSON.stringify(overflow2));

  // 설정: 포지션 BTN 고정 + 복기 모드 + 스타일 LAG
  await page.click('#btnSettings');
  await waitSheet(page, 'settings');
  await page.click('#sheet [data-act="set"][data-key="position"][data-val="BTN"]');
  await page.click('#sheet [data-act="set"][data-key="coaching"][data-val="review"]');
  await page.click('#sheet [data-act="set"][data-key="style"][data-val="lag"]');
  await page.waitForTimeout(100);
  const setNow = await page.evaluate(() => ({ ...window.__GTO__.S.settings, style: window.__GTO__.game.style }));
  check('설정 변경 반영(포지션 BTN·복기·LAG)', setNow.position === 'BTN' && setNow.coaching === 'review' && setNow.style === 'lag' && setNow.style === 'lag', JSON.stringify(setNow));
  await page.click('#sheet [data-act="close-sheet"]');
  await page.waitForTimeout(120);
  // 진행 중이던 핸드를 마무리하고, 다음 핸드가 BTN으로 시작되는지 확인 (복기 모드라 시트 없이 진행)
  await playHand(page, {}); // 현재 핸드 종료 → 다음 핸드 자동 시작(BTN)
  await waitHero(page);
  const btnPos = await page.evaluate(() => window.__GTO__.game.state.players[0].pos);
  check('포지션 필터: 히어로 BTN 고정', btnPos === 'BTN', btnPos);
  // 복기 모드: 히어로 결정 후 시트 없이 진행 → 핸드 종료 시트에 복기 카드
  await heroDefaultClick(page);
  const midSheet = await page.evaluate(() => window.__GTO__.sheetKind);
  check('복기 모드: 결정 직후 시트 없음', midSheet === null, String(midSheet));
  {
    let g2 = 0;
    while (g2++ < 80) {
      const sk = await page.evaluate(() => window.__GTO__.sheetKind);
      if (sk === 'handover') break;
      const ph = await page.evaluate(() => window.__GTO__.phase);
      if (ph === 'hero') await heroDefaultClick(page);
      else await page.waitForTimeout(120);
    }
  }
  await page.waitForFunction(() => window.__GTO__.sheetKind === 'handover', null, { timeout: 15000 });
  const hoHtml = await page.textContent('#sheet');
  const hasReview = await page.$('#sheet .fb-card');
  check('복기 모드: 핸드 종료 시트에 복기 카드', !!hasReview && /핸드 복기/.test(hoHtml), hoHtml.slice(0, 60));
  await page.screenshot({ path: path.join(SHOT_DIR, 'mobile-review.png') });
  await page.click('#sheet [data-act="next-hand"]');
  await page.waitForTimeout(150);

  // 설정 되돌리기: random / instant / gto
  await page.click('#btnSettings');
  await waitSheet(page, 'settings');
  await page.click('#sheet [data-act="set"][data-key="position"][data-val="random"]');
  await page.click('#sheet [data-act="set"][data-key="coaching"][data-val="instant"]');
  await page.click('#sheet [data-act="set"][data-key="style"][data-val="gto"]');
  await page.click('#sheet [data-act="close-sheet"]');
  await page.waitForTimeout(100);

  // 사운드 토글 (상단 바)
  await page.click('#btnSound');
  await page.waitForTimeout(100);
  const sndOn = await page.evaluate(() => ({ s: window.__GTO__.S.settings.sound, t: document.querySelector('#btnSound').textContent }));
  check('사운드 토글 ON', sndOn.s === true && sndOn.t === '🔊', JSON.stringify(sndOn));
  await page.click('#btnSound');
  await page.waitForTimeout(80);
  const sndOff = await page.evaluate(() => window.__GTO__.S.settings.sound);
  check('사운드 토글 OFF', sndOff === false);

  // 외부 요청 0
  const external = reqs.filter((u) => !u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:'));
  check('외부 네트워크 요청 0 (오프라인 완결)', external.length === 0, external.slice(0, 3).join(','));

  // 리로드 후 지속성 확인
  const before = await page.evaluate(() => ({ hands: window.__GTO__.S.stats.hands, net: window.__GTO__.S.stats.netBb, dec: window.__GTO__.S.stats.decisions }));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__GTO__ && window.__GTO__.phase === 'hero', null, { timeout: 12000 });
  await page.waitForFunction(() => window.__GTO__.swState.status === 'ready', null, { timeout: 10000 });
  const after = await page.evaluate(() => ({ hands: window.__GTO__.S.stats.hands, net: window.__GTO__.S.stats.netBb, dec: window.__GTO__.S.stats.decisions, saved: !!localStorage.getItem('holdem-gto-play-v1') }));
  check('localStorage 지속(핸드·손익·결정 수)', after.hands === before.hands && after.net === before.net && after.dec === before.dec && after.saved, JSON.stringify({ before, after }));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__GTO__ && window.__GTO__.phase === 'hero', null, { timeout: 12000 });
  await page.waitForFunction(() => window.__GTO__.swState.status === 'ready', null, { timeout: 10000 });
  check('재접속 시 오프라인 배지 유지', /오프라인 준비 완료/.test(await page.textContent('#offlineBadge')));

  check('모바일 콘솔·페이지 에러 0', errs.length === 0, errs.slice(0, 4).join(' | '));
  await ctxM.close();

  /* ============================================================
   * B. 오프라인(비행기 모드) 테스트: SW 캐시 후 setOffline(true) 새로고침
   * ============================================================ */
  const ctxO = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const pageO = await ctxO.newPage();
  const errsO = [];
  attachErrors(pageO, errsO);
  await pageO.goto(BASE, { waitUntil: 'networkidle' });
  await pageO.waitForFunction(() => window.__GTO__ && window.__GTO__.swState.status === 'ready', null, { timeout: 15000 });
  await pageO.waitForFunction(() => window.__GTO__ && window.__GTO__.phase === 'hero', null, { timeout: 12000 });
  check('오프라인 준비: 배지 확인', /오프라인 준비 완료/.test(await pageO.textContent('#offlineBadge')));
  // 오프라인 전환
  await ctxO.setOffline(true);
  errsO.length = 0; // 오프라인 이전 로그 초기화
  let offlineLoadErr = null;
  try {
    await pageO.reload({ waitUntil: 'domcontentloaded', timeout: 15000 });
  } catch (e) { offlineLoadErr = e.message; }
  check('오프라인 새로고침 로드', !offlineLoadErr, offlineLoadErr || '');
  if (!offlineLoadErr) {
    await pageO.waitForFunction(() => window.__GTO__ && window.__GTO__.phase === 'hero', null, { timeout: 12000 });
    check('오프라인에서 앱 실행·히어로 차례 도달', true);
    const offTitle = await pageO.title();
    check('오프라인 문서 제목 정상', /홀덤 GTO/.test(offTitle), offTitle);
    await pageO.waitForFunction(() => window.__GTO__.swState.status === 'ready', null, { timeout: 8000 }).catch(() => {});
    await pageO.waitForTimeout(200);
    const offBadge = await pageO.textContent('#offlineBadge');
    check('오프라인에서도 배지 "오프라인 준비 완료"', /오프라인 준비 완료/.test(offBadge), offBadge);
    await pageO.screenshot({ path: path.join(SHOT_DIR, 'mobile-offline.png') });
    // 오프라인 플레이: 콜/체크 → 즉시 코칭 카드
    const ob = await pageO.$('#actionZone [data-act="call"], #actionZone [data-act="check"], #actionZone [data-act="openbet"]');
    check('오프라인 액션 버튼 존재', !!ob);
    if (ob) {
      await heroDefaultClick(pageO);
      await waitSheet(pageO, 'feedback');
      const fc = await checkFeedbackCard(pageO);
      check('오프라인 코칭 카드 생성', fc.ok && fc.grade && fc.freq >= 1, JSON.stringify(fc));
      await pageO.click('#sheet [data-act="copy"]');
      await pageO.waitForTimeout(200);
      const copied = await pageO.evaluate(() => window.__lastCopied || '');
      check('오프라인에서 핸드 히스토리 생성', /\[홀덤 GTO 플레이\]/.test(copied));
      await pageO.click('#sheet [data-act="continue"]');
      await pageO.waitForTimeout(150);
      await playHand(pageO, {});
      const stO = await pageO.evaluate(() => window.__GTO__.S.stats);
      check('오프라인에서 핸드 완료·통계 증가', stO.hands >= 1 && stO.decisions >= 1, JSON.stringify({ h: stO.hands, d: stO.decisions }));
    }
    // 오프라인 중 새 핸드 한 개 더 (다음 핸드 버튼은 playHand에서 처리)
    await waitHero(pageO);
    const sO2 = await pageO.evaluate(() => window.__GTO__.S.stats.hands);
    check('오프라인에서 다음 핸드 시작됨', sO2 >= 1, sO2);
    const man = await pageO.evaluate(() => fetch('./manifest.json').then((r) => r.status).catch(() => -1));
    check('오프라인에서 manifest 요청 200 (캐시)', man === 200, man);
    const overflowO = await pageO.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    check('오프라인 가로 오버플로 0', overflowO);
  }
  const realErrsO = errsO.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e));
  check('오프라인 콘솔·페이지 에러 0', realErrsO.length === 0, realErrsO.slice(0, 4).join(' | '));
  await ctxO.setOffline(false);
  await ctxO.close();

  /* ============================================================
   * C. 데스크톱 1280×800
   * ============================================================ */
  const ctxD = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const pageD = await ctxD.newPage();
  const errsD = [];
  attachErrors(pageD, errsD);
  await pageD.goto(BASE, { waitUntil: 'networkidle' });
  await pageD.waitForFunction(() => window.__GTO__ && window.__GTO__.phase === 'hero', null, { timeout: 12000 });
  await pageD.waitForFunction(() => window.__GTO__.swState.status === 'ready', null, { timeout: 12000 });
  await pageD.waitForTimeout(250);
  await pageD.screenshot({ path: path.join(SHOT_DIR, 'desktop-table.png') });
  const ovD = await pageD.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, sh: document.documentElement.scrollHeight, ih: window.innerHeight }));
  check('데스크톱 가로 오버플로 0', ovD.sw <= ovD.iw, JSON.stringify(ovD));
  // 설정에서 자동 다음 핸드 끄기
  await pageD.click('#btnSettings');
  await waitSheet(pageD, 'settings');
  await pageD.click('#sheet [data-act="toggle"][data-key="autoNext"]');
  await pageD.click('#sheet [data-act="close-sheet"]');
  await pageD.waitForTimeout(100);
  await heroDefaultClick(pageD);
  await waitSheet(pageD, 'feedback');
  await pageD.waitForTimeout(200);
  await pageD.screenshot({ path: path.join(SHOT_DIR, 'desktop-feedback.png') });
  const fcD = await checkFeedbackCard(pageD);
  check('데스크톱 코칭 카드', fcD.ok && fcD.grade);
  await pageD.click('#sheet [data-act="continue"]');
  await pageD.waitForTimeout(150);
  check('데스크톱 콘솔·페이지 에러 0', errsD.length === 0, errsD.slice(0, 3).join(' | '));
  await ctxD.close();

  await browser.close();
  srv.close();

  /* ---------- 결과 저장 ---------- */
  const total = results.length, passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(SHOT_DIR, 'browser-check-result.json'), JSON.stringify({ total, passed, failed: total - passed, results }, null, 2));
  console.log('\n=== RESULT: ' + passed + '/' + total + ' passed, ' + (total - passed) + ' failed ===');
  if (failed) process.exit(1);
})().catch((e) => { console.error(e); process.exit(2); });
