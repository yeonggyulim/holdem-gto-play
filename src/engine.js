/* 홀덤 GTO 플레이 — 코어 엔진 (브라우저/Node 공용, 외부 의존성 0)
 * 6-Max 100bb No-Limit Hold'em: 프리플랍 근사 GTO 차트 + 실시간 몬테카를로 에퀴티 +
 * 팟 오즈 / MDF / 블러프 비율 / 보드 텍스처 / 블로커 계산 + 핸드 진행 + 즉시 코칭 평가.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.GTOEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ============================================================
   * 1. 카드 & 상수
   * ============================================================ */
  const RANK_CH = '23456789TJQKA'; // index 0..12 → 2..A
  const SUIT_CH = 'shdc'; // 0=♠ 1=♥ 2=♦ 3=♣
  const SUIT_SYM = ['♠', '♥', '♦', '♣'];
  const ORDER = 'AKQJT98765432'; // 핸드 표기용 (A=0)
  const RANK_NAME = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const CAT_NAME = ['하이카드', '원페어', '투페어', '트립스', '스트레이트', '플러시', '풀하우스', '포카드', '스트레이트 플러시'];
  const POS_NAMES = ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO']; // offset from button
  const SEATS = 6;
  const HALF = 2; // 1bb = 2 units
  const START_STACK_U = 200; // 100bb
  const SB_U = 1, BB_U = 2;

  function cardId(str) {
    if (typeof str === 'number') return str;
    const s = String(str).trim();
    let rk, su;
    if (s.length === 3 && s.slice(0, 2) === '10') { rk = 'T'; su = s[2]; }
    else { rk = s[0].toUpperCase(); su = s[1]; }
    const r = RANK_CH.indexOf(rk);
    const u = SUIT_CH.indexOf(su.toLowerCase());
    if (r < 0 || u < 0) throw new Error('잘못된 카드: ' + str);
    return r * 4 + u;
  }
  function cardStr(c) { return RANK_CH[c >> 2] + SUIT_CH[c & 3]; }
  function cardLabel(c) { return (c >> 2) === 8 ? '10' + SUIT_SYM[c & 3] : RANK_CH[c >> 2] + SUIT_SYM[c & 3]; }
  function cardsStr(arr) { return arr.map(cardLabel).join(' '); }
  function fullDeck() { const d = []; for (let i = 0; i < 52; i++) d.push(i); return d; }

  /* ============================================================
   * 2. 핸드 평가기 (5~7장)
   * ============================================================ */
  const STRAIGHT_HI = new Int8Array(8192); // 13-bit rank mask → 스트레이트 최고 랭크 idx(3..12), 없으면 0
  (function () {
    const wheel = (1 << 12) | 0b1111; // A,2,3,4,5
    for (let m = 0; m < 8192; m++) {
      let hi = 0;
      for (let h = 12; h >= 4; h--) {
        const need = 0b11111 << (h - 4);
        if ((m & need) === need) { hi = h; break; }
      }
      if (!hi && (m & wheel) === wheel) hi = 3; // 5-high
      STRAIGHT_HI[m] = hi;
    }
  })();
  const P15 = [1, 15, 225, 3375, 50625];
  function pack5(a, b, c, d, e) { return ((((a * 15 + b) * 15 + c) * 15 + d) * 15 + e); }

  const _cnt = new Uint8Array(13);
  // cards: 배열(5~7장, 카드 id)
  function evaluate(cards) {
    const n = cards.length;
    const cnt = _cnt; cnt.fill(0);
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, c0 = 0, c1 = 0, c2 = 0, c3 = 0;
    for (let i = 0; i < n; i++) {
      const c = cards[i]; const r = c >> 2, s = c & 3;
      cnt[r]++;
      if (s === 0) { s0 |= 1 << r; c0++; }
      else if (s === 1) { s1 |= 1 << r; c1++; }
      else if (s === 2) { s2 |= 1 << r; c2++; }
      else { s3 |= 1 << r; c3++; }
    }
    // 스트레이트 플러시
    let flushMask = 0, flushSuit = -1;
    if (c0 >= 5) { flushSuit = 0; flushMask = s0; }
    else if (c1 >= 5) { flushSuit = 1; flushMask = s1; }
    else if (c2 >= 5) { flushSuit = 2; flushMask = s2; }
    else if (c3 >= 5) { flushSuit = 3; flushMask = s3; }
    if (flushSuit >= 0) {
      const sf = STRAIGHT_HI[flushMask];
      if (sf) return 8 * 1e6 + sf;
    }
    let mask = 0;
    let quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
    for (let r = 12; r >= 0; r--) {
      const k = cnt[r];
      if (k) {
        mask |= 1 << r;
        if (k === 4) quad = r;
        else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
        else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
      }
    }
    if (quad >= 0) {
      let kicker = 0;
      for (let r = 12; r >= 0; r--) if (r !== quad && cnt[r]) { kicker = r; break; }
      return 7 * 1e6 + quad * 15 + kicker;
    }
    if (t1 >= 0 && (p1 >= 0 || t2 >= 0)) {
      const pair = p1 >= 0 ? p1 : t2;
      return 6 * 1e6 + t1 * 15 + pair;
    }
    if (flushSuit >= 0) {
      const top = [];
      for (let r = 12; r >= 0 && top.length < 5; r--) if (flushMask & (1 << r)) top.push(r);
      return 5 * 1e6 + pack5(top[0], top[1], top[2], top[3], top[4]);
    }
    if (mask) {
      const st = STRAIGHT_HI[mask];
      if (st) return 4 * 1e6 + st;
    }
    if (t1 >= 0) {
      const k = [];
      for (let r = 12; r >= 0 && k.length < 2; r--) if (r !== t1 && cnt[r]) k.push(r);
      return 3 * 1e6 + pack5(t1, k[0] || 0, k[1] || 0, 0, 0);
    }
    if (p1 >= 0 && p2 >= 0) {
      let k = 0;
      for (let r = 12; r >= 0; r--) if (r !== p1 && r !== p2 && cnt[r]) { k = r; break; }
      return 2 * 1e6 + pack5(p1, p2, k, 0, 0);
    }
    if (p1 >= 0) {
      const k = [];
      for (let r = 12; r >= 0 && k.length < 3; r--) if (r !== p1 && cnt[r]) k.push(r);
      return 1 * 1e6 + pack5(p1, k[0] || 0, k[1] || 0, k[2] || 0, 0);
    }
    const top = [];
    for (let r = 12; r >= 0 && top.length < 5; r--) if (cnt[r]) top.push(r);
    return pack5(top[0] || 0, top[1] || 0, top[2] || 0, top[3] || 0, top[4] || 0);
  }
  function catOf(score) { return Math.floor(score / 1e6); }
  function decodeScore(score) {
    const cat = catOf(score);
    let v = score - cat * 1e6;
    const dig = [0, 0, 0, 0, 0];
    if (cat === 4 || cat === 8) { dig[0] = v; return { cat, d: dig }; }
    for (let i = 4; i >= 0; i--) { dig[i] = Math.floor(v / P15[4 - i]) % 15; }
    return { cat, d: dig };
  }
  function handName(score) {
    const { cat, d } = decodeScore(score);
    const nm = (i) => RANK_NAME[d[i]] || '';
    switch (cat) {
      case 0: return nm(0) + ' 하이';
      case 1: return nm(0) + ' 원페어';
      case 2: return nm(0) + '·' + nm(1) + ' 투페어';
      case 3: return nm(0) + ' 트립스';
      case 4: return nm(0) + ' 하이 스트레이트';
      case 5: return nm(0) + ' 하이 플러시';
      case 6: return nm(0) + ' 풀 오브 ' + nm(1);
      case 7: return nm(0) + ' 포카드';
      case 8: return nm(0) + ' 하이 스트레이트 플러시';
    }
    return '';
  }
  function bestHandName(hole, board) {
    const sc = evaluate([hole[0], hole[1]].concat(board));
    return handName(sc);
  }

  /* ============================================================
   * 3. 핸드 키(169) & 콤보(1326)
   * ============================================================ */
  const ALL_KEYS = new Array(169);
  const KEY_IDX = Object.create(null);
  for (let i = 0; i < 13; i++) {
    for (let j = 0; j < 13; j++) {
      const a = ORDER[i], b = ORDER[j];
      let k;
      if (i === j) k = a + a;
      else if (i < j) k = a + b + 's';
      else k = b + a + 'o';
      ALL_KEYS[i * 13 + j] = k;
      KEY_IDX[k] = i * 13 + j;
    }
  }
  const KEY_COMBOS = new Uint8Array(169);
  for (let i = 0; i < 13; i++) for (let j = 0; j < 13; j++) {
    KEY_COMBOS[i * 13 + j] = i === j ? 6 : (i < j ? 4 : 12);
  }
  function keyFromCards(c1, c2) {
    const o1 = 12 - (c1 >> 2), o2 = 12 - (c2 >> 2);
    if (o1 === o2) return o1 * 13 + o1;
    const hi = Math.min(o1, o2), lo = Math.max(o1, o2);
    const suited = (c1 & 3) === (c2 & 3);
    return suited ? hi * 13 + lo : lo * 13 + hi;
  }
  function handKey(c1, c2) { return ALL_KEYS[keyFromCards(c1, c2)]; }

  const N_COMBOS = 1326;
  const COMBO_A = new Uint8Array(N_COMBOS);
  const COMBO_B = new Uint8Array(N_COMBOS);
  const COMBO_K = new Uint8Array(N_COMBOS);
  (function () {
    let n = 0;
    for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) {
      COMBO_A[n] = a; COMBO_B[n] = b; COMBO_K[n] = keyFromCards(a, b); n++;
    }
  })();

  /* ============================================================
   * 4. 레인지 파서 & 프리플랍 GTO 차트
   * ============================================================ */
  function expandToken(token) {
    let m;
    token = token.replace(/\s+/g, '');
    if ((m = token.match(/^([2-9TJQKA])([2-9TJQKA])([so]?)-([2-9TJQKA])([2-9TJQKA])([so]?)$/))) {
      const h1 = m[1], l1 = m[2], h2 = m[4], l2 = m[5];
      const out = [];
      if (h1 === l1 && h2 === l2) {
        const pa = ORDER.indexOf(h1), pb = ORDER.indexOf(h2);
        const lo = Math.min(pa, pb), hi = Math.max(pa, pb);
        for (let i = lo; i <= hi; i++) out.push(ORDER[i] + ORDER[i]);
        return out;
      }
      const ia = ORDER.indexOf(h1), ib = ORDER.indexOf(l1);
      const ja = ORDER.indexOf(h2), jb = ORDER.indexOf(l2);
      const suffix = m[3] || m[6] || 's';
      if (h1 === h2) {
        const lo = Math.min(ib, jb), hi = Math.max(ib, jb);
        for (let k = lo; k <= hi; k++) out.push(h1 + ORDER[k] + suffix);
        return out;
      }
      if (l1 === l2) {
        const lo = Math.min(ia, ja), hi = Math.max(ia, ja);
        for (let k = lo; k <= hi; k++) out.push(ORDER[k] + l1 + suffix);
        return out;
      }
      if (ia - ib === ja - jb) {
        const dir = ja > ia ? 1 : -1;
        let ca = ia, cb = ib;
        for (let g = 0; g < 26; g++) {
          out.push(ORDER[ca] + ORDER[cb] + suffix);
          if (ca === ja) break;
          ca += dir; cb += dir;
        }
        return out;
      }
      throw new Error('지원하지 않는 범위 표기: ' + token);
    }
    if ((m = token.match(/^([2-9TJQKA])([2-9TJQKA])([so]?)\+$/))) {
      const ph = m[1], pl = m[2], ps = m[3];
      const res = [];
      if (ph === pl) {
        const st = ORDER.indexOf(ph);
        for (let q = st; q >= 0; q--) res.push(ORDER[q] + ORDER[q]);
        return res;
      }
      const hiIdx = ORDER.indexOf(ph), loIdx = ORDER.indexOf(pl);
      if (loIdx <= hiIdx) throw new Error('잘못된 + 표기: ' + token);
      const suf = ps || 's';
      for (let r = loIdx; r > hiIdx; r--) res.push(ph + ORDER[r] + suf);
      return res;
    }
    if ((m = token.match(/^([2-9TJQKA])([2-9TJQKA])([so]?)$/))) {
      const a = m[1], b = m[2], s = m[3];
      if (a === b) { if (s) throw new Error('페어에 s/o 불가: ' + token); return [a + a]; }
      const first = ORDER.indexOf(a) < ORDER.indexOf(b) ? a : b;
      const second = ORDER.indexOf(a) < ORDER.indexOf(b) ? b : a;
      if (!s) return [first + second + 's', first + second + 'o'];
      return [first + second + s];
    }
    throw new Error('잘못된 범위 표기: ' + token);
  }
  // "AJo+, KJo:0.35, ..." → Map(key → weight)
  function parseRange(spec) {
    const out = Object.create(null);
    String(spec || '').split(',').forEach(function (raw) {
      let t = raw.trim();
      if (!t) return;
      let w = 1;
      const ci = t.indexOf(':');
      if (ci >= 0) { w = parseFloat(t.slice(ci + 1)); t = t.slice(0, ci).trim(); }
      if (!(w > 0)) return;
      expandToken(t).forEach(function (k) {
        if (!(k in KEY_IDX)) throw new Error('알 수 없는 핸드 키: ' + k);
        out[k] = (out[k] || 0) + w;
      });
    });
    return out;
  }

  // 차트 정의: cat 0=fold, 1=call, 2=aggressive(레이즈/3벳/4벳/5벳)
  const CHART_DEFS = {
    'rfi:UTG': { type: 'rfi', aggLabel: '레이즈', agg: '55+, A9s+, KTs+, QTs+, JTs, T9s, 98s, 87s, 76s, A5s, A4s, AJo+, KQo, KJo:0.35, Q9s:0.35, A8s:0.4, 44:0.5, T8s:0.35, 65s:0.4' },
    'rfi:HJ': { type: 'rfi', aggLabel: '레이즈', agg: '44+, A7s+, K9s+, Q9s+, J9s+, T8s+, 97s+, 87s, 76s, 65s, A5s-A3s, ATo+, KJo+, QJo, A6s:0.4, K8s:0.4, Q8s:0.35, J8s:0.35, T7s:0.35, 54s:0.5, KTo:0.5, QTo:0.35, 33:0.5' },
    'rfi:CO': { type: 'rfi', aggLabel: '레이즈', agg: '22+, A2s+, K7s+, Q8s+, J8s+, T7s+, 97s+, 86s+, 76s, 65s, 54s, A9o+, KTo+, QTo+, JTo, A8o:0.4, K9o:0.5, Q9o:0.45, J9o:0.4, T9o:0.5, K6s:0.45, Q7s:0.35, J7s:0.4, T6s:0.35, 96s:0.4, 75s:0.5, 64s:0.4, 53s:0.35' },
    'rfi:BTN': { type: 'rfi', aggLabel: '레이즈', agg: '22+, A2s+, K2s+, Q4s+, J6s+, T6s+, 96s+, 85s+, 74s+, 64s+, 54s, A2o+, K8o+, Q9o+, J9o+, T9o, 98o, K7o:0.5, Q8o:0.5, J8o:0.5, T8o:0.5, 97o:0.5, 87o:0.4, 76o:0.4, 65o:0.35, Q3s:0.4, J5s:0.4, T5s:0.4, 95s:0.35, 84s:0.35, 73s:0.35, 63s:0.35, 53s:0.4, 43s:0.4' },
    'rfi:SB': { type: 'rfi', aggLabel: '레이즈', agg: '22+, A2s+, K2s+, Q4s+, J7s+, T7s+, 96s+, 85s+, 75s+, 65s, 54s, A2o+, K9o+, Q9o+, J9o+, T9o, K8o:0.5, Q8o:0.5, J8o:0.4, Q3s:0.4, J6s:0.4, T6s:0.4, 95s:0.4, 84s:0.35, 64s:0.4, 53s:0.4, 43s:0.35, 98o:0.45' },

    'vsOpen:HJ_UTG': { type: 'vsOpen', aggLabel: '3-BET', agg: 'JJ+, AQs+, AKo, A5s-A4s, KQs, 76s:0.4', call: '22-TT, A2s-A3s, A6s-AJs, K8s-KJs, Q9s+, JTs, T9s, 98s, 87s, 65s, AJo, AQo, KJo, QJo' },
    'vsOpen:CO_UTG': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A4s, KQs, KJs, 76s:0.4', call: '22-99, A2s-A3s, A6s-AJs, K7s-KTs, Q9s+, J9s+, T8s+, 98s, 87s, 65s, AJo, AQo, KJo+, QJo' },
    'vsOpen:BTN_UTG': { type: 'vsOpen', aggLabel: '3-BET', agg: 'JJ+, AQs+, AKo, A5s-A4s, KQs, KJs, 76s:0.45', call: '22-TT, A2s-A3s, A6s-AJs, K8s-KTs, Q9s+, J9s+, T8s+, 98s, 87s, 65s, 54s, AJo, AQo, KJo+, QJo, T9o:0.5' },
    'vsOpen:SB_UTG': { type: 'vsOpen', aggLabel: '3-BET', agg: 'JJ+, AQs+, AKo, A5s-A4s, KQs', call: '22-TT, A2s-A3s, A6s-AJs, K9s-KJs, QTs+, JTs, T9s, 98s, 87s, 76s, AJo, AQo, KQo' },
    'vsOpen:BB_UTG': { type: 'vsOpen', aggLabel: '3-BET', agg: 'QQ+, AKs, AKo, A5s, A4s, KQs', call: '22-JJ, A2s-A3s, A6s-AJs, K9s, KTs-KJs, QTs-QJs, J9s+, T9s, T8s, 98s, 97s, 87s, 86s, 76s, 65s, ATo-AQo, KJo+, QJo, JTo, K8s:0.4, Q9s:0.45, J8s:0.4, 54s:0.5, KTo:0.5, QTo:0.4, J9o:0.45, T9o:0.4' },

    'vsOpen:CO_HJ': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A3s, KQs, KJs, QJs, 76s', call: '22-99, A2s, A6s-AJs, K6s-KTs, Q8s-QTs, J8s-JTs, T8s, 98s, 87s, 86s, 65s, 54s, AJo, AQo, KJo+, QJo, JTo, K5s:0.45, Q7s:0.45, J7s:0.45, T7s:0.5, 97s:0.5, 75s:0.45, 64s:0.4, ATo:0.5, KTo:0.5, QTo:0.45, J9o:0.5, T9o:0.45' },
    'vsOpen:BTN_HJ': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A3s, KQs, KJs, QJs, 76s, 65s', call: '22-99, A2s, A6s-AJs, K6s-KTs, Q8s-QTs, J8s-JTs, T7s+, 97s+, 86s+, 75s, 54s, ATo, AJo, AQo, KJo+, QJo, JTo, T9o, K5s:0.45, Q7s:0.45, J7s:0.5, T6s:0.45, 96s:0.5, 85s:0.45, 64s:0.45, A9o:0.5, KTo:0.5, QTo:0.5, J9o:0.5, 98o:0.45' },
    'vsOpen:SB_HJ': { type: 'vsOpen', aggLabel: '3-BET', agg: 'JJ+, AQs+, AKo, A5s-A4s, KQs, KJs, QJs, 76s:0.5', call: '22-TT, A2s-A3s, A6s-AJs, K9s-KTs, Q9s-QTs, JTs, T9s, 98s, 87s, 76s:0.5, 65s:0.5, AJo, AQo, KJo+, QJo, K8s:0.45, Q8s:0.45, J9s:0.5, T8s:0.5, 97s:0.45, 86s:0.45, ATo:0.45, KTo:0.5, QTo:0.4, T9o:0.4' },
    'vsOpen:BB_HJ': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A4s, KQs, 76s', call: '22-99, A2s-A3s, A6s-AJs, K8s-KJs, Q9s+, JTs, T9s, T8s, 98s, 97s, 87s, 86s, 65s, AJo, AQo, KJo+, QJo, JTo, T9o, T8o, 54s:0.5, K7s:0.4, Q8s:0.4, J9s:0.45, T7s:0.4, ATo:0.5, KTo:0.45, QTo:0.4, 98o:0.4, 87o:0.35' },

    'vsOpen:BTN_CO': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A2s, KQs, KJs, QJs, JTs, 76s, 65s, AJo, KQo', call: '22-99, A6s-AJs, K5s-KTs, Q7s-QTs, J7s-J9s, T7s-T9s, 97s+, 86s+, 75s, 64s, 54s, ATo, KJo, QJo, JTo, T9o, 98o, K4s:0.4, Q6s:0.45, J6s:0.45, T6s:0.5, 96s:0.5, 85s:0.45, 74s:0.45, 63s:0.4, 53s:0.4, A9o:0.5, KTo:0.5, QTo:0.5, J9o:0.5' },
    'vsOpen:SB_CO': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A4s, KQs, KJs, QJs, 76s', call: '22-99, A2s-A3s, A6s-AJs, K8s-KTs, Q9s-QTs, J9s-JTs, T8s+, 98s, 87s, 65s, AJo, ATo, KJo+, QJo, JTo, K7s:0.45, Q8s:0.45, J8s:0.45, T7s:0.5, 97s:0.45, 86s:0.45, 75s:0.45, 54s:0.5, A9o:0.45, KTo:0.5, QTo:0.45, T9o:0.5' },
    'vsOpen:BB_CO': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A3s, KQs, KJs, QJs, 76s, 65s', call: '22-99, A2s, A6s-AJs, K8s-KTs, Q5s, Q9s-QTs, J6s, J9s+, T6s, T8s+, 96s+, 86s+, 54s, ATo-AQo, K9o+, Q9o+, J9o+, T9o, 98o, 87o, 76o, K7s:0.5, Q8s:0.4, J7s:0.4, T7s:0.5, 85s:0.4, 75s:0.4, 64s:0.4, K8o:0.45, Q8o:0.45, J8o:0.4, T8o:0.45, 97o:0.4, 86o:0.4, 65o:0.35' },
    'vsOpen:SB_BTN': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A3s, KQs, KJs, QJs, 76s, 65s', call: '22-99, A2s, A6s-AJs, K6s-KTs, Q8s-QTs, J8s-JTs, T8s, 98s, 87s, 54s, AJo, ATo, KJo+, QJo, JTo, T9o, K5s:0.5, Q7s:0.5, J7s:0.45, T7s:0.5, 97s:0.5, 86s:0.4, 75s:0.4, 64s:0.4, A9o:0.45, KTo:0.5, QTo:0.45, J9o:0.5, 98o:0.45, 87o:0.4' },
    'vsOpen:BB_BTN': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, A5s-A2s, K9s, KTs, QTs, JTs, 76s, 65s, AJo, KQo', call: '22-99, K4s-K8s, KJs, Q6s-Q9s, QJs, J7s-J9s, T7s+, 97s+, 85s+, 75s, 64s, 54s, A2o-ATo, K7o-KJo, Q7o+, J7o, T7o, 97o+, 86o+, 76o, 96o, 85o, 75o, Q5s:0.5, J6s:0.5, T6s:0.5, 96s:0.5, 74s:0.4, 63s:0.4, 53s:0.4, 43s:0.35, K6o:0.5, Q6o:0.5, J6o:0.4, T6o:0.45, 95o:0.4, 65o:0.45, 54o:0.4' },
    'vsOpen:BB_SB': { type: 'vsOpen', aggLabel: '3-BET', agg: 'JJ+, AQs+, AKo, A5s-A2s, K9s+, QTs+, JTs, 76s, 65s, AJo, AQo, KQo', call: '22-TT, A6s-A9s, K2s-K8s, Q4s-Q9s, J6s-J9s, T5s+, 96s+, 85s+, 74s, 75s, 64s, 54s, A2o-ATo, K2o-KJo, Q4o+, J7o+, T7o+, 97o+, 86o+, 76o, 65o, 54o, Q2s:0.4, Q3s:0.4, J5s:0.45, T4s:0.4, 95s:0.4, 84s:0.4, 73s:0.35, 53s:0.4, 43s:0.35, J6o:0.5, T6o:0.5, 96o:0.45, 85o:0.45, 75o:0.45' },

    'vs3bet:UTG': { type: 'vs3bet', aggLabel: '4-BET', agg: 'AA, KK, QQ:0.5, AKs, AKo:0.5, A5s, A4s', call: 'QQ:0.5, AKo:0.5, JJ-TT, AQs, AJs, KQs, 99-77, JTs, T9s, 98s:0.5, 87s:0.5' },
    'vs3bet:HJ': { type: 'vs3bet', aggLabel: '4-BET', agg: 'AA, KK, QQ, JJ:0.5, AKs, AKo, A5s-A4s, KQs:0.5', call: 'JJ:0.5, TT-77, AQs, AJs, ATs, KQs:0.5, KJs, QJs, T9s, 98s, 87s:0.5, AQo' },
    'vs3bet:CO': { type: 'vs3bet', aggLabel: '4-BET', agg: 'JJ+, AQs+, AKo, A5s-A3s, KQs, AQo:0.35', call: 'TT-66, AJs, ATs, A9s, AQo:0.65, KJs, QJs, JTs, T9s, 98s, 87s, 76s, 65s' },
    'vs3bet:BTN': { type: 'vs3bet', aggLabel: '4-BET', agg: 'TT+, AQs+, AKo, A5s-A2s, KQs, KJs, QJs, AQo:0.5', call: '99-55, A6s-A9s, AJo, AQo:0.5, KTs, QTs, JTs, T9s, 98s, 87s, 76s, 65s, ATo, KQo' },
    'vs3bet:SB': { type: 'vs3bet', aggLabel: '4-BET', agg: 'TT+, AQs+, AKo, A5s-A3s, KQs, KJs, 76s', call: '99-66, A2s, A6s-AJs, QTs, QJs:0.5, JTs, T9s, 98s, 87s, AJo, AQo, KJo' },
    'cold4bet': { type: 'cold4bet', aggLabel: '4-BET', agg: 'QQ+, AKs, AKo, A5s:0.3', call: 'JJ-TT, AQs, AJs, KQs, 99, 88:0.5' },

    'vs4bet': { type: 'vs4bet', aggLabel: '5-BET 올인', agg: 'AA, KK, AKs, AKo:0.5, QQ:0.3', call: 'AKo:0.5, QQ:0.7, JJ, AQs, TT:0.5' },
    'vs5bet': { type: 'vs5bet', aggLabel: '5-BET 올인', call: 'AA, KK, QQ:0.6, AKs, AKo:0.5, JJ:0.3' },

    'bbOption': { type: 'bbOption', aggLabel: '레이즈', agg: '66+, A9s+, KTs+, QTs+, JTs, T9s, 98s, 87s, 76s, A5s, A4s, AJo+, KQo, KJo:0.5, Q9s:0.5, A8s:0.5, 44:0.5, T8s:0.4, 65s:0.4, 54s:0.4, ATo:0.5, KTo:0.5, QJo:0.5, QTo:0.4' },
    'vsBBiso': { type: 'vsOpen', aggLabel: '3-BET', agg: 'TT+, AQs+, AKo, KQs, A5s-A4s', call: '22-99, A2s-A3s, A6s-A9s, KTs-KJs, QTs-QJs, JTs, T9s, 98s, 87s, 76s, 65s, 54s, A9o-ATo, KJo+, QJo, JTo' }
  };

  const CHARTS = Object.create(null);
  Object.keys(CHART_DEFS).forEach(function (id) {
    const def = CHART_DEFS[id];
    const aggMap = def.agg ? parseRange(def.agg) : {};
    const callMap = def.call ? parseRange(def.call) : {};
    const w = new Float32Array(169 * 3);
    let bad = [];
    for (let ki = 0; ki < 169; ki++) {
      const key = ALL_KEYS[ki];
      const a = aggMap[key] || 0, c = callMap[key] || 0;
      if (a + c > 1 + 1e-9) bad.push(key + '(' + (a + c).toFixed(2) + ')');
      const aw = Math.min(1, a), cw = Math.min(1 - aw, c);
      w[ki * 3 + 0] = Math.max(0, 1 - aw - cw);
      w[ki * 3 + 1] = cw;
      w[ki * 3 + 2] = aw;
    }
    if (bad.length) throw new Error('차트 ' + id + ' 레인지 겹침: ' + bad.join(', '));
    CHARTS[id] = { id: id, type: def.type, aggLabel: def.aggLabel, w: w };
  });

  function chartPct(nodeId, cat) {
    const ch = CHARTS[nodeId]; let combos = 0;
    for (let ki = 0; ki < 169; ki++) combos += ch.w[ki * 3 + cat] * KEY_COMBOS[ki];
    return combos / N_COMBOS * 100;
  }

  /* ============================================================
   * 5. 수치 도우미
   * ============================================================ */
  function clamp(x, lo, hi) { return x < lo ? lo : x > hi ? hi : x; }
  function potOdds(pot, bet) { return bet / (pot + bet); } // 필요 승률
  function mdf(pot, bet) { return pot / (pot + bet); } // 최소 방어 빈도
  function bluffRatio(pot, bet) { return bet / (pot + 2 * bet); } // 균형 블러프 비중
  function round2(x) { return Math.round(x * 100) / 100; }
  function fmtBb(u) { const b = u / 2; return (Math.round(b * 10) / 10).toString(); }

  function mulberry32(a) {
    a = a >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  /* ============================================================
   * 6. 에퀴티 (몬테카를로)
   * ============================================================ */
  // list: [{a,b,w}]  (가중치 포함)
  function makeSampler(list) {
    const n = list.length;
    const cum = new Float64Array(n);
    let s = 0;
    for (let i = 0; i < n; i++) { s += list[i].w; cum[i] = s; }
    return { list: list, cum: cum, total: s };
  }
  function sampleIndex(sampler, rng) {
    const r = rng() * sampler.total;
    let lo = 0, hi = sampler.cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sampler.cum[mid] < r) lo = mid + 1; else hi = mid;
    }
    return lo;
  }
  // hero: [c1,c2], board: [3~5장], samplers: 상대별 샘플러 배열
  function equityVsSamplers(hero, board, samplers, iters, rng) {
    if (!samplers.length) return { equity: 1, win: 1, tie: 0, loss: 0, iters: 0 };
    const nb = board.length;
    const need = 5 - nb;
    let wins = 0, ties = 0, losses = 0, counted = 0;
    const oppCards = new Int8Array(52);
    for (let it = 0; it < iters; it++) {
      const used = new Uint8Array(52);
      used[hero[0]] = 1; used[hero[1]] = 1;
      for (let i = 0; i < nb; i++) used[board[i]] = 1;
      const oppA = [], oppB = [];
      let ok = true;
      for (let s = 0; s < samplers.length; s++) {
        const sp = samplers[s];
        const L = sp.list;
        let found = -1;
        for (let t = 0; t < 30; t++) {
          const idx = sampleIndex(sp, rng);
          const a = L[idx].a, b = L[idx].b;
          if (!used[a] && !used[b]) { found = idx; break; }
        }
        if (found < 0) {
          for (let i = 0; i < L.length; i++) {
            if (!used[L[i].a] && !used[L[i].b]) { found = i; break; }
          }
        }
        if (found < 0) { ok = false; break; }
        const c = L[found];
        used[c.a] = 1; used[c.b] = 1;
        oppA.push(c.a); oppB.push(c.b);
      }
      if (!ok) continue;
      const rem = [];
      for (let i = 0; i < 52; i++) if (!used[i]) rem.push(i);
      const drawn = [];
      for (let k = 0; k < need; k++) {
        const j = k + Math.floor(rng() * (rem.length - k));
        const tmp = rem[k]; rem[k] = rem[j]; rem[j] = tmp;
        drawn.push(rem[k]);
      }
      const fullBoard = nb ? board.concat(drawn) : drawn;
      const hc = [hero[0], hero[1]].concat(fullBoard);
      const heroScore = evaluate(hc);
      let bestOpp = -1, tieCount = 0;
      for (let s = 0; s < samplers.length; s++) {
        const sc = evaluate([oppA[s], oppB[s]].concat(fullBoard));
        if (sc > bestOpp) { bestOpp = sc; tieCount = 0; }
        if (sc === bestOpp) tieCount++;
      }
      counted++;
      if (heroScore > bestOpp) wins++;
      else if (heroScore === bestOpp) ties += 1 / (1 + tieCount);
      else losses++;
    }
    const denom = Math.max(1, counted);
    return { equity: (wins + ties) / denom, win: wins / denom, tie: ties / denom, loss: losses / denom, iters: counted };
  }
  function equityVsRandom(hero, board, nOpp, iters, rng) {
    const list = [];
    for (let c = 0; c < N_COMBOS; c++) list.push({ a: COMBO_A[c], b: COMBO_B[c], w: 1 });
    const samplers = [];
    for (let i = 0; i < nOpp; i++) samplers.push(makeSampler(list));
    return equityVsSamplers(hero, board, samplers, iters, rng);
  }

  /* ============================================================
   * 7. 보드 텍스처 · 드로우 · 블로커
   * ============================================================ */
  function classifyBoard(board) {
    const n = board.length;
    if (n < 3) {
      return { n: n, tags: ['프리플랍'], summary: '프리플랍', advice: '', cbSize: '50~66%', favors: 'neutral', wetness: 1, suited: 'none', paired: false, connected: false, highBoard: false, lowBoard: false };
    }
    const rc = new Uint8Array(13);
    const sc = [0, 0, 0, 0];
    let maxRank = 0, broadway = 0;
    for (let i = 0; i < n; i++) {
      const c = board[i]; const r = c >> 2, s = c & 3;
      rc[r]++; sc[s]++;
      if (r > maxRank) maxRank = r;
      if (r >= 8) broadway++; // T,J,Q,K,A
    }
    let paired = false, trips = false, pairs = 0;
    for (let r = 0; r < 13; r++) { if (rc[r] >= 3) trips = true; if (rc[r] === 2) { paired = true; pairs++; } }
    if (trips) paired = true;
    const flushMax = Math.max(sc[0], sc[1], sc[2], sc[3]);
    // 스트레이트 연결성: 5랭크 윈도우 내 존재 랭크 수 (A-2-3-4-5 포함)
    const present = new Uint8Array(13); // 0..12 = 2..A
    for (let r = 0; r < 13; r++) if (rc[r]) present[r] = 1;
    let maxInWin = 0;
    for (let hi = 4; hi <= 12; hi++) {
      let cwin = 0;
      for (let r = hi - 4; r <= hi; r++) if (present[r]) cwin++;
      if (cwin > maxInWin) maxInWin = cwin;
    }
    const wheelCnt = present[12] + present[0] + present[1] + present[2] + present[3];
    if (wheelCnt > maxInWin) maxInWin = wheelCnt;
    const connected = maxInWin >= 3 && n >= 3 && (maxInWin >= 4 || (maxInWin === 3 && maxRank <= 9));
    const highBoard = broadway >= 1;
    const lowBoard = maxRank <= 7; // 9 이하
    const suited = flushMax >= 5 ? 'flush-board' : flushMax >= 4 ? 'four-flush' : (flushMax === 3 ? (n === 3 ? 'monotone' : 'three-flush') : (flushMax === 2 ? 'two-tone' : 'rainbow'));
    const tags = [];
    if (suited === 'flush-board') tags.push('플러시 보드');
    else if (suited === 'four-flush') tags.push('4-플러시 보드');
    else if (suited === 'monotone') tags.push('모노톤');
    else if (suited === 'three-flush') tags.push('3-플러시');
    else if (suited === 'two-tone') tags.push('투톤');
    else tags.push('레인보우');
    if (trips) tags.push('트립 보드');
    else if (pairs >= 2) tags.push('투페어 보드');
    else if (paired) tags.push('페어드');
    tags.push(connected ? '커넥티드' : (maxInWin === 3 ? '세미 커넥티드' : '드라이'));
    if (rc[12]) tags.push('A하이');
    else if (highBoard) tags.push('하이 보드');
    else if (lowBoard) tags.push('로우 보드');
    else tags.push('미들 보드');
    let wet = 0;
    if (suited === 'monotone' || suited === 'three-flush' || suited === 'four-flush' || suited === 'flush-board') wet += 2;
    else if (suited === 'two-tone') wet += 1;
    if (connected) wet += 1;
    if (paired) wet += 1;
    if (lowBoard && connected) wet += 1;
    const dry = wet <= 1, isWet = wet >= 3;
    const cbSize = isWet ? '66~75%' : (wet === 2 ? '50%' : '33%');
    const favors = paired ? 'aggressor' : (lowBoard && connected ? 'caller' : (highBoard ? 'aggressor' : 'neutral'));
    let advice;
    if (suited === 'monotone' || suited === 'four-flush') advice = '플러시 드로우가 많은 보드 — 큰 사이즈 또는 체크로 팟 컨트롤';
    else if (isWet) advice = '젖은 보드 — 큰 사이즈(66~75%) 또는 체크, 드로우에 주의';
    else if (paired) advice = '페어드 보드 — 프리플랍 레이저 레인지 우위, 스몰 c-bet 빈도 높음';
    else if (dry) advice = '마른 보드 — 33% 스몰 c-bet으로 폭넓게';
    else advice = '중간 텍스처 — 50% 내외 사이즈, 턴·리버 계획 고려';
    const summary = cardsStr(board) + ' · ' + tags.join(' · ');
    return { n: n, tags: tags, summary: summary, advice: advice, cbSize: cbSize, favors: favors, wetness: wet, dry: dry, isWet: isWet, suited: suited, paired: paired, trips: trips, connected: connected, highBoard: highBoard, lowBoard: lowBoard, flushMax: flushMax, maxInWin: maxInWin };
  }

  // 드로우(플러시·스트레이트·오버카드) 근사
  function analyzeDraws(hole, board) {
    const res = { draws: [], summary: '', madeCat: -1, madeName: '' };
    if (board.length < 3) return res;
    const all = [hole[0], hole[1]].concat(board);
    const madeScore = evaluate(all);
    res.madeCat = catOf(madeScore);
    res.madeName = handName(madeScore);
    if (board.length >= 5) return res;
    const sc = [0, 0, 0, 0];
    all.forEach(function (c) { sc[c & 3]++; });
    const holeSuits = [hole[0] & 3, hole[1] & 3];
    if (res.madeCat < 5) {
      for (let s = 0; s < 4; s++) {
        if (sc[s] === 4 && (holeSuits[0] === s || holeSuits[1] === s)) {
          res.draws.push({ key: 'flush', name: '플러시 드로우', outs: 9 });
          break;
        }
      }
    }
    if (res.madeCat < 4) {
      const present = new Uint8Array(13);
      all.forEach(function (c) { present[c >> 2] = 1; });
      const windows = [];
      for (let hi = 4; hi <= 12; hi++) windows.push({ ranks: [hi - 4, hi - 3, hi - 2, hi - 1, hi], high: hi });
      windows.push({ ranks: [12, 0, 1, 2, 3], high: 3 }); // A-2-3-4-5 (휠)
      const missRanks = new Set();
      for (let w = 0; w < windows.length; w++) {
        const win = windows[w];
        let cnt = 0; let miss = -1;
        for (let k = 0; k < 5; k++) { if (present[win.ranks[k]]) cnt++; else miss = win.ranks[k]; }
        if (cnt === 4) missRanks.add(miss);
      }
      if (missRanks.size >= 2) res.draws.push({ key: 'straight', name: '양차 스트레이트 드로우', outs: 8 });
      else if (missRanks.size === 1) res.draws.push({ key: 'straight', name: '것샷 스트레이트 드로우', outs: 4 });
    }
    if (res.madeCat === 0 && res.draws.length === 0) {
      let bmax = 0;
      board.forEach(function (c) { bmax = Math.max(bmax, c >> 2); });
      const overs = [hole[0] >> 2, hole[1] >> 2].filter(function (r) { return r > bmax; });
      if (overs.length) res.draws.push({ key: 'over', name: '오버카드 ' + overs.length + '장', outs: overs.length * 3 });
    }
    res.summary = res.draws.map(function (d) { return d.name + ' ' + d.outs + '아웃'; }).join(' + ');
    return res;
  }

  function blockerNote(hole, board, oppCombosBaselineW, oppCombosExclW) {
    const notes = [];
    if (board.length >= 3) {
      const sc = [0, 0, 0, 0];
      board.forEach(function (c) { sc[c & 3]++; });
      const hs = [hole[0] & 3, hole[1] & 3];
      const br = board.map(function (c) { return c >> 2; });
      for (let s = 0; s < 4; s++) {
        if (sc[s] >= 3) {
          const hIdx = hs.indexOf(s) >= 0 ? (hs[0] === s && hs[1] === s ? 1 : (hs[0] === s ? 0 : 1)) : -1;
          if (hIdx >= 0) {
            const hc = hIdx === 0 ? hole[0] : hole[1];
            const hr = hc >> 2;
            // 그 슈트에서 가장 높은 안 보이는 카드인가?
            let highest = true;
            for (let r = hr + 1; r < 13; r++) if (br.indexOf(r) < 0) { highest = false; break; }
            if (sc[s] === 4) notes.push(SUIT_SYM[s] + ' ' + RANK_NAME[hr] + ' 블로커 — 상대 플러시 콤보 차단');
            else if (highest && hr >= 8) notes.push('넛 플러시 블로커 (' + RANK_NAME[hr] + SUIT_SYM[s] + ') — 상대 강한 플러시 콤보 차단');
            else notes.push(SUIT_SYM[s] + ' 플러시 블로커 — 상대 플러시 콤보 일부 차단');
            break;
          }
        }
      }
      if (board.length === 5 && sc.indexOf(3) >= 0 && hs.indexOf(sc.indexOf(3)) < 0) {
        notes.push('미스된 플러시 보드 — 상대 플러시 레인지 여전히 유효');
      }
      // 보드 페어 랭크 보유 (트립/쿼드 블로커)
      for (let r = 0; r < 13; r++) {
        const onBoard = br.filter(function (x) { return x === r; }).length;
        if (onBoard >= 2 && ((hole[0] >> 2) === r || (hole[1] >> 2) === r)) {
          notes.push(RANK_NAME[r] + ' 블로커 — 상대 트립스·쿼드 콤보 차단');
        }
      }
    }
    if (oppCombosBaselineW > 0 && oppCombosExclW >= 0) {
      const blocked = clamp(1 - oppCombosExclW / oppCombosBaselineW, 0, 1);
      if (blocked > 0.02) notes.push('내 홀카드가 상대 레인지 콤보의 ' + (blocked * 100).toFixed(1) + '% 차단');
    }
    return notes;
  }

  /* ============================================================
   * 8. 게임 상태 & 핸드 진행
   * ============================================================ */
  const STYLE_PARAMS = {
    gto: { name: 'GTO 균형', callMargin: 0.02, betThr: 0.58, raiseThr: 0.72, raiseProb: 0.45, bluffProb: 0.12, semiBluffProb: 0.35, sizeMult: 1.0, defendMult: 1.0, preMult: [1, 1, 1] },
    lag: { name: '루즈 어그레시브', callMargin: -0.03, betThr: 0.52, raiseThr: 0.66, raiseProb: 0.6, bluffProb: 0.24, semiBluffProb: 0.5, sizeMult: 1.1, defendMult: 1.15, preMult: [0.7, 1.1, 1.7] },
    tag: { name: '타이트 패시브', callMargin: 0.07, betThr: 0.64, raiseThr: 0.78, raiseProb: 0.3, bluffProb: 0.05, semiBluffProb: 0.2, sizeMult: 0.9, defendMult: 0.85, preMult: [1.3, 0.95, 0.75] }
  };

  function posOf(seat, button) { return POS_NAMES[(seat - button + SEATS) % SEATS]; }
  function totalCommitted(st) { let s = 0; for (let i = 0; i < SEATS; i++) s += st.players[i].committed; return s; }

  // 프리플랍 노드 판별
  function preflopNode(st, seat) {
    const p = st.players[seat];
    const r = st.preflopRaises;
    let id, type;
    if (r === 0 && p.pos === 'BB') { id = 'bbOption'; type = 'bbOption'; }
    else if (r === 0) { id = 'rfi:' + p.pos; type = 'rfi'; }
    else if (r === 1) { id = 'vsOpen:' + p.pos + '_' + st.players[st.openRaiserSeat].pos; type = 'vsOpen'; }
    else if (r === 2) {
      if (seat === st.openRaiserSeat) { id = 'vs3bet:' + p.pos; type = 'vs3bet'; }
      else { id = 'cold4bet'; type = 'cold4bet'; }
    } else if (r === 3) { id = 'vs4bet'; type = 'vs4bet'; }
    else { id = 'vs5bet'; type = 'vs5bet'; }
    return { id: id, type: type, chart: CHARTS[id] };
  }
  function canAggroNode(node) { return node.type !== 'vs5bet'; }
  function preflopRaiseTo(st, seat, node) {
    const p = st.players[seat];
    const maxTo = p.streetBet + p.stack;
    const minTo = st.currentBet + st.lastRaiseSize;
    let target;
    const curBb = st.currentBet / 2;
    switch (node.type) {
      case 'rfi': target = (p.pos === 'SB' ? 3 : 2.5) * 2; break;
      case 'bbOption': target = curBb * 4.5 * 2; break; // 림퍼에 대한 아이소 레이즈
      case 'vsOpen': target = curBb * ((p.pos === 'SB' || p.pos === 'BB') ? 3.6 : 3) * 2; break;
      case 'vs3bet': case 'cold4bet': target = curBb * 2.4 * 2; break;
      default: target = maxTo;
    }
    target = Math.round(target);
    if (target < minTo) target = minTo;
    if (target > maxTo) target = maxTo;
    return target;
  }

  // 169 가중치 → 콤보 리스트 (프리플랍)
  function preflopList(weights169, deadCards) {
    const dead = new Uint8Array(52);
    if (deadCards) for (let i = 0; i < deadCards.length; i++) dead[deadCards[i]] = 1;
    const list = [];
    for (let c = 0; c < N_COMBOS; c++) {
      const w = weights169[COMBO_K[c]];
      if (w <= 1e-6) continue;
      const a = COMBO_A[c], b = COMBO_B[c];
      if (dead[a] || dead[b]) continue;
      list.push({ a: a, b: b, w: w, k: COMBO_K[c] });
    }
    return list;
  }
  // 콤보 가중치 배열 → 리스트 (포스트플랍)
  function comboList(combos, board, deadCards, withScore) {
    const dead = new Uint8Array(52);
    for (let i = 0; i < board.length; i++) dead[board[i]] = 1;
    if (deadCards) for (let i = 0; i < deadCards.length; i++) dead[deadCards[i]] = 1;
    const list = [];
    for (let c = 0; c < N_COMBOS; c++) {
      const w = combos[c];
      if (w <= 1e-6) continue;
      const a = COMBO_A[c], b = COMBO_B[c];
      if (dead[a] || dead[b]) continue;
      const item = { a: a, b: b, w: w, c: c };
      if (withScore) item.score = evaluate([a, b].concat(board));
      list.push(item);
    }
    return list;
  }
  // 상위 frac 비율(가중치 기준)만 남긴 부분 리스트 (강한 핸드 우선)
  function topFraction(list, frac) {
    if (frac >= 0.999) return list;
    if (frac <= 0) return [];
    let total = 0;
    for (let i = 0; i < list.length; i++) total += list[i].w;
    const sorted = list.slice().sort(function (x, y) { return (y.score || 0) - (x.score || 0); });
    const out = [];
    let acc = 0;
    const target = total * frac;
    for (let i = 0; i < sorted.length; i++) {
      out.push(sorted[i]);
      acc += sorted[i].w;
      if (acc >= target) break;
    }
    return out;
  }

  function legalActions(st, seat) {
    const p = st.players[seat];
    if (!p || st.toAct !== seat) return null;
    const toCall = st.currentBet - p.streetBet;
    const maxTo = p.streetBet + p.stack;
    const minRaiseTo = Math.min(maxTo, st.currentBet + st.lastRaiseSize);
    const potU = totalCommitted(st);
    return {
      toCall: toCall, potU: potU, stackU: p.stack, streetBet: p.streetBet,
      maxTo: maxTo, minRaiseTo: minRaiseTo,
      canCheck: toCall === 0,
      canCall: toCall > 0,
      canRaise: maxTo > st.currentBet,
      canFold: true,
      potOdds: toCall > 0 ? potOdds(potU / 2, toCall / 2) : 0
    };
  }
  function nextActor(st, fromSeat) {
    for (let i = 1; i <= SEATS; i++) {
      const s = (fromSeat + i) % SEATS;
      const q = st.players[s];
      if (q.folded || q.allIn) continue;
      if (!q.hasActed || q.streetBet < st.currentBet) return s;
    }
    return null;
  }
  function firstPostflopActor(st) {
    for (let i = 1; i <= SEATS; i++) {
      const s = (st.button + i) % SEATS;
      const q = st.players[s];
      if (!q.folded && !q.allIn) return s;
    }
    return null;
  }

  function initPostflopCombos(st) {
    const dead = new Uint8Array(52);
    for (let i = 0; i < st.board.length; i++) dead[st.board[i]] = 1;
    for (let i = 0; i < SEATS; i++) {
      const p = st.players[i];
      if (p.folded) { p.combos = null; continue; }
      const arr = new Float32Array(N_COMBOS);
      for (let c = 0; c < N_COMBOS; c++) {
        const a = COMBO_A[c], b = COMBO_B[c];
        if (dead[a] || dead[b]) continue;
        arr[c] = p.weights[COMBO_K[c]];
      }
      p.combos = arr;
    }
  }

  function dealCards(st, n) {
    for (let i = 0; i < n; i++) st.board.push(st.deck[st.deckIdx++]);
  }

  function createGame(opts) {
    opts = opts || {};
    let seed = (opts.seed != null ? opts.seed : (Date.now() & 0x7fffffff)) >>> 0;
    let rng = mulberry32(seed);
    const game = {
      heroSeat: 0,
      heroStackU: opts.heroStackU != null ? opts.heroStackU : START_STACK_U,
      button: opts.button != null ? opts.button : 0,
      handNo: 0,
      style: opts.style || 'gto',
      state: null,
      lastRebuy: false,
      setStyle: function (s) { game.style = (s in STYLE_PARAMS) ? s : 'gto'; },
      setSeed: function (s) { seed = s >>> 0; rng = mulberry32(seed); },
      rng: function () { return rng(); }
    };

    game.startHand = function (o) {
      o = o || {};
      if (o.button != null) game.button = ((o.button % SEATS) + SEATS) % SEATS;
      game.lastRebuy = false;
      if (game.heroStackU < 4) { game.heroStackU = START_STACK_U; game.lastRebuy = true; }
      const button = game.button;
      const deck = shuffle(fullDeck(), rng);
      if (o.stackedDeck) {
        // 테스트용: 특정 카드를 덱 앞에 배치
        const front = o.stackedDeck.map(cardId);
        const rest = deck.filter(function (c) { return front.indexOf(c) < 0; });
        deck.length = 0;
        front.forEach(function (c) { deck.push(c); });
        rest.forEach(function (c) { deck.push(c); });
      }
      const st = {
        handNo: ++game.handNo,
        button: button,
        sbSeat: (button + 1) % SEATS,
        bbSeat: (button + 2) % SEATS,
        heroSeat: 0,
        deck: deck, deckIdx: 0,
        board: [],
        street: 'preflop',
        phase: 'betting',
        players: [],
        currentBet: 0, lastRaiseSize: BB_U, streetRaiseCount: 0,
        preflopRaises: 0, openRaiserSeat: -1, threeBettorSeat: -1, fourBettorSeat: -1,
        preflopAggressorSeat: -1, aggressorSeat: -1,
        toAct: null,
        actions: [],
        result: null,
        totalAtStart: 0,
        style: game.style,
        newBoard: []
      };
      for (let s = 0; s < SEATS; s++) {
        const isHero = s === 0;
        const stack = isHero ? game.heroStackU : START_STACK_U;
        const weights = new Float32Array(169);
        weights.fill(1);
        st.players.push({
          seat: s, pos: posOf(s, button), isHero: isHero,
          stack: stack, startStack: stack,
          hole: [deck[st.deckIdx++], deck[st.deckIdx++]],
          folded: false, allIn: false, committed: 0, streetBet: 0, hasActed: false,
          weights: weights, combos: null, lastAction: null
        });
      }
      st.totalAtStart = st.players.reduce(function (a, p) { return a + p.stack; }, 0);
      // 블라인드
      const sb = st.players[st.sbSeat], bb = st.players[st.bbSeat];
      sb.stack -= SB_U; sb.committed += SB_U; sb.streetBet = SB_U;
      bb.stack -= BB_U; bb.committed += BB_U; bb.streetBet = BB_U;
      st.currentBet = BB_U;
      st.toAct = (button + 3) % SEATS; // UTG
      game.state = st;
      return st;
    };

    // 액션 적용 (검증 포함)
    game.act = function (seat, action, amountTo) {
      const st = game.state;
      if (!st || st.phase !== 'betting') throw new Error('핸드가 진행 중이 아닙니다');
      if (st.toAct !== seat) throw new Error('지금은 seat ' + seat + ' 차례가 아닙니다 (toAct=' + st.toAct + ')');
      const p = st.players[seat];
      let act = action;
      const toCall = st.currentBet - p.streetBet;
      if (act === 'call' && toCall === 0) act = 'check';
      if (act === 'check' && toCall > 0) throw new Error('체크 불가: 콜 필요');
      if (act === 'call' && toCall <= 0) act = 'check';
      let amt = amountTo;
      if (act === 'bet' || act === 'raise') {
        const maxTo = p.streetBet + p.stack;
        const minAllowed = Math.min(maxTo, st.currentBet + st.lastRaiseSize);
        if (amt == null) amt = minAllowed;
        amt = Math.round(amt);
        if (amt > maxTo) amt = maxTo;
        if (amt < minAllowed) throw new Error('레이즈 금액이 최소 레이즈(' + minAllowed + ')보다 작습니다: ' + amt);
        if (amt <= st.currentBet && amt < maxTo) throw new Error('레이즈 금액이 현재 베팅보다 커야 합니다');
      }
      // 적용
      if (act === 'fold') {
        p.folded = true; p.hasActed = true;
        p.lastAction = { kind: 'fold', label: '폴드', street: st.street };
      } else if (act === 'check') {
        p.hasActed = true;
        p.lastAction = { kind: 'check', label: '체크', street: st.street };
      } else if (act === 'call') {
        const pay = Math.min(toCall, p.stack);
        p.stack -= pay; p.committed += pay; p.streetBet += pay; p.hasActed = true;
        if (p.stack === 0) p.allIn = true;
        p.lastAction = { kind: 'call', label: '콜 ' + fmtBb(pay) + 'bb', street: st.street };
      } else { // bet / raise
        const prevBet = st.currentBet;
        const pay = amt - p.streetBet;
        p.stack -= pay; p.committed += pay;
        const isRaise = prevBet > 0;
        p.streetBet = amt;
        if (p.stack === 0) p.allIn = true;
        const inc = amt - prevBet;
        if (inc > st.lastRaiseSize) st.lastRaiseSize = inc;
        st.currentBet = amt;
        st.streetRaiseCount++;
        st.aggressorSeat = seat;
        if (st.street === 'preflop') {
          st.preflopRaises++;
          if (st.preflopRaises === 1) st.openRaiserSeat = seat;
          else if (st.preflopRaises === 2) st.threeBettorSeat = seat;
          else if (st.preflopRaises === 3) st.fourBettorSeat = seat;
          st.preflopAggressorSeat = seat;
        }
        for (let i = 0; i < SEATS; i++) {
          const q = st.players[i];
          if (q.seat !== seat && !q.folded && !q.allIn) q.hasActed = false;
        }
        p.hasActed = true;
        const sizeBb = isRaise ? amt / 2 : (amt - p.streetBet + pay) / 2;
        p.lastAction = { kind: isRaise ? 'raise' : 'bet', label: (isRaise ? '레이즈 ' : '벳 ') + fmtBb(amt) + 'bb', street: st.street };
      }
      st.actions.push({
        seat: seat, pos: p.pos, isHero: p.isHero, street: st.street,
        action: act, amountTo: (act === 'bet' || act === 'raise') ? amt : (act === 'call' ? p.streetBet : null),
        label: p.lastAction.label, potAfterBb: totalCommitted(st) / 2
      });
      advance(st, seat, rng);
      if (st.phase === 'over') game.heroStackU = st.players[0].stack;
      return st;
    };

    function advance(st, lastSeat) {
      const live = st.players.filter(function (p) { return !p.folded; });
      if (live.length === 1) return settleFold(st, live[0]);
      const actors = live.filter(function (p) { return !p.allIn; });
      if (actors.length === 0) return runoutAndShowdown(st);
      if (actors.length === 1) {
        const only = actors[0];
        if (only.hasActed && only.streetBet === st.currentBet) return runoutAndShowdown(st);
        st.toAct = only.seat;
        return;
      }
      const roundDone = actors.every(function (p) { return p.hasActed && p.streetBet === st.currentBet; });
      if (!roundDone) {
        const nx = nextActor(st, lastSeat);
        st.toAct = nx;
        if (nx == null) return endStreet(st);
        return;
      }
      return endStreet(st);
    }
    function endStreet(st) {
      if (st.street === 'river') return showdown(st);
      const live = st.players.filter(function (p) { return !p.folded; });
      const actors = live.filter(function (p) { return !p.allIn; });
      if (actors.length <= 1) return runoutAndShowdown(st);
      nextStreet(st);
    }
    function nextStreet(st) {
      st.street = st.street === 'preflop' ? 'flop' : st.street === 'flop' ? 'turn' : 'river';
      st.newBoard = [];
      const before = st.board.length;
      dealCards(st, st.street === 'flop' ? 3 : 1);
      st.newBoard = st.board.slice(before);
      for (let i = 0; i < SEATS; i++) {
        const p = st.players[i];
        p.streetBet = 0; p.hasActed = false; p.lastAction = null;
      }
      st.currentBet = 0; st.lastRaiseSize = BB_U; st.streetRaiseCount = 0; st.aggressorSeat = -1;
      if (st.street === 'flop') initPostflopCombos(st);
      const live = st.players.filter(function (p) { return !p.folded; });
      const actors = live.filter(function (p) { return !p.allIn; });
      if (actors.length <= 1) return runoutAndShowdown(st);
      st.toAct = firstPostflopActor(st);
    }
    function runoutAndShowdown(st) {
      st.newBoard = [];
      let guard = 0;
      while (st.board.length < 5 && guard++ < 10) {
        const before = st.board.length;
        const n = st.board.length === 0 ? 3 : 1;
        dealCards(st, Math.min(n, 5 - st.board.length));
        st.newBoard = st.newBoard.concat(st.board.slice(before));
      }
      return showdown(st);
    }
    function buildPots(st) {
      const levels = Array.from(new Set(st.players.map(function (p) { return p.committed; }).filter(function (x) { return x > 0; }))).sort(function (a, b) { return a - b; });
      const pots = [];
      let prev = 0;
      for (let li = 0; li < levels.length; li++) {
        const lv = levels[li];
        let amount = 0;
        for (let i = 0; i < SEATS; i++) {
          const c = st.players[i].committed;
          amount += Math.min(c, lv) - Math.min(c, prev);
        }
        const eligible = st.players.filter(function (p) { return !p.folded && p.committed >= lv; }).map(function (p) { return p.seat; });
        if (amount > 0) pots.push({ amount: amount, eligible: eligible });
        prev = lv;
      }
      return pots;
    }
    function settleFold(st, winner) {
      const pot = totalCommitted(st);
      winner.stack += pot;
      const heroNetU = st.players[0].stack - st.players[0].startStack;
      const heroCommitted = st.players[0].committed;
      st.result = {
        showdown: false, type: 'fold', potBb: pot / 2, potU: pot,
        winners: [winner.seat], winnerSeat: winner.seat,
        heroWonU: winner.seat === st.heroSeat ? pot : 0,
        heroNetBb: heroNetU / 2,
        heroFolded: st.players[st.heroSeat].folded,
        board: st.board.slice(),
        hands: [{ seat: winner.seat, hole: winner.hole.slice(), score: null, name: '' }],
        potResults: [{ amountBb: pot / 2, winners: [winner.seat] }]
      };
      st.finalPotU = pot;
      st.heroCommittedU = heroCommitted;
      for (let i = 0; i < SEATS; i++) { st.players[i].committed = 0; st.players[i].streetBet = 0; st.players[i].hasActed = true; }
      st.phase = 'over'; st.street = 'over'; st.toAct = null;
    }
    function showdown(st) {
      const pots = buildPots(st);
      const live = st.players.filter(function (p) { return !p.folded; });
      const scores = {};
      live.forEach(function (p) { scores[p.seat] = evaluate([p.hole[0], p.hole[1]].concat(st.board)); });
      const winnersAll = new Set();
      const potResults = [];
      for (let pi = 0; pi < pots.length; pi++) {
        const pot = pots[pi];
        let best = -1; let ws = [];
        for (let i = 0; i < pot.eligible.length; i++) {
          const s = pot.eligible[i];
          const sc = scores[s];
          if (sc > best) { best = sc; ws = [s]; }
          else if (sc === best) ws.push(s);
        }
        if (!ws.length) continue; // 안전장치
        // 분배 (정수 칩): 나머지는 버튼 왼쪽부터
        const share = Math.floor(pot.amount / ws.length);
        let rem = pot.amount - share * ws.length;
        const ordered = ws.slice().sort(function (a, b) { return ((a - st.button + SEATS) % SEATS) - ((b - st.button + SEATS) % SEATS); });
        ws.forEach(function (s) { st.players[s].stack += share; winnersAll.add(s); });
        for (let i = 0; i < ordered.length && rem > 0; i++) { st.players[ordered[i]].stack += 1; rem--; }
        potResults.push({ amountBb: pot.amount / 2, eligible: pot.eligible, winners: ws.slice(), bestScore: best });
      }
      const potTotal = totalCommitted(st);
      const heroNetU = st.players[0].stack - st.players[0].startStack;
      const heroCommitted = st.players[0].committed;
      const hands = live.map(function (p) {
        return { seat: p.seat, hole: p.hole.slice(), score: scores[p.seat], name: handName(scores[p.seat]) };
      });
      st.result = {
        showdown: true, type: winnersAll.size > 1 ? 'split' : 'showdown', potBb: potTotal / 2, potU: potTotal,
        winners: Array.from(winnersAll), winnerSeat: potResults.length ? potResults[0].winners[0] : -1,
        heroWonU: heroNetU + heroCommitted,
        heroNetBb: heroNetU / 2, heroFolded: st.players[st.heroSeat].folded,
        board: st.board.slice(), hands: hands, potResults: potResults
      };
      st.finalPotU = potTotal;
      st.heroCommittedU = heroCommitted;
      for (let i = 0; i < SEATS; i++) { st.players[i].committed = 0; st.players[i].streetBet = 0; st.players[i].hasActed = true; }
      st.phase = 'over'; st.street = 'over'; st.toAct = null;
    }

    /* ---------- AI 결정 ---------- */
    game.aiAction = function (seat) {
      const st = game.state;
      if (!st || st.toAct !== seat) throw new Error('AI: seat ' + seat + ' 차례가 아닙니다');
      if (st.street === 'preflop') return aiPreflopAction(game, seat);
      return aiPostflopAction(game, seat);
    };

    function stylePreFreq(ki, chart, style) {
      const m = STYLE_PARAMS[style].preMult;
      const f = [chart.w[ki * 3] * m[0], chart.w[ki * 3 + 1] * m[1], chart.w[ki * 3 + 2] * m[2]];
      const s = f[0] + f[1] + f[2];
      if (s <= 0) return [1, 0, 0];
      return [f[0] / s, f[1] / s, f[2] / s];
    }
    function updatePreflopWeights(st, seat, chart, cat) {
      const p = st.players[seat];
      for (let ki = 0; ki < 169; ki++) p.weights[ki] *= chart.w[ki * 3 + cat];
    }
    function aiPreflopAction(game, seat) {
      const st = game.state, p = st.players[seat];
      const node = preflopNode(st, seat);
      const ki = keyFromCards(p.hole[0], p.hole[1]);
      const f = stylePreFreq(ki, node.chart, game.style);
      const r = rng();
      let cat = r < f[0] ? 0 : (r < f[0] + f[1] ? 1 : 2);
      if (node.type === 'rfi') cat = cat === 1 ? 0 : cat; // RFI엔 콜 없음
      if (!canAggroNode(node) && cat === 2) cat = 0;
      if (node.type === 'bbOption' && cat === 0) cat = 1; // BB 옵션: 폴드 대신 체크
      updatePreflopWeights(st, seat, node.chart, cat);
      if (cat === 0) return { action: 'fold' };
      const toCall = st.currentBet - p.streetBet;
      if (cat === 1) {
        if (toCall <= 0) return { action: 'check' };
        return { action: 'call' };
      }
      const to = preflopRaiseTo(st, seat, node);
      return { action: 'raise', amountTo: to };
    }

    function aiPostflopAction(game, seat) {
      const st = game.state, p = st.players[seat];
      const S = STYLE_PARAMS[game.style];
      const potU = totalCommitted(st);
      const toCall = st.currentBet - p.streetBet;
      const opps = st.players.filter(function (q) { return !q.folded && q.seat !== seat; });
      const oppLists = opps.map(function (q) { return comboList(q.combos, st.board, [p.hole[0], p.hole[1]], false); });
      const samplers = oppLists.filter(function (L) { return L.length; }).map(makeSampler);
      const E = equityVsSamplers(p.hole, st.board, samplers, 170, rng).equity;
      const nOpp = Math.max(1, opps.length);
      const maxTo = p.streetBet + p.stack;
      const minRaiseTo = st.currentBet + st.lastRaiseSize;
      const texture = classifyBoard(st.board);

      if (toCall > 0) {
        const req = toCall / (potU + toCall);
        const callMargin = S.callMargin + 0.02 * (nOpp - 1);
        const raiseThr = S.raiseThr + 0.04 * (nOpp - 1);
        if (E > raiseThr + req * 0.2 && maxTo >= minRaiseTo && maxTo > st.currentBet && rng() < S.raiseProb * (st.streetRaiseCount === 0 ? 1 : 0.3)) {
          let target = Math.round(st.currentBet * 2.8);
          if (E > 0.85) target = Math.max(target, Math.round(st.currentBet + potU + toCall));
          target = Math.max(minRaiseTo, target);
          if (target >= maxTo || st.streetRaiseCount >= 1) target = maxTo;
          return { action: 'raise', amountTo: target };
        }
        if (E >= req + callMargin) return { action: 'call' };
        return { action: 'fold' };
      }
      // 베팅 차례
      const betThr = S.betThr + 0.05 * (nOpp - 1);
      const spr = p.stack / Math.max(1, potU);
      const isAggr = st.preflopAggressorSeat === seat;
      let frac = texture.isWet ? 0.75 : (texture.paired ? 0.5 : 0.33);
      frac *= S.sizeMult;
      if (E >= betThr) {
        let amtU = Math.max(2, Math.round(potU * frac));
        let to = p.streetBet + amtU;
        if (to > maxTo) to = maxTo;
        if (E > 0.82 && spr <= 1.5) to = maxTo;
        return { action: 'bet', amountTo: to };
      }
      const dr = analyzeDraws(p.hole, st.board);
      const hasStrongDraw = dr.draws.some(function (d) { return d.key === 'flush' || d.key === 'straight'; });
      const semiProb = S.semiBluffProb * Math.pow(0.6, nOpp - 1);
      if (hasStrongDraw && rng() < semiProb && maxTo > p.streetBet) {
        let to = p.streetBet + Math.max(2, Math.round(potU * frac));
        if (to > maxTo) to = maxTo;
        return { action: 'bet', amountTo: to };
      }
      // 블러프 (강한 상대 레인지에서 약한 핸드)
      let bluffChance = S.bluffProb * Math.pow(0.5, nOpp - 1) + (isAggr ? 0.05 : 0);
      if (st.street === 'river' && texture.flushMax >= 3) {
        const sc = [0, 0, 0, 0];
        st.board.forEach(function (c) { sc[c & 3]++; });
        const hs = [p.hole[0] & 3, p.hole[1] & 3];
        for (let s = 0; s < 4; s++) if (sc[s] >= 3 && (hs[0] === s || hs[1] === s)) bluffChance += 0.08;
      }
      if (E < betThr - 0.12 && rng() < bluffChance) {
        let to = p.streetBet + Math.max(2, Math.round(potU * frac));
        if (to > maxTo) to = maxTo;
        return { action: 'bet', amountTo: to };
      }
      return { action: 'check' };
    }

    // AI 포스트플랍 액션 후 콤보 레인지 재가중 (인지 모델)
    game.reweightAfterAction = function (seat, kind) {
      const st = game.state, p = st.players[seat];
      if (!p.combos || seat === 0) return;
      const list = [];
      for (let c = 0; c < N_COMBOS; c++) {
        const w = p.combos[c];
        if (w <= 1e-6) continue;
        list.push({ c: c, w: w, score: evaluate([COMBO_A[c], COMBO_B[c]].concat(st.board)) });
      }
      if (!list.length) return;
      const sorted = list.slice().sort(function (x, y) { return x.score - y.score; });
      let total = 0; sorted.forEach(function (x) { total += x.w; });
      let acc = 0;
      for (let i = 0; i < sorted.length; i++) {
        acc += sorted[i].w;
        sorted[i].pct = acc / total;
      }
      let sumBefore = 0, sumAfter = 0;
      for (let i = 0; i < sorted.length; i++) {
        const x = sorted[i];
        let f;
        if (kind === 'agg') f = x.pct >= 0.7 ? 1.35 : x.pct >= 0.45 ? 1.0 : x.pct >= 0.2 ? 0.7 : 0.55;
        else if (kind === 'call') f = x.pct >= 0.5 ? 1.1 : 0.85;
        else f = x.pct >= 0.8 ? 0.7 : 1.05;
        sumBefore += x.w;
        p.combos[x.c] = x.w * f;
        sumAfter += x.w * f;
      }
      const norm = sumAfter > 0 ? sumBefore / sumAfter : 1;
      for (let i = 0; i < sorted.length; i++) p.combos[sorted[i].c] *= norm;
    };

    game.isHandOver = function () { return !game.state || game.state.phase === 'over'; };
    game.actor = function () { return game.state && game.state.phase === 'betting' ? game.state.toAct : null; };
    return game;
  }

  /* ============================================================
   * 9. 결정 평가 (즉시 코칭 피드백)
   * ============================================================ */
  const GRADE_LABELS = ['완벽 (GTO 최적)', '혼합 (무난)', '실수 (EV 손실)', '블런더 (큰 실수)'];
  const GRADE_SHORT = ['완벽', '혼합', '실수', '블런더'];
  const GRADE_POINTS = [1, 0.6, 0.15, 0];

  function evCatOf(evLoss) {
    return evLoss <= 0.08 ? 0 : evLoss <= 0.4 ? 1 : evLoss <= 1.5 ? 2 : 3;
  }
  function gradeFrom(freq, evLoss) {
    const fCat = freq >= 0.55 ? 0 : freq >= 0.2 ? 1 : freq >= 0.05 ? 2 : 3;
    const eCat = evCatOf(evLoss);
    let g = Math.max(fCat, eCat);
    if (fCat === 3 && eCat <= 1) g = 2;
    return g;
  }

  function handClassKey(key) {
    const a = ORDER.indexOf(key[0]), b = ORDER.indexOf(key[1]);
    if (a === b) return a <= 3 ? '프리미엄 포켓페어' : (a <= 7 ? '미드 포켓페어' : '스몰 포켓페어');
    if (key[2] === 's') {
      if (a === 0) return '수티드 에이스';
      if (a <= 3 && b <= 4) return '수티드 브로드웨이';
      if (b - a === 1) return '수티드 커넥터';
      if (b - a === 2) return '수티드 원갭';
      return '수티드 핸드';
    }
    if (a === 0) return '오프수트 에이스';
    if (a <= 3 && b <= 4) return '오프수트 브로드웨이';
    return '오프수트 핸드';
  }
  const NODE_DESC = {
    rfi: '노 오픈 상태 — RFI(오픈 레이즈) 스팟',
    bbOption: 'BB 옵션 — 림퍼(콜)에 대한 체크/아이소 레이즈',
    vsOpen: '상대 오픈에 대한 대응 — 3-BET / 콜 / 폴드',
    vs3bet: '내 오픈에 3-BET을 맞은 스팟 — 4-BET / 콜 / 폴드',
    cold4bet: '오픈·3-BET 이후 콜드 4-BET 스팟',
    vs4bet: '4-BET을 맞은 스팟 — 5-BET 올인 / 콜 / 폴드',
    vs5bet: '올인(5-BET)에 대한 최종 콜/폴드'
  };

  function responseChartId(node, seat, q, st) {
    if (node.type === 'bbOption') return 'vsBBiso';
    if (node.type === 'rfi') return 'vsOpen:' + q.pos + '_' + st.players[seat].pos;
    if (node.type === 'vsOpen') return q.seat === st.openRaiserSeat ? ('vs3bet:' + q.pos) : 'cold4bet';
    if (node.type === 'vs3bet' || node.type === 'cold4bet') return 'vs4bet';
    if (node.type === 'vs4bet') return 'vs5bet';
    return null;
  }

  // 프리플랍 공격적 액션 EV (대략 모델)
  function preflopAggEV(st, seat, node, opps, toU, rng) {
    const p = st.players[seat];
    const potU = totalCommitted(st); const pot = potU / 2;
    const cost = (toU - p.streetBet) / 2;
    const extra = (toU - st.currentBet) / 2;
    let fe = 1;
    const contLists = [];
    for (let i = 0; i < opps.length; i++) {
      const q = opps[i];
      const rcId = responseChartId(node, seat, q, st);
      const list0 = preflopList(q.weights, [p.hole[0], p.hole[1]]);
      if (!list0.length) continue;
      if (!rcId || !CHARTS[rcId]) {
        fe = 0;
        contLists.push(list0);
        continue;
      }
      const rc = CHARTS[rcId];
      let totalW = 0, foldW = 0;
      const cont = [];
      for (let j = 0; j < list0.length; j++) {
        const it = list0[j];
        const f = rc.w[it.k * 3];
        totalW += it.w;
        foldW += it.w * f;
        const cw = it.w * (1 - f);
        if (cw > 1e-6) cont.push({ a: it.a, b: it.b, w: cw });
      }
      fe *= totalW > 0 ? foldW / totalW : 1;
      if (cont.length) contLists.push(cont);
    }
    let Ec = 0;
    if (contLists.length) Ec = equityVsSamplers(p.hole, [], contLists.map(makeSampler), 140, rng).equity;
    return fe * pot + (1 - fe) * (Ec * (pot + cost + extra) - cost);
  }

  function evalPreflop(st, seat, chosen, rng) {
    const p = st.players[seat];
    const node = preflopNode(st, seat);
    const chart = node.chart;
    const ki = keyFromCards(p.hole[0], p.hole[1]);
    const key = ALL_KEYS[ki];
    const f = [chart.w[ki * 3], chart.w[ki * 3 + 1], chart.w[ki * 3 + 2]];
    const potU = totalCommitted(st); const pot = potU / 2;
    const toCallU = st.currentBet - p.streetBet; const toCall = toCallU / 2;
    const opps = st.players.filter(function (q) { return !q.folded && q.seat !== seat; });
    const deadHero = [p.hole[0], p.hole[1]];
    const oppLists = opps.map(function (q) { return preflopList(q.weights, deadHero); });
    const samplers = oppLists.filter(function (L) { return L.length; }).map(makeSampler);
    const eqRes = equityVsSamplers(p.hole, [], samplers, 260, rng);
    const E = eqRes.equity;
    const groups = [];
    const allowFold = node.type !== 'bbOption';
    if (allowFold) groups.push({ key: 'fold', label: '폴드', ev: 0, p: f[0] });
    const allowCall = node.type !== 'rfi';
    const passiveEv = toCallU > 0 ? E * (pot + toCall) - toCall : E * pot;
    if (allowCall) groups.push({ key: toCallU > 0 ? 'call' : 'check', label: toCallU > 0 ? '콜' : '체크', ev: passiveEv, p: f[1], sizeBb: toCall });
    let agg = null;
    if (canAggroNode(node)) {
      const recTo = preflopRaiseTo(st, seat, node);
      const ev = preflopAggEV(st, seat, node, opps, recTo, rng);
      agg = { key: 'agg', label: node.chart.aggLabel, ev: ev, p: f[2], toU: recTo, sizeBb: recTo / 2 };
      groups.push(agg);
    }
    // 추천: 차트 최다 빈도 그룹
    let recGroup = groups[0];
    for (let i = 1; i < groups.length; i++) if (groups[i].p > recGroup.p) recGroup = groups[i];
    // 선택 그룹과 EV
    let chosenKey, chosenEv, chosenSizeBb = null;
    if (chosen.action === 'fold') { chosenKey = 'fold'; chosenEv = 0; }
    else if (chosen.action === 'check' || chosen.action === 'call') { chosenKey = toCallU > 0 ? 'call' : 'check'; chosenEv = passiveEv; chosenSizeBb = toCall; }
    else {
      chosenKey = 'agg';
      const toU = chosen.amountTo != null ? Math.min(chosen.amountTo, p.streetBet + p.stack) : (agg ? agg.toU : preflopRaiseTo(st, seat, node));
      chosenSizeBb = toU / 2;
      chosenEv = agg && toU === agg.toU ? agg.ev : preflopAggEV(st, seat, node, opps, toU, rng);
    }
    const chosenGroup = groups.find(function (g) { return g.key === chosenKey; });
    const freqChosen = chosenGroup ? chosenGroup.p : 0;
    let bestEv = -Infinity, bestGroup = null;
    groups.forEach(function (g) { if (g.ev > bestEv) { bestEv = g.ev; bestGroup = g; } });
    const gap = Math.max(0, bestEv - chosenEv);
    let evLoss;
    if (freqChosen >= 0.55) evLoss = 0;
    else if (freqChosen >= 0.2) evLoss = Math.min(0.35, 0.08 + gap * (1 - freqChosen) * 0.5 + (1 - freqChosen) * 0.15);
    else if (freqChosen >= 0.05) evLoss = Math.min(1.2, Math.max(0.5, gap * (1 - freqChosen)));
    else evLoss = Math.max(0.55, gap);
    const grade = gradeFrom(freqChosen, evLoss);
    // 이유
    const reasons = [];
    reasons.push(NODE_DESC[node.type] + ' · ' + p.pos);
    reasons.push(key + ' (' + handClassKey(key) + ') — GTO 근사 빈도: 폴드 ' + Math.round(f[0] * 100) + '%' + (allowCall ? ' · 콜 ' + Math.round(f[1] * 100) + '%' : '') + (agg ? ' · ' + node.chart.aggLabel + ' ' + Math.round(f[2] * 100) + '%' : ''));
    reasons.push('상대 레인지 대비 에퀴티 ' + (E * 100).toFixed(0) + '% (' + opps.length + '명)');
    if (allowCall && toCallU > 0) {
      const req = potOdds(pot, toCall);
      reasons.push('콜 필요 승률 ' + (req * 100).toFixed(0) + '% vs 에퀴티 ' + (E * 100).toFixed(0) + '% → ' + (E >= req ? '콜 +EV' : '콜 −EV'));
    }
    if (node.type === 'rfi' && agg) {
      const stl = node.type === 'rfi' ? node : null; void stl;
      reasons.push('추천 오픈 사이즈 ' + agg.sizeBb + 'bb' + (p.pos === 'SB' ? ' (SB OOP)' : ''));
    }
    if (chosenKey === 'agg' && chosenSizeBb != null && agg && Math.abs(chosenSizeBb - agg.sizeBb) > 1.2) {
      reasons.push('표준 사이즈는 ' + agg.sizeBb + 'bb — 과대/과소 사이즈는 EV 손실');
    }
    const stats = {
      equity: E, requiredEquity: (allowCall && toCallU > 0) ? potOdds(pot, toCall) : null,
      mdf: (allowCall && toCallU > 0) ? mdf(pot - toCall, toCall) : null, bluffRatio: null
    };
    return {
      street: 'preflop', nodeId: node.id, key: key, hole: p.hole.slice(), board: [],
      potBb: pot, toCallBb: toCall, heroEquity: E,
      requiredEquity: stats.requiredEquity, mdf: stats.mdf, bluffRatio: null,
      groups: groups.map(function (g) { return { key: g.key, label: g.label, p: round2(g.p), evBb: round2(g.ev), sizeBb: g.sizeBb != null ? g.sizeBb : null }; }),
      recommended: { key: recGroup.key, label: recGroup.label, sizeBb: recGroup.sizeBb != null ? recGroup.sizeBb : null, p: recGroup.p },
      chosen: { group: chosenKey, label: chosenLabelPre(chosen, node, chosenSizeBb), sizeBb: chosenSizeBb },
      evLoss: round2(evLoss), grade: grade, gradeLabel: GRADE_LABELS[grade], gradeShort: GRADE_SHORT[grade],
      reasons: reasons, boardInfo: null, drawInfo: null, blockerNotes: [],
      actionEVs: (function () { const o = {}; groups.forEach(function (g) { o[g.key] = round2(g.ev); }); return o; })()
    };
  }
  function chosenLabelPre(chosen, node, sizeBb) {
    if (chosen.action === 'fold') return '폴드';
    if (chosen.action === 'check') return '체크';
    if (chosen.action === 'call') return '콜 ' + sizeBb + 'bb';
    return (node.chart.aggLabel) + ' ' + sizeBb + 'bb';
  }

  // 포스트플랍 공격적 액션 EV (MDF 기반 폴드 에퀴티 + 컨티뉴 레인지 에퀴티)
  function postflopAggEV(st, seat, oppLists, potBb, costBb, extraBb, rng, styleDefend) {
    const p = st.players[seat];
    const mdfV = clamp(potBb / (potBb + costBb), 0.05, 0.98);
    const contFrac = clamp(mdfV * styleDefend, 0.05, 1);
    let fe = 1;
    const contLists = [];
    for (let i = 0; i < oppLists.length; i++) {
      const L = oppLists[i];
      if (!L.length) continue;
      fe *= (1 - contFrac);
      contLists.push(topFraction(L, contFrac));
    }
    let Ec = 0;
    if (contLists.length) {
      Ec = equityVsSamplers(p.hole, st.board, contLists.map(makeSampler), 100, rng).equity;
    }
    return fe * potBb + (1 - fe) * (Ec * (potBb + costBb + extraBb) - costBb);
  }

  function evalPostflop(st, seat, chosen, rng) {
    const p = st.players[seat];
    const potU = totalCommitted(st); const pot = potU / 2;
    const toCallU = st.currentBet - p.streetBet; const toCall = toCallU / 2;
    const opps = st.players.filter(function (q) { return !q.folded && q.seat !== seat; });
    const deadHero = [p.hole[0], p.hole[1]];
    const oppLists = opps.map(function (q) { return comboList(q.combos, st.board, deadHero, true); });
    const samplers = oppLists.filter(function (L) { return L.length; }).map(makeSampler);
    const eqRes = equityVsSamplers(p.hole, st.board, samplers, 260, rng);
    const E = eqRes.equity;
    const styleDefend = STYLE_PARAMS[st.style] ? STYLE_PARAMS[st.style].defendMult : 1;
    const maxTo = p.streetBet + p.stack;
    const minRaiseTo = Math.min(maxTo, st.currentBet + st.lastRaiseSize);

    const groups = [];
    if (toCallU > 0) groups.push({ key: 'fold', label: '폴드', ev: 0 });
    const passiveEv = toCallU > 0 ? E * (pot + toCall) - toCall : E * pot;
    groups.push({ key: toCallU > 0 ? 'call' : 'check', label: toCallU > 0 ? '콜 ' + toCall + 'bb' : '체크', ev: passiveEv });

    const cands = [];
    if (toCallU === 0) {
      const texNow = classifyBoard(st.board);
      const fracs = [texNow.isWet ? 0.75 : (texNow.paired ? 0.5 : 0.33)];
      for (let i = 0; i < fracs.length; i++) {
        let to = p.streetBet + Math.max(2, Math.round(potU * fracs[i]));
        if (to > maxTo) to = maxTo;
        cands.push(to);
      }
      if (p.stack <= potU * 1.5) cands.push(maxTo);
    } else if (maxTo >= minRaiseTo && maxTo > st.currentBet) {
      cands.push(minRaiseTo);
      cands.push(Math.max(minRaiseTo, Math.round(st.currentBet * 2.5)));
      cands.push(Math.max(minRaiseTo, Math.round(st.currentBet + potU + toCallU)));
      cands.push(maxTo);
    }
    const uniq = Array.from(new Set(cands.map(function (x) { return Math.min(x, maxTo); }))).filter(function (to) {
      return to > st.currentBet && to >= minRaiseTo;
    });
    let bestAgg = null;
    for (let i = 0; i < uniq.length; i++) {
      const to = uniq[i];
      const costU = to - p.streetBet;
      const extraU = to - st.currentBet;
      const ev = postflopAggEV(st, seat, oppLists, pot, costU / 2, extraU / 2, rng, styleDefend);
      if (!bestAgg || ev > bestAgg.ev) bestAgg = { key: 'agg', label: toCallU > 0 ? '레이즈' : '베팅', ev: ev, toU: to, sizeBb: to / 2, addBb: (to - st.currentBet) / 2 };
    }
    if (bestAgg) groups.push(bestAgg);

    let bestEv = -Infinity, bestGroup = null;
    groups.forEach(function (g) { if (g.ev > bestEv) { bestEv = g.ev; bestGroup = g; } });
    // 소프트맥스 추천 빈도
    const T = 0.35;
    const exps = groups.map(function (g) { return Math.exp((g.ev - bestEv) / T); });
    const sum = exps.reduce(function (a, b) { return a + b; }, 0);
    groups.forEach(function (g, i) { g.p = exps[i] / sum; });

    // 선택 액션의 EV
    let chosenKey, chosenEv, chosenSizeBb = null;
    if (chosen.action === 'fold') { chosenKey = 'fold'; chosenEv = 0; }
    else if (chosen.action === 'check' || chosen.action === 'call') { chosenKey = toCallU > 0 ? 'call' : 'check'; chosenEv = passiveEv; chosenSizeBb = toCall; }
    else {
      chosenKey = 'agg';
      const toU = Math.min(chosen.amountTo != null ? Math.round(chosen.amountTo) : maxTo, maxTo);
      chosenSizeBb = toU / 2;
      const costU = toU - p.streetBet, extraU = toU - st.currentBet;
      chosenEv = bestAgg && toU === bestAgg.toU ? bestAgg.ev : postflopAggEV(st, seat, oppLists, pot, costU / 2, extraU / 2, rng, styleDefend);
    }
    const chosenGroup = groups.find(function (g) { return g.key === chosenKey; });
    const freqChosen = chosenGroup ? chosenGroup.p : 0;
    const evLoss = Math.max(0, bestEv - chosenEv);
    const grade = evCatOf(evLoss);

    const texture = classifyBoard(st.board);
    const draws = analyzeDraws(p.hole, st.board);
    // 블로커
    let baseW = 0, exclW = 0;
    for (let i = 0; i < opps.length; i++) {
      const q = opps[i];
      const all = comboList(q.combos, st.board, null, false);
      const ex = comboList(q.combos, st.board, deadHero, false);
      let aw = 0, ew = 0;
      for (let j = 0; j < all.length; j++) aw += all[j].w;
      for (let j = 0; j < ex.length; j++) ew += ex[j].w;
      baseW += aw; exclW += ew;
    }
    const blockerNotes = blockerNote(p.hole, st.board, baseW, exclW);

    // 필요한 수치
    const req = toCallU > 0 ? potOdds(pot, toCall) : null;
    const mdfVal = toCallU > 0 ? mdf((potU - toCallU) / 2, toCall) : null;
    let bluffVal = null;
    if (bestAgg && toCallU === 0) bluffVal = bluffRatio(pot, bestAgg.sizeBb);
    else if (bestAgg && toCallU > 0) bluffVal = bluffRatio(pot + toCall, bestAgg.addBb);

    // 이유
    const reasons = [];
    reasons.push('보드 ' + texture.summary + ' — ' + texture.advice);
    if (draws.summary) reasons.push('내 드로우: ' + draws.summary + ' (근사)');
    if (req != null) reasons.push('에퀴티 ' + (E * 100).toFixed(0) + '% vs 콜 필요 승률 ' + (req * 100).toFixed(0) + '% → ' + (E >= req ? '콜 +EV' : '콜 −EV'));
    else reasons.push('에퀴티 ' + (E * 100).toFixed(0) + '% (체크 시 쇼다운 기대)');
    if (texture.favors === 'aggressor') reasons.push((st.preflopAggressorSeat === seat ? '내가 프리플랍 레이저 — ' : '프리플랍 레이저 ') + '레인지 우위 보드');
    else if (texture.favors === 'caller') reasons.push('로우 커넥티드 보드 — 콜러(블라인드) 레인지에 유리, 팟 컨트롤 고려');
    for (let i = 0; i < Math.min(2, blockerNotes.length); i++) reasons.push('블로커: ' + blockerNotes[i]);
    if (bestAgg) {
      if (toCallU === 0) reasons.push('추천 베팅 사이즈 ' + bestAgg.sizeBb + 'bb (' + Math.round(bestAgg.sizeBb / pot * 100) + '% 팟) · 밸런스 블러프 비중 ' + (bluffVal * 100).toFixed(0) + '%');
      else reasons.push('추천 레이즈 사이즈 ' + bestAgg.sizeBb + 'bb (총 레이즈-투 금액, 추가 ' + bestAgg.addBb + 'bb)');
    }

    const actionEVs = {};
    groups.forEach(function (g) { actionEVs[g.key] = round2(g.ev); });

    return {
      street: st.street, nodeId: null, key: handKey(p.hole[0], p.hole[1]), hole: p.hole.slice(), board: st.board.slice(),
      potBb: pot, toCallBb: toCall, heroEquity: E,
      requiredEquity: req, mdf: mdfVal, bluffRatio: bluffVal,
      groups: groups.map(function (g) { return { key: g.key, label: g.label, p: round2(g.p), evBb: round2(g.ev), sizeBb: g.sizeBb != null ? g.sizeBb : null }; }),
      recommended: { key: bestGroup.key, label: bestGroup.label, sizeBb: bestGroup.sizeBb != null ? bestGroup.sizeBb : null, p: bestGroup.p },
      chosen: { group: chosenKey, label: chosenLabelPost(chosen, chosenKey, toCall, chosenSizeBb), sizeBb: chosenSizeBb },
      evLoss: round2(evLoss), grade: grade, gradeLabel: GRADE_LABELS[grade], gradeShort: GRADE_SHORT[grade],
      reasons: reasons, boardInfo: texture, drawInfo: draws, blockerNotes: blockerNotes, actionEVs: actionEVs
    };
  }
  function chosenLabelPost(chosen, group, toCall, sizeBb) {
    if (chosen.action === 'fold') return '폴드';
    if (chosen.action === 'check') return '체크';
    if (chosen.action === 'call') return '콜 ' + sizeBb + 'bb';
    return (chosen.action === 'raise' ? '레이즈 ' : '베팅 ') + sizeBb + 'bb';
  }

  function evaluateDecision(game, seat, chosen) {
    const st = game.state;
    if (!st || st.phase !== 'betting') throw new Error('진행 중인 핸드가 없습니다');
    if (st.toAct !== seat) throw new Error('평가 대상 차례가 아닙니다');
    const p = st.players[seat];
    const pot = totalCommitted(st) / 2;
    const toCall = (st.currentBet - p.streetBet) / 2;
    const fb = st.street === 'preflop' ? evalPreflop(st, seat, chosen, game.rng) : evalPostflop(st, seat, chosen, game.rng);
    fb.handNo = st.handNo;
    fb.seat = seat;
    fb.position = p.pos;
    fb.style = game.style;
    fb.actionIndex = st.actions.length; // 이 결정이 기록될 actions 인덱스
    fb.potBeforeBb = pot;
    fb.toCallBeforeBb = toCall;
    fb.potAfterBb = null;
    return fb;
  }

  /* ============================================================
   * 10. 핸드 히스토리 텍스트
   * ============================================================ */
  function buildHandHistory(game, feedbacks, meta) {
    const st = game.state;
    meta = meta || {};
    const L = [];
    const now = meta.now || new Date();
    const pad = function (x) { return (x < 10 ? '0' : '') + x; };
    const ts = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + ' ' + pad(now.getHours()) + ':' + pad(now.getMinutes());
    const styleName = STYLE_PARAMS[game.style] ? STYLE_PARAMS[game.style].name : game.style;
    L.push('[홀덤 GTO 플레이] 핸드 #' + st.handNo + ' · 6-Max 100bb · ' + ts);
    L.push('포지션 ' + st.players[0].pos + ' · 시작 스택 ' + (st.players[0].startStack / 2) + 'bb · 빌런 ' + styleName);
    L.push('보드: ' + (st.board.length ? cardsStr(st.board) : '(미공개)'));
    L.push('팟: ' + (st.result ? st.result.potBb : round2(totalCommitted(st) / 2)) + 'bb');
    L.push('');
    const fbByAction = {};
    (feedbacks || []).forEach(function (fb) { if (fb && fb.actionIndex != null) fbByAction[fb.actionIndex] = fb; });
    let curStreet = null;
    st.actions.forEach(function (a, idx) {
      if (a.street !== curStreet) {
        curStreet = a.street;
        const nm = curStreet === 'preflop' ? '프리플랍' : curStreet === 'flop' ? '플랍' : curStreet === 'turn' ? '턴' : '리버';
        let boardTxt = '';
        if (curStreet === 'flop') boardTxt = ' ' + cardsStr(st.board.slice(0, 3));
        else if (curStreet === 'turn') boardTxt = ' ' + cardsStr(st.board.slice(0, 4));
        else if (curStreet === 'river') boardTxt = ' ' + cardsStr(st.board.slice(0, 5));
        L.push('— ' + nm + boardTxt + ' —');
      }
      const who = (a.isHero ? '나(' + a.pos + ')' : a.pos);
      let line = who + ': ' + a.label;
      const fb = fbByAction[idx];
      if (fb) line += '  [' + fb.gradeLabel + ' · EV손실 ' + fb.evLoss.toFixed(2) + 'bb · 에퀴티 ' + Math.round(fb.heroEquity * 100) + '%]';
      L.push(line);
    });
    L.push('');
    if (st.result) {
      L.push('— 결과 —');
      const r = st.result;
      if (r.showdown) {
        const parts = r.hands.map(function (h) {
          const hh = cardsStr(h.hole);
          return (h.seat === 0 ? '나 ' : st.players[h.seat].pos + ' ') + hh + ' (' + h.name + ')';
        });
        L.push('쇼다운: ' + parts.join(' vs ') + ' → ' + (r.winners.indexOf(0) >= 0 ? '나 ' : st.players[r.winnerSeat].pos + ' ') + (r.heroNetBb >= 0 ? '+' : '') + r.heroNetBb + 'bb');
      } else {
        const w = st.players[r.winnerSeat];
        L.push('폴드 승: ' + (w.seat === 0 ? '나' : w.pos) + ' (' + (w.seat === 0 ? cardsStr(w.hole) : '카드 비공개') + ') → 팟 ' + r.potBb + 'bb');
        L.push('나: ' + (r.heroNetBb >= 0 ? '+' : '') + r.heroNetBb + 'bb');
      }
    }
    const fbs = (feedbacks || []).filter(Boolean);
    if (fbs.length) {
      const cnt = [0, 0, 0, 0];
      let ev = 0;
      fbs.forEach(function (f) { cnt[f.grade]++; ev += f.evLoss; });
      const pts = fbs.reduce(function (a, f) { return a + GRADE_POINTS[f.grade]; }, 0);
      L.push('판정: 완벽 ' + cnt[0] + ' · 혼합 ' + cnt[1] + ' · 실수 ' + cnt[2] + ' · 블런더 ' + cnt[3] +
        ' · 평균 EV손실 ' + (ev / fbs.length).toFixed(2) + 'bb · GTO 정확도 ' + Math.round(pts / fbs.length * 100) + '%');
    }
    return L.join('\n');
  }

  /* ============================================================
   * Export
   * ============================================================ */
  return {
    // 카드
    cardId: cardId, cardStr: cardStr, cardLabel: cardLabel, cardsStr: cardsStr, fullDeck: fullDeck,
    RANK_NAME: RANK_NAME, SUIT_SYM: SUIT_SYM, CAT_NAME: CAT_NAME, POS_NAMES: POS_NAMES,
    // 평가
    evaluate: evaluate, catOf: catOf, decodeScore: decodeScore, handName: handName, bestHandName: bestHandName,
    // 핸드키
    ALL_KEYS: ALL_KEYS, KEY_IDX: KEY_IDX, KEY_COMBOS: KEY_COMBOS, handKey: handKey, keyFromCards: keyFromCards,
    expandToken: expandToken, parseRange: parseRange,
    // 차트
    CHARTS: CHARTS, chartPct: chartPct, preflopNode: preflopNode, preflopRaiseTo: preflopRaiseTo,
    // 수치
    potOdds: potOdds, mdf: mdf, bluffRatio: bluffRatio, fmtBb: fmtBb, round2: round2, clamp: clamp,
    // 에퀴티
    makeSampler: makeSampler, equityVsSamplers: equityVsSamplers, equityVsRandom: equityVsRandom,
    preflopList: preflopList, comboList: comboList, topFraction: topFraction,
    // 보드/드로우/블로커
    classifyBoard: classifyBoard, analyzeDraws: analyzeDraws, blockerNote: blockerNote,
    // 게임
    createGame: createGame, legalActions: legalActions, totalCommitted: totalCommitted, posOf: posOf,
    STYLE_PARAMS: STYLE_PARAMS, STYLE_KEYS: Object.keys(STYLE_PARAMS),
    // 평가/피드백
    evaluateDecision: evaluateDecision, gradeFrom: gradeFrom, evCatOf: evCatOf,
    GRADE_LABELS: GRADE_LABELS, GRADE_SHORT: GRADE_SHORT, GRADE_POINTS: GRADE_POINTS,
    buildHandHistory: buildHandHistory, mulberry32: mulberry32, shuffle: shuffle
  };
});
