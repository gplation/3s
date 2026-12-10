(function () {
  'use strict';

  const CFG = window.SQUASH_CONFIG || {};
  const L = window.SquashLogic;
  const API = String(CFG.API_URL || '').trim();
  const DEMO = !API;
  const $ = (id) => document.getElementById(id);

  let data = { members: [], matches: [] };
  let view = { stats: {}, matches: [], ranking: [] };

  // ---------------- 저장소 ----------------

  const DEMO_KEY = 'squash3s_demo_v1';

  function demoRead() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) { /* ignore */ }
    return demoSeed();
  }

  function demoWrite(d) {
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(d)); } catch (e) { /* ignore */ }
  }

  function demoSeed() {
    const names = [['샘플 상급1', 'A'], ['샘플 상급2', 'A'], ['샘플 중급1', 'B'], ['샘플 중급2', 'B'],
      ['샘플 중급3', 'B'], ['샘플 초급1', 'C'], ['샘플 초급2', 'C'], ['샘플 초급3', 'C']];
    const members = names.map(([name, level], i) => ({ id: 'd' + i, name, level, active: 'TRUE', createdAt: '2026-11-01T00:00:00Z' }));
    const games = [[0, 1, 11, 8], [2, 3, 9, 11], [4, 5, 11, 6], [6, 7, 11, 9], [5, 2, 11, 9], [0, 3, 11, 4], [1, 4, 11, 7], [7, 5, 8, 11]];
    const matches = games.map(([a, b, s1, s2], i) => ({
      id: 'dm' + i, date: '2026-11-22', p1: 'd' + a, p2: 'd' + b, s1, s2,
      handicap: 'FALSE', note: '샘플', createdAt: '2026-11-22T10:0' + i + ':00Z',
    }));
    const d = { members, matches };
    demoWrite(d);
    return d;
  }

  async function loadAll() {
    if (DEMO) return demoRead();
    const res = await fetch(API + '?action=all', { cache: 'no-store' });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || '불러오기 실패');
    return { members: json.members || [], matches: json.matches || [] };
  }

  async function post(payload) {
    if (DEMO) return demoPost(payload);
    const res = await fetch(API, { method: 'POST', body: JSON.stringify(payload) });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || '저장 실패');
    return json;
  }

  function demoPost(p) {
    const d = demoRead();
    const now = new Date().toISOString();
    const id = Math.random().toString(36).slice(2, 12);
    if (p.action === 'addMember') {
      if (!p.name || p.name.length > 20) throw new Error('이름을 1~20자로 입력해 주세요.');
      if (d.members.some((m) => m.name === p.name)) throw new Error('이미 등록된 이름입니다.');
      d.members.push({ id, name: p.name, level: p.level, active: 'TRUE', createdAt: now });
    } else if (p.action === 'addMatch') {
      d.matches.push({ id, date: p.date, p1: p.p1, p2: p.p2, s1: p.s1, s2: p.s2,
        handicap: p.handicap ? 'TRUE' : 'FALSE', note: p.note || '', createdAt: now });
    } else if (p.action === 'deleteMatch') {
      d.matches = d.matches.filter((m) => m.id !== p.id);
    }
    demoWrite(d);
    return { ok: true };
  }

  // ---------------- 공통 ----------------

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  let toastTimer;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  function today() {
    const d = new Date();
    const off = d.getTimezoneOffset() * 60000;
    return new Date(d - off).toISOString().slice(0, 10);
  }

  const isActive = (m) => String(m.active).toUpperCase() !== 'FALSE';
  const activeMembers = () => data.members.filter(isActive);
  const lv = (level) => `<span class="lv ${level}">${level}</span>`;
  const nameOf = (id) => (view.stats[id] ? view.stats[id].name : '(알 수 없음)');

  function hcText(h, aName, bName, aRating, bRating) {
    if (!h) return '';
    const strong = aRating >= bRating ? aName : bName;
    const weak = aRating >= bRating ? bName : aName;
    return `${esc(strong)} ${h.strong}점 · ${esc(weak)} ${h.weak}점`;
  }

  async function refresh(showToast) {
    try {
      data = await loadAll();
      const r = L.computeStats(data.members, data.matches);
      const activeIds = new Set(activeMembers().map((m) => m.id));
      view = { stats: r.stats, matches: r.matches, ranking: L.ranking(r.stats).filter((s) => activeIds.has(s.id)) };
      $('loading').classList.add('hidden');
      renderAll();
      if (showToast) toast('최신 기록을 불러왔습니다');
    } catch (e) {
      $('loading').textContent = '기록을 불러오지 못했습니다: ' + e.message;
    }
  }

  function renderAll() {
    renderRanking();
    renderInputSelects();
    renderLog();
    renderAttendance();
  }

  // ---------------- 탭 ----------------

  let currentTab = 'rank';
  function showTab(tab) {
    currentTab = tab;
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    document.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tab));
    window.scrollTo(0, 0);
  }

  // ---------------- 랭킹 ----------------

  function streakHtml(s) {
    if (s.streak >= 2) return `<span class="streak up">${s.streak}연승</span>`;
    if (s.streak <= -2) return `<span class="streak down">${-s.streak}연패</span>`;
    return '';
  }

  function renderRanking() {
    const rows = view.ranking;
    if (!rows.length) {
      $('rankTable').innerHTML = '<div class="empty">등록된 회원이 없습니다. 아래에서 회원을 추가해 주세요.</div>';
      return;
    }
    let rank = 0;
    $('rankTable').innerHTML = `<table>
      <thead><tr><th>#</th><th>이름</th><th class="num">레이팅</th><th class="num">전적</th></tr></thead>
      <tbody>${rows.map((s) => {
        const r = s.games > 0 ? ++rank : '-';
        return `<tr class="click" data-player="${esc(s.id)}">
          <td class="rank">${r}</td>
          <td><span class="name">${esc(s.name)}</span> ${lv(s.level)} ${streakHtml(s)}</td>
          <td class="num"><b>${Math.round(s.rating)}</b></td>
          <td class="num">${s.w}승 ${s.l}패</td></tr>`;
      }).join('')}</tbody></table>`;
  }

  async function addMember() {
    const name = $('newName').value.trim();
    const level = $('newLevel').value;
    if (!name) return toast('이름을 입력해 주세요');
    const btn = $('addMemberBtn');
    btn.disabled = true;
    try {
      await post({ action: 'addMember', name, level });
      $('newName').value = '';
      toast(`${name} 님을 등록했습니다`);
      await refresh();
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  }

  // ---------------- 선수 상세 ----------------

  function chartSvg(history) {
    const pts = history.map((h) => h.rating);
    if (pts.length < 2) return '<p class="muted">경기를 하면 레이팅 변화 그래프가 나옵니다.</p>';
    const w = 320, h = 90, pad = 8;
    const min = Math.min(...pts) - 10, max = Math.max(...pts) + 10;
    const x = (i) => pad + (i * (w - pad * 2)) / (pts.length - 1);
    const y = (v) => h - pad - ((v - min) * (h - pad * 2)) / (max - min || 1);
    const line = pts.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    return `<svg class="chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <polyline points="${line}" fill="none" stroke="#14213d" stroke-width="2.2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${x(pts.length - 1)}" cy="${y(pts[pts.length - 1])}" r="4" fill="#c6f432" stroke="#14213d" stroke-width="2"/>
    </svg>`;
  }

  function openPlayer(id) {
    const s = view.stats[id];
    if (!s) return;
    const winRate = s.games ? Math.round((s.w / s.games) * 100) : 0;
    const h2h = Object.entries(s.h2h)
      .map(([oid, r]) => ({ oid, ...r, n: r.w + r.l }))
      .sort((a, b) => b.n - a.n);
    const recent = view.matches.filter((m) => m.p1 === id || m.p2 === id).slice(0, 10);

    $('sheet').innerHTML = `
      <div class="row" style="justify-content:space-between">
        <h2 style="margin:0;font-size:20px">${esc(s.name)} ${lv(s.level)}</h2>
        <button class="btn ghost" style="flex:0 0 auto;padding:8px 12px" data-close>닫기</button>
      </div>
      <div class="stat-grid">
        <div class="stat"><b>${Math.round(s.rating)}</b><span>레이팅</span></div>
        <div class="stat"><b>${s.w}-${s.l}</b><span>승-패</span></div>
        <div class="stat"><b>${winRate}%</b><span>승률</span></div>
        <div class="stat"><b>${s.bestStreak}</b><span>최다 연승</span></div>
      </div>
      ${chartSvg(s.history)}
      ${s.upsets ? `<p class="muted">상위 레이팅 상대를 이긴 언더독 승리 ${s.upsets}회</p>` : ''}
      <h3 style="font-size:15px;margin:16px 0 4px">상대 전적</h3>
      ${h2h.length ? `<table><tbody>${h2h.map((r) => `<tr>
          <td><span class="name">${esc(nameOf(r.oid))}</span> ${view.stats[r.oid] ? lv(view.stats[r.oid].level) : ''}</td>
          <td class="num">${r.w}승 ${r.l}패</td></tr>`).join('')}</tbody></table>`
        : '<p class="muted">아직 기록이 없습니다.</p>'}
      <h3 style="font-size:15px;margin:16px 0 4px">최근 경기</h3>
      ${recent.length ? recent.map(matchHtml).join('') : '<p class="muted">아직 기록이 없습니다.</p>'}`;
    $('sheetBg').classList.add('show');
    $('sheet').classList.add('show');
  }

  function closeSheet() {
    $('sheetBg').classList.remove('show');
    $('sheet').classList.remove('show');
  }

  // ---------------- 결과 입력 ----------------

  function renderInputSelects() {
    const members = activeMembers().slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    ['p1', 'p2'].forEach((sel) => {
      const cur = $(sel).value;
      $(sel).innerHTML = '<option value="">선택</option>' +
        members.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('');
      if (members.some((m) => m.id === cur)) $(sel).value = cur;
    });
    updateHcHint();
  }

  function updateHcHint() {
    const a = view.stats[$('p1').value];
    const b = view.stats[$('p2').value];
    if (!a || !b || a === b) { $('hcHint').textContent = ''; return; }
    const h = L.handicapFor(a.rating, b.rating);
    const rec = a.h2h[b.id] || { w: 0, l: 0 };
    const recText = rec.w + rec.l ? `상대 전적 ${esc(a.name)} ${rec.w}승 ${rec.l}패` : '첫 대결입니다!';
    $('hcHint').innerHTML = `${recText}<br>${h ? '추천 핸디캡: ' + hcText(h, a.name, b.name, a.rating, b.rating) + ' 먼저 내면 승리' : '레이팅이 비슷해 핸디캡 없이 진행해도 됩니다.'}`;
  }

  async function saveMatch() {
    const p = {
      action: 'addMatch',
      date: $('mDate').value,
      p1: $('p1').value,
      p2: $('p2').value,
      s1: parseInt($('s1').value, 10),
      s2: parseInt($('s2').value, 10),
      handicap: $('mHandicap').checked,
      note: $('mNote').value.trim(),
    };
    if (!p.p1 || !p.p2) return toast('두 선수를 모두 선택해 주세요');
    if (p.p1 === p.p2) return toast('서로 다른 선수를 선택해 주세요');
    if (isNaN(p.s1) || isNaN(p.s2) || p.s1 === p.s2) return toast('점수를 확인해 주세요 (동점 불가)');
    if (!p.date) return toast('날짜를 선택해 주세요');
    const btn = $('saveMatchBtn');
    btn.disabled = true;
    try {
      await post(p);
      const winner = p.s1 > p.s2 ? nameOf(p.p1) : nameOf(p.p2);
      toast(`저장했습니다 · ${winner} 승`);
      $('s1').value = 0;
      $('s2').value = 0;
      $('mHandicap').checked = false;
      $('p1').value = '';
      $('p2').value = '';
      await refresh();
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  }

  // ---------------- 경기 기록 ----------------

  function matchHtml(m) {
    const w1 = m.winnerId === m.p1;
    const sign = (d) => (d > 0 ? '+' + d : String(d));
    const recent = (Date.now() - new Date(m.createdAt).getTime()) / 60000 <= 10;
    return `<div class="mwrap"><div class="match">
      <div class="side"><div class="pname ${w1 ? 'win' : ''}">${esc(nameOf(m.p1))}</div>
        <div class="delta">${Math.round(m.r1 + m.d1)} (${sign(m.d1)})</div></div>
      <div class="sc">${m.s1} : ${m.s2}</div>
      <div class="side r"><div class="pname ${!w1 ? 'win' : ''}">${esc(nameOf(m.p2))}</div>
        <div class="delta">${Math.round(m.r2 + m.d2)} (${sign(m.d2)})</div></div>
    </div>
    <div class="mmeta">
      <span>${m.upset ? '<span class="tag upset" style="margin:0 4px 0 0">언더독 승리</span>' : ''}${m.handicap ? '<span class="tag hc" style="margin:0 4px 0 0">핸디캡</span>' : ''}${esc(m.note || '')}</span>
      <button class="del" data-del="${esc(m.id)}" data-recent="${recent ? 1 : 0}">삭제</button>
    </div></div>`;
  }

  function renderLog() {
    const list = view.matches.slice(0, 100);
    $('logCount').textContent = view.matches.length ? `총 ${view.matches.length}경기` : '';
    if (!list.length) {
      $('logList').innerHTML = '<div class="empty">아직 입력된 경기가 없습니다.</div>';
      return;
    }
    let lastDate = null;
    $('logList').innerHTML = list.map((m) => {
      const head = m.date !== lastDate ? `<div class="date-h">${esc(m.date)}</div>` : '';
      lastDate = m.date;
      return head + matchHtml(m);
    }).join('');
  }

  async function deleteMatch(id, recent) {
    if (!confirm('이 경기 기록을 삭제할까요?')) return;
    let pin;
    if (!recent && !DEMO) {
      pin = prompt('입력 후 10분이 지난 기록입니다. 관리자 PIN을 입력해 주세요.');
      if (!pin) return;
    }
    try {
      await post({ action: 'deleteMatch', id, pin });
      toast('삭제했습니다');
      closeSheet();
      await refresh();
    } catch (e) {
      toast(e.message);
    }
  }

  // ---------------- 오늘 편성 ----------------

  const TODAY_KEY = 'squash3s_today_v1';
  let today_ = loadToday();

  function loadToday() {
    try {
      const t = JSON.parse(localStorage.getItem(TODAY_KEY) || '{}');
      if (t.date === today()) return t;
    } catch (e) { /* ignore */ }
    return { date: today(), ids: [], mode: 'team', teams: 4 };
  }

  function saveToday() {
    try { localStorage.setItem(TODAY_KEY, JSON.stringify(today_)); } catch (e) { /* ignore */ }
  }

  function renderAttendance() {
    const members = view.ranking;
    const set = new Set(today_.ids);
    $('attChips').innerHTML = members.length
      ? members.map((s) => `<button class="chip ${set.has(s.id) ? 'on' : ''}" data-att="${esc(s.id)}">${esc(s.name)} ${lv(s.level)}</button>`).join('')
      : '<div class="muted">회원을 먼저 등록해 주세요.</div>';
    $('attCount').textContent = `${today_.ids.filter((id) => view.stats[id]).length}명 선택`;
    document.querySelectorAll('#modeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === today_.mode));
    document.querySelectorAll('#teamSeg button').forEach((b) => b.classList.toggle('on', Number(b.dataset.n) === today_.teams));
    $('teamOpts').classList.toggle('hidden', today_.mode !== 'team');
  }

  function attendees() {
    return today_.ids.map((id) => view.stats[id]).filter(Boolean)
      .map((s) => ({ id: s.id, name: s.name, rating: s.rating, level: s.level }));
  }

  function pairHtml(a, b, h, extra) {
    return `<div class="pair">
      <span class="who"><b>${esc(a.name)}</b> ${lv(a.level)} vs <b>${esc(b.name)}</b> ${lv(b.level)}${extra || ''}</span>
      <span class="hc ${h ? '' : 'none'}">${h ? '핸디캡: ' + hcText(h, a.name, b.name, a.rating, b.rating) : '핸디캡 없음'}</span></div>`;
  }

  function draw() {
    const players = attendees();
    const out = $('drawResult');
    if (players.length < 2) {
      out.innerHTML = '<div class="card empty">참석자를 2명 이상 선택해 주세요.</div>';
      return;
    }
    if (today_.mode === 'team') {
      const n = today_.teams;
      if (players.length < today_.teams * 2) {
        out.innerHTML = `<div class="card empty">${today_.teams}팀을 만들려면 최소 ${today_.teams * 2}명이 필요합니다.</div>`;
        return;
      }
      const { teams, spread } = L.drawTeams(players, n);
      const fixtures = L.teamFixtures(teams);
      const totalGames = fixtures.reduce((s, f) => s + f.games.length, 0);
      const minutes = Math.ceil(totalGames / 2) * 12;
      out.innerHTML = `<div class="card">
          <h2>팀 편성 <small>팀 평균 레이팅 차이 ${spread}</small></h2>
          <div class="teams">${teams.map((t, i) => `<div class="team">
            <h3>${i + 1}팀 <span>평균 ${Math.round(L.avg(t))}</span></h3>
            <ol>${t.map((p) => `<li>${esc(p.name)} ${lv(p.level)}</li>`).join('')}</ol></div>`).join('')}</div>
          <button class="btn block ghost" data-redraw>다시 뽑기</button>
        </div>
        <div class="card">
          <h2>팀 대결 대진 <small>${totalGames}경기 · 코트 2면 기준 약 ${minutes}분</small></h2>
          <p class="muted" style="margin:0">팀 안에서 같은 순번끼리 붙어서, 비슷한 실력끼리 경기합니다.</p>
          ${fixtures.map((f) => `<div class="fx"><h4>${f.i + 1}팀 vs ${f.j + 1}팀</h4>
            ${f.games.map((g) => pairHtml(g.a, g.b, g.handicap)).join('')}</div>`).join('')}
        </div>`;
    } else {
      const { pairs, rest } = L.suggestPairs(players, view.stats);
      out.innerHTML = `<div class="card">
          <h2>자유 경기 추천 <small>레이팅이 가깝고 덜 붙어본 상대 우선</small></h2>
          ${pairs.map((p, i) => pairHtml(p.a, p.b, p.handicap,
            p.met === 0 ? '<span class="tag new">첫 대결</span>' : ` <span class="muted">(${p.record.w}승 ${p.record.l}패)</span>`)).join('')}
          ${rest.length ? `<p class="muted">대기: ${rest.map((r) => esc(r.name)).join(', ')}</p>` : ''}
          <p class="muted">코트 2면이므로 위에서부터 2경기씩 진행하세요.</p>
          <button class="btn block ghost" data-redraw>다시 추천</button>
        </div>`;
    }
  }

  // ---------------- 이벤트 ----------------

  function bind() {
    $('clubName').innerHTML = `${esc(CFG.CLUB_NAME || '3S 스쿼시')} <span>기록실</span>`;
    document.title = `${CFG.CLUB_NAME || '3S 스쿼시'} 경기 기록`;
    if (DEMO) $('demoBanner').classList.remove('hidden');
    $('mDate').value = today();

    $('tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (b) showTab(b.dataset.tab);
    });
    $('refreshBtn').addEventListener('click', () => refresh(true));
    $('addMemberBtn').addEventListener('click', addMember);
    $('newName').addEventListener('keydown', (e) => { if (e.key === 'Enter') addMember(); });
    $('saveMatchBtn').addEventListener('click', saveMatch);
    $('p1').addEventListener('change', updateHcHint);
    $('p2').addEventListener('change', updateHcHint);

    document.querySelectorAll('.stepper').forEach((st) => {
      st.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-d]');
        if (!b) return;
        const input = $(st.dataset.for);
        const v = Math.max(0, Math.min(99, (parseInt(input.value, 10) || 0) + Number(b.dataset.d)));
        input.value = v;
      });
    });

    document.body.addEventListener('click', (e) => {
      const pl = e.target.closest('[data-player]');
      if (pl) return openPlayer(pl.dataset.player);
      const del = e.target.closest('[data-del]');
      if (del) return deleteMatch(del.dataset.del, del.dataset.recent === '1');
      if (e.target.closest('[data-close]')) return closeSheet();
      if (e.target.closest('[data-redraw]')) return draw();
      const chip = e.target.closest('[data-att]');
      if (chip) {
        const id = chip.dataset.att;
        const i = today_.ids.indexOf(id);
        if (i >= 0) today_.ids.splice(i, 1); else today_.ids.push(id);
        saveToday();
        renderAttendance();
      }
    });
    $('sheetBg').addEventListener('click', closeSheet);

    $('attAll').addEventListener('click', () => { today_.ids = view.ranking.map((s) => s.id); saveToday(); renderAttendance(); });
    $('attNone').addEventListener('click', () => { today_.ids = []; saveToday(); renderAttendance(); $('drawResult').innerHTML = ''; });
    $('modeSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-mode]');
      if (!b) return;
      today_.mode = b.dataset.mode; saveToday(); renderAttendance(); $('drawResult').innerHTML = '';
    });
    $('teamSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-n]');
      if (!b) return;
      today_.teams = Number(b.dataset.n); saveToday(); renderAttendance(); $('drawResult').innerHTML = '';
    });
    $('drawBtn').addEventListener('click', draw);
  }

  bind();
  showTab('rank');
  refresh();
})();
