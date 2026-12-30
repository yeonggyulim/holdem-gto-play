/* 홀덤 GTO 플레이 — 엔진 단위 테스트 (node --test) */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/engine.js');
const C = (s) => E.cardId(s);
const H = (a) => a.split(' ').map(C);

test('평가기: 카테고리 서열 9종', () => {
  const hands = {
    sf: E.evaluate(H('As Ks Qs Js Ts 2d 3c')),
    quads: E.evaluate(H('Ah Ad Ac As 2d 3c 4h')),
    fh: E.evaluate(H('Kh Kd Kc 2s 2d 3c 4h')),
    flush: E.evaluate(H('Ah 9h 7h 4h 2h Kd Qc')),
    straight: E.evaluate(H('9s 8d 7c 6h 5s Ad Kc')),
    trips: E.evaluate(H('Qh Qd Qc 9s 4d 2c 3h')),
    twopair: E.evaluate(H('Jh Jd 8c 8s 4d 2c 3h')),
    pair: E.evaluate(H('Th Td 9c 8s 4d 2c 3h')),
    high: E.evaluate(H('Ah Kd 9c 7s 4d 2c 3h')),
  };
  assert.equal(E.catOf(hands.sf), 8);
  assert.equal(E.catOf(hands.quads), 7);
  assert.equal(E.catOf(hands.fh), 6);
  assert.equal(E.catOf(hands.flush), 5);
  assert.equal(E.catOf(hands.straight), 4);
  assert.equal(E.catOf(hands.trips), 3);
  assert.equal(E.catOf(hands.twopair), 2);
  assert.equal(E.catOf(hands.pair), 1);
  assert.equal(E.catOf(hands.high), 0);
  assert.ok(hands.sf > hands.quads && hands.quads > hands.fh && hands.fh > hands.flush && hands.flush > hands.straight && hands.straight > hands.trips && hands.trips > hands.twopair && hands.twopair > hands.pair && hands.pair > hands.high);
});

test('평가기: 휠 스트레이트(A-2-3-4-5)와 6하이 스트레이트 비교', () => {
  const wheel = E.evaluate(H('As 2d 3c 4h 5s 9d Kc'));
  const sixHigh = E.evaluate(H('2s 3d 4c 5h 6s 9d Kc'));
  assert.equal(E.catOf(wheel), 4);
  assert.equal(E.catOf(sixHigh), 4);
  assert.ok(sixHigh > wheel);
  assert.match(E.handName(wheel), /5 하이 스트레이트/);
});

test('평가기: 동점(타이)과 키커 비교', () => {
  const a = E.evaluate(H('Ah Kh Qd Jc Ts 2d 3c'));
  const b = E.evaluate(H('Ad Kd Qs Jh Tc 4d 5c'));
  assert.equal(a, b); // 보드 스트레이트 타이
  const k1 = E.evaluate(H('Ah Kd 9c 7s 4d 2c 3h'));
  const k2 = E.evaluate(H('Ad Qd 9c 7s 4d 2c 3h'));
  assert.ok(k1 > k2); // K 킥커 > Q 킥커
  const p1 = E.evaluate(H('Th Td 9c 8s 4d 2c 3h'));
  const p2 = E.evaluate(H('Ts Tc 9d 8h 4s 2d 3c'));
  assert.equal(p1, p2); // 같은 원페어 + 같은 키커
});

test('평가기: 7장 중 최선의 5장 조합(플러시·풀하우스)', () => {
  const flush = E.evaluate(H('Ah 2h 5h 9h Kh Qd Qs'));
  assert.equal(E.catOf(flush), 5);
  const fh = E.evaluate(H('Qd Qh Qs 7c 7d 2s 3h'));
  assert.equal(E.catOf(fh), 6);
  const wheelFlush = E.evaluate(H('Ah 2h 3h 4h 5h 9d Kc'));
  assert.equal(E.catOf(wheelFlush), 8); // 스트레이트 플러시(휠)
});

test('팟 오즈 · MDF · 블러프 비율 수식', () => {
  assert.ok(Math.abs(E.potOdds(100, 50) - 1 / 3) < 1e-9);
  assert.ok(Math.abs(E.potOdds(50, 50) - 0.5) < 1e-9);
  assert.ok(Math.abs(E.mdf(100, 50) - 2 / 3) < 1e-9);
  assert.ok(Math.abs(E.mdf(100, 100) - 0.5) < 1e-9);
  assert.ok(Math.abs(E.bluffRatio(100, 50) - 50 / 200) < 1e-9);
  assert.ok(Math.abs(E.bluffRatio(100, 100) - 100 / 300) < 1e-9);
  // 균형: 블러프 비중 b/(P+2b), 밸류 대비 블러프 비율 = b/(P+b) = 1-MDF
  assert.ok(Math.abs(E.bluffRatio(100, 50) - (1 - E.mdf(100, 50)) * (100 + 50) / (100 + 2 * 50)) < 1e-9);
});

test('레인지 파서: 토큰 확장', () => {
  assert.equal(E.expandToken('22+').length, 13);
  assert.equal(E.expandToken('A5s-A2s').length, 4);
  assert.equal(E.expandToken('AJo+').length, 3); // AJo, AQo, AKo
  assert.ok(E.expandToken('AJo+').includes('AKo'));
  assert.equal(E.expandToken('T9s-65s').length, 5);
  assert.equal(E.expandToken('KTs-K9s').length, 2);
  assert.equal(E.expandToken('AK').length, 2);
  const m = E.parseRange('AA:0.5, KQs, 76s:0.35');
  assert.equal(m['AA'], 0.5);
  assert.equal(m['KQs'], 1);
  assert.equal(m['76s'], 0.35);
});

test('프리플랩 차트: 28개 노드 · 모든 핸드 확률 합 1 · 겹침 없음', () => {
  const ids = Object.keys(E.CHARTS);
  assert.equal(ids.length, 30);
  for (const id of ids) {
    const ch = E.CHARTS[id];
    for (let ki = 0; ki < 169; ki++) {
      const s = ch.w[ki * 3] + ch.w[ki * 3 + 1] + ch.w[ki * 3 + 2];
      assert.ok(Math.abs(s - 1) < 1e-5, id + ' ' + E.ALL_KEYS[ki] + ' sum=' + s);
      for (let c = 0; c < 3; c++) assert.ok(ch.w[ki * 3 + c] >= 0 && ch.w[ki * 3 + c] <= 1);
    }
  }
});

test('프리플랍 차트: 모든 포지션·대응 노드 존재', () => {
  const need = [
    'rfi:UTG', 'rfi:HJ', 'rfi:CO', 'rfi:BTN', 'rfi:SB',
    'vsOpen:HJ_UTG', 'vsOpen:CO_UTG', 'vsOpen:BTN_UTG', 'vsOpen:SB_UTG', 'vsOpen:BB_UTG',
    'vsOpen:CO_HJ', 'vsOpen:BTN_HJ', 'vsOpen:SB_HJ', 'vsOpen:BB_HJ',
    'vsOpen:BTN_CO', 'vsOpen:SB_CO', 'vsOpen:BB_CO', 'vsOpen:SB_BTN', 'vsOpen:BB_BTN', 'vsOpen:BB_SB',
    'vs3bet:UTG', 'vs3bet:HJ', 'vs3bet:CO', 'vs3bet:BTN', 'vs3bet:SB',
    'cold4bet', 'vs4bet', 'vs5bet', 'bbOption', 'vsBBiso'
  ];
  for (const id of need) assert.ok(E.CHARTS[id], 'missing chart ' + id);
});

test('프리플랍 차트: 대표 핸드 빈도', () => {
  const ki = (k) => E.KEY_IDX[k];
  // UTG AA → 레이즈 100%, 72o → 폴드 100%
  assert.equal(E.CHARTS['rfi:UTG'].w[ki('AA') * 3 + 2], 1);
  assert.equal(E.CHARTS['rfi:UTG'].w[ki('72o') * 3 + 0], 1);
  // BTN 22 오픈, BTN 72o 폴드
  assert.equal(E.CHARTS['rfi:BTN'].w[ki('22') * 3 + 2], 1);
  assert.equal(E.CHARTS['rfi:BTN'].w[ki('72o') * 3 + 0], 1);
  // BB vs UTG AA 3-BET 100%, 72o 폴드 100%
  assert.equal(E.CHARTS['vsOpen:BB_UTG'].w[ki('AA') * 3 + 2], 1);
  assert.equal(E.CHARTS['vsOpen:BB_UTG'].w[ki('72o') * 3 + 0], 1);
  // 혼합 빈도(UTG KJo 35% 레이즈)
  assert.ok(Math.abs(E.CHARTS['rfi:UTG'].w[ki('KJo') * 3 + 2] - 0.35) < 1e-6);
  // RFI 레인지 크기 합리 범위
  assert.ok(E.chartPct('rfi:UTG', 2) > 10 && E.chartPct('rfi:UTG', 2) < 18);
  assert.ok(E.chartPct('rfi:BTN', 2) > 38 && E.chartPct('rfi:BTN', 2) < 55);
  assert.ok(E.chartPct('rfi:BTN', 2) > E.chartPct('rfi:UTG', 2));
  assert.ok(E.chartPct('vsOpen:BB_BTN', 1) + E.chartPct('vsOpen:BB_BTN', 2) > E.chartPct('vsOpen:BB_UTG', 1) + E.chartPct('vsOpen:BB_UTG', 2));
});

test('에퀴티: AA vs 랜덤 ≈ 85%, AA vs KK ≈ 81%', () => {
  const aa = H('As Ah');
  const r1 = E.equityVsRandom(aa, [], 1, 2500, E.mulberry32(7));
  assert.ok(r1.equity > 0.80 && r1.equity < 0.90, 'AA vs random ' + r1.equity);
  const kkList = [{ a: C('Ks'), b: C('Kd'), w: 1 }, { a: C('Kc'), b: C('Kh'), w: 1 }, { a: C('Ks'), b: C('Kc'), w: 1 }, { a: C('Ks'), b: C('Kh'), w: 1 }, { a: C('Kd'), b: C('Kc'), w: 1 }, { a: C('Kd'), b: C('Kh'), w: 1 }];
  const r2 = E.equityVsSamplers(aa, [], [E.makeSampler(kkList)], 2500, E.mulberry32(9));
  assert.ok(r2.equity > 0.77 && r2.equity < 0.86, 'AA vs KK ' + r2.equity);
  assert.ok(Math.abs(r1.equity + r1.loss + r1.tie - 1) < 1e-9);
});

test('에퀴티: 같은 시드 → 같은 결과(재현 가능)', () => {
  const hole = H('Qh Jh');
  const board = H('2h 9c Td');
  const list = E.comboList(new Float32Array(1326).fill(1), board, hole, false);
  const a = E.equityVsSamplers(hole, board, [E.makeSampler(list)], 300, E.mulberry32(123)).equity;
  const b = E.equityVsSamplers(hole, board, [E.makeSampler(list)], 300, E.mulberry32(123)).equity;
  assert.equal(a, b);
});

test('보드 텍스처 분류', () => {
  const dry = E.classifyBoard(H('As Kd 7c'));
  assert.ok(dry.dry && dry.suited === 'rainbow' && dry.highBoard && dry.favors === 'aggressor');
  assert.ok(dry.tags.includes('드라이'));
  const mono = E.classifyBoard(H('9s 8s 7s'));
  assert.equal(mono.suited, 'monotone');
  assert.ok(mono.isWet && mono.connected);
  const paired = E.classifyBoard(H('Kh Kd 4c'));
  assert.ok(paired.paired);
  const lowConn = E.classifyBoard(H('8c 7d 6s'));
  assert.equal(lowConn.favors, 'caller');
  const turn3flush = E.classifyBoard(H('Ah 9h 4h 2c'));
  assert.equal(turn3flush.suited, 'three-flush');
  const river = E.classifyBoard(H('Ah 9h 4h 2c Kd'));
  assert.ok(river.n === 5);
});

test('드로우 분석: 플러시 드로우 · 양차 · 것샷 · 오버카드', () => {
  const fd = E.analyzeDraws(H('As Ks'), H('Qs 7s 2d'));
  assert.ok(fd.draws.some((d) => d.key === 'flush' && d.outs === 9));
  const oesd = E.analyzeDraws(H('8h Th'), H('5c 6d 7s'));
  assert.ok(oesd.draws.some((d) => d.key === 'straight' && d.outs === 8), JSON.stringify(oesd.draws));
  const gs = E.analyzeDraws(H('9h Th'), H('6c 7d 2s'));
  assert.ok(gs.draws.some((d) => d.key === 'straight' && d.outs === 4), JSON.stringify(gs.draws));
  const overs = E.analyzeDraws(H('Ah Kd'), H('2c 7d 9s'));
  assert.ok(overs.draws.some((d) => d.key === 'over'));
  const river = E.analyzeDraws(H('As Ks'), H('Qs 7s 2d 3c 4h'));
  assert.equal(river.draws.length, 0);
});

test('블로커 노트: 넛 플러시 블로커', () => {
  const notes = E.blockerNote(H('As Kd'), H('Qs 7s 2s'), 0, 0);
  assert.ok(notes.some((n) => n.includes('플러시 블로커')), JSON.stringify(notes));
});

test('시뮬레이션 500핸드: 예외 0 · 칩 보존 · 유효한 스택', () => {
  for (const style of ['gto', 'lag', 'tag']) {
    const games = style === 'gto' ? 500 : 80;
    const g = E.createGame({ seed: 12345 + style.length, button: 0, style });
    let guard = 0;
    for (let h = 0; h < games; h++) {
      const expectedTotal = (g.heroStackU < 4 ? 200 : g.heroStackU) + 5 * 200;
      g.startHand({ button: (g.button + 5) % 6 });
      const total = g.state.totalAtStart;
      assert.equal(total, expectedTotal, '핸드 시작 총칩 = 히어로 스택 + AI 5×100bb');
      let steps = 0;
      while (g.state.phase === 'betting') {
        if (++steps > 120) throw new Error('무한 루프 의심 #' + g.state.handNo);
        const seat = g.actor();
        assert.ok(seat != null && seat >= 0 && seat < 6);
        const act = g.aiAction(seat);
        assert.ok(['fold', 'check', 'call', 'bet', 'raise'].includes(act.action));
        g.act(seat, act.action, act.amountTo);
        const cons = g.state.players.reduce((a, p) => a + p.stack + p.committed, 0);
        assert.equal(cons, total, '액션 후 칩 보존 #' + g.state.handNo);
        for (const p of g.state.players) {
          assert.ok(Number.isInteger(p.stack) && p.stack >= 0, '스택 유효');
          assert.ok(Number.isInteger(p.committed) && p.committed >= 0);
        }
        guard++;
      }
      assert.equal(g.state.phase, 'over');
      assert.ok(g.state.result, '결과 존재');
      const sumStacks = g.state.players.reduce((a, p) => a + p.stack, 0);
      assert.equal(sumStacks, total, '정산 후 칩 보존 #' + g.state.handNo);
      assert.equal(g.state.players.reduce((a, p) => a + p.committed, 0), 0);
      assert.ok(Math.abs(g.state.result.heroNetBb * 2 - (g.state.players[0].stack - g.state.players[0].startStack)) < 1e-9);
      if (g.state.result.showdown) {
        assert.ok(g.state.board.length === 5);
        for (const hh of g.state.result.hands) assert.ok(hh.score > 0 && hh.name.length > 0);
      }
    }
    assert.ok(guard > games, '실제로 액션이 일어남');
  }
});

test('시뮬레이션: 모든 포지션·주요 프리플랍 노드가 실제로 등장', () => {
  const g = E.createGame({ seed: 777, button: 0, style: 'gto' });
  const nodes = new Set();
  const positions = new Set();
  for (let h = 0; h < 600; h++) {
    g.startHand({ button: (g.button + 5) % 6 });
    while (g.state.phase === 'betting') {
      const seat = g.actor();
      if (g.state.street === 'preflop') {
        const nd = E.preflopNode(g.state, seat);
        nodes.add(nd.id.split(':')[0] + (nd.type === 'rfi' ? ':' + g.state.players[seat].pos : ''));
        positions.add(g.state.players[seat].pos);
      }
      const act = g.aiAction(seat);
      g.act(seat, act.action, act.amountTo);
    }
    if (g.heroStackU < 4) g.heroStackU = 200;
  }
  for (const p of ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB']) assert.ok(positions.has(p), '포지션 ' + p);
  assert.ok(nodes.has('rfi:UTG') && nodes.has('rfi:BTN') && nodes.has('rfi:SB'));
  assert.ok(nodes.has('vsOpen'), 'vsOpen 노드 등장');
  assert.ok(nodes.has('vs3bet') || nodes.has('cold4bet'), '3벳 이후 노드 등장');
});

test('결정 평가: 100핸드 평가 무결성', () => {
  const g = E.createGame({ seed: 2026, button: 0, style: 'gto' });
  let n = 0; const streets = { preflop: 0, flop: 0, turn: 0, river: 0 };
  for (let h = 0; h < 100; h++) {
    g.startHand({ button: (g.button + 5) % 6 });
    while (g.state.phase === 'betting') {
      const seat = g.actor();
      const act = g.aiAction(seat);
      if (seat === 0) {
        const fb = E.evaluateDecision(g, 0, act);
        n++;
        streets[fb.street]++;
        assert.ok(fb.grade >= 0 && fb.grade <= 3);
        assert.ok(Number.isFinite(fb.evLoss) && fb.evLoss >= 0);
        assert.ok(fb.heroEquity >= 0 && fb.heroEquity <= 1);
        assert.ok(fb.groups.length >= 2);
        const ps = fb.groups.reduce((a, x) => a + x.p, 0);
        assert.ok(Math.abs(ps - 1) < 0.02, '빈도 합 ' + ps);
        assert.ok(fb.reasons.length >= 2);
        if (fb.requiredEquity != null) assert.ok(fb.requiredEquity > 0 && fb.requiredEquity < 1);
        if (fb.mdf != null) assert.ok(fb.mdf > 0 && fb.mdf < 1);
        if (fb.bluffRatio != null) assert.ok(fb.bluffRatio >= 0 && fb.bluffRatio < 0.5);
        if (fb.street !== 'preflop') {
          assert.ok(fb.boardInfo && fb.boardInfo.summary.length > 0);
          assert.ok(fb.bluffRatio != null || fb.requiredEquity != null);
        }
        assert.equal(fb.actionIndex, g.state.actions.length);
      }
      g.act(seat, act.action, act.amountTo);
    }
    if (g.heroStackU < 4) g.heroStackU = 200;
  }
  assert.ok(n > 80, '평가된 결정 수 ' + n);
  assert.ok(streets.preflop > 0 && streets.flop > 0 && streets.river > 0, JSON.stringify(streets));
});

function heroSpot(heroCards, button, restCards) {
  // 버튼 지정 → 히어로(seat 0) 포지션 결정. 스택 덱으로 히어로 홀카드 고정.
  const deck = heroCards.concat(restCards || []);
  const g = E.createGame({ seed: 5, button, style: 'gto' });
  g.startHand({ button, stackedDeck: deck });
  return g;
}

test('결정 평가(프리플랍): UTG AA 레이즈=완벽, 폴드=블런더', () => {
  const rest = ['Ks', 'Kd', 'Qs', 'Qd', 'Js', 'Jd', 'Ts', 'Td', '9s', '9d', '8s', '8d'];
  const g = heroSpot(['As', 'Ah'], 3, rest); // button 3 → hero UTG
  assert.equal(g.state.players[0].pos, 'UTG');
  const act = g.aiAction(0);
  const fbRaise = E.evaluateDecision(g, 0, { action: 'raise', amountTo: 5 });
  assert.equal(fbRaise.street, 'preflop');
  assert.equal(fbRaise.grade, 0, JSON.stringify(fbRaise.groups));
  assert.ok(fbRaise.evLoss < 0.05);
  const fbFold = E.evaluateDecision(g, 0, { action: 'fold' });
  assert.equal(fbFold.grade, 3);
  assert.ok(fbFold.evLoss > 0.5);
  assert.ok(act); // 액션 존재
});

test('결정 평가(프리플랍): UTG 72o 폴드=완벽, 레이즈=블런더', () => {
  const rest = ['Ks', 'Kd', 'Qs', 'Qd', 'Js', 'Jd', 'Ts', 'Td', '9s', '9d', '8s', '8d'];
  const g = heroSpot(['7h', '2c'], 3, rest);
  const fbFold = E.evaluateDecision(g, 0, { action: 'fold' });
  assert.equal(fbFold.grade, 0);
  assert.equal(fbFold.evLoss, 0);
  const fbRaise = E.evaluateDecision(g, 0, { action: 'raise', amountTo: 5 });
  assert.equal(fbRaise.grade, 3);
  assert.ok(fbRaise.evLoss >= 0.5);
});

test('결정 평가(프리플랍): 혼합 핸드(UTG KJo 35% 레이즈) → 완벽~혼합 사이', () => {
  const rest = ['Ks', 'Kd', 'Qs', 'Qd', 'Js', 'Jd', 'Ts', 'Td', '9s', '9d', '8s', '8d'];
  const g = heroSpot(['Kh', 'Jc'], 3, rest);
  const fb = E.evaluateDecision(g, 0, { action: 'raise', amountTo: 5 });
  assert.ok(fb.grade <= 1, '혼합 빈도 핸드는 완벽 또는 혼합: ' + fb.gradeLabel);
  assert.ok(fb.groups.find((x) => x.key === 'agg').p > 0.3);
});

test('게임 규칙 검증: 차례 아닌 액션·잘못된 체크·최소 레이즈 미만은 예외', () => {
  const g = E.createGame({ seed: 11, button: 0, style: 'gto' });
  g.startHand();
  const toAct = g.actor();
  assert.equal(toAct, 3); // UTG
  assert.throws(() => g.act(0, 'fold'));
  assert.throws(() => g.act(toAct, 'check')); // BB가 있으니 체크 불가
  assert.throws(() => g.act(toAct, 'raise', 3)); // 최소 레이즈(4) 미만
  assert.equal(g.state.phase, 'betting');
  const la = E.legalActions(g.state, toAct);
  assert.equal(la.toCall, 2);
  assert.equal(la.minRaiseTo, 4);
  assert.ok(la.canFold && la.canCall && la.canRaise && !la.canCheck);
});

test('핸드 히스토리 텍스트: 카드·액션·판정·결과 포함', () => {
  const rest = ['Ks', 'Kd', 'Qs', 'Qd', 'Js', 'Jd', 'Ts', 'Td', '9s', '9d', '8s', '8d'];
  const deck = ['As', 'Ah'].concat(rest);
  const button = 3;
  const g = E.createGame({ seed: 5, button, style: 'gto' });
  g.startHand({ button, stackedDeck: deck });
  const fbs = [];
  while (g.state.phase === 'betting') {
    const seat = g.actor();
    const act = g.aiAction(seat);
    if (seat === 0) {
      const fb = E.evaluateDecision(g, 0, act);
      fbs.push(fb);
    }
    g.act(seat, act.action, (act.amountTo != null ? act.amountTo : undefined));
  }
  const txt = E.buildHandHistory(g, fbs, { now: new Date('2026-12-30T23:50:00') });
  assert.match(txt, /\[홀덤 GTO 플레이\] 핸드 #1/);
  assert.match(txt, /UTG/);
  assert.match(txt, /A♠ A♥/);
  assert.match(txt, /판정:/);
  assert.match(txt, /결과/);
  assert.match(txt, /GTO 정확도/);
});

test('리바이: 히어로 스택 2bb 미만이면 다음 핸드에 100bb로 리셋', () => {
  const g = E.createGame({ seed: 3, button: 0, style: 'gto', heroStackU: 2 });
  g.startHand();
  assert.equal(g.lastRebuy, true);
  assert.equal(g.state.players[0].startStack, 200);
});
