// 순수 계산 로직: 레이팅, 전적, 팀 편성, 대진 추천, 핸디캡
(function (root) {
  'use strict';

  // 등급은 동호회에서 정한 A·B 두 가지. 등급이 없으면 B와 같은 점수에서 시작한다.
  const BASE_RATING = { A: 1600, B: 1400 };
  const DEFAULT_RATING = 1400;

  function gradeOf(level) {
    const g = String(level || '').trim().toUpperCase();
    return g === 'A' || g === 'B' ? g : '';
  }

  function sortMatches(matches) {
    return matches.slice().sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return String(a.createdAt) < String(b.createdAt) ? -1 : 1;
    });
  }

  // 핸디캡 경기는 실력 차이가 상당 부분 상쇄됐다고 보고, 기대 승률을 50% 쪽으로 당긴다.
  const HANDICAP_DAMPING = 0.3;

  function kFactor(games) {
    return games < 10 ? 40 : 24;
  }

  function computeStats(members, matches) {
    const stats = {};
    members.forEach((m) => {
      const level = gradeOf(m.level);
      const r = BASE_RATING[level] || DEFAULT_RATING;
      stats[m.id] = {
        id: m.id, name: m.name, level,
        rating: r, games: 0, w: 0, l: 0, streak: 0, bestStreak: 0,
        upsets: 0, h2h: {}, history: [{ date: null, rating: r }],
      };
    });

    const annotated = [];
    for (const m of sortMatches(matches)) {
      const a = stats[m.p1];
      const b = stats[m.p2];
      const s1 = Number(m.s1);
      const s2 = Number(m.s2);
      if (!a || !b || a === b || s1 === s2 || isNaN(s1) || isNaN(s2)) continue;

      const handicap = m.handicap === true || m.handicap === 'TRUE' || m.handicap === 'true';
      let ea = 1 / (1 + Math.pow(10, (b.rating - a.rating) / 400));
      if (handicap) ea = 0.5 + (ea - 0.5) * HANDICAP_DAMPING;
      const sa = s1 > s2 ? 1 : 0;
      const d1 = Math.round(kFactor(a.games) * (sa - ea));
      const d2 = Math.round(kFactor(b.games) * ((1 - sa) - (1 - ea)));

      const winner = sa ? a : b;
      const loser = sa ? b : a;
      const upset = !handicap && loser.rating - winner.rating >= 100;

      annotated.push(Object.assign({}, m, {
        handicap, r1: a.rating, r2: b.rating, d1, d2, upset,
        winnerId: winner.id,
      }));

      a.rating += d1;
      b.rating += d2;
      [a, b].forEach((p) => { p.games += 1; });
      winner.w += 1;
      loser.l += 1;
      winner.streak = winner.streak > 0 ? winner.streak + 1 : 1;
      loser.streak = loser.streak < 0 ? loser.streak - 1 : -1;
      winner.bestStreak = Math.max(winner.bestStreak, winner.streak);
      if (upset) winner.upsets += 1;

      const hw = (winner.h2h[loser.id] = winner.h2h[loser.id] || { w: 0, l: 0 });
      const hl = (loser.h2h[winner.id] = loser.h2h[winner.id] || { w: 0, l: 0 });
      hw.w += 1;
      hl.l += 1;

      a.history.push({ date: m.date, rating: a.rating });
      b.history.push({ date: m.date, rating: b.rating });
    }

    return { stats, matches: annotated.reverse() };
  }

  function ranking(stats) {
    return Object.values(stats).sort((x, y) => {
      if ((x.games > 0) !== (y.games > 0)) return x.games > 0 ? -1 : 1;
      return y.rating - x.rating;
    });
  }

  // 실력 차이에 따른 목표 점수 추천 (강자 점수 / 약자 점수를 먼저 내면 승리)
  function handicapFor(ra, rb) {
    const d = Math.abs(ra - rb);
    if (d < 100) return null;
    if (d < 200) return { strong: 11, weak: 9 };
    if (d < 300) return { strong: 13, weak: 9 };
    return { strong: 15, weak: 7 };
  }

  function mulberry32(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(arr, rand) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  const sum = (team) => team.reduce((s, p) => s + p.rating, 0);
  const avg = (team) => (team.length ? sum(team) / team.length : 0);

  // 레벨별 팀 뽑기를 레이팅으로: 레이팅 순으로 팀 수만큼 묶어(밴드) 한 명씩 무작위로 나눈다.
  // 여러 번 뽑아 팀 평균 레이팅 차이가 가장 작은 상위 5개 중 하나를 고른다.
  function drawTeams(players, teamCount, rand) {
    rand = rand || Math.random;
    const T = Math.max(2, Math.min(teamCount, players.length));
    const sorted = players.slice().sort((x, y) => y.rating - x.rating);
    const draws = [];
    for (let t = 0; t < 400; t++) {
      const teams = Array.from({ length: T }, () => []);
      for (let i = 0; i < sorted.length; i += T) {
        const band = sorted.slice(i, i + T);
        let order = shuffle([...Array(T).keys()], rand);
        if (band.length < T) {
          order = order.sort((p, q) => teams[p].length - teams[q].length || sum(teams[p]) - sum(teams[q]));
        }
        band.forEach((p, k) => teams[order[k]].push(p));
      }
      const avgs = teams.map(avg);
      const spread = Math.max(...avgs) - Math.min(...avgs);
      draws.push({ teams, spread });
    }
    draws.sort((x, y) => x.spread - y.spread);
    const pick = draws[Math.floor(rand() * Math.min(5, draws.length))];
    return { teams: pick.teams, spread: Math.round(pick.spread) };
  }

  // 팀 대결: 팀 안에서 같은 순번(비슷한 레이팅)끼리 붙인다.
  function teamFixtures(teams) {
    const fixtures = [];
    for (let i = 0; i < teams.length; i++) {
      for (let j = i + 1; j < teams.length; j++) {
        const games = [];
        const n = Math.max(teams[i].length, teams[j].length);
        for (let k = 0; k < n; k++) {
          const a = teams[i][k];
          const b = teams[j][k];
          if (a && b) games.push({ a, b, handicap: handicapFor(a.rating, b.rating) });
        }
        fixtures.push({ i, j, games });
      }
    }
    return fixtures;
  }

  // 자유 경기 추천: 레이팅이 가깝고, 서로 덜 붙어본 상대를 우선한다.
  function suggestPairs(players, stats) {
    const pool = players.slice().sort((x, y) => y.rating - x.rating);
    const pairs = [];
    while (pool.length >= 2) {
      const p = pool.shift();
      let bestIdx = 0;
      let bestScore = Infinity;
      for (let k = 0; k < Math.min(4, pool.length); k++) {
        const q = pool[k];
        const h = (stats[p.id] && stats[p.id].h2h[q.id]) || { w: 0, l: 0 };
        const score = Math.abs(p.rating - q.rating) / 100 + (h.w + h.l) * 0.4;
        if (score < bestScore) { bestScore = score; bestIdx = k; }
      }
      const q = pool.splice(bestIdx, 1)[0];
      const h = (stats[p.id] && stats[p.id].h2h[q.id]) || { w: 0, l: 0 };
      pairs.push({ a: p, b: q, met: h.w + h.l, record: h, handicap: handicapFor(p.rating, q.rating) });
    }
    return { pairs, rest: pool };
  }

  // 이름 찾기: 전체 이름, 또는 겹치지 않으면 성을 뺀 이름(예: '호섭')으로도 찾는다.
  function resolveName(text, members) {
    const q = String(text || '').replace(/\s+/g, '');
    if (!q) return { empty: true };
    const exact = members.filter((m) => m.name === q);
    if (exact.length === 1) return { member: exact[0] };
    const part = members.filter((m) => m.name.endsWith(q) || m.name.startsWith(q));
    if (part.length === 1) return { member: part[0] };
    if (part.length > 1) {
      const names = part.slice(0, 4).map((m) => m.name).join(', ');
      return { error: '이름이 겹칩니다: ' + names + (part.length > 4 ? ' 등' : '') };
    }
    return { error: '명단에 없는 이름' };
  }

  // 조별 대항전 합계: 승수와 총점
  function teamTotals(rows) {
    const t = { w1: 0, w2: 0, p1: 0, p2: 0 };
    rows.forEach((r) => {
      const a = Number(r.s1), b = Number(r.s2);
      if (isNaN(a) || isNaN(b) || a === b) return;
      t.p1 += a; t.p2 += b;
      if (a > b) t.w1 += 1; else t.w2 += 1;
    });
    return t;
  }

  // 모임 규칙: 수·금 18~21시 공식 운동, 매월 둘째 금요일은 정모
  const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

  function sessionInfo(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
    if (!m) return { kind: '운동', official: false, label: '' };
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    const wd = d.getUTCDay();
    const day = d.getUTCDate();
    const head = `${+m[2]}월 ${day}일 (${WEEKDAY[wd]})`;
    if (wd === 5 && day >= 8 && day <= 14) {
      return { kind: '정모', official: true, label: `${head} · 둘째 금요일 정모` };
    }
    if (wd === 3 || wd === 5) {
      return { kind: '운동', official: true, label: `${head} · 공식 운동 18:00~21:00` };
    }
    return { kind: '운동', official: false, label: `${head} · 공식 운동일(수·금)이 아닙니다` };
  }

  // 출석 규칙 (Apps Script 의 attendRule 과 같아야 한다)
  // - 오늘이 아닌 날짜: 관리자 비밀번호 필요 (취소는 언제든 가능)
  // - 운동: 17:00~22:00 에만 출석
  // - 정모: 시간 제한 없음. 둘째 금요일이 아닌 날을 정모로 처음 여는 것은 관리자 비밀번호 필요
  const OPEN_MIN = 17 * 60;
  const CLOSE_MIN = 22 * 60;

  function attendRule(o) {
    if (o.date !== o.today) {
      return { ok: false, reason: '오늘이 아닌 날짜는 관리자 비밀번호가 있어야 출석할 수 있습니다. (취소는 가능)' };
    }
    if (o.kind === '정모') {
      if (sessionInfo(o.date).kind === '정모' || o.meetExists) return { ok: true };
      return { ok: false, reason: '둘째 금요일이 아닌 날을 정모로 바꾸려면 관리자 비밀번호가 필요합니다.' };
    }
    if (o.minutes < OPEN_MIN || o.minutes >= CLOSE_MIN) {
      return { ok: false, reason: '운동 출석은 17:00~22:00에만 할 수 있습니다.' };
    }
    return { ok: true };
  }

  // 사진 파일(JPEG)의 EXIF 에서 촬영일(YYYY-MM-DD)을 읽는다. 없으면 ''.
  function exifDate(buffer) {
    try {
      const v = new DataView(buffer);
      if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return '';
      let off = 2;
      while (off + 4 <= v.byteLength) {
        const marker = v.getUint16(off);
        if (marker === 0xffda || (marker & 0xff00) !== 0xff00) break;
        const size = v.getUint16(off + 2);
        if (marker === 0xffe1 && v.getUint32(off + 4) === 0x45786966) {
          const tiff = off + 10;
          const le = v.getUint16(tiff) === 0x4949;
          const u16 = (o) => v.getUint16(o, le);
          const u32 = (o) => v.getUint32(o, le);
          const readTag = (ifd, tag) => {
            const n = u16(ifd);
            for (let i = 0; i < n; i++) {
              const e = ifd + 2 + i * 12;
              if (u16(e) === tag) return e;
            }
            return -1;
          };
          const ascii = (e) => {
            const cnt = u32(e + 4);
            const at = cnt > 4 ? tiff + u32(e + 8) : e + 8;
            let t = '';
            for (let i = 0; i < cnt - 1 && at + i < v.byteLength; i++) t += String.fromCharCode(v.getUint8(at + i));
            return t;
          };
          const ifd0 = tiff + u32(tiff + 4);
          let text = '';
          const exifPtr = readTag(ifd0, 0x8769);
          if (exifPtr >= 0) {
            const exif = tiff + u32(exifPtr + 8);
            const dto = readTag(exif, 0x9003);
            if (dto >= 0) text = ascii(dto);
          }
          if (!text) {
            const dt = readTag(ifd0, 0x0132);
            if (dt >= 0) text = ascii(dt);
          }
          const m = /^(\d{4}):(\d{2}):(\d{2})/.exec(text);
          return m && m[1] !== '0000' ? `${m[1]}-${m[2]}-${m[3]}` : '';
        }
        off += 2 + size;
      }
    } catch (e) { /* 읽을 수 없는 파일 */ }
    return '';
  }

  // 긴 변을 max 이하로 줄인 크기
  function fitSize(w, h, max) {
    const k = Math.min(1, max / Math.max(w, h));
    return { w: Math.round(w * k), h: Math.round(h * k) };
  }

  // 한 달 출석 집계: 회원별 출석 수(정모 포함)와 모임 수
  function monthAttendance(rows, month) {
    const inMonth = rows.filter((a) => String(a.date).slice(0, 7) === month);
    const dates = new Set(inMonth.map((a) => a.date));
    const per = {};
    inMonth.forEach((a) => {
      const p = (per[a.memberId] = per[a.memberId] || { memberId: a.memberId, n: 0, meet: 0 });
      p.n += 1;
      if (a.kind === '정모') p.meet += 1;
    });
    const list = Object.values(per).sort((x, y) => y.n - x.n || y.meet - x.meet);
    return { sessions: dates.size, list };
  }

  const api = {
    BASE_RATING, gradeOf, resolveName, teamTotals, sessionInfo, monthAttendance, attendRule, exifDate, fitSize, computeStats, ranking, handicapFor,
    drawTeams, teamFixtures, suggestPairs, mulberry32, avg,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SquashLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
