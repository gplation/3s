(function () {
  'use strict';

  const CFG = window.SQUASH_CONFIG || {};
  const L = window.SquashLogic;
  const API = String(CFG.API_URL || '').trim();
  const DEMO = !API;
  const $ = (id) => document.getElementById(id);

  let data = { members: [], matches: [], attendance: [], photos: [] };
  let attendReady = true; // 예전 Apps Script 는 출석 기록을 주지 않는다
  let photosReady = true; // 예전 Apps Script 는 사진 기록을 주지 않는다
  let drawsReady = true; // 예전 Apps Script 는 조 대진을 저장하지 않는다
  let prizesReady = true; // 예전 Apps Script 는 추첨 상품 기록이 없다
  let view = { stats: {}, matches: [], ranking: [] };

  // ---------------- 저장소 ----------------

  const DEMO_KEY = 'squash3s_demo_v3';
  const SEED = window.SquashRecords ? window.SquashRecords.build() : { members: [], matches: [] };

  function demoRead() {
    try {
      const raw = localStorage.getItem(DEMO_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        d.attendance = d.attendance || [];
        d.photos = d.photos || [];
        d.draws = d.draws || [];
        d.prizes = d.prizes || [];
        return d;
      }
    } catch (e) { /* ignore */ }
    const d = JSON.parse(JSON.stringify(SEED));
    d.attendance = [];
    d.photos = [];
    d.draws = [];
    d.prizes = [];
    demoWrite(d);
    return d;
  }

  function demoWrite(d) {
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(d)); return true; } catch (e) { return false; }
  }

  // ---- 버튼 대기 표시: 서버에 보내는 동안 누른 버튼에 빙글 표시, 화면 위에 진행 막대 ----
  let pressed = null;
  let pressedAt = 0;
  let pending = 0;
  let busyBtn = null;
  let busyTimer = null;
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button, a.btn');
    if (b) { pressed = b; pressedAt = Date.now(); }
  }, true);

  function busyStart() {
    pending += 1;
    clearTimeout(busyTimer);
    document.body.classList.add('net-busy');
    if (!busyBtn && pressed && pressed.isConnected && Date.now() - pressedAt < 120000) {
      busyBtn = pressed;
      busyBtn.classList.add('is-busy');
      busyBtn.setAttribute('aria-busy', 'true');
    }
  }

  function busyEnd() {
    pending = Math.max(0, pending - 1);
    if (pending) return;
    // 저장 뒤 바로 이어지는 새로고침까지 한 번에 보이도록 잠깐 기다렸다 끈다
    busyTimer = setTimeout(() => {
      if (pending) return;
      document.body.classList.remove('net-busy');
      if (busyBtn) { busyBtn.classList.remove('is-busy'); busyBtn.removeAttribute('aria-busy'); }
      busyBtn = null;
      pressed = null;
    }, 250);
  }

  async function tracked(fn) {
    busyStart();
    try { return await fn(); } finally { busyEnd(); }
  }

  async function loadAll() {
    if (DEMO) return demoRead();
    return tracked(loadAllNet);
  }

  async function loadAllNet() {
    const res = await fetch(API + '?action=all', { cache: 'no-store' });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || '불러오기 실패');
    attendReady = Array.isArray(json.attendance);
    photosReady = Array.isArray(json.photos);
    drawsReady = Array.isArray(json.draws);
    prizesReady = Array.isArray(json.prizes);
    return {
      members: json.members || [], matches: json.matches || [],
      attendance: json.attendance || [], photos: json.photos || [], draws: json.draws || [],
      prizes: json.prizes || [],
    };
  }

  async function post(payload) {
    if (DEMO) return tracked(async () => { await new Promise((r) => setTimeout(r, 150)); return demoPost(payload); });
    return tracked(() => postNet(payload));
  }

  async function postNet(payload) {
    const res = await fetch(API, { method: 'POST', body: JSON.stringify(payload) });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || '저장 실패');
    return json;
  }

  function demoPost(p) {
    const d = demoRead();
    const now = Date.now();
    const newId = () => Math.random().toString(36).slice(2, 12);
    const toRow = (m, i) => ({ id: newId(), date: m.date, p1: m.p1, p2: m.p2, s1: m.s1, s2: m.s2,
      handicap: m.handicap ? 'TRUE' : 'FALSE', sets: m.sets || '', note: m.note || '',
      createdAt: new Date(now + (i || 0)).toISOString() });
    if (p.action === 'addMember') {
      if (!p.name || p.name.length > 20) throw new Error('이름을 1~20자로 입력해 주세요.');
      if (d.members.some((m) => m.name === p.name)) throw new Error('이미 등록된 이름입니다.');
      d.members.push({ id: newId(), name: p.name, level: p.level, active: 'TRUE', createdAt: new Date(now).toISOString() });
    } else if (p.action === 'addMatch') {
      d.matches.push(toRow(p));
    } else if (p.action === 'addMatches') {
      p.matches.forEach((m, i) => d.matches.push(toRow(m, i)));
    } else if (p.action === 'checkIn') {
      // 데모 모드는 비밀번호를 확인하지 않는다(실제 확인은 Apps Script 가 한다).
      const rule = checkinRule(p.date, p.kind);
      if (!rule.ok && !p.pin) throw new Error(rule.reason);
      if (!d.attendance.some((a) => a.date === p.date && a.memberId === p.memberId)) {
        d.attendance.push({ id: newId(), date: p.date, memberId: p.memberId, kind: p.kind, createdAt: new Date(now).toISOString() });
      }
    } else if (p.action === 'savePrizes' || p.action === 'deletePrizes') {
      if (!p.pin) throw new Error('관리자 비밀번호가 맞지 않습니다.');
      d.prizes = d.prizes.filter((x) => x.month !== p.month);
      if (p.action === 'savePrizes') {
        const nm = {};
        d.members.forEach((m) => { nm[m.id] = m.name; });
        p.ranks.forEach((r, i) => d.prizes.push({ month: p.month, rank: String(r.rank || i + 1), prize: r.prize || '',
          winnerIds: r.winners.join(','), winnerNames: r.winners.map((id) => nm[id]).join(', '), note: p.note || '',
          updatedAt: new Date(now).toISOString() }));
      }
    } else if (p.action === 'saveDraw') {
      const row = d.draws.find((x) => x.date === p.date);
      const nowIso = new Date(now).toISOString();
      if (row) {
        if (!p.force && Number(p.baseRev) !== Number(row.rev)) return { ok: true, conflict: true, draw: row };
        row.data = JSON.stringify(p.data); row.rev = String(Number(row.rev) + 1); row.updatedAt = nowIso;
        demoWrite(d);
        return { ok: true, rev: Number(row.rev), updatedAt: nowIso };
      }
      d.draws.push({ date: p.date, data: JSON.stringify(p.data), rev: '1', updatedAt: nowIso });
      demoWrite(d);
      return { ok: true, rev: 1, updatedAt: nowIso };
    } else if (p.action === 'uploadPhoto') {
      if (d.photos.filter((x) => x.date === p.date).length >= 10) throw new Error('한 날짜에는 사진을 10장까지 올릴 수 있습니다.');
      d.photos.push({ id: newId(), date: p.date, fileId: '', src: 'data:' + p.mime + ';base64,' + p.data,
        memo: p.memo || '', uploaderId: p.uploaderId || '', width: p.width, height: p.height,
        createdAt: new Date(now).toISOString() });
      if (!demoWrite(d)) throw new Error('데모 모드 저장 공간이 부족합니다. (실제 시트 연결 시에는 문제없음)');
      return { ok: true };
    } else if (p.action === 'deletePhoto') {
      if (!p.pin) throw new Error('사진 삭제는 관리자 비밀번호가 필요합니다.');
      d.photos = d.photos.filter((x) => x.id !== p.id);
    } else if (p.action === 'cancelCheckIn') {
      d.attendance = d.attendance.filter((a) => !(a.date === p.date && a.memberId === p.memberId));
    } else if (p.action === 'setLevel') {
      const m = d.members.find((x) => x.id === p.id);
      if (m) m.level = p.level;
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
  const lv = (level) => (level === 'A' || level === 'B' ? `<span class="lv ${level}">${level}</span>` : '');
  const nameOf = (id) => (view.stats[id] ? view.stats[id].name : '(알 수 없음)');

  // 등급 차이 핸디캡: 등급이 높은 선수가 금지할 기술
  function hcText(h) {
    if (!h) return '';
    return `${esc(h.strong.name)}: ${h.bans.map(esc).join('·')} 금지`;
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
    $('seedCard').classList.toggle('hidden', DEMO || data.members.length > 0 || data.matches.length > 0 || !SEED.members.length);
    $('seedInfo').textContent = `회원 ${SEED.members.length}명 · 경기 ${SEED.matches.length}개`;
    $('memberList').innerHTML = activeMembers().map((m) => `<option value="${esc(m.name)}"></option>`).join('');
    renderRanking();
    renderPrizes();
    renderTeamRows(true);
    renderInputSelects();
    renderLog();
    renderAttendance();
    renderCheckin();
    renderTeamPhoto();
    if (viewer) renderViewer();
    syncDraw();
  }

  // ---------------- 탭 ----------------

  // 주소 끝(#출석 등)으로 탭을 바로 열 수 있게 한다.
  const TAB_HASH = { rank: '랭킹', attend: '출석', input: '입력', today: '편성', log: '기록' };

  function tabFromHash() {
    let h = '';
    try { h = decodeURIComponent(location.hash.slice(1)); } catch (e) { /* ignore */ }
    if (TAB_HASH[h]) return h;
    return Object.keys(TAB_HASH).find((k) => TAB_HASH[k] === h) || 'rank';
  }

  let currentTab = 'rank';
  function showTab(tab) {
    currentTab = tab;
    const hash = '#' + TAB_HASH[tab];
    if (decodeURIComponent(location.hash) !== hash) history.replaceState(null, '', hash);
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    document.querySelectorAll('[data-panel]').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tab));
    if (tab === 'today') setTimeout(pollDraw, 0);
    window.scrollTo(0, 0);
  }

  // ---------------- 랭킹 ----------------

  function streakHtml(s) {
    if (s.streak >= 2) return `<span class="streak up">${s.streak}연승</span>`;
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

  async function importSeed() {
    if (!confirm(`사진에서 옮긴 기본 기록(회원 ${SEED.members.length}명, 경기 ${SEED.matches.length}개)을 시트에 올릴까요?`)) return;
    const btn = $('seedBtn');
    btn.disabled = true;
    try {
      const r = await post({ action: 'importSeed', members: SEED.members, matches: SEED.matches });
      toast(`올렸습니다 · 회원 ${r.members}명, 경기 ${r.matches}개`);
      await refresh();
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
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
      <div class="row grade-row"><span class="muted" style="flex:0 0 auto">등급</span>
        <div class="seg">${['A', 'B', ''].map((g) => `<button data-grade="${g}" data-gid="${esc(s.id)}" class="${s.level === g ? 'on' : ''}">${g || '없음'}</button>`).join('')}</div></div>
      ${chartSvg(s.history)}
      ${attendLine(s.id)}
      ${prizeLine(s.id)}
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

  async function setGrade(id, level) {
    try {
      await post({ action: 'setLevel', id, level });
      toast(`${nameOf(id)} 님 등급: ${level || '없음'}`);
      await refresh();
      openPlayer(id);
    } catch (e) {
      toast(e.message);
    }
  }

  function closeSheet() {
    upl = null;
    prz = null;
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
    const rule = L.handicapRule(a.level, b.level);
    const rec = a.h2h[b.id] || { w: 0, l: 0 };
    const recText = rec.w + rec.l ? `상대 전적 ${esc(a.name)} ${rec.w}승 ${rec.l}패` : '첫 대결입니다!';
    const strong = rule && (rule.strongIsA ? a : b);
    $('hcHint').innerHTML = `${recText}<br>${rule
      ? `등급 ${rule.diff}단계 차이 핸디캡: ${esc(strong.name)} 드롭 금지 + 발리·크로스·드라이브·보스트 중 ${rule.diff}개 금지`
      : '같은 등급이라 핸디캡 없이 진행합니다.'}`;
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

  // ---------------- 조별 대항전 입력 ----------------

  const LINEUP_KEY = 'squash3s_lineup_v1';
  const emptyRow = () => ({ a: '', s1: '', s2: '', b: '', hc: false });
  let tRows = [emptyRow(), emptyRow(), emptyRow(), emptyRow()];
  let inputMode = 'team';

  function readLineups() {
    try {
      const l = JSON.parse(localStorage.getItem(LINEUP_KEY) || '{}');
      if (l.date === $('tDate').value) return l;
    } catch (e) { /* ignore */ }
    return { date: $('tDate').value, teams: {} };
  }

  function writeLineups(l) {
    try { localStorage.setItem(LINEUP_KEY, JSON.stringify(l)); } catch (e) { /* ignore */ }
  }

  function showInputMode(mode) {
    inputMode = mode;
    document.querySelectorAll('#inputSeg button').forEach((b) => b.classList.toggle('on', b.dataset.imode === mode));
    $('teamForm').classList.toggle('hidden', mode !== 'team');
    $('singleForm').classList.toggle('hidden', mode !== 'single');
  }

  // 한 줄의 상태: 이름 확인, 점수 확인, 승자
  function rowState(r) {
    const members = activeMembers();
    const blank = !r.a.trim() && !r.b.trim() && r.s1 === '' && r.s2 === '';
    if (blank) return { blank: true };
    const a = L.resolveName(r.a, members);
    const b = L.resolveName(r.b, members);
    const s1 = r.s1 === '' ? NaN : Number(r.s1);
    const s2 = r.s2 === '' ? NaN : Number(r.s2);
    // hard: 틀린 입력(빨간색), soft: 아직 안 채운 칸(회색)
    const hard = [];
    const soft = [];
    if (a.empty) soft.push('왼쪽 이름을 입력하세요');
    else if (a.error) hard.push(`왼쪽: ${a.error}`);
    if (b.empty) soft.push('오른쪽 이름을 입력하세요');
    else if (b.error) hard.push(`오른쪽: ${b.error}`);
    if (a.member && b.member && a.member.id === b.member.id) hard.push('같은 선수입니다');
    const scoreOk = Number.isInteger(s1) && Number.isInteger(s2) && s1 >= 0 && s2 >= 0 && s1 <= 99 && s2 <= 99;
    if (!scoreOk) {
      if (r.s1 === '' || r.s2 === '') soft.push('점수를 입력하세요');
      else hard.push('점수는 0~99 사이로 입력해 주세요');
    } else if (s1 === s2) hard.push('동점은 입력할 수 없습니다');
    return { a: a.member, b: b.member, s1, s2, errs: hard.concat(soft), hard };
  }

  function rowMsg(st) {
    if (st.blank) return '';
    if (st.hard.length) return `<span class="bad">${esc(st.hard[0])}</span>`;
    if (st.errs.length) return `<span class="muted">${esc(st.errs[0])}</span>`;
    const w = st.s1 > st.s2 ? st.a : st.b;
    return `<span class="ok">${esc(st.a.name)} vs ${esc(st.b.name)} · <b>${esc(w.name)} 승</b></span>`;
  }

  function renderTeamTotals() {
    const states = tRows.map(rowState).filter((x) => !x.blank && !x.errs.length);
    const t = L.teamTotals(states);
    const left = $('tLeft').value.trim() || '왼쪽';
    const right = $('tRight').value.trim() || '오른쪽';
    $('tTotal').innerHTML = states.length
      ? `<b>${esc(left)}</b> ${t.w1}승 · 총점 ${t.p1} &nbsp;:&nbsp; 총점 ${t.p2} · ${t.w2}승 <b>${esc(right)}</b>`
      : '';
    $('tSave').textContent = states.length ? `${states.length}경기 저장` : '경기 저장';
  }

  // keep=true 이면 입력 중인 칸을 건드리지 않고 상태만 다시 그린다.
  function renderTeamRows(keep) {
    const box = $('tRows');
    if (!keep || box.children.length !== tRows.length) {
      box.innerHTML = tRows.map((r, i) => `<div class="trow" data-row="${i}">
        <div class="tline">
          <span class="tno">${i + 1}</span>
          <input type="text" class="tn" data-k="a" list="memberList" placeholder="이름" autocomplete="off" value="${esc(r.a)}">
          <input type="number" class="ts" data-k="s1" inputmode="numeric" min="0" max="99" placeholder="0" value="${esc(r.s1)}">
          <span class="colon">:</span>
          <input type="number" class="ts" data-k="s2" inputmode="numeric" min="0" max="99" placeholder="0" value="${esc(r.s2)}">
          <input type="text" class="tn" data-k="b" list="memberList" placeholder="이름" autocomplete="off" value="${esc(r.b)}">
        </div>
        <div class="tsub"><span class="tmsg"></span>
          <span><button type="button" class="mini ${r.hc ? 'on' : ''}" data-hc="${i}">핸디캡</button>
          <button type="button" class="mini" data-rm="${i}" aria-label="${i + 1}번째 줄 삭제">삭제</button></span></div>
      </div>`).join('');
    }
    tRows.forEach((r, i) => {
      box.children[i].querySelector('.tmsg').innerHTML = rowMsg(rowState(r));
    });
    renderTeamTotals();
  }

  // 조 이름을 바꾸면 오늘 그 조로 입력했던 명단을 빈 칸에 채운다.
  function fillLineup(side) {
    const label = $(side === 'a' ? 'tLeft' : 'tRight').value.trim();
    const names = readLineups().teams[label];
    if (!names || !names.length) return;
    if (tRows.some((r) => r[side].trim())) return;
    while (tRows.length < names.length) tRows.push(emptyRow());
    names.forEach((n, i) => { tRows[i][side] = n; });
    renderTeamRows(false);
  }

  function prefillFixture(k) {
    const f = lastFixtures[k];
    if (!f) return;
    $('tLeft').value = `${f.i + 1}조`;
    $('tRight').value = `${f.j + 1}조`;
    $('tDate').value = today();
    tRows = f.games.map((g) => ({ a: g.a ? g.a.name : '', s1: '', s2: '', b: g.b ? g.b.name : '', hc: !!g.handicap }));
    renderTeamRows(false);
    showTab('input');
    showInputMode('team');
  }

  async function saveTeam() {
    const states = tRows.map(rowState);
    const filled = states.filter((x) => !x.blank);
    if (!filled.length) return toast('경기 결과를 입력해 주세요');
    const bad = states.findIndex((x) => !x.blank && x.errs.length);
    if (bad >= 0) return toast(`${bad + 1}번째 줄: ${states[bad].errs[0]}`);
    const date = $('tDate').value;
    if (!date) return toast('날짜를 선택해 주세요');
    const left = $('tLeft').value.trim();
    const right = $('tRight').value.trim();
    const note = [$('tEvent').value.trim(), left && right ? `${left} vs ${right}` : ''].filter(Boolean).join(' ').slice(0, 50);
    const matches = [];
    tRows.forEach((r, i) => {
      const st = states[i];
      if (st.blank) return;
      matches.push({ date, p1: st.a.id, p2: st.b.id, s1: st.s1, s2: st.s2, handicap: r.hc, note });
    });
    const btn = $('tSave');
    btn.disabled = true;
    try {
      await post({ action: 'addMatches', matches });
      const l = readLineups();
      if (left) l.teams[left] = filled.map((x) => x.a.name);
      if (right) l.teams[right] = filled.map((x) => x.b.name);
      writeLineups(l);
      const t = L.teamTotals(filled);
      toast(`${matches.length}경기 저장 · ${left || '왼쪽'} ${t.w1}승 ${t.w2}패`);
      tRows = [emptyRow(), emptyRow(), emptyRow(), emptyRow()];
      renderTeamRows(false);
      await refresh();
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  }

  function bindTeamForm() {
    $('tDate').value = today();
    $('inputSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-imode]');
      if (b) showInputMode(b.dataset.imode);
    });
    $('tRows').addEventListener('input', (e) => {
      const row = e.target.closest('[data-row]');
      if (!row || !e.target.dataset.k) return;
      tRows[Number(row.dataset.row)][e.target.dataset.k] = e.target.value;
      renderTeamRows(true);
    });
    $('tRows').addEventListener('click', (e) => {
      const hc = e.target.closest('[data-hc]');
      if (hc) {
        const r = tRows[Number(hc.dataset.hc)];
        r.hc = !r.hc;
        hc.classList.toggle('on', r.hc);
        return;
      }
      const rm = e.target.closest('[data-rm]');
      if (rm) {
        tRows.splice(Number(rm.dataset.rm), 1);
        if (!tRows.length) tRows.push(emptyRow());
        renderTeamRows(false);
      }
    });
    $('tAddRow').addEventListener('click', () => { tRows.push(emptyRow()); renderTeamRows(false); });
    $('tLeft').addEventListener('change', () => { fillLineup('a'); renderTeamTotals(); });
    $('tRight').addEventListener('change', () => { fillLineup('b'); renderTeamTotals(); });
    $('tSwap').addEventListener('click', () => {
      const l = $('tLeft').value;
      $('tLeft').value = $('tRight').value;
      $('tRight').value = l;
      tRows = tRows.map((r) => ({ a: r.b, s1: r.s2, s2: r.s1, b: r.a, hc: r.hc }));
      renderTeamRows(false);
    });
    $('tSave').addEventListener('click', saveTeam);
  }

  // ---------------- 경기 기록 ----------------

  function matchHtml(m) {
    const w1 = m.winnerId === m.p1;
    const sign = (d) => (d > 0 ? '+' + d : String(d));
    const recent = (Date.now() - new Date(m.createdAt).getTime()) / 60000 <= 10;
    return `<div class="mwrap"><div class="match">
      <div class="side"><div class="pname ${w1 ? 'win' : ''}">${esc(nameOf(m.p1))}</div>
        <div class="delta">${Math.round(m.r1 + m.d1)} (${sign(m.d1)})</div></div>
      <div class="sc">${m.s1} : ${m.s2}${m.sets ? `<small>${esc(m.sets)}</small>` : ''}</div>
      <div class="side r"><div class="pname ${!w1 ? 'win' : ''}">${esc(nameOf(m.p2))}</div>
        <div class="delta">${Math.round(m.r2 + m.d2)} (${sign(m.d2)})</div></div>
    </div>
    <div class="mmeta">
      <span>${m.upset ? '<span class="tag upset" style="margin:0 4px 0 0">언더독 승리</span>' : ''}${m.handicap ? '<span class="tag hc" style="margin:0 4px 0 0">핸디캡</span>' : ''}${esc(m.note || '')}</span>
      <button class="del" data-del="${esc(m.id)}" data-recent="${recent ? 1 : 0}">삭제</button>
    </div></div>`;
  }

  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  function dateLabel(d) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || '');
    if (!m) return esc(d);
    return `${esc(d)} (${WD[new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay()]})`;
  }

  function photoStrip(date) {
    const ps = photosOn(date);
    if (!ps.length) {
      return `<div class="pstrip"><button class="pill-add" data-upload="${esc(date)}">+ 기록 사진 올리기</button></div>`;
    }
    return `<div class="pstrip">${ps.map((p, i) => `<button class="thumb" data-view="${esc(date)}" data-idx="${i}" aria-label="${esc(date)} 기록 사진 ${i + 1}">
        <img loading="lazy" src="${esc(photoSrc(p, 320))}" alt="${esc(p.memo || date + ' 기록 사진')}"></button>`).join('')}
      ${ps.length < PHOTO_MAX ? `<button class="thumb add" data-upload="${esc(date)}">+ 사진</button>` : ''}</div>`;
  }

  function renderLog() {
    const list = view.matches.slice(0, 100);
    $('logCount').textContent = view.matches.length ? `총 ${view.matches.length}경기` : '';
    const byDate = {};
    list.forEach((m) => { (byDate[m.date] = byDate[m.date] || []).push(m); });
    const oldest = list.length ? list[list.length - 1].date : '';
    const photoDates = [...new Set(data.photos.map((p) => p.date))].filter((d) => d >= oldest);
    const dates = [...new Set(Object.keys(byDate).concat(photoDates))].sort().reverse();
    const top = `<button class="btn block ghost" data-upload="" style="margin-top:0">+ 기록 사진 올리기</button>`;
    if (!dates.length) {
      $('logList').innerHTML = top + '<div class="empty">아직 입력된 경기가 없습니다.</div>';
      return;
    }
    $('logList').innerHTML = top + dates.map((d) => {
      const n = photosOn(d).length;
      return `<div class="date-h"><span>${dateLabel(d)}</span>${n ? `<span class="muted">기록 사진 ${n}장</span>` : ''}</div>
        ${photoStrip(d)}${(byDate[d] || []).map(matchHtml).join('')}`;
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

  // ---------------- 기록 사진 ----------------

  const PHOTO_MAX = 10;
  const PHOTO_SIDE = 1600;

  function photosOn(date) {
    return data.photos.filter((p) => p.date === date)
      .sort((a, b) => String(a.createdAt) < String(b.createdAt) ? -1 : 1);
  }

  // 드라이브 사진은 미리보기 주소로 불러온다(데모 모드는 저장한 그림 그대로).
  function photoSrc(p, w) {
    if (p.src) return p.src;
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(p.fileId)}&sz=w${w}`;
  }

  function photoDownload(p) {
    if (p.src) return p.src;
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(p.fileId)}`;
  }

  // 휴대폰에서 사진을 줄이고(긴 변 1600px) JPEG 로 다시 저장한다. 이때 위치 등 촬영 정보는 빠진다.
  async function preparePhoto(file) {
    const buf = await file.arrayBuffer();
    const shot = L.exifDate(buf);
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const size = L.fitSize(img.naturalWidth, img.naturalHeight, PHOTO_SIDE);
      const canvas = document.createElement('canvas');
      canvas.width = size.w;
      canvas.height = size.h;
      canvas.getContext('2d').drawImage(img, 0, 0, size.w, size.h);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
      return { shot, dataUrl, b64: dataUrl.split(',')[1], w: size.w, h: size.h };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  let upl = null; // 올리기 창 상태

  function openUpload(date) {
    upl = { date: date || '', fixed: !!date, items: [], busy: false, auto: false };
    renderUpload();
    $('sheetBg').classList.add('show');
    $('sheet').classList.add('show');
    $('uplFile').click();
  }

  function renderUpload() {
    if (!upl) return;
    const members = activeMembers().slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const me = localStorage.getItem(ME_KEY) || '';
    const left = PHOTO_MAX - (upl.date ? photosOn(upl.date).length : 0);
    $('sheet').innerHTML = `
      <div class="row" style="justify-content:space-between">
        <h2 style="margin:0;font-size:18px">기록 사진 올리기</h2>
        <button class="btn ghost" style="flex:0 0 auto;padding:8px 12px" data-close>닫기</button>
      </div>
      ${photosReady ? '' : '<div class="banner" style="margin:12px 0 0">사진을 올리려면 Apps Script 를 새 버전으로 다시 배포해야 합니다.</div>'}
      <div class="upl-grid">${upl.items.map((it, i) => `<div class="upl-item">
          <img src="${it.dataUrl}" alt="고른 사진 ${i + 1}">
          <button class="upl-x" data-uplrm="${i}" aria-label="${i + 1}번째 사진 빼기">×</button></div>`).join('')}
        <button class="thumb add upl-more" data-uplpick>${upl.items.length ? '+ 더 고르기' : '+ 사진 고르기'}</button>
      </div>
      <label class="f" for="uplDate">날짜 <span class="muted" style="font-weight:500">${upl.auto ? '촬영일에서 자동 입력' : ''}</span></label>
      <input type="date" id="uplDate" value="${esc(upl.date)}">
      <label class="f" for="uplMemo">설명 (선택)</label>
      <input type="text" id="uplMemo" maxlength="60" placeholder="예: 3조 vs 4조" value="${esc(upl.memo || '')}">
      <label class="f" for="uplWho">올린 사람 <span class="muted" style="font-weight:500">(출석에서 고른 이름)</span></label>
      <select id="uplWho"><option value="">선택 안 함</option>${members.map((m) => `<option value="${esc(m.id)}" ${m.id === (upl.who ?? me) ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select>
      <p class="muted" style="margin:10px 0 0">위치 정보는 지우고, 긴 변 ${PHOTO_SIDE}px로 줄여서 올립니다. 한 날짜에 ${PHOTO_MAX}장까지${upl.date ? ` (남은 자리 ${Math.max(0, left)}장)` : ''}.</p>
      <button class="btn block accent" id="uplGo" ${upl.items.length && !upl.busy ? '' : 'disabled'}>${upl.busy || (upl.items.length ? `사진 ${upl.items.length}장 올리기` : '사진을 골라 주세요')}</button>`;
  }

  async function addUploadFiles(files) {
    if (!upl || !files.length) return;
    for (const f of files) {
      if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)) continue;
      try {
        const it = await preparePhoto(f);
        upl.items.push(it);
        if (!upl.fixed && !upl.date && it.shot) { upl.date = it.shot; upl.auto = true; }
      } catch (e) {
        toast('이 사진은 열 수 없습니다: ' + f.name);
      }
    }
    if (!upl.date) upl.date = today();
    renderUpload();
  }

  async function doUpload() {
    if (!upl || !upl.items.length || upl.busy) return;
    upl.date = $('uplDate').value;
    upl.memo = $('uplMemo').value.trim();
    upl.who = $('uplWho').value;
    if (!upl.date) return toast('날짜를 선택해 주세요');
    const left = PHOTO_MAX - photosOn(upl.date).length;
    if (upl.items.length > left) return toast(`이 날짜에는 ${Math.max(0, left)}장만 더 올릴 수 있습니다`);
    if (upl.who) { try { localStorage.setItem(ME_KEY, upl.who); } catch (e) { /* ignore */ } }
    const n = upl.items.length;
    let done = 0;
    try {
      for (const it of upl.items.slice()) {
        upl.busy = `올리는 중 ${done + 1}/${n}`;
        renderUpload();
        await post({ action: 'uploadPhoto', date: upl.date, memo: upl.memo, uploaderId: upl.who,
          mime: 'image/jpeg', data: it.b64, width: it.w, height: it.h });
        done += 1;
        upl.items.shift();
      }
      toast(`사진 ${n}장을 올렸습니다`);
      upl = null;
      closeSheet();
    } catch (e) {
      toast((done ? `${done}장 올린 뒤 멈춤: ` : '') + e.message);
      if (upl) { upl.busy = false; renderUpload(); }
    }
    await refresh();
  }

  // 크게 보기
  let viewer = null;

  function openViewer(date, idx) {
    viewer = { date, idx: Number(idx) || 0 };
    renderViewer();
    $('viewer').classList.add('show');
  }

  function closeViewer() {
    viewer = null;
    $('viewer').classList.remove('show');
    $('viewer').innerHTML = '';
  }

  function renderViewer() {
    if (!viewer) return;
    const ps = photosOn(viewer.date);
    if (!ps.length) return closeViewer();
    viewer.idx = Math.max(0, Math.min(viewer.idx, ps.length - 1));
    const p = ps[viewer.idx];
    const who = p.uploaderId && view.stats[p.uploaderId] ? view.stats[p.uploaderId].name + ' · ' : '';
    const when = new Date(p.createdAt);
    const whenText = isNaN(when) ? '' : `${when.getMonth() + 1}월 ${when.getDate()}일 ${hhmm(p.createdAt)} 올림`;
    $('viewer').innerHTML = `
      <div class="v-top">
        <button class="v-btn" data-vclose aria-label="닫기">×</button>
        <span>${dateLabel(viewer.date)} · ${viewer.idx + 1} / ${ps.length}</span>
        <span style="width:40px"></span>
      </div>
      <div class="v-img" id="vImg">
        <img src="${esc(photoSrc(p, PHOTO_SIDE))}" alt="${esc(p.memo || viewer.date + ' 기록 사진')}">
        ${ps.length > 1 ? `<button class="v-nav l" data-vstep="-1" aria-label="이전 사진">‹</button><button class="v-nav r" data-vstep="1" aria-label="다음 사진">›</button>` : ''}
      </div>
      <div class="v-panel">
        <div><b>${esc(p.memo || '기록 사진')}</b><div class="muted">${esc(who)}${esc(whenText)}</div></div>
        <button class="btn block accent" data-vinput style="margin-top:10px">이 사진 보며 결과 입력</button>
        <div class="row" style="margin-top:8px">
          <a class="btn ghost" href="${esc(photoDownload(p))}" target="_blank" rel="noopener" download>사진 저장</a>
          <button class="btn ghost" data-vdel="${esc(p.id)}">삭제 (관리자)</button>
        </div>
      </div>`;
  }

  async function deletePhoto(id) {
    if (!confirm('이 사진을 삭제할까요?')) return;
    const pin = prompt('관리자 비밀번호를 입력해 주세요');
    if (!pin) return;
    try {
      await post({ action: 'deletePhoto', id, pin });
      toast('사진을 삭제했습니다');
      await refresh();
      renderViewer();
    } catch (e) {
      toast(e.message);
    }
  }

  // 결과 입력 위에 고정되는 사진
  let tPhoto = { date: '', idx: 0, hidden: {} };

  function renderTeamPhoto() {
    const date = $('tDate').value;
    const ps = photosOn(date);
    const box = $('tPhoto');
    if (!ps.length || tPhoto.hidden[date]) { box.classList.add('hidden'); return; }
    if (tPhoto.date !== date) tPhoto = { date, idx: 0, hidden: tPhoto.hidden };
    tPhoto.idx = Math.min(tPhoto.idx, ps.length - 1);
    const p = ps[tPhoto.idx];
    box.classList.remove('hidden');
    box.innerHTML = `
      <button class="thumb big" data-view="${esc(date)}" data-idx="${tPhoto.idx}" aria-label="기록 사진 크게 보기">
        <img src="${esc(photoSrc(p, 480))}" alt="${esc(p.memo || date + ' 기록 사진')}"></button>
      <div style="min-width:0;flex:1">
        <b>기록 사진 ${tPhoto.idx + 1} / ${ps.length}</b>
        <div class="muted">누르면 크게 보기${p.memo ? ' · ' + esc(p.memo) : ''}</div>
        ${ps.length > 1 ? '<button class="mini" data-tpnext style="margin-top:6px">다음 사진 ›</button>' : ''}
      </div>
      <button class="mini" data-tphide aria-label="사진 숨기기">×</button>`;
  }

  function startInputFromPhoto() {
    if (!viewer) return;
    $('tDate').value = viewer.date;
    tPhoto = { date: viewer.date, idx: viewer.idx, hidden: {} };
    closeViewer();
    showTab('input');
    showInputMode('team');
    renderTeamPhoto();
  }

  function bindPhotos() {
    $('uplFile').addEventListener('change', (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      addUploadFiles(files);
    });
    $('sheet').addEventListener('click', (e) => {
      if (e.target.closest('[data-uplpick]')) return $('uplFile').click();
      const rm = e.target.closest('[data-uplrm]');
      if (rm && upl) { upl.items.splice(Number(rm.dataset.uplrm), 1); return renderUpload(); }
      if (e.target.closest('#uplGo')) return doUpload();
    });
    $('sheet').addEventListener('input', (e) => {
      if (!upl) return;
      if (e.target.id === 'uplMemo') upl.memo = e.target.value;
      if (e.target.id === 'uplWho') upl.who = e.target.value;
      if (e.target.id === 'uplDate') { upl.date = e.target.value; upl.auto = false; }
    });
    $('viewer').addEventListener('click', (e) => {
      if (e.target.closest('[data-vclose]')) return closeViewer();
      const st = e.target.closest('[data-vstep]');
      if (st && viewer) { viewer.idx += Number(st.dataset.vstep); return renderViewer(); }
      if (e.target.closest('[data-vinput]')) return startInputFromPhoto();
      const del = e.target.closest('[data-vdel]');
      if (del) return deletePhoto(del.dataset.vdel);
    });
    // 옆으로 밀어 다음 사진
    let x0 = null;
    $('viewer').addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
    $('viewer').addEventListener('touchend', (e) => {
      if (x0 === null || !viewer || !e.target.closest('#vImg')) return;
      const dx = e.changedTouches[0].clientX - x0;
      x0 = null;
      if (Math.abs(dx) > 50) { viewer.idx += dx < 0 ? 1 : -1; renderViewer(); }
    });
    $('tPhoto').addEventListener('click', (e) => {
      if (e.target.closest('[data-tpnext]')) { tPhoto.idx = (tPhoto.idx + 1) % photosOn($('tDate').value).length; return renderTeamPhoto(); }
      if (e.target.closest('[data-tphide]')) { tPhoto.hidden[$('tDate').value] = true; return renderTeamPhoto(); }
    });
    $('tDate').addEventListener('change', () => { tPhoto.idx = 0; renderTeamPhoto(); });
  }

  // ---------------- 월별 추첨 상품 ----------------
  // 추첨은 오프라인으로 하고, 결과(월·등수·상품·수상자)만 기록한다. 기록·삭제는 관리자 비밀번호.

  function prizeMonths() {
    const by = {};
    (data.prizes || []).forEach((r) => {
      const m = (by[r.month] = by[r.month] || { month: r.month, note: r.note || '', ranks: [] });
      m.ranks.push({ rank: Number(r.rank) || 1, prize: r.prize || '',
        winners: String(r.winnerIds || '').split(',').filter(Boolean) });
    });
    return Object.values(by).sort((a, b) => (a.month < b.month ? 1 : -1))
      .map((m) => Object.assign(m, { ranks: m.ranks.sort((a, b) => a.rank - b.rank) }));
  }

  const monthLabel = (m) => `${m.slice(0, 4)}년 ${Number(m.slice(5, 7))}월`;

  function renderPrizes() {
    const box = $('prizeList');
    if (!box) return;
    const months = prizeMonths();
    $('prizeDeploy').classList.toggle('hidden', prizesReady || DEMO);
    box.innerHTML = months.length ? months.map((m) => `<div class="prize-m">
        <div class="prize-h"><b>${monthLabel(m.month)}</b><button class="mini" data-pedit="${esc(m.month)}">수정</button></div>
        ${m.ranks.map((r) => `<div class="prize-r"><span class="prize-rank r${r.rank > 2 ? 3 : r.rank}">${r.rank}등</span>
          <div><b>${esc(r.prize || '상품')}</b> <span class="muted">${r.winners.length}명</span>
          <div class="prize-w">${r.winners.map((id) => `<button class="link" data-player="${esc(id)}">${esc(nameOf(id))}</button>`).join(', ')}</div></div></div>`).join('')}
        ${m.note ? `<div class="muted" style="margin-top:4px">${esc(m.note)}</div>` : ''}
      </div>`).join('') : '<div class="empty" style="padding:12px 0">아직 기록된 추첨 결과가 없습니다.</div>';
  }

  function prizeLine(id) {
    const wins = [];
    prizeMonths().forEach((m) => m.ranks.forEach((r) => { if (r.winners.includes(id)) wins.push(`${monthLabel(m.month)} ${r.rank}등${r.prize ? ' ' + r.prize : ''}`); }));
    return wins.length ? `<p class="muted">추첨 당첨: ${wins.map(esc).join(' · ')}</p>` : '';
  }

  let prz = null; // 기록 창 상태

  function openPrizes(month) {
    const found = prizeMonths().find((m) => m.month === month);
    prz = found
      ? { month, exists: true, note: found.note, active: 0, q: '',
        ranks: found.ranks.map((r) => ({ rank: r.rank, prize: r.prize, winners: r.winners.slice() })) }
      : { month: month || today().slice(0, 7), exists: false, note: '', active: 0, q: '',
        ranks: [{ rank: 1, prize: '', winners: [] }, { rank: 2, prize: '', winners: [] }] };
    $('sheet').innerHTML = `
      <div class="row" style="justify-content:space-between">
        <h2 style="margin:0;font-size:18px">추첨 결과 기록</h2>
        <button class="btn ghost" style="flex:0 0 auto;padding:8px 12px" data-close>닫기</button>
      </div>
      <label class="f" for="przMonth">월</label>
      <input type="month" id="przMonth" value="${esc(prz.month)}">
      <div id="przRanks"></div>
      <label class="f" for="przQ">수상자 고르기 <span class="muted" style="font-weight:500">(위에서 등수를 고른 뒤 이름을 누르세요 · 그달 출석자가 먼저 나옵니다)</span></label>
      <input type="text" id="przQ" placeholder="이름 검색" autocomplete="off">
      <div class="chips" id="przPick" style="margin-top:8px;max-height:220px;overflow-y:auto"></div>
      <label class="f" for="przNote">메모 (선택)</label>
      <input type="text" id="przNote" maxlength="100" placeholder="예: 12월 정모 때 추첨" value="${esc(prz.note)}">
      <button class="btn block accent" id="przSave">저장 (관리자)</button>
      ${prz.exists ? '<button class="btn block ghost" id="przDel" style="margin-top:8px">이 달 기록 삭제 (관리자)</button>' : ''}`;
    renderPrizeRanks();
    renderPrizePick();
    $('sheetBg').classList.add('show');
    $('sheet').classList.add('show');
  }

  function renderPrizeRanks() {
    if (!prz) return;
    $('przRanks').innerHTML = prz.ranks.map((r, i) => `<div class="prz-rank ${i === prz.active ? 'on' : ''}" data-prank="${i}">
        <div class="row" style="gap:6px">
          <span class="prize-rank r${r.rank > 2 ? 3 : r.rank}" style="flex:0 0 auto">${r.rank}등</span>
          <input type="text" data-pprize="${i}" maxlength="60" placeholder="상품명 (예: 스쿼시공 1박스)" value="${esc(r.prize)}">
          ${prz.ranks.length > 1 ? `<button class="mini" data-prm="${i}" style="flex:0 0 auto" aria-label="${r.rank}등 빼기">빼기</button>` : ''}
        </div>
        <div class="prz-w">${r.winners.length ? r.winners.map((id) => `<button class="chip on" data-punpick="${i},${esc(id)}">${esc(nameOf(id))} ×</button>`).join('')
          : `<span class="muted">${i === prz.active ? '아래에서 수상자를 눌러 주세요' : '이 칸을 누르고 수상자를 고르세요'}</span>`}
          <span class="muted">${r.winners.length ? r.winners.length + '명' : ''}</span></div>
      </div>`).join('') + (prz.ranks.length < 10 ? '<button class="mini" data-padd style="margin-top:8px">+ 등수 추가</button>' : '');
  }

  function renderPrizePick() {
    if (!prz) return;
    const cnt = {};
    L.monthAttendance(data.attendance, prz.month).list.forEach((r) => { cnt[r.memberId] = r.n; });
    const where = {};
    prz.ranks.forEach((r) => r.winners.forEach((id) => { where[id] = r.rank; }));
    const q = prz.q.replace(/\s+/g, '');
    const list = activeMembers()
      .filter((m) => !q || m.name.includes(q))
      .sort((a, b) => (cnt[b.id] || 0) - (cnt[a.id] || 0) || a.name.localeCompare(b.name, 'ko'));
    const active = prz.ranks[prz.active];
    $('przPick').innerHTML = list.map((m) => {
      const inRank = where[m.id];
      return `<button class="chip ${inRank === (active && active.rank) ? 'on' : ''}" data-ppick="${esc(m.id)}">${esc(m.name)}
        ${cnt[m.id] ? `<small>출석 ${cnt[m.id]}</small>` : ''}${inRank && inRank !== (active && active.rank) ? `<small>${inRank}등</small>` : ''}</button>`;
    }).join('') || '<div class="muted">맞는 이름이 없습니다.</div>';
  }

  async function savePrizes() {
    if (!prz) return;
    prz.month = $('przMonth').value;
    prz.note = $('przNote').value.trim();
    if (!/^\d{4}-\d{2}$/.test(prz.month)) return toast('월을 선택해 주세요');
    const ranks = prz.ranks.map((r) => ({ rank: r.rank, prize: r.prize.trim(), winners: r.winners }));
    const empty = ranks.find((r) => !r.winners.length);
    if (empty) return toast(`${empty.rank}등 수상자를 골라 주세요`);
    const other = prizeMonths().find((m) => m.month === prz.month);
    if (other && !prz.exists && !confirm(`${monthLabel(prz.month)} 기록이 이미 있습니다. 덮어쓸까요?`)) return;
    if (!admPin) admPin = prompt('관리자 비밀번호를 입력해 주세요') || '';
    if (!admPin) return;
    try {
      await post({ action: 'savePrizes', pin: admPin, month: prz.month, ranks, note: prz.note });
      toast(`${monthLabel(prz.month)} 추첨 결과를 저장했습니다`);
      closeSheet();
      await refresh();
    } catch (e) {
      if (/비밀번호/.test(e.message)) admPin = '';
      toast(e.message);
    }
  }

  async function deletePrizes() {
    if (!prz || !confirm(`${monthLabel(prz.month)} 추첨 기록을 삭제할까요?`)) return;
    if (!admPin) admPin = prompt('관리자 비밀번호를 입력해 주세요') || '';
    if (!admPin) return;
    try {
      await post({ action: 'deletePrizes', pin: admPin, month: prz.month });
      toast('삭제했습니다');
      closeSheet();
      await refresh();
    } catch (e) {
      if (/비밀번호/.test(e.message)) admPin = '';
      toast(e.message);
    }
  }

  function bindPrizes() {
    $('prizeAdd').addEventListener('click', () => openPrizes(''));
    $('prizeList').addEventListener('click', (e) => {
      const ed = e.target.closest('[data-pedit]');
      if (ed) openPrizes(ed.dataset.pedit);
    });
    $('sheet').addEventListener('click', (e) => {
      if (!prz) return;
      const pick = e.target.closest('[data-ppick]');
      if (pick) {
        const id = pick.dataset.ppick;
        const r = prz.ranks[prz.active];
        const had = r.winners.includes(id);
        prz.ranks.forEach((x) => { x.winners = x.winners.filter((w) => w !== id); });
        if (!had) r.winners.push(id);
        renderPrizeRanks(); renderPrizePick();
        return;
      }
      const un = e.target.closest('[data-punpick]');
      if (un) {
        const [i, id] = un.dataset.punpick.split(',');
        prz.ranks[Number(i)].winners = prz.ranks[Number(i)].winners.filter((w) => w !== id);
        renderPrizeRanks(); renderPrizePick();
        return;
      }
      const rm = e.target.closest('[data-prm]');
      if (rm) {
        prz.ranks.splice(Number(rm.dataset.prm), 1);
        prz.ranks.forEach((r, k) => { r.rank = k + 1; });
        prz.active = Math.min(prz.active, prz.ranks.length - 1);
        renderPrizeRanks(); renderPrizePick();
        return;
      }
      if (e.target.closest('[data-padd]')) {
        prz.ranks.push({ rank: prz.ranks.length + 1, prize: '', winners: [] });
        prz.active = prz.ranks.length - 1;
        renderPrizeRanks(); renderPrizePick();
        return;
      }
      const rk = e.target.closest('[data-prank]');
      if (rk && !e.target.closest('input')) {
        prz.active = Number(rk.dataset.prank);
        renderPrizeRanks(); renderPrizePick();
        return;
      }
      if (e.target.closest('#przSave')) return savePrizes();
      if (e.target.closest('#przDel')) return deletePrizes();
    });
    $('sheet').addEventListener('input', (e) => {
      if (!prz) return;
      if (e.target.dataset.pprize !== undefined) prz.ranks[Number(e.target.dataset.pprize)].prize = e.target.value;
      if (e.target.id === 'przQ') { prz.q = e.target.value; renderPrizePick(); }
      if (e.target.id === 'przMonth') { prz.month = e.target.value; renderPrizePick(); }
    });
    $('sheet').addEventListener('focusin', (e) => {
      const inp = e.target.closest('[data-pprize]');
      if (inp && prz && prz.active !== Number(inp.dataset.pprize)) {
        prz.active = Number(inp.dataset.pprize);
        $('przRanks').querySelectorAll('.prz-rank').forEach((el, k) => el.classList.toggle('on', k === prz.active));
        renderPrizePick();
      }
    });
  }

  // ---------------- 출석 ----------------

  const ME_KEY = 'squash3s_me_v1';
  let ciKindPick = {}; // 날짜별로 고른 모임 종류(운동/정모)

  function attendOn(date) {
    return data.attendance.filter((a) => a.date === date)
      .sort((a, b) => String(a.createdAt) < String(b.createdAt) ? -1 : 1);
  }

  // 그 날짜의 모임 종류: 직접 고른 값 → 이미 출석한 기록 → 요일 규칙
  function kindOf(date) {
    if (ciKindPick[date]) return ciKindPick[date];
    const first = attendOn(date)[0];
    return first ? first.kind : L.sessionInfo(date).kind;
  }

  function hhmm(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function nowMinutes() {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  }

  function checkinRule(date, kind) {
    return L.attendRule({
      date, kind, today: today(), minutes: nowMinutes(),
      meetExists: data.attendance.some((a) => a.date === date && a.kind === '정모'),
    });
  }

  function attendLine(id) {
    const mine = data.attendance.filter((a) => a.memberId === id);
    if (!mine.length) return '';
    const month = today().slice(0, 7);
    const m = mine.filter((a) => String(a.date).slice(0, 7) === month).length;
    const meet = mine.filter((a) => a.kind === '정모').length;
    return `<p class="muted">출석: 이번 달 ${m}회 · 누적 ${mine.length}회 (정모 ${meet}회)</p>`;
  }

  function renderCheckin() {
    const date = $('ciDate').value || today();
    const info = L.sessionInfo(date);
    const kind = kindOf(date);
    $('ciDeploy').classList.toggle('hidden', attendReady);
    $('ciHint').textContent = info.label;
    $('ciHint').classList.toggle('warn', !info.official);
    document.querySelectorAll('#ciKindSeg button').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind));

    const members = activeMembers().slice().sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const me = localStorage.getItem(ME_KEY) || '';
    $('ciMe').innerHTML = '<option value="">이름을 고르세요</option>' +
      members.map((m) => `<option value="${esc(m.id)}" ${m.id === me ? 'selected' : ''}>${esc(m.name)}</option>`).join('');

    const list = attendOn(date);
    const mine = list.find((a) => a.memberId === $('ciMe').value);
    const rule = checkinRule(date, kind);
    const btn = $('ciBtn');
    btn.classList.toggle('accent', !mine && rule.ok);
    btn.classList.toggle('ghost', !!mine || !rule.ok);
    if (mine) btn.textContent = `출석 완료 ${hhmm(mine.createdAt)} · 누르면 취소`;
    else if (rule.ok) btn.textContent = `${kind === '정모' ? '정모' : '운동'} 출석하기`;
    else btn.textContent = '관리자 비밀번호로 출석';
    $('ciRule').textContent = !mine && !rule.ok ? rule.reason : '';

    $('ciCount').textContent = `${list.length}명`;
    $('ciList').innerHTML = list.length
      ? list.map((a) => {
        const st = view.stats[a.memberId];
        return `<span class="chip">${esc(nameOf(a.memberId))} ${st ? lv(st.level) : ''}<small>${hhmm(a.createdAt)}</small></span>`;
      }).join('')
      : '<div class="muted">아직 출석한 사람이 없습니다.</div>';
    $('ciToDraw').disabled = list.length < 2;

    const month = date.slice(0, 7);
    const ms = L.monthAttendance(data.attendance, month);
    $('ciMonthTitle').textContent = `${Number(month.slice(5))}월 출석 현황`;
    $('ciMonthInfo').textContent = ms.sessions ? `모임 ${ms.sessions}회` : '';
    $('ciMonth').innerHTML = ms.list.length
      ? `<table><tbody>${ms.list.map((r, i) => {
        const st = view.stats[r.memberId];
        return `<tr><td class="rank">${i + 1}</td><td><span class="name">${esc(nameOf(r.memberId))}</span> ${st ? lv(st.level) : ''}</td>
          <td class="num">${r.n}회${r.meet ? ` <span class="muted">(정모 ${r.meet})</span>` : ''}</td></tr>`;
      }).join('')}</tbody></table>`
      : '<div class="empty">이 달의 출석 기록이 없습니다.</div>';
  }

  async function toggleCheckin() {
    const memberId = $('ciMe').value;
    const date = $('ciDate').value;
    if (!memberId) return toast('내 이름을 먼저 골라 주세요');
    if (!date) return toast('날짜를 선택해 주세요');
    const mine = attendOn(date).find((a) => a.memberId === memberId);
    if (mine && !confirm(`${nameOf(memberId)} 님의 ${date} 출석을 취소할까요?`)) return;
    let pin;
    const kind = kindOf(date);
    if (!mine && !checkinRule(date, kind).ok) {
      pin = prompt('관리자 비밀번호를 입력해 주세요');
      if (!pin) return;
    }
    const btn = $('ciBtn');
    btn.disabled = true;
    try {
      if (mine) {
        await post({ action: 'cancelCheckIn', date, memberId });
        toast('출석을 취소했습니다');
      } else {
        await post({ action: 'checkIn', date, memberId, kind, pin });
        toast(`${nameOf(memberId)} 님 출석 완료`);
      }
      await refresh();
    } catch (e) {
      toast(e.message);
    } finally {
      btn.disabled = false;
    }
  }

  function bindCheckin() {
    $('ciDate').value = today();
    $('ciDate').addEventListener('change', renderCheckin);
    $('ciMe').addEventListener('change', () => {
      try { localStorage.setItem(ME_KEY, $('ciMe').value); } catch (e) { /* ignore */ }
      renderCheckin();
    });
    $('ciKindSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-kind]');
      if (!b) return;
      ciKindPick[$('ciDate').value] = b.dataset.kind;
      renderCheckin();
    });
    $('ciBtn').addEventListener('click', toggleCheckin);
    // 17시·22시가 지나면 버튼 상태가 바뀌도록 1분마다 다시 그린다.
    setInterval(() => { if (currentTab === 'attend') renderCheckin(); }, 60000);
    $('ciToDraw').addEventListener('click', () => {
      today_.ids = attendOn($('ciDate').value).map((a) => a.memberId).filter((id) => view.stats[id]);
      saveToday();
      renderAttendance();
      $('drawResult').innerHTML = '';
      showTab('today');
    });
    $('ciLink').addEventListener('click', async () => {
      const url = location.origin + location.pathname + '#' + encodeURIComponent('출석');
      try {
        await navigator.clipboard.writeText(url);
        toast('출석 링크를 복사했습니다');
      } catch (e) {
        prompt('아래 링크를 복사해 밴드에 올려 주세요', url);
      }
    });
  }

  // ---------------- 오늘 편성 ----------------

  const TODAY_KEY = 'squash3s_today_v1';
  let today_ = loadToday();

  function loadToday() {
    try {
      const t = JSON.parse(localStorage.getItem(TODAY_KEY) || '{}');
      if (t.date === today()) return t;
    } catch (e) { /* ignore */ }
    return { date: today(), ids: [], mode: 'team', teams: 4, grade: true };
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
    $('gradeOpt').checked = today_.grade !== false;
  }

  function attendees() {
    return today_.ids.map((id) => view.stats[id]).filter(Boolean)
      .map((s) => ({ id: s.id, name: s.name, rating: s.rating, level: s.level }));
  }

  function pairHtml(a, b, h, extra) {
    return `<div class="pair">
      <span class="who"><b>${esc(a.name)}</b> ${lv(a.level)} vs <b>${esc(b.name)}</b> ${lv(b.level)}${extra || ''}</span>
      <span class="hc ${h ? '' : 'none'}">${h ? `핸디캡(${h.diff}등급 차이) · ${hcText(h)}` : '같은 등급 · 핸디캡 없음'}</span></div>`;
  }

  let lastFixtures = [];
  let lastDraw = null; // { teams, spread, byGrade }

  // 선수별 경기 수 요약 (예: 3경기 16명 · 4경기 2명 · 상대를 고를 추가 경기 4개)
  function playCount(fixtures) {
    const n = {};
    let open = 0;
    fixtures.forEach((f) => f.games.forEach((g) => {
      [g.a, g.b].forEach((p) => { if (p) n[p.id] = (n[p.id] || 0) + 1; });
      if (!g.a || !g.b) open += 1;
    }));
    const by = {};
    Object.values(n).forEach((c) => { by[c] = (by[c] || 0) + 1; });
    return '선수별 경기 수: ' + Object.keys(by).sort((a, b) => a - b).map((c) => `${c}경기 ${by[c]}명`).join(' · ') +
      (open ? ` · 상대를 고를 추가 경기 ${open}개` : '');
  }

  // ---- 대진 공유 (시트의 draws 탭에 날짜별로 저장해 모든 회원이 같은 대진을 본다) ----
  // rev: 시트에 저장된 수정 번호. 다른 사람이 먼저 고쳤으면 저장하지 않고 최신 대진을 불러온다.
  const DRAW_KEY = 'squash3s_draw_v1'; // 시트 저장이 안 될 때(예전 Apps Script)만 쓰는 이 기기 저장

  function serializeDraw() {
    const id = (p) => (p ? p.id : null);
    return {
      byGrade: lastDraw.byGrade, spread: lastDraw.spread,
      teams: lastDraw.teams.map((t) => t.map(id)),
      fixtures: lastFixtures.map((f) => ({ i: f.i, j: f.j, edited: !!f.edited, games: f.games.map((g) => ({
        a: id(g.a), b: id(g.b), extra: !!g.extra, pick: g.pick, pickTeam: g.pickTeam,
        h: g.handicap ? { diff: g.handicap.diff, bans: g.handicap.bans, strong: g.handicap.strong.id } : null,
      })) })),
    };
  }

  function applyDraw(ser, meta) {
    const P = (pid) => {
      const st = pid && view.stats[pid];
      return st ? { id: st.id, name: st.name, rating: st.rating, level: st.level } : null;
    };
    const editing = new Set(lastFixtures.filter((f) => f.edit).map((f) => `${f.i}-${f.j}`));
    lastDraw = { teams: ser.teams.map((t) => t.map(P).filter(Boolean)), spread: ser.spread, byGrade: ser.byGrade,
      date: meta.date, rev: meta.rev || 0, updatedAt: meta.updatedAt || '', local: !!meta.local };
    lastFixtures = ser.fixtures.map((f) => ({ i: f.i, j: f.j, edited: f.edited, edit: editing.has(`${f.i}-${f.j}`),
      games: f.games.map((g) => {
        const a = P(g.a);
        const b = P(g.b);
        let handicap = null;
        if (a && b && g.h) {
          const strong = g.h.strong === a.id ? a : b;
          handicap = { diff: g.h.diff, bans: g.h.bans, strong, weak: strong === a ? b : a };
        }
        return { a, b, extra: g.extra, pick: g.pick, pickTeam: g.pickTeam, handicap };
      }) }));
    if (today_.mode === 'team') renderTeamDraw();
  }

  function applyRow(row) {
    if (!row) return false;
    try {
      applyDraw(JSON.parse(row.data), { date: row.date, rev: Number(row.rev) || 0, updatedAt: row.updatedAt });
      return true;
    } catch (e) {
      return false;
    }
  }

  const editingAny = () => lastFixtures.some((f) => f.edit);
  let drawSaving = Promise.resolve();
  let drawStatus = '';

  // 바꿀 때마다 시트에 저장한다. 저장은 차례대로 하고, 보낼 때의 최신 상태와 rev 를 쓴다.
  function saveDraw(force) {
    if (!lastDraw) return;
    if (!drawsReady && !DEMO) {
      try { localStorage.setItem(DRAW_KEY, JSON.stringify({ date: lastDraw.date, ser: serializeDraw() })); } catch (e) { /* ignore */ }
      return;
    }
    drawStatus = '저장 중…';
    renderDrawStatus();
    drawSaving = drawSaving.then(async () => {
      if (!lastDraw) return;
      try {
        const r = await post({ action: 'saveDraw', date: lastDraw.date, data: serializeDraw(), baseRev: lastDraw.rev || 0, force: !!force });
        force = false;
        if (r.conflict) {
          lastFixtures.forEach((f) => { f.edit = false; });
          applyRow(r.draw);
          toast('다른 사람이 먼저 대진을 바꿨습니다. 최신 대진을 불러왔습니다.');
        } else {
          lastDraw.rev = r.rev;
          lastDraw.updatedAt = r.updatedAt;
        }
        drawStatus = '';
      } catch (e) {
        drawStatus = '저장 실패: ' + e.message;
      }
      renderDrawStatus();
    });
  }

  function drawStatusText() {
    if (!lastDraw) return '';
    if (drawStatus) return drawStatus;
    if (!drawsReady && !DEMO) return '이 기기에만 저장됨 (모두 같이 보려면 Apps Script 를 새 버전으로 배포해야 합니다)';
    const t = lastDraw.updatedAt ? ` · 마지막 저장 ${hhmm(lastDraw.updatedAt)}` : '';
    return `모든 회원이 같은 대진을 봅니다${t}`;
  }

  function renderDrawStatus() {
    const el = $('drawStatus');
    if (el) el.textContent = drawStatusText();
  }

  // 시트의 오늘 대진을 화면에 맞춘다 (수정 중일 때는 기다린다).
  function syncDraw() {
    if (!drawsReady && !DEMO) {
      if (lastDraw) return;
      try {
        const loc = JSON.parse(localStorage.getItem(DRAW_KEY) || 'null');
        if (loc && loc.date === today()) applyDraw(loc.ser, { date: loc.date, local: true });
      } catch (e) { /* ignore */ }
      return;
    }
    const row = (data.draws || []).filter((d) => d.date === today()).pop();
    if (!row) return;
    if (!lastDraw || lastDraw.date !== row.date || ((Number(row.rev) || 0) > (lastDraw.rev || 0) && !editingAny())) applyRow(row);
  }

  async function pollDraw() {
    if (DEMO || !drawsReady || currentTab !== 'today' || editingAny() || document.hidden) return;
    try {
      const r = await apiGet({ action: 'draw', date: today() });
      if (r.draw && (!lastDraw || (Number(r.draw.rev) || 0) > (lastDraw.rev || 0)) && !editingAny()) {
        const first = !lastDraw;
        applyRow(r.draw);
        if (!first) toast('대진이 업데이트되었습니다');
      }
    } catch (e) { /* 다음에 다시 */ }
  }

  function playerSelect(team, chosen, fk, gk, side) {
    return `<select class="xpick" data-e="${fk},${gk},${side}" aria-label="${side === 'a' ? '왼쪽' : '오른쪽'} 선수">
      <option value="">선택</option>
      ${team.map((p) => `<option value="${esc(p.id)}" ${chosen && chosen.id === p.id ? 'selected' : ''}>${esc(p.name)} ${p.level || ''}</option>`).join('')}
    </select>`;
  }

  function hcLine(g) {
    const h = g.handicap;
    if (!g.a || !g.b) return '<span class="hc none">선수를 골라 주세요</span>';
    return `<span class="hc ${h ? '' : 'none'}">${h ? `핸디캡(${h.diff}등급 차이) · ${hcText(h)}` : '같은 등급 · 핸디캡 없음'}</span>`;
  }

  function gameHtml(f, fk, g, gk) {
    const tag = g.extra ? '<span class="tag new">추가 경기</span>' : '';
    if (f.edit) {
      return `<div class="pair edit">
        <span class="who">${playerSelect(lastDraw.teams[f.i], g.a, fk, gk, 'a')} vs ${playerSelect(lastDraw.teams[f.j], g.b, fk, gk, 'b')}${tag}
          <button class="mini" data-erm="${fk},${gk}" aria-label="이 경기 빼기">빼기</button></span>
        ${hcLine(g)}</div>`;
    }
    const side = (p) => (p ? `<b>${esc(p.name)}</b> ${lv(p.level)}` : '<span class="muted">(선택 필요)</span>');
    return `<div class="pair ${g.extra ? 'extra' : ''}">
      <span class="who">${side(g.a)} vs ${side(g.b)}${tag}</span>
      ${hcLine(g)}</div>`;
  }

  function renderTeamDraw() {
    if (!lastDraw) return;
    const { teams, spread, byGrade } = lastDraw;
    const fixtures = lastFixtures;
    const totalGames = fixtures.reduce((s, f) => s + f.games.length, 0);
    const minutes = Math.ceil(totalGames / 2) * 12;
    $('drawResult').innerHTML = `<div class="card">
        <h2>조 편성 <small>${byGrade ? '등급 맞추기 · ' : '레이팅 기준 무작위 · '}조 평균 레이팅 차이 ${spread}</small></h2>
        <div class="teams">${teams.map((t, i) => `<div class="team">
          <h3>${i + 1}조 <span>A ${t.filter((p) => p.level === 'A').length} · B ${t.filter((p) => p.level === 'B').length}${t.some((p) => p.level !== 'A' && p.level !== 'B') ? ` · 없음 ${t.filter((p) => p.level !== 'A' && p.level !== 'B').length}` : ''} · 평균 ${Math.round(L.avg(t))}</span></h3>
          <ol>${t.map((p) => `<li>${esc(p.name)} ${lv(p.level)}</li>`).join('')}</ol></div>`).join('')}</div>
        <p class="muted" id="drawStatus" style="margin:10px 0 0">${esc(drawStatusText())}</p>
        <button class="btn block ghost" data-redraw>다시 뽑기</button>
      </div>
      <div class="card">
        <h2>조별 대진 <small>${totalGames}경기 · 코트 2면 기준 약 ${minutes}분</small></h2>
        <p class="muted" style="margin:0">조 안에서 같은 순번끼리 붙습니다. 인원이 많은 조의 남는 선수는 인원이 적은 조의 1번 선수와 추가 경기를 합니다.
          등급이 다르면 등급이 높은 선수가 드롭과 기술 1개(2등급 차이면 2개)를 금지합니다. 조에서 바꾸려면 '대진 수정'을 누르세요.</p>
        <p class="muted" style="margin:6px 0 0">${esc(playCount(fixtures))}</p>
        ${fixtures.map((f, k) => `<div class="fx"><h4>${f.i + 1}조 vs ${f.j + 1}조${f.edited ? ' <span class="tag hc">수정됨</span>' : ''}
            <span class="fx-btns"><button class="mini ${f.edit ? 'on' : ''}" data-fedit="${k}">${f.edit ? '수정 완료' : '대진 수정'}</button>
            <button class="mini" data-fx="${k}">결과 입력</button></span></h4>
          ${f.games.map((g, gk) => gameHtml(f, k, g, gk)).join('')}
          ${f.edit ? `<div class="row" style="margin-top:8px"><button class="mini" data-eadd="${k}">+ 경기 추가</button>
            <button class="mini" data-ereset="${k}">기본 대진으로 되돌리기</button></div>` : ''}</div>`).join('')}
      </div>`;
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
        out.innerHTML = `<div class="card empty">${today_.teams}개 조를 만들려면 최소 ${today_.teams * 2}명이 필요합니다.</div>`;
        return;
      }
      if (lastDraw && lastDraw.date === today() && (lastDraw.rev || lastDraw.local)
        && !confirm('오늘 대진이 이미 있습니다. 새로 뽑으면 모든 회원 화면의 대진이 바뀝니다. 새로 뽑을까요?')) return;
      const byGrade = today_.grade !== false;
      const { teams, spread } = byGrade ? L.drawTeamsByGrade(players, n) : L.drawTeams(players, n);
      lastDraw = { teams, spread, byGrade, date: today(), rev: lastDraw && lastDraw.date === today() ? lastDraw.rev : 0 };
      lastFixtures = L.teamFixtures(teams);
      renderTeamDraw();
      saveDraw(true);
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

  // ---------------- 접속 확인 퀴즈 ----------------
  // 처음 접속한 기기는 퀴즈 1문제를 맞혀야 들어온다. 결과는 쿠키(와 localStorage)에 남는다.
  // 정답 확인과 차단 목록은 Apps Script 가 가지고 있다.

  const GATE_OK = '3s_ok';
  const GATE_BLOCK = '3s_blocked';
  const DEV_KEY = '3s_dev';
  const CONTACT = CFG.CONTACT || '회장';

  function getCookie(k) {
    const m = document.cookie.split('; ').find((c) => c.startsWith(k + '='));
    return m ? decodeURIComponent(m.slice(k.length + 1)) : '';
  }

  function remember(k, v) {
    const age = v ? 60 * 60 * 24 * 400 : 0;
    document.cookie = `${k}=${encodeURIComponent(v)}; max-age=${age}; path=/; SameSite=Lax`;
    try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch (e) { /* ignore */ }
  }

  function recall(k) {
    let v = getCookie(k);
    try { v = v || localStorage.getItem(k) || ''; } catch (e) { /* ignore */ }
    return v;
  }

  function deviceId() {
    let id = recall(DEV_KEY);
    if (!/^[A-Z0-9]{6}$/.test(id)) {
      const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      const r = new Uint8Array(6);
      crypto.getRandomValues(r);
      id = Array.from(r, (x) => abc[x % abc.length]).join('');
    }
    remember(DEV_KEY, id); // 쿠키와 localStorage 양쪽에 다시 남긴다
    return id;
  }

  async function apiGet(params) {
    const q = Object.keys(params).map((k) => `${k}=${encodeURIComponent(params[k])}`).join('&');
    const res = await fetch(`${API}?${q}`, { cache: 'no-store' });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || '요청 실패');
    return json;
  }

  let gateDone = null;

  function gate() {
    return new Promise((resolve) => {
      gateDone = () => {
        remember(GATE_OK, '1');
        remember(GATE_BLOCK, '');
        $('gate').classList.add('hidden');
        resolve();
      };
      if (DEMO || recall(GATE_OK) === '1') return gateDone();
      $('gate').classList.remove('hidden');
      if (recall(GATE_BLOCK) === '1') checkBlocked(); else showQuiz();
    });
  }

  function gateHead(sub) {
    return `<div class="gate-logo">${esc(CFG.CLUB_NAME || '3S 스쿼시')} <span>기록실</span></div>
      <p class="gate-sub">${sub}</p>`;
  }

  function gateMsg(text, retry) {
    $('gateBox').innerHTML = gateHead('') + `<p class="gate-q" style="font-size:16px">${esc(text)}</p>
      ${retry ? `<button class="btn block" data-gate="${retry}">다시 시도</button>` : ''}`;
  }

  async function showQuiz() {
    gateMsg('문제를 불러오는 중…');
    let q;
    try {
      q = await apiGet({ action: 'quiz' });
    } catch (e) {
      return gateMsg('문제를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', 'quiz');
    }
    $('gateBox').innerHTML = gateHead('회원 확인 퀴즈 · 처음 한 번만 풀면 됩니다') + `
      <p class="gate-q">${esc(q.question)}</p>
      <div class="gate-choices">${q.choices.map((c) => `<button class="gate-choice" data-qid="${esc(q.qid)}" data-choice="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      <p class="gate-warn">틀리면 이 기기에서는 접속할 수 없고, ${esc(CONTACT)}에게 연락해야 풀 수 있어요.</p>`;
  }

  async function answer(qid, choice) {
    document.querySelectorAll('.gate-choice').forEach((b) => { b.disabled = true; });
    try {
      const r = await post({ action: 'answerQuiz', deviceId: deviceId(), qid, choice, userAgent: navigator.userAgent });
      if (r.status === 'allowed') return gateDone();
      remember(GATE_BLOCK, '1');
      showBlocked();
    } catch (e) {
      gateMsg('확인하지 못했습니다: ' + e.message, 'quiz');
    }
  }

  function showBlocked() {
    $('gateBox').innerHTML = gateHead('') + `
      <svg class="gate-lock" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>
      <p class="gate-q">접속이 제한되었습니다</p>
      <p class="gate-text">퀴즈 답이 맞지 않아 이 기기에서는 들어올 수 없습니다.<br><b>${esc(CONTACT)}</b>에게 연락해 주세요.</p>
      <div class="gate-code"><span>기기 번호</span><b>${esc(deviceId())}</b></div>
      <p class="gate-text muted">연락할 때 위 기기 번호를 알려 주시면 풀어 드립니다.</p>
      <button class="btn block" data-gate="check">풀렸는지 다시 확인</button>
      <button class="btn block ghost" data-gate="pin">관리자 비밀번호로 풀기</button>`;
  }

  async function checkBlocked() {
    gateMsg('확인 중…');
    try {
      const r = await apiGet({ action: 'device', id: deviceId() });
      if (r.status === 'allowed') return gateDone();
      if (r.status === 'none') { remember(GATE_BLOCK, ''); return showQuiz(); }
      showBlocked();
    } catch (e) {
      gateMsg('확인하지 못했습니다. 잠시 후 다시 시도해 주세요.', 'check');
    }
  }

  async function unblockHere() {
    const pin = prompt('관리자 비밀번호를 입력해 주세요');
    if (!pin) return;
    try {
      await post({ action: 'unblockDevice', deviceId: deviceId(), pin });
      gateDone();
    } catch (e) {
      toast(e.message);
    }
  }

  function bindGate() {
    $('gate').addEventListener('click', (e) => {
      const c = e.target.closest('[data-choice]');
      if (c) return answer(c.dataset.qid, c.dataset.choice);
      const g = e.target.closest('[data-gate]');
      if (!g) return;
      if (g.dataset.gate === 'quiz') return showQuiz();
      if (g.dataset.gate === 'check') return checkBlocked();
      if (g.dataset.gate === 'pin') return unblockHere();
    });
  }

  // 관리자: 차단된 기기 풀기 (랭킹 탭 아래)
  let admPin = '';

  async function loadDevices() {
    if (DEMO) return toast('데모 모드에서는 쓰지 않습니다');
    if (!admPin) admPin = prompt('관리자 비밀번호를 입력해 주세요') || '';
    if (!admPin) return;
    try {
      const r = await post({ action: 'listDevices', pin: admPin });
      renderDevices(r.devices || []);
    } catch (e) {
      admPin = '';
      toast(e.message);
    }
  }

  function renderDevices(list) {
    const blocked = list.filter((d) => d.status === 'blocked');
    const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${hhmm(iso)}`; };
    const ua = (u) => (/iPhone|iPad/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac/.test(u) ? 'Mac' : '기타');
    $('admList').innerHTML = `<p class="muted" style="margin:10px 0 4px">차단 ${blocked.length}대 · 최근 확인 기기 ${list.length}대</p>` +
      (blocked.length ? blocked.map((d) => `<div class="dev">
          <div><b class="mono">${esc(d.id)}</b> <span class="muted">${esc(ua(d.userAgent))} · ${esc(when(d.updatedAt))}</span>
            <div class="muted">${esc(d.question)} → '${esc(d.choice)}'</div></div>
          <button class="mini" data-unblock="${esc(d.id)}">풀기</button></div>`).join('')
        : '<div class="empty" style="padding:12px 0">차단된 기기가 없습니다.</div>');
  }

  async function unblock(id) {
    id = String(id || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(id)) return toast('기기 번호 6자리를 확인해 주세요');
    if (!admPin) admPin = prompt('관리자 비밀번호를 입력해 주세요') || '';
    if (!admPin) return;
    try {
      await post({ action: 'unblockDevice', deviceId: id, pin: admPin });
      toast(`기기 ${id} 차단을 풀었습니다`);
      $('admCode').value = '';
      await loadDevices();
    } catch (e) {
      admPin = '';
      toast(e.message);
    }
  }

  function bindAdmin() {
    $('admBtn').addEventListener('click', loadDevices);
    $('admUnblock').addEventListener('click', () => unblock($('admCode').value));
    $('admList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-unblock]');
      if (b) unblock(b.dataset.unblock);
    });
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
    $('seedBtn').addEventListener('click', importSeed);
    bindTeamForm();
    bindCheckin();
    bindPhotos();
    bindPrizes();
    window.addEventListener('hashchange', () => showTab(tabFromHash()));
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
      const up = e.target.closest('[data-upload]');
      if (up && !e.target.closest('#sheet')) return openUpload(up.dataset.upload);
      const vw = e.target.closest('[data-view]');
      if (vw && !e.target.closest('#viewer')) return openViewer(vw.dataset.view, vw.dataset.idx);
      const fx = e.target.closest('[data-fx]');
      if (fx) return prefillFixture(Number(fx.dataset.fx));
      const gr = e.target.closest('[data-grade]');
      if (gr) return setGrade(gr.dataset.gid, gr.dataset.grade);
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
      if (today_.mode === 'team' && lastDraw) renderTeamDraw();
    });
    $('teamSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-n]');
      if (!b) return;
      today_.teams = Number(b.dataset.n); saveToday(); renderAttendance();
    });
    $('drawBtn').addEventListener('click', draw);
    // 다른 회원이 바꾼 대진을 30초마다 확인한다(오늘 편성 탭을 보고 있을 때만).
    setInterval(pollDraw, 30000);
    // 대진 수정
    const afterEdit = (f) => { f.edited = true; renderTeamDraw(); saveDraw(); };
    $('drawResult').addEventListener('change', (e) => {
      const sel = e.target.closest('[data-e]');
      if (!sel || !lastDraw) return;
      const [fk, gk, side] = sel.dataset.e.split(',');
      const f = lastFixtures[Number(fk)];
      const team = lastDraw.teams[side === 'a' ? f.i : f.j];
      L.setPlayer(f.games[Number(gk)], side, team.find((x) => x.id === sel.value) || null);
      afterEdit(f);
    });
    $('drawResult').addEventListener('click', (e) => {
      if (!lastDraw) return;
      const ed = e.target.closest('[data-fedit]');
      if (ed) { const f = lastFixtures[Number(ed.dataset.fedit)]; f.edit = !f.edit; renderTeamDraw(); return; }
      const rm = e.target.closest('[data-erm]');
      if (rm) { const [fk, gk] = rm.dataset.erm.split(',').map(Number); lastFixtures[fk].games.splice(gk, 1); return afterEdit(lastFixtures[fk]); }
      const add = e.target.closest('[data-eadd]');
      if (add) { const f = lastFixtures[Number(add.dataset.eadd)]; f.games.push({ a: null, b: null, extra: false, handicap: null }); return afterEdit(f); }
      const rs = e.target.closest('[data-ereset]');
      if (rs) {
        const k = Number(rs.dataset.ereset);
        const f = lastFixtures[k];
        const fresh = L.teamFixtures([lastDraw.teams[f.i], lastDraw.teams[f.j]])[0];
        fresh.games.forEach((g) => { if (g.extra) g.pickTeam = g.pickTeam === 0 ? f.i : f.j; });
        lastFixtures[k] = { i: f.i, j: f.j, edit: true, edited: false, games: fresh.games };
        renderTeamDraw(); saveDraw();
      }
    });
    $('gradeOpt').addEventListener('change', () => {
      today_.grade = $('gradeOpt').checked; saveToday();
    });
  }

  bind();
  bindGate();
  bindAdmin();
  showTab(tabFromHash());
  gate().then(() => refresh());
})();
