/* 홀덤 GTO 플레이 — UI (바닐라 JS, 외부 의존성 0) */
(function () {
  'use strict';
  const E = window.GTOEngine;
  const STORE_KEY = 'holdem-gto-play-v1';
  const CACHE_NAME = 'holdem-gto-play-v1';
  const SUIT_SYM = E.SUIT_SYM, RANK_NAME = E.RANK_NAME;
  const SEAT_NAMES = ['나', '봇 A', '봇 B', '봇 C', '봇 D', '봇 E'];
  const STREET_KO = { preflop: '프리플랍', flop: '플랍', turn: '턴', river: '리버', over: '쇼다운' };
  const TIERS = [
    { name: '루키', ico: '🔰', hands: 0, acc: 0 },
    { name: '레귤러', ico: '🎖', hands: 15, acc: 55 },
    { name: '샤크', ico: '🦈', hands: 60, acc: 68 },
    { name: 'GTO 마스터', ico: '👑', hands: 150, acc: 78 }
  ];
  const STYLE_DESC = {
    gto: '근사 GTO 차트·균형 모델 그대로 플레이',
    lag: '오픈·3벳·블러프를 늘린 루즈 어그레시브',
    tag: '타이트하게 폴드·콜 위주, 블러프 최소'
  };
  const DEFAULT_SETTINGS = { coaching: 'instant', style: 'gto', position: 'random', sound: false, autoNext: true };
  const DEFAULT_STATS = { hands: 0, decisions: 0, evLoss: 0, grades: [0, 0, 0, 0], streak: 0, bestStreak: 0, netBb: 0, history: [], heroStackU: 200 };

  /* ---------- 저장소 ---------- */
  function loadStore() {
    const out = { settings: Object.assign({}, DEFAULT_SETTINGS), stats: Object.assign({}, DEFAULT_STATS, { grades: [0, 0, 0, 0], history: [] }) };
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && typeof d === 'object') {
          if (d.settings) {
            Object.keys(DEFAULT_SETTINGS).forEach(function (k) { if (d.settings[k] !== undefined) out.settings[k] = d.settings[k]; });
          }
          if (d.stats) {
            Object.keys(DEFAULT_STATS).forEach(function (k) { if (d.stats[k] !== undefined) out.stats[k] = d.stats[k]; });
            if (!Array.isArray(out.stats.grades) || out.stats.grades.length !== 4) out.stats.grades = [0, 0, 0, 0];
            if (!Array.isArray(out.stats.history)) out.stats.history = [];
          }
        }
      }
    } catch (err) { /* 저장소 없음/손상 → 기본값 */ }
    return out;
  }
  let S;
  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (err) { /* 무시 */ }
  }

  /* ---------- 상태 ---------- */
  let game = null;
  let phase = 'idle'; // 'hero' | 'waiting' | 'feedback' | 'handover'
  let handFeedbacks = [];
  let reviewPending = [];
  let betPanel = null;
  let sheetKind = null;
  let curFb = null;
  let advTimer = null;
  let autoNextTimer = null;
  let toastTimer = null;
  let lastButton = -1;
  let pendingRebuy = false;
  let resetArmed = false;
  let handOverDone = 0;
  let renderedBoard = {};
  let heroAnimHand = 0;
  let aiAnimHand = 0;
  let lastPot = 0;
  let winGlowHand = 0;
  const swState = { status: 'idle' };

  /* ---------- 도우미 ---------- */
  function $(sel) { return document.querySelector(sel); }
  function fmt(x) { const r = Math.round(x * 10) / 10; return Number.isInteger(r) ? String(r) : r.toFixed(1); }
  function roundHalf(x) { return Math.round(x * 2) / 2; }
  function signed(x) { const r = Math.round(x * 100) / 100; return (r > 0 ? '+' : '') + (Number.isInteger(r) ? r : r.toFixed(2).replace(/0$/, '')); }
  function accPoints() { return S.stats.grades[0] + S.stats.grades[1] * 0.6 + S.stats.grades[2] * 0.15; }
  function accuracyPct() { return S.stats.decisions ? Math.round(accPoints() / S.stats.decisions * 100) : null; }
  function tierInfo() {
    const acc = accuracyPct() == null ? 0 : accuracyPct();
    let cur = TIERS[0];
    for (let i = TIERS.length - 1; i >= 0; i--) {
      if (S.stats.hands >= TIERS[i].hands && acc >= TIERS[i].acc) { cur = TIERS[i]; break; }
    }
    const next = TIERS[Math.min(TIERS.length - 1, TIERS.indexOf(cur) + 1)];
    let nextText;
    if (next === cur) nextText = '최고 티어 달성!';
    else {
      const needH = Math.max(0, next.hands - S.stats.hands);
      const needA = Math.max(0, next.acc - acc);
      nextText = (needH > 0 ? '핸드 ' + needH + '개' : '') + (needH > 0 && needA > 0 ? ' · ' : '') + (needA > 0 ? '정확도 +' + needA + '%p' : '');
      if (!nextText) nextText = next.name + ' 조건 충족';
    }
    return { cur: cur, next: next, nextText: nextText, acc: acc };
  }

  /* ---------- 사운드 (Web Audio, 기본 꺼짐) ---------- */
  const Sound = {
    ctx: null,
    ensure: function () {
      try {
        if (!this.ctx) {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (!AC) return null;
          this.ctx = new AC();
        }
        if (this.ctx.state === 'suspended') this.ctx.resume();
        return this.ctx;
      } catch (err) { return null; }
    },
    tone: function (freq, dur, type, gain, when, slideTo) {
      const ctx = this.ensure(); if (!ctx) return;
      const t0 = ctx.currentTime + (when || 0);
      const osc = ctx.createOscillator(); const g = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain || 0.05, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + dur + 0.03);
    },
    deal: function () { if (!S.settings.sound) return; this.tone(620, 0.05, 'triangle', 0.035); this.tone(820, 0.045, 'triangle', 0.025, 0.06); },
    chip: function () { if (!S.settings.sound) return; this.tone(980, 0.045, 'triangle', 0.04); this.tone(1240, 0.05, 'sine', 0.03, 0.05); },
    check: function () { if (!S.settings.sound) return; this.tone(180, 0.07, 'square', 0.035); },
    fold: function () { if (!S.settings.sound) return; this.tone(420, 0.12, 'sine', 0.03, 0, 200); },
    win: function () { if (!S.settings.sound) return; [523, 659, 784, 1047].forEach(function (f, i) { Sound.tone(f, 0.16, 'triangle', 0.05, i * 0.075); }); },
    lose: function () { if (!S.settings.sound) return; this.tone(300, 0.18, 'sine', 0.035, 0, 190); },
    perfect: function () { if (!S.settings.sound) return; this.tone(1318, 0.08, 'sine', 0.04); this.tone(1760, 0.12, 'sine', 0.035, 0.07); },
    act: function (action) {
      if (!S.settings.sound) return;
      if (action === 'check') this.check();
      else if (action === 'fold') this.fold();
      else this.chip();
    }
  };

  /* ---------- 오프라인 PWA 상태 ---------- */
  function initOffline() {
    if (location.protocol === 'file:') { swState.status = 'file'; return; }
    if (!('serviceWorker' in navigator)) { swState.status = 'unsupported'; return; }
    swState.status = 'installing';
    const markReady = function () {
      if (swState.status === 'ready') return;
      swState.status = 'ready';
      renderFoot();
      if (sheetKind === 'settings') refreshSettingsSheet();
    };
    try {
      navigator.serviceWorker.addEventListener('controllerchange', markReady);
      navigator.serviceWorker.register('./sw.js').then(function () {
        return navigator.serviceWorker.ready;
      }).then(function () { return markReady(); }).catch(function () {
        if (swState.status !== 'ready') { swState.status = 'failed'; renderFoot(); }
      });
    } catch (err) { swState.status = 'failed'; }
  }
  function offlineBadgeHTML() {
    const st = swState.status;
    if (st === 'ready') return '<span class="offline ready" id="offlineBadge"><i class="dot"></i>오프라인 준비 완료 · 비행기 모드에서도 플레이</span>';
    if (st === 'installing' || st === 'idle') return '<span class="offline pending" id="offlineBadge"><i class="dot"></i>오프라인 저장 중…</span>';
    if (st === 'file') return '<span class="offline off" id="offlineBadge"><i class="dot"></i>로컬 파일 실행 — 온라인 주소에서 한 번 열면 오프라인 저장</span>';
    if (st === 'unsupported') return '<span class="offline off" id="offlineBadge"><i class="dot"></i>이 브라우저는 오프라인 저장을 지원하지 않음</span>';
    return '<span class="offline off" id="offlineBadge"><i class="dot"></i>오프라인 저장 실패 — 온라인에서 새로고침 후 재시도</span>';
  }

  /* ---------- 토스트 ---------- */
  function toast(msg) {
    const t = $('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, 1900);
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.top = '0'; ta.style.left = '0'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.focus(); ta.select();
      const ok = document.execCommand('copy');
      ta.remove(); return ok;
    } catch (err) { return false; }
  }

  /* ---------- 카드 / 좌석 HTML ---------- */
  function cardHTML(card, cls, delay) {
    const suit = card & 3, r = card >> 2;
    return '<div class="card suit-' + suit + (cls ? ' ' + cls : '') + '"' + (delay ? ' style="--d:' + delay + 'ms"' : '') + '>' +
      '<span class="cr">' + RANK_NAME[r] + '</span><span class="cs">' + SUIT_SYM[suit] + '</span></div>';
  }
  function backHTML(cls, delay) {
    return '<div class="card back' + (cls ? ' ' + cls : '') + '"' + (delay ? ' style="--d:' + delay + 'ms"' : '') + '></div>';
  }
  function miniCards(cards) {
    return '<span class="cc">' + cards.map(function (c) { return cardHTML(c); }).join('') + '</span>';
  }

  function seatHTML(p, st) {
    const res = st.result;
    const isHero = p.isHero;
    const revealed = res && res.hands ? res.hands.some(function (h) { return h.seat === p.seat; }) : false;
    const cls = ['seat', 'seat-' + p.seat];
    if (p.folded) cls.push('folded');
    if (p.allIn && !p.folded) cls.push('allin');
    if (st.phase === 'betting' && st.toAct === p.seat) cls.push('active');
    if (res && res.winners && res.winners.indexOf(p.seat) >= 0) cls.push('winner');
    if (revealed && !isHero) cls.push('reveal');

    let cards = '';
    if (isHero) {
      let anim = '';
      if (heroAnimHand !== st.handNo) { anim = 'flip'; heroAnimHand = st.handNo; }
      cards = '<div class="seat-cards">' +
        cardHTML(p.hole[0], anim, anim ? 20 : 0) + cardHTML(p.hole[1], anim, anim ? 110 : 0) + '</div>';
    } else if (revealed) {
      cards = '<div class="seat-cards">' + cardHTML(p.hole[0]) + cardHTML(p.hole[1]) + '</div>';
    } else {
      const anim = aiAnimHand !== st.handNo ? 'deal' : '';
      cards = '<div class="seat-cards">' + backHTML(anim, anim ? 160 + p.seat * 35 : 0) + backHTML(anim, anim ? 190 + p.seat * 35 : 0) + '</div>';
    }

    let pill = '';
    if (p.lastAction) {
      const la = p.lastAction;
      pill = '<span class="apill ' + la.kind + '">' + la.label + '</span>';
    }
    const plate = '<div class="seat-plate">' +
      '<span class="pos ' + p.pos + '">' + p.pos + '</span>' +
      '<span class="pname">' + SEAT_NAMES[p.seat] + '</span>' +
      '<span class="stack">' + fmt(p.stack / 2) + 'bb</span>' +
      (p.allIn && !p.folded ? '<span class="allin-tag">ALL-IN</span>' : '') +
      (st.button === p.seat ? '<span class="dealer">D</span>' : '') +
      '</div>';

    const top = p.seat === 0 || p.seat === 1 || p.seat === 5;
    return '<div class="' + cls.join(' ') + '">' + (top ? pill + cards + plate : cards + plate + pill) + '</div>';
  }

  function renderTable() {
    const table = $('#table'); const st = game && game.state;
    if (!st) return;
    const res = st.result;
    const potBb = res ? res.potBb : E.totalCommitted(st) / 2;

    // 보드 카드 (새로 나온 카드만 deal 애니메이션)
    let newIdx = 0;
    let boardHTML = '';
    for (let i = 0; i < 5; i++) {
      if (i < st.board.length) {
        const c = st.board[i];
        const isNew = !renderedBoard[c];
        if (isNew) renderedBoard[c] = 1;
        boardHTML += cardHTML(c, isNew ? 'deal' : '', isNew ? newIdx++ * 90 : 0);
      } else {
        boardHTML += '<div class="bslot"></div>';
      }
    }
    const pulse = potBb > lastPot + 1e-9 && phase !== 'handover';
    lastPot = potBb;

    let tableCls = 'table';
    if (res && res.heroNetBb > 0 && st.handNo !== winGlowHand && phase === 'handover') { tableCls += ' win'; winGlowHand = st.handNo; }

    let html = '<div class="felt"></div><div class="felt-mark">GTO 6-MAX · 100BB</div>';
    html += '<div class="table-center">' +
      '<div class="potpill' + (pulse ? ' pulse' : '') + '"><span class="chipstack"><i></i><i></i><i></i></span>팟 <b>' + fmt(potBb) + '</b>bb</div>' +
      '<div class="board">' + boardHTML + '</div>' +
      '<div class="streetlbl">' + (res ? (res.showdown ? 'SHOWDOWN' : 'RESULT') : STREET_KO[st.street]) + '</div>' +
      '</div>';
    for (let s = 0; s < 6; s++) html += seatHTML(st.players[s], st);
    table.className = tableCls;
    table.innerHTML = html;
  }

  function renderTop() {
    const st = game && game.state;
    const tb = $('#tierBadge');
    const t = tierInfo();
    if (tb) { tb.textContent = t.cur.ico + ' ' + t.cur.name; tb.title = '다음 티어(' + t.next.name + '): ' + t.nextText; }
    const sb = $('#btnSound');
    if (sb) { sb.textContent = S.settings.sound ? '🔊' : '🔇'; sb.classList.toggle('on', !!S.settings.sound); }

    const row = $('#statsRow'); if (!row) return;
    const stackBb = st ? st.players[0].stack / 2 : S.stats.heroStackU / 2;
    const acc = accuracyPct();
    const hist = S.stats.history;
    let spark = '';
    if (hist.length >= 2) {
      let cum = 0; const pts = [0];
      hist.forEach(function (x) { cum += x; pts.push(cum); });
      const min = Math.min.apply(null, pts), max = Math.max.apply(null, pts);
      const span = Math.max(1e-6, max - min);
      const w = 42, h = 15, n = pts.length;
      const d = pts.map(function (v, i) { return (i / (n - 1) * w).toFixed(1) + ',' + (h - 1 - ((v - min) / span) * (h - 2)).toFixed(1); }).join(' ');
      const col = cum >= 0 ? '#4ade80' : '#fb7185';
      spark = '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true"><polyline fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" points="' + d + '"/></svg>';
    }
    const netCls = S.stats.netBb > 0 ? 'plus' : (S.stats.netBb < 0 ? 'minus' : '');
    row.innerHTML =
      '<span class="spill"><span class="lbl">스택</span><b>' + fmt(stackBb) + 'bb</b></span>' +
      '<span class="spill net ' + netCls + ' sparrow"><span class="lbl">세션</span><b>' + signed(S.stats.netBb) + 'bb</b>' + spark + '</span>' +
      '<span class="spill">🔥 <b>' + S.stats.streak + '</b></span>' +
      '<span class="spill"><span class="lbl">정확도</span><b>' + (acc == null ? '—' : acc + '%') + '</b></span>';
  }

  function renderFoot() {
    const f = $('#foot'); if (!f) return;
    f.innerHTML = '<div class="footnote">근사 GTO 레인지(6맥스 100bb) + 실시간 에퀴티·MDF·블로커 계산 · 유료 솔버와 세부 빈도 차이 있음 · 오프라인·무료 · 학습·연습용</div>' + offlineBadgeHTML();
  }

  function betPanelHTML(la, st) {
    const potBb = la.potU / 2, toCallBb = la.toCall / 2, curBb = st.currentBet / 2;
    const bp = betPanel;
    const mode = bp.mode;
    let chips;
    if (mode === 'bet') {
      chips = [
        { label: '33%', v: roundHalf(potBb * 0.33) }, { label: '50%', v: roundHalf(potBb * 0.5) },
        { label: '75%', v: roundHalf(potBb * 0.75) }, { label: '100%', v: roundHalf(potBb) },
        { label: '올인', v: bp.maxBb }
      ];
    } else {
      chips = [
        { label: '2.5x', v: roundHalf(curBb * 2.5) }, { label: '3x', v: roundHalf(curBb * 3) },
        { label: '팟', v: roundHalf(curBb + potBb + toCallBb) }, { label: '올인', v: bp.maxBb }
      ];
    }
    chips = chips.map(function (c) { return { label: c.label, v: Math.min(bp.maxBb, Math.max(bp.minBb, c.v)) }; });
    const amt = bp.amountBb;
    const pctTxt = mode === 'bet'
      ? (potBb > 0 ? Math.round(amt / potBb * 100) + '% 팟' : '')
      : '총 레이즈-투 · 추가 ' + fmt(Math.max(0, amt - curBb)) + 'bb';
    const chipsHTML = chips.map(function (c) {
      return '<button class="qchip' + (Math.abs(c.v - amt) < 0.01 ? ' on' : '') + '" data-act="chip" data-v="' + c.v + '">' + c.label + '</button>';
    }).join('');
    return '<div class="betpanel">' +
      '<div class="bet-head"><div class="bet-amt"><span id="betAmt">' + fmt(amt) + '</span><small>bb</small></div><div class="bet-pct" id="betPct">' + pctTxt + '</div></div>' +
      '<input class="betslider" id="betSlider" type="range" min="' + bp.minBb + '" max="' + bp.maxBb + '" step="0.5" value="' + amt + '" aria-label="베팅 금액">' +
      '<div class="quickchips">' + chipsHTML + '</div>' +
      '<div class="actions">' +
      '<button class="btn ghost" data-act="cancelbet">취소</button>' +
      '<button class="btn raise" data-act="confirmbet" style="flex:1.4">' + (mode === 'bet' ? '베팅 확정' : '레이즈 확정') + '<small>' + fmt(amt) + 'bb</small></button>' +
      '</div></div>';
  }

  function renderAction() {
    const zone = $('#actionZone'); const st = game && game.state;
    if (!zone || !st) return;
    if (phase === 'hero' && st.toAct === 0) {
      const la = E.legalActions(st, 0);
      if (!betPanel) {
        const potBb = E.totalCommitted(st) / 2, toCallBb = la.toCall / 2;
        const handNow = st.board.length ? E.bestHandName(st.players[0].hole, st.board) : E.handKey(st.players[0].hole[0], st.players[0].hole[1]);
        let info = '내 차례 · <b>' + STREET_KO[st.street] + '</b> · 팟 <b>' + fmt(potBb) + 'bb</b>';
        if (toCallBb > 0) info += ' · 콜 <b>' + fmt(toCallBb) + 'bb</b> <span style="opacity:.85">(필요 승률 ' + Math.round(la.potOdds * 100) + '%)</span>';
        info += ' <span class="handnow">· ' + (st.board.length ? '내 핸드: ' : '') + handNow + '</span>';
        const btns = [];
        const isRfi = st.street === 'preflop' && st.preflopRaises === 0 && toCallBb > 0; // 오픈 전 림프는 차트에 없음 → 폴드/레이즈만
        if (isRfi) {
          btns.push('<button class="btn fold" data-act="fold">폴드</button>');
          if (la.canRaise) btns.push('<button class="btn raise" data-act="openbet" style="flex:1.6">레이즈<small>오픈 2.5~3bb</small></button>');
        } else {
          if (toCallBb > 0) btns.push('<button class="btn fold" data-act="fold">폴드</button>');
          if (toCallBb > 0) btns.push('<button class="btn call" data-act="call">콜<small>' + fmt(toCallBb) + 'bb</small></button>');
          else btns.push('<button class="btn check" data-act="check">체크</button>');
          if (la.canRaise) btns.push('<button class="btn raise" data-act="openbet">' + (st.currentBet === 0 ? '베팅' : '레이즈') + '</button>');
        }
        zone.innerHTML = '<div class="turninfo">' + info + '</div><div class="actions">' + btns.join('') + '</div>';
      } else {
        zone.innerHTML = betPanelHTML(la, st);
        bindBetPanel();
      }
    } else if (phase === 'waiting') {
      const last = st.actions.length ? st.actions[st.actions.length - 1] : null;
      const txt = last ? (last.isHero ? '나' : SEAT_NAMES[last.seat]) + ' — ' + last.label : '카드를 나눠주는 중…';
      zone.innerHTML = '<div class="waiting"><span class="spinner"></span><span>' + txt + '</span></div>';
    } else {
      zone.innerHTML = '<div class="waiting" style="visibility:hidden">.</div>';
    }
  }

  function bindBetPanel() {
    const sl = $('#betSlider');
    if (!sl) return;
    sl.addEventListener('input', function () {
      betPanel.amountBb = Number(sl.value);
      updateBetLabels();
    });
  }
  function updateBetLabels() {
    const st = game.state; const la = E.legalActions(st, 0); const bp = betPanel;
    const potBb = la.potU / 2, curBb = st.currentBet / 2;
    const amt = bp.amountBb;
    const a = $('#betAmt'); if (a) a.textContent = fmt(amt);
    const p = $('#betPct');
    if (p) p.textContent = bp.mode === 'bet' ? (potBb > 0 ? Math.round(amt / potBb * 100) + '% 팟' : '') : '총 레이즈-투 · 추가 ' + fmt(Math.max(0, amt - curBb)) + 'bb';
    const conf = document.querySelector('[data-act="confirmbet"] small');
    if (conf) conf.textContent = fmt(amt) + 'bb';
    document.querySelectorAll('.qchip').forEach(function (el) {
      el.classList.toggle('on', Math.abs(Number(el.dataset.v) - amt) < 0.01);
    });
  }

  function render() {
    renderTop();
    renderTable();
    renderAction();
    renderFoot();
  }

  /* ---------- 시트 ---------- */
  function showSheet(kind, html) {
    sheetKind = kind;
    const bd = $('#backdrop'), sh = $('#sheet');
    sh.innerHTML = html;
    sh.scrollTop = 0;
    bd.hidden = false;
  }
  function closeSheet() {
    sheetKind = null;
    $('#backdrop').hidden = true;
    $('#sheet').innerHTML = '';
  }
  function refreshSettingsSheet() {
    if (sheetKind !== 'settings') return;
    const sc = $('#sheet').scrollTop;
    $('#sheet').innerHTML = settingsHTML();
    $('#sheet').scrollTop = sc;
  }

  function gradeBadge(fb) {
    return '<span class="grade g' + fb.grade + '">' + E.GRADE_LABELS[fb.grade] + '</span>';
  }
  function freqBarHTML(fb) {
    const groups = fb.groups.filter(function (g) { return g.p > 0.004; });
    const total = groups.reduce(function (a, g) { return a + g.p; }, 0) || 1;
    let segs = '', legend = [];
    groups.forEach(function (g) {
      const pct = g.p / total * 100;
      segs += '<div class="freqseg ' + g.key + '" style="width:' + pct.toFixed(1) + '%">' + (pct >= 17 ? g.label + ' ' + Math.round(pct) + '%' : '') + '</div>';
      legend.push(g.label + ' ' + Math.round(pct) + '%');
    });
    return '<div class="freqbar">' + segs + '</div><div class="freqlegend">GTO 추천 빈도: ' + legend.join(' · ') + '</div>';
  }
  function feedbackCardHTML(fb) {
    const miniHole = miniCards(fb.hole);
    const boardMini = fb.board && fb.board.length ? miniCards(fb.board) : '';
    const rec = fb.recommended;
    let recTxt = rec.label + (rec.sizeBb != null ? ' ' + fmt(rec.sizeBb) + 'bb' : '');
    if (fb.street !== 'preflop' && rec.key === 'call') recTxt = '콜 ' + fmt(fb.toCallBb) + 'bb';
    if (fb.street !== 'preflop' && rec.key === 'check') recTxt = '체크';
    const recPct = Math.round((rec.p || 0) * 100);
    let choice = '<span><span class="k">내 선택 </span><span class="v">' + fb.chosen.label + '</span></span>' +
      '<span><span class="k">추천 </span><span class="v rec">' + recTxt + (fb.street === 'preflop' ? ' (' + recPct + '%)' : '') + '</span></span>';
    const stats = [];
    stats.push('<div class="stat"><span class="k">에퀴티 (vs 상대 레인지)</span><span class="v">' + Math.round(fb.heroEquity * 100) + '%</span></div>');
    if (fb.requiredEquity != null) {
      const good = fb.heroEquity >= fb.requiredEquity;
      stats.push('<div class="stat"><span class="k">콜 필요 승률 (팟 오즈)</span><span class="v ' + (good ? 'good' : 'warn') + '">' + Math.round(fb.requiredEquity * 100) + '% · ' + (good ? '콜 +EV' : '콜 −EV') + '</span></div>');
    }
    if (fb.mdf != null) stats.push('<div class="stat"><span class="k">MDF (최소 방어 빈도)</span><span class="v">' + Math.round(fb.mdf * 100) + '%</span></div>');
    if (fb.bluffRatio != null) stats.push('<div class="stat"><span class="k">밸런스 블러프 비중</span><span class="v">' + Math.round(fb.bluffRatio * 100) + '%</span></div>');
    if (fb.boardInfo) stats.push('<div class="stat"><span class="k">추천 베팅 사이즈 (보드 텍스처)</span><span class="v">' + fb.boardInfo.cbSize + ' 팟</span></div>');

    let boardLine = '';
    if (fb.boardInfo) boardLine = '<div class="boardline"><b>보드 ' + fb.boardInfo.tags.join(' · ') + '</b> — ' + fb.boardInfo.advice + '</div>';
    return '<div class="fb-card g' + fb.grade + '">' +
      '<div class="fb-top">' + gradeBadge(fb) + '<span class="fb-ev">추정 EV 손실 <b>' + fb.evLoss.toFixed(2) + 'bb</b></span></div>' +
      '<div class="fb-choice">' + choice + '</div>' +
      freqBarHTML(fb) +
      '<div class="statgrid">' + stats.join('') + '</div>' +
      boardLine +
      '<ul class="reasons">' + fb.reasons.map(function (r) { return '<li>' + r + '</li>'; }).join('') + '</ul>' +
      '</div>';
  }
  function fbHeadHTML(fb) {
    return '<span class="pos ' + fb.position + '">' + fb.position + '</span> ' + STREET_KO[fb.street] + ' · ' + fb.key + ' ' +
      '<span style="display:inline-flex;vertical-align:middle">' + miniCards(fb.hole) + (fb.board && fb.board.length ? ' <span style="color:#64748b;margin:0 3px">|</span> ' + miniCards(fb.board) : '') + '</span>';
  }

  function showFeedbackSheet(fb) {
    curFb = fb;
    phase = 'feedback';
    showSheet('feedback',
      '<div class="sheet-handle"></div>' +
      '<div class="sheet-head"><div class="sheet-title">' + fbHeadHTML(fb) + '</div><div class="sheet-sub">핸드 #' + fb.handNo + ' · 즉시 코칭</div></div>' +
      feedbackCardHTML(fb) +
      '<div class="sheetbtns"><button class="btn primary" data-act="continue" style="flex:1.6">계속 ▶</button>' +
      '<button class="btn ghost" data-act="copy">히스토리 복사</button></div>');
    render();
  }
  function continueFromFeedback() {
    closeSheet();
    curFb = null;
    if (game.isHandOver()) { onHandOver(); return; }
    scheduleAdvance();
  }

  function handOverHTML() {
    const st = game.state, r = st.result;
    const heroWin = r.winners && r.winners.indexOf(0) >= 0;
    let title, netCls = r.heroNetBb > 0 ? 'plus' : (r.heroNetBb < 0 ? 'minus' : 'zero');
    if (!r.showdown) {
      if (r.winnerSeat === 0) title = (r.potBb === 1.5 && !r.heroFolded ? '👑 블라인드 수집 — 모두 폴드' : '🏆 모두 폴드 — 팟 획득');
      else if (r.heroFolded) title = '폴드';
      else title = SEAT_NAMES[r.winnerSeat] + ' 폴드 승';
    } else {
      if (heroWin) title = r.winners.length > 1 ? '🤝 스플릿 팟' : '🏆 승리!';
      else title = r.winners.length > 1 ? '스플릿 팟 (상대 승)' : '패배';
    }
    const netTxt = (r.heroNetBb > 0 ? '+' : '') + fmt(r.heroNetBb) + 'bb';

    // 쇼다운/승자 카드 행
    let sd = '';
    if (r.showdown) {
      const hands = r.hands.slice().sort(function (a, b) { const aw = r.winners.indexOf(a.seat) >= 0 ? 0 : 1; const bw = r.winners.indexOf(b.seat) >= 0 ? 0 : 1; return aw - bw; });
      sd = hands.map(function (h) {
        const w = r.winners.indexOf(h.seat) >= 0;
        return '<div class="sdrow' + (w ? ' win' : '') + '"><span class="who">' + SEAT_NAMES[h.seat] + ' · ' + st.players[h.seat].pos + '</span>' +
          '<span class="cc">' + cardHTML(h.hole[0]) + cardHTML(h.hole[1]) + '</span><span class="hn">' + (w ? '🏆 ' : '') + h.name + '</span></div>';
      }).join('');
    } else {
      const w = st.players[r.winnerSeat];
      sd = '<div class="sdrow win"><span class="who">' + SEAT_NAMES[w.seat] + ' · ' + w.pos + '</span>' +
        '<span class="cc">' + cardHTML(w.hole[0]) + cardHTML(w.hole[1]) + '</span><span class="hn">🏆 폴드 승 · 팟 ' + fmt(r.potBb) + 'bb</span></div>';
    }

    const boardMini = st.board.length ? '<div class="sdrow" style="justify-content:center"><span class="cc">' + st.board.map(function (c) { return cardHTML(c); }).join('') + '</span></div>' : '';

    // 이번 핸드 결정 통계
    const fbs = S.settings.coaching === 'review' ? reviewPending : handFeedbacks;
    let chips = '';
    if (fbs.length) {
      const cnt = [0, 0, 0, 0]; let ev = 0;
      fbs.forEach(function (f) { cnt[f.grade]++; ev += f.evLoss; });
      chips = '<div class="chips">' +
        '<span class="chip g0">완벽 ' + cnt[0] + '</span>' +
        '<span class="chip g1">혼합 ' + cnt[1] + '</span>' +
        '<span class="chip g2">실수 ' + cnt[2] + '</span>' +
        '<span class="chip g3">블런더 ' + cnt[3] + '</span>' +
        '<span class="chip">평균 EV손실 ' + (ev / fbs.length).toFixed(2) + 'bb</span>' +
        '</div>';
    } else {
      chips = '<div class="chips"><span class="chip">이번 핸드는 내 결정이 없었어요</span></div>';
    }

    // 복기 영역
    let reviewHTML = '';
    if (S.settings.coaching === 'review') {
      if (reviewPending.length) {
        reviewHTML = '<div class="sect-title">핸드 복기 (' + reviewPending.length + '개 결정)</div>' +
          reviewPending.map(function (fb) {
            return '<div style="margin-bottom:4px;font-size:11px;color:#94a3b8;font-weight:700">' + fbHeadHTML(fb) + '</div>' + feedbackCardHTML(fb);
          }).join('');
      }
    } else if (handFeedbacks.length) {
      reviewHTML = '<div class="sect-title">이번 핸드 결정</div>' + handFeedbacks.map(function (fb) {
        return '<div class="review-line"><span class="st">' + STREET_KO[fb.street] + '</span><span class="ac">' + fb.chosen.label + '</span>' +
          '<span class="gd g' + fb.grade + '">' + fb.gradeShort + (fb.evLoss > 0.004 ? ' · −' + fb.evLoss.toFixed(2) + 'bb' : '') + '</span></div>';
      }).join('');
    }
    const notes = [];
    if (game.heroStackU < 4) notes.push('스택 소진 — 다음 핸드에 100bb 자동 리바이');
    else if (game.lastRebuy) notes.push('100bb 리바이 후 시작한 핸드');
    if (S.settings.autoNext) notes.push('잠시 후 다음 핸드 자동 시작 (설정에서 끄기)');

    return '<div class="sheet-handle"></div>' +
      '<div class="result-hero"><div class="result-title">' + title + '</div><div class="result-net ' + netCls + '">' + netTxt + '</div>' +
      '<div class="result-sub">' + SEAT_NAMES[0] + ' · ' + st.players[0].pos + ' · 팟 ' + fmt(r.potBb) + 'bb · 잔고 ' + fmt(st.players[0].stack / 2) + 'bb</div></div>' +
      boardMini + sd + chips + reviewHTML +
      (notes.length ? '<div class="result-sub" style="text-align:center;margin-top:8px">' + notes.join(' · ') + '</div>' : '') +
      '<div class="sheetbtns"><button class="btn primary" data-act="next-hand" style="flex:1.6">다음 핸드 ▶</button>' +
      '<button class="btn ghost" data-act="copy">히스토리 복사</button></div>';
  }

  function showHandOverSheet() {
    showSheet('handover', handOverHTML());
  }

  function settingsHTML() {
    const s = S.settings; const t = tierInfo();
    const acc = accuracyPct();
    const posBtn = function (key, label) { return '<button data-act="set" data-key="position" data-val="' + key + '" class="' + (s.position === key ? 'on' : '') + '">' + label + '</button>'; };
    const segBtn = function (key, val, label) { return '<button data-act="set" data-key="' + key + '" data-val="' + val + '" class="' + (s[key] === val ? 'on' : '') + '">' + label + '</button>'; };
    return '<div class="sheet-handle"></div>' +
      '<div class="sheet-head"><div class="sheet-title">⚙ 설정</div><div class="sheet-sub">' + offlineBadgeHTML() + '</div></div>' +
      '<div class="setrow"><div class="setlabel">코칭 모드</div><div class="seg">' +
        segBtn('coaching', 'instant', '즉시 코칭') + segBtn('coaching', 'review', '핸드 후 복기') +
      '</div></div>' +
      '<div class="setrow"><div class="setlabel">빌런 스타일 <small>' + STYLE_DESC[s.style] + '</small></div><div class="seg">' +
        segBtn('style', 'gto', 'GTO 균형') + segBtn('style', 'lag', '루즈 어그레시브') + segBtn('style', 'tag', '타이트 패시브') +
      '</div></div>' +
      '<div class="setrow"><div class="setlabel">포지션 집중 <small>다음 핸드부터 적용</small></div><div class="seg wrap">' +
        posBtn('random', '랜덤') + posBtn('UTG', 'UTG') + posBtn('HJ', 'HJ') + posBtn('CO', 'CO') + posBtn('BTN', 'BTN') + posBtn('SB', 'SB') + posBtn('BB', 'BB') +
      '</div></div>' +
      '<div class="setrow"><div class="switchrow"><div><div class="t">사운드 효과</div><div class="s">카드·칩·체크·승리음 (Web Audio, 기본 꺼짐)</div></div><button class="switch' + (s.sound ? ' on' : '') + '" data-act="toggle" data-key="sound" aria-label="사운드 토글"></button></div>' +
      '<div class="switchrow"><div><div class="t">자동 다음 핸드</div><div class="s">핸드 종료 2.4초 후 자동으로 다음 핸드 시작</div></div><button class="switch' + (s.autoNext ? ' on' : '') + '" data-act="toggle" data-key="autoNext" aria-label="자동 진행 토글"></button></div></div>' +
      '<div class="setrow"><div class="chips" style="gap:8px">' +
        '<button class="btn ghost sm" data-act="rebuy" style="flex:1">스택 리바이 (100bb)</button>' +
        '<button class="btn ghost sm" data-act="reset" style="flex:1;' + (resetArmed ? 'border-color:#ef4444;color:#fca5a5' : '') + '">' + (resetArmed ? '정말 초기화할까요?' : '세션 기록 초기화') + '</button>' +
      '</div></div>' +
      '<div class="info-box">' +
        '<b>🎖 티어 진행</b> — ' + t.cur.ico + ' ' + t.cur.name + ' · GTO 정확도 ' + (acc == null ? '—' : acc + '%') + ' · 핸드 ' + S.stats.hands + ' · 최고 스트릭 🔥 ' + S.stats.bestStreak + '<br>다음 티어(' + t.next.name + ')까지: <b>' + t.nextText + '</b><br><br>' +
        '<b>📶 오프라인 PWA</b> — 첫 방문 시 앱 전체(index.html·매니페스트·아이콘)가 서비스 워커에 저장되어, 비행기 모드에서도 아이폰 홈 화면 아이콘으로 실행됩니다. 상태: ' + offlineBadgeHTML() + '<br><br>' +
        '<b>🤖 AI 작동 방식</b> — LLM·서버 호출 없이 브라우저 안에서만 계산합니다. 프리플랩: 6맥스 100bb 근사 GTO 레인지 28개 노드(혼합 빈도 포함). 포스트플랍: 몬테카를로 에퀴티 + 팟 오즈·MDF·블로커·보드 텍스처 모델로 의사결정과 코칭을 만듭니다. 유료 솔버와 세부 빈도·사이즈는 다를 수 있고, 학습·연습용이며 금전 조언이 아닙니다.' +
      '</div>' +
      '<div class="sheetbtns"><button class="btn ghost" data-act="close-sheet" style="flex:1">닫기</button></div>';
  }
  function openSettings() {
    resetArmed = false;
    showSheet('settings', settingsHTML());
  }

  /* ---------- 게임 흐름 ---------- */
  function buttonForNextHand() {
    const pos = S.settings.position || 'random';
    if (pos === 'random' || !pos) {
      if (lastButton < 0) return 0; // 첫 핸드: 히어로 BTN
      return (lastButton + 5) % 6; // BTN → SB → BB → UTG → HJ → CO
    }
    const off = { BTN: 0, SB: 1, BB: 2, UTG: 3, HJ: 4, CO: 5 }[pos];
    return ((0 - off) % 6 + 6) % 6;
  }

  function startHand() {
    clearTimeout(autoNextTimer); clearTimeout(advTimer);
    autoNextTimer = null;
    const btn = buttonForNextHand();
    lastButton = btn;
    game.setStyle(S.settings.style);
    game.heroStackU = S.stats.heroStackU;
    if (pendingRebuy) { game.heroStackU = 200; pendingRebuy = false; }
    game.startHand({ button: btn });
    phase = 'waiting';
    handFeedbacks = [];
    reviewPending = [];
    curFb = null;
    betPanel = null;
    renderedBoard = {};
    lastPot = 0;
    handOverDone = 0;
    closeSheet();
    Sound.deal();
    render();
    scheduleAdvance();
  }

  function scheduleAdvance() {
    clearTimeout(advTimer); advTimer = null;
    if (!game || !game.state) return;
    if (game.isHandOver()) { onHandOver(); return; }
    const actor = game.actor();
    if (actor === null) { onHandOver(); return; }
    if (actor === 0) {
      phase = 'hero';
      betPanel = null;
      render();
      return;
    }
    phase = 'waiting';
    render();
    const st = game.state;
    const heroFolded = st.players[0].folded;
    let delay;
    if (heroFolded) delay = 140;
    else if (st.street === 'preflop') delay = (st.actions.length === 0 ? 420 : 300);
    else delay = 480;
    advTimer = setTimeout(function () {
      advTimer = null;
      if (!game || game.isHandOver()) { onHandOver(); return; }
      const a = game.actor();
      if (a === null || a === 0) { scheduleAdvance(); return; }
      const prevBoard = game.state.board.length;
      const act = game.aiAction(a);
      const kind = (act.action === 'bet' || act.action === 'raise') ? 'agg' : (act.action === 'call' ? 'call' : (act.action === 'fold' ? 'fold' : 'check'));
      if (kind !== 'fold') game.reweightAfterAction(a, kind);
      game.act(a, act.action, act.amountTo);
      Sound.act(act.action);
      if (game.state.board.length > prevBoard) Sound.deal();
      render();
      scheduleAdvance();
    }, delay);
  }

  function heroAct(action, amountTo) {
    if (!game || game.isHandOver()) return;
    const st = game.state;
    if (st.phase !== 'betting' || st.toAct !== 0) return;
    const chosen = { action: action, amountTo: amountTo };
    let fb;
    try {
      fb = E.evaluateDecision(game, 0, chosen);
    } catch (err) { fb = null; }
    const prevBoard = st.board.length;
    game.act(0, chosen.action, chosen.amountTo);
    if (fb) {
      handFeedbacks.push(fb);
      S.stats.decisions++;
      S.stats.evLoss = Math.round((S.stats.evLoss + fb.evLoss) * 100) / 100;
      S.stats.grades[fb.grade]++;
      if (fb.grade <= 1) { S.stats.streak++; if (S.stats.streak > S.stats.bestStreak) S.stats.bestStreak = S.stats.streak; }
      else S.stats.streak = 0;
      saveStore();
    }
    Sound.act(chosen.action);
    if (fb && fb.grade === 0) Sound.perfect();
    if (game.state.board.length > prevBoard) Sound.deal();
    betPanel = null;
    render();
    if (S.settings.coaching === 'instant' && fb) {
      showFeedbackSheet(fb);
    } else {
      if (fb) reviewPending.push(fb);
      scheduleAdvance();
    }
  }

  function onHandOver() {
    const st = game.state;
    if (!st || !st.result) return;
    if (handOverDone === st.handNo) return;
    handOverDone = st.handNo;
    const r = st.result;
    S.stats.hands++;
    S.stats.netBb = Math.round((S.stats.netBb + r.heroNetBb) * 100) / 100;
    S.stats.heroStackU = pendingRebuy ? 200 : game.heroStackU;
    S.stats.history.push(Math.round(r.heroNetBb * 10) / 10);
    if (S.stats.history.length > 60) S.stats.history.shift();
    saveStore();
    phase = 'handover';
    betPanel = null;
    render();
    showHandOverSheet();
    if (r.heroNetBb > 0 && r.showdown) Sound.win(); else if (r.showdown && r.heroNetBb < 0) Sound.lose();
    if (S.settings.autoNext) {
      clearTimeout(autoNextTimer);
      autoNextTimer = setTimeout(function () {
        autoNextTimer = null;
        if (phase === 'handover') startHand();
      }, 2400);
    }
  }

  function openBetPanel(mode) {
    const st = game.state;
    const la = E.legalActions(st, 0);
    if (!la) return;
    const potBb = la.potU / 2, curBb = st.currentBet / 2, toCallBb = la.toCall / 2;
    let minBb, maxBb, amountBb;
    if (mode === 'bet') {
      minBb = 1; maxBb = la.maxTo / 2;
      amountBb = Math.min(maxBb, Math.max(minBb, roundHalf(potBb * 0.5)));
    } else {
      minBb = la.minRaiseTo / 2; maxBb = la.maxTo / 2;
      amountBb = Math.min(maxBb, Math.max(minBb, roundHalf(curBb * 3)));
      if (mode === 'raise' && amountBb < minBb) amountBb = minBb;
    }
    if (maxBb < minBb) return;
    betPanel = { mode: mode, minBb: minBb, maxBb: maxBb, amountBb: amountBb };
    renderAction();
  }

  function copyHistory() {
    if (!game || !game.state) return;
    const fbList = (S.settings.coaching === 'review')
      ? reviewPending.concat(handFeedbacks.filter(function (f) { return reviewPending.indexOf(f) < 0; }))
      : handFeedbacks;
    const sorted = fbList.slice().sort(function (a, b) { return a.actionIndex - b.actionIndex; });
    const txt = E.buildHandHistory(game, sorted, { now: new Date() });
    copyText(txt).then(function (ok) {
      window.__lastCopied = txt;
      toast(ok ? '핸드 히스토리를 복사했습니다 ✓ 채팅에 붙여넣어 딥리뷰 요청 가능' : '복사 실패 — 텍스트를 길게 눌러 복사해 주세요');
    });
  }

  /* ---------- 설정 변경 ---------- */
  function updateSetting(key, val) {
    if (key === 'sound') {
      S.settings.sound = !S.settings.sound;
      if (S.settings.sound) { Sound.ensure(); Sound.chip(); }
    } else if (key === 'autoNext') {
      S.settings.autoNext = !S.settings.autoNext;
      if (S.settings.autoNext && phase === 'handover') {
        clearTimeout(autoNextTimer);
        autoNextTimer = setTimeout(function () { if (phase === 'handover') startHand(); }, 2400);
      } else if (!S.settings.autoNext) { clearTimeout(autoNextTimer); autoNextTimer = null; }
    } else if (key === 'coaching') {
      S.settings.coaching = val;
    } else if (key === 'style') {
      S.settings.style = val;
      game.setStyle(val);
    } else if (key === 'position') {
      S.settings.position = val;
      toast('포지션 집중: ' + (val === 'random' ? '랜덤 순환' : val) + ' — 다음 핸드부터 적용');
    }
    saveStore();
    renderTop(); renderTable(); renderFoot();
    refreshSettingsSheet();
  }

  function doRebuy() {
    pendingRebuy = true;
    S.stats.heroStackU = 200;
    if (!game.state || game.state.phase === 'over') { game.heroStackU = 200; pendingRebuy = false; }
    saveStore();
    renderTop(); renderTable();
    refreshSettingsSheet();
    toast('다음 핸드 스택을 100bb로 리셋합니다');
  }
  function doReset() {
    if (!resetArmed) { resetArmed = true; refreshSettingsSheet(); return; }
    resetArmed = false;
    S.stats = Object.assign({}, DEFAULT_STATS, { grades: [0, 0, 0, 0], history: [] });
    saveStore();
    renderTop(); renderTable(); renderFoot();
    refreshSettingsSheet();
    toast('세션 기록을 초기화했습니다');
  }

  /* ---------- 이벤트 ---------- */
  function handleAct(el, ev) {
    const act = el.dataset.act;
    switch (act) {
      case 'fold': heroAct('fold'); break;
      case 'check': heroAct('check'); break;
      case 'call': heroAct('call'); break;
      case 'openbet': openBetPanel(game.state.currentBet === 0 ? 'bet' : 'raise'); break;
      case 'cancelbet': betPanel = null; renderAction(); break;
      case 'confirmbet': if (betPanel) { const m = betPanel.mode; const amtU = Math.round(betPanel.amountBb * 2); betPanel = null; heroAct(m === 'bet' ? 'bet' : 'raise', amtU); } break;
      case 'chip': if (betPanel) { betPanel.amountBb = Number(el.dataset.v); renderAction(); } break;
      case 'continue': continueFromFeedback(); break;
      case 'next-hand': startHand(); break;
      case 'copy': copyHistory(); break;
      case 'close-sheet': closeSheet(); break;
      case 'set': updateSetting(el.dataset.key, el.dataset.val); break;
      case 'toggle': updateSetting(el.dataset.key); break;
      case 'rebuy': doRebuy(); break;
      case 'reset': doReset(); break;
    }
  }

  function bindEvents() {
    document.addEventListener('click', function (ev) {
      const el = ev.target.closest('[data-act]');
      if (!el) return;
      if (el.disabled) return;
      handleAct(el, ev);
    });
    $('#btnSound').addEventListener('click', function () { updateSetting('sound'); });
    $('#btnSettings').addEventListener('click', function () { openSettings(); });
    $('#backdrop').addEventListener('click', function (ev) {
      if (ev.target === $('#backdrop') && sheetKind === 'settings') closeSheet();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && sheetKind === 'settings') closeSheet();
    });
    // iOS/모바일 더블탭 줌 방지
    document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    document.addEventListener('dblclick', function (e) { e.preventDefault(); }, { passive: false });
  }

  function buildSkeleton() {
    $('#app').innerHTML =
      '<header class="topbar">' +
        '<div class="brand"><span class="brand-ico">♠</span><span class="brand-name">GTO 홀덤</span><span class="tier" id="tierBadge"></span></div>' +
        '<div class="topbtns">' +
          '<button class="iconbtn" id="btnSound" aria-label="사운드 토글">🔇</button>' +
          '<button class="iconbtn" id="btnSettings" aria-label="설정">⚙</button>' +
        '</div>' +
      '</header>' +
      '<div class="statsrow" id="statsRow"></div>' +
      '<main class="tablewrap"><div class="table" id="table"></div></main>' +
      '<section class="actionzone" id="actionZone"></section>' +
      '<footer class="foot" id="foot"></footer>' +
      '<div class="backdrop" id="backdrop" hidden><div class="sheet" id="sheet" role="dialog" aria-modal="true"></div></div>' +
      '<div class="toast" id="toast" role="status"></div>';
  }

  function init() {
    S = loadStore();
    buildSkeleton();
    bindEvents();
    initOffline();
    game = E.createGame({ seed: (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0, button: 0, style: S.settings.style, heroStackU: S.stats.heroStackU });
    renderFoot();
    startHand();
  }

  // 테스트/디버그용 훅
  window.__GTO__ = {
    get game() { return game; },
    get phase() { return phase; },
    get sheetKind() { return sheetKind; },
    get S() { return S; },
    get swState() { return swState; },
    get betPanel() { return betPanel; },
    E: E, startHand: startHand, heroAct: heroAct, openSettings: openSettings, closeSheet: closeSheet,
    copyHistory: copyHistory, continueFromFeedback: continueFromFeedback
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
