/* 홀덤 GTO 플레이 — Service Worker (오프라인 PWA)
 * 앱 전체(단일 HTML·매니페스트·아이콘)를 첫 방문에 캐시하고,
 * 내비게이션은 network-first → 실패 시 캐시된 index.html로 오프라인 동작.
 */
var CACHE = 'holdem-gto-play-__BUILD__';
var ASSETS = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(ASSETS); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k.indexOf('holdem-gto-play-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return; // 외부 요청은 그대로 네트워크로

  // Netlify가 자동 삽입하는 스크립트(/.netlify/scripts/hud) → 오프라인에서도 콘솔 에러 없이 빈 응답
  if (url.pathname.indexOf('/.netlify/') === 0) {
    e.respondWith(new Response('', { status: 200, headers: { 'Content-Type': 'application/javascript' } }));
    return;
  }

  // 페이지 내비게이션: 네트워크 우선, 실패하면 캐시된 index.html
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(function (res) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put('./index.html', copy); });
        return res;
      }).catch(function () {
        return caches.match('./index.html').then(function (r) { return r || caches.match('./'); });
      })
    );
    return;
  }

  // 정적 자산: 캐시 우선 + 백그라운드 갱신(stale-while-revalidate)
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then(function (cached) {
      if (cached) {
        fetch(req).then(function (res) {
          if (res && res.ok) { var cp = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, cp); }); }
        }).catch(function () {});
        return cached;
      }
      return fetch(req).then(function (res) {
        if (res && res.ok) { var cp = res.clone(); caches.open(CACHE).then(function (c) { c.put(req, cp); }); }
        return res;
      }).catch(function () { return caches.match('./index.html'); });
    })
  );
});
