/**
 * 3S 스쿼시 경기 기록 - 구글 Apps Script 백엔드
 *
 * 1) 구글 시트를 새로 만들고  확장 프로그램 > Apps Script 를 연다.
 * 2) 이 파일 내용을 Code.gs 에 붙여넣고 저장한다.
 * 3) 상단 함수 선택에서 setup 을 골라 한 번 실행한다(권한 승인).
 * 4) 배포 > 새 배포 > 유형: 웹 앱, 실행 계정: 나, 액세스 권한: 모든 사용자 로 배포한다.
 * 5) 나온 웹 앱 URL(.../exec)을 config.js 의 API_URL 에 넣는다.
 *
 * 관리자 PIN: 프로젝트 설정 > 스크립트 속성 에 ADMIN_PIN 을 추가한다.
 *   - 입력 후 10분이 지난 경기 기록 삭제
 *   - 오늘이 아닌 날짜 출석, 운동 시간(17~22시) 밖 출석, 둘째 금요일이 아닌 날의 정모 출석
 * 탈퇴 회원: members 시트의 active 칸을 FALSE 로 바꾸면 목록에서 숨겨진다(지난 기록은 레이팅 계산에 그대로 쓰인다).
 * 기본 기록: 시트가 비어 있을 때 웹페이지의 '기본 기록 올리기' 버튼으로 회원·경기 기록을 한 번에 넣을 수 있다.
 * 출석: attendance 시트는 처음 출석할 때 자동으로 만들어진다.
 * 기록 사진: 드라이브의 '3S 기록실 사진' 폴더에 저장하고 photos 시트에 기록한다.
 *   이 기능은 드라이브 권한이 필요하므로, 새 코드를 붙여넣은 뒤 setup 을 한 번 실행해 권한을 승인한다.
 *   사진은 '링크가 있는 모든 사용자' 보기로 공유된다(웹페이지에 보여 주기 위해).
 * 조 대진: 오늘 편성 탭의 조 편성·대진(수정 포함)을 draws 시트에 날짜별로 저장해 모든 회원이 같은 대진을 본다.
 *   rev(수정 번호)로 동시에 고친 경우를 가려낸다.
 * 월별 추첨 상품: 오프라인 추첨 결과(월, 등수, 상품, 수상자)를 prizes 시트에 남긴다. 기록·삭제는 ADMIN_PIN 이 필요하다.
 * 접속 퀴즈: 처음 접속한 기기는 4지선다 퀴즈 1문제를 맞혀야 들어온다. 틀리면 devices 시트에 차단으로 기록되고,
 *   관리자 비밀번호(ADMIN_PIN)로 풀 수 있다. 문제는 아래 QUIZ 에서 고친다.
 */

const MEMBERS = 'members';
const MATCHES = 'matches';
const ATTEND = 'attendance';
const ATTEND_HEADERS = ['id', 'date', 'memberId', 'kind', 'createdAt'];
const KINDS = ['운동', '정모'];
const PHOTOS = 'photos';
const PHOTO_HEADERS = ['id', 'date', 'fileId', 'memo', 'uploaderId', 'width', 'height', 'createdAt'];
const PHOTO_MAX_PER_DATE = 10;
const PHOTO_MAX_CHARS = 4000000; // base64 기준 약 3MB
const PHOTO_FOLDER_NAME = '3S 기록실 사진';
const DRAWS = 'draws';
const DRAW_HEADERS = ['date', 'data', 'rev', 'updatedAt'];
const DRAW_MAX_CHARS = 45000;
const PRIZES = 'prizes';
const PRIZE_HEADERS = ['month', 'rank', 'prize', 'winnerIds', 'winnerNames', 'note', 'updatedAt'];
const DEVICES = 'devices';
const DEVICE_HEADERS = ['id', 'status', 'question', 'choice', 'userAgent', 'createdAt', 'updatedAt'];

// 접속 퀴즈: answer 1개 + wrong 중에서 무작위 3개를 섞어 4지선다로 낸다.
// 임원 문제의 wrong 에는 다른 해 임원(김용준·최성원·김미향·김정헌)을 넣지 않는다(연도를 헷갈린 회원이 차단되지 않도록).
const QUIZ = [
  { id: 'president2027', q: '2027년 3S 회장의 이름은?', answer: '김용준',
    wrong: ['배용준', '정호섭', '유재석', '손흥민', '이문희', '강호동', '박동식'] },
  { id: 'secretary2027', q: '2027년 3S 총무의 이름은?', answer: '최성원',
    wrong: ['최민식', '표종선', '박지성', '김성훈', '이상묵', '신동엽'] },
  { id: 'president2026', q: '2026년 3S 회장의 이름은?', answer: '김미향',
    wrong: ['김미숙', '정호섭', '이효리', '김연아', '이문희', '박동식', '송혜교'] },
  { id: 'secretary2026', q: '2026년 3S 총무의 이름은?', answer: '김정헌',
    wrong: ['김정훈', '표종선', '김성훈', '이상묵', '정우성', '차은우'] },
  { id: 'company', q: '3S는 어느 회사의 동호회인가요?', answer: '삼성전자',
    wrong: ['LG전자', 'SK하이닉스', '수원매탄전자', '현대자동차', '삼성물산'] },
  { id: 'site', q: '3S는 삼성전자 어느 사업장의 동호회인가요?', answer: '수원사업장',
    wrong: ['기흥사업장', '화성사업장', '평택사업장', '구미사업장', '천안사업장'] },
  { id: 'sport', q: '3S는 어떤 운동 동호회인가요?', answer: '스쿼시',
    wrong: ['테니스', '배드민턴', '탁구', '볼링', '클라이밍'] },
  { id: 'courts', q: '3S가 쓰는 스쿼시 코트는 몇 개인가요?', answer: '2개',
    wrong: ['1개', '3개', '4개', '10개'] },
];
const MEMBER_HEADERS = ['id', 'name', 'level', 'active', 'createdAt'];
const MATCH_HEADERS = ['id', 'date', 'p1', 'p2', 's1', 's2', 'handicap', 'sets', 'note', 'createdAt'];
const GRADES = ['A', 'B', ''];
const SELF_DELETE_MINUTES = 10;

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [[MEMBERS, MEMBER_HEADERS], [MATCHES, MATCH_HEADERS], [ATTEND, ATTEND_HEADERS], [PHOTOS, PHOTO_HEADERS],
    [DRAWS, DRAW_HEADERS], [PRIZES, PRIZE_HEADERS], [DEVICES, DEVICE_HEADERS]].forEach(([name, headers]) => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    ensureHeaders(sh, headers);
    sh.setFrozenRows(1);
    // 날짜·ID 가 자동 변환되지 않도록 일반 텍스트로 둔다.
    sh.getRange(1, 1, sh.getMaxRows(), sh.getLastColumn()).setNumberFormat('@');
  });
  // 사진 폴더를 만들어 두고 드라이브 권한 승인을 받는다.
  photoFolder();
}

// 예전 버전으로 만든 시트에 없는 칸(예: sets)을 뒤에 붙인다.
function ensureHeaders(sh, headers) {
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    return headers;
  }
  const cur = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(String);
  const missing = headers.filter((h) => cur.indexOf(h) < 0);
  if (missing.length) sh.getRange(1, cur.length + 1, 1, missing.length).setValues([missing]);
  return cur.concat(missing);
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'all';
  if (action === 'quiz') return json(quizQuestion());
  if (action === 'device') return json({ ok: true, status: deviceStatus(String(e.parameter.id || '')) });
  if (action === 'draw') return json({ ok: true, draw: drawRow(String(e.parameter.date || '')) });
  if (action === 'all') {
    return json({
      ok: true, members: readRows(MEMBERS), matches: readRows(MATCHES),
      attendance: readRows(ATTEND, true),
      photos: readRows(PHOTOS, true),
      draws: readRows(DRAWS, true).slice(-10),
      prizes: readRows(PRIZES, true),
    });
  }
  return json({ ok: false, error: '알 수 없는 요청입니다.' });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    switch (body.action) {
      case 'addMember': return json(addMember(body));
      case 'addMatch': return json(addMatch(body));
      case 'addMatches': return json(addMatches(body));
      case 'setLevel': return json(setLevel(body));
      case 'importSeed': return json(importSeed(body));
      case 'checkIn': return json(checkIn(body));
      case 'cancelCheckIn': return json(cancelCheckIn(body));
      case 'saveDraw': return json(saveDraw(body));
      case 'savePrizes': return json(savePrizes(body));
      case 'deletePrizes': return json(deletePrizes(body));
      case 'answerQuiz': return json(answerQuiz(body));
      case 'unblockDevice': return json(unblockDevice(body));
      case 'listDevices': return json(listDevices(body));
      case 'uploadPhoto': return json(uploadPhoto(body));
      case 'deletePhoto': return json(deletePhoto(body));
      case 'deleteMatch': return json(deleteMatch(body));
      default: return json({ ok: false, error: '알 수 없는 요청입니다.' });
    }
  } catch (err) {
    return json({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function addMember(body) {
  const name = String(body.name || '').trim();
  const level = String(body.level || '').trim().toUpperCase();
  if (!name || name.length > 20) throw new Error('이름을 1~20자로 입력해 주세요.');
  if (GRADES.indexOf(level) < 0) throw new Error('등급은 A, B 또는 빈칸입니다.');
  const members = readRows(MEMBERS);
  if (members.some((m) => m.name === name)) throw new Error('이미 등록된 이름입니다.');
  const row = { id: newId(), name, level, active: 'TRUE', createdAt: new Date().toISOString() };
  appendRows(MEMBERS, MEMBER_HEADERS, [row]);
  return { ok: true, member: row };
}

function matchRow(body, ids) {
  const p1 = String(body.p1 || '');
  const p2 = String(body.p2 || '');
  const s1 = Number(body.s1);
  const s2 = Number(body.s2);
  const date = String(body.date || '');
  if (ids.indexOf(p1) < 0 || ids.indexOf(p2) < 0) throw new Error('선수를 선택해 주세요.');
  if (p1 === p2) throw new Error('같은 선수끼리는 입력할 수 없습니다.');
  if (!isScore(s1) || !isScore(s2) || s1 === s2) throw new Error('점수를 확인해 주세요. (0~99, 동점 불가)');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜를 확인해 주세요.');
  return {
    id: newId(), date, p1, p2, s1, s2,
    handicap: body.handicap === true || String(body.handicap).toUpperCase() === 'TRUE' ? 'TRUE' : 'FALSE',
    sets: String(body.sets || '').slice(0, 40),
    note: String(body.note || '').slice(0, 50),
    createdAt: new Date().toISOString(),
  };
}

function addMatch(body) {
  const ids = readRows(MEMBERS).map((m) => m.id);
  const row = matchRow(body, ids);
  appendRows(MATCHES, MATCH_HEADERS, [row]);
  return { ok: true, match: row };
}

// 조별 대항전처럼 여러 경기를 한 번에 저장한다. 하나라도 틀리면 아무것도 저장하지 않는다.
function addMatches(body) {
  const list = Array.isArray(body.matches) ? body.matches : [];
  if (!list.length || list.length > 40) throw new Error('저장할 경기가 없습니다.');
  const ids = readRows(MEMBERS).map((m) => m.id);
  const base = Date.now();
  const rows = list.map((m, i) => {
    try {
      const row = matchRow(m, ids);
      row.createdAt = new Date(base + i).toISOString();
      return row;
    } catch (err) {
      throw new Error((i + 1) + '번째 줄: ' + err.message);
    }
  });
  appendRows(MATCHES, MATCH_HEADERS, rows);
  return { ok: true, count: rows.length };
}

function setLevel(body) {
  const level = String(body.level || '').trim().toUpperCase();
  if (GRADES.indexOf(level) < 0) throw new Error('등급은 A, B 또는 빈칸입니다.');
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MEMBERS);
  const headers = ensureHeaders(sh, MEMBER_HEADERS);
  const values = sh.getDataRange().getValues();
  const idCol = headers.indexOf('id');
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][idCol]) !== String(body.id)) continue;
    sh.getRange(r + 1, headers.indexOf('level') + 1).setNumberFormat('@').setValue(level);
    return { ok: true };
  }
  throw new Error('회원을 찾을 수 없습니다.');
}

// 비어 있는 시트에 기본 기록(회원·경기)을 한 번에 넣는다.
function importSeed(body) {
  if (readRows(MEMBERS).length || readRows(MATCHES).length) {
    throw new Error('시트에 이미 기록이 있어 기본 기록을 올리지 않았습니다.');
  }
  const members = (body.members || []).map((m) => ({
    id: String(m.id), name: String(m.name).slice(0, 20),
    level: GRADES.indexOf(String(m.level || '').toUpperCase()) >= 0 ? String(m.level || '').toUpperCase() : '',
    active: 'TRUE', createdAt: String(m.createdAt || new Date().toISOString()),
  }));
  const ids = members.map((m) => m.id);
  const matches = (body.matches || []).map((m, i) => {
    const row = matchRow(m, ids);
    row.id = String(m.id || row.id);
    row.createdAt = String(m.createdAt || row.createdAt);
    return row;
  });
  appendRows(MEMBERS, MEMBER_HEADERS, members);
  appendRows(MATCHES, MATCH_HEADERS, matches);
  return { ok: true, members: members.length, matches: matches.length };
}

function deleteMatch(body) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MATCHES);
  const headers = ensureHeaders(sh, MATCH_HEADERS);
  const values = sh.getDataRange().getValues();
  const idCol = headers.indexOf('id');
  const createdCol = headers.indexOf('createdAt');
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][idCol]) !== String(body.id)) continue;
    const created = new Date(values[r][createdCol]);
    const recent = (Date.now() - created.getTime()) / 60000 <= SELF_DELETE_MINUTES;
    if (!recent && !(body.pin && pinOk(body.pin))) {
      throw new Error('입력 후 ' + SELF_DELETE_MINUTES + '분이 지난 기록은 관리자 PIN이 필요합니다.');
    }
    sh.deleteRow(r + 1);
    return { ok: true };
  }
  throw new Error('기록을 찾을 수 없습니다.');
}

// ---------- 출석 ----------

function checkIn(body) {
  const date = String(body.date || '');
  const memberId = String(body.memberId || '');
  const kind = String(body.kind || '운동');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜를 확인해 주세요.');
  if (KINDS.indexOf(kind) < 0) throw new Error('모임 종류는 운동 또는 정모입니다.');
  if (!readRows(MEMBERS).some((m) => m.id === memberId)) throw new Error('회원을 찾을 수 없습니다.');
  sheetOf(ATTEND, ATTEND_HEADERS);
  const rows = readRows(ATTEND);
  const dup = rows.some((a) => a.date === date && a.memberId === memberId);
  if (dup) return { ok: true, already: true };
  const now = new Date();
  const rule = attendRule({
    date, kind,
    today: Utilities.formatDate(now, 'Asia/Seoul', 'yyyy-MM-dd'),
    minutes: Number(Utilities.formatDate(now, 'Asia/Seoul', 'H')) * 60 + Number(Utilities.formatDate(now, 'Asia/Seoul', 'm')),
    meetExists: rows.some((a) => a.date === date && a.kind === '정모'),
  });
  if (!rule.ok) {
    if (!body.pin) throw new Error(rule.reason);
    if (!pinOk(body.pin)) throw new Error('관리자 비밀번호가 맞지 않습니다.');
  }
  const row = { id: newId(), date, memberId, kind, createdAt: new Date().toISOString() };
  appendRows(ATTEND, ATTEND_HEADERS, [row]);
  return { ok: true, attendance: row };
}

// js/logic.js 의 attendRule 과 같은 규칙
function attendRule(o) {
  if (o.date !== o.today) {
    return { ok: false, reason: '오늘이 아닌 날짜는 관리자 비밀번호가 있어야 출석할 수 있습니다. (취소는 가능)' };
  }
  if (o.kind === '정모') {
    if (isSecondFriday(o.date) || o.meetExists) return { ok: true };
    return { ok: false, reason: '둘째 금요일이 아닌 날을 정모로 바꾸려면 관리자 비밀번호가 필요합니다.' };
  }
  if (o.minutes < 17 * 60 || o.minutes >= 22 * 60) {
    return { ok: false, reason: '운동 출석은 17:00~22:00에만 할 수 있습니다.' };
  }
  return { ok: true };
}

function isSecondFriday(date) {
  const p = date.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCDay() === 5 && p[2] >= 8 && p[2] <= 14;
}

// 관리자 비밀번호: 스크립트 속성 ADMIN_PIN (대소문자·앞뒤 공백 무시)
function pinOk(pin) {
  const want = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
  if (!want) throw new Error('관리자 비밀번호가 설정되지 않았습니다. (Apps Script 스크립트 속성 ADMIN_PIN)');
  return String(pin || '').trim().toUpperCase() === String(want).trim().toUpperCase();
}

function cancelCheckIn(body) {
  const sh = sheetOf(ATTEND, ATTEND_HEADERS);
  const headers = ensureHeaders(sh, ATTEND_HEADERS);
  const values = sh.getDataRange().getValues();
  const dateCol = headers.indexOf('date');
  const memCol = headers.indexOf('memberId');
  let removed = 0;
  for (let r = values.length - 1; r >= 1; r--) {
    if (String(values[r][dateCol]) === String(body.date) && String(values[r][memCol]) === String(body.memberId)) {
      sh.deleteRow(r + 1);
      removed += 1;
    }
  }
  return { ok: true, removed };
}

// ---------- 조 대진 ----------

function drawRow(date) {
  return readRows(DRAWS, true).filter((d) => d.date === date).pop() || null;
}

// baseRev 가 지금 저장된 rev 와 다르면(다른 사람이 먼저 고침) 저장하지 않고 최신 대진을 돌려준다.
// force 는 '새로 뽑기'처럼 일부러 덮어쓸 때만 쓴다.
function saveDraw(body) {
  const date = String(body.date || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜를 확인해 주세요.');
  const data = JSON.stringify(body.data || null);
  if (!body.data || data.length > DRAW_MAX_CHARS) throw new Error('대진 내용이 올바르지 않습니다.');
  const sh = sheetOf(DRAWS, DRAW_HEADERS);
  const headers = ensureHeaders(sh, DRAW_HEADERS);
  const values = sh.getDataRange().getValues();
  const col = (k) => headers.indexOf(k);
  const now = new Date().toISOString();
  for (let r = values.length - 1; r >= 1; r--) {
    if (String(values[r][col('date')]) !== date) continue;
    const cur = Number(values[r][col('rev')]) || 0;
    if (!body.force && Number(body.baseRev) !== cur) {
      return { ok: true, conflict: true, draw: drawRow(date) };
    }
    const rev = cur + 1;
    sh.getRange(r + 1, 1, 1, headers.length).setNumberFormat('@')
      .setValues([headers.map((h) => ({ date, data, rev: String(rev), updatedAt: now })[h] ?? String(values[r][col(h)]))]);
    return { ok: true, rev, updatedAt: now };
  }
  appendRows(DRAWS, DRAW_HEADERS, [{ date, data, rev: '1', updatedAt: now }]);
  return { ok: true, rev: 1, updatedAt: now };
}

// ---------- 월별 추첨 상품 ----------

function removePrizeRows(month) {
  const sh = sheetOf(PRIZES, PRIZE_HEADERS);
  const headers = ensureHeaders(sh, PRIZE_HEADERS);
  const values = sh.getDataRange().getValues();
  const col = headers.indexOf('month');
  let removed = 0;
  for (let r = values.length - 1; r >= 1; r--) {
    if (String(values[r][col]) === month) { sh.deleteRow(r + 1); removed += 1; }
  }
  return removed;
}

// 한 달 결과를 통째로 바꾼다. ranks: [{ rank, prize, winners: [memberId] }]
function savePrizes(body) {
  if (!body.pin || !pinOk(body.pin)) throw new Error('관리자 비밀번호가 맞지 않습니다.');
  const month = String(body.month || '');
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('월을 확인해 주세요.');
  const ranks = Array.isArray(body.ranks) ? body.ranks : [];
  if (!ranks.length || ranks.length > 10) throw new Error('등수를 1개 이상 입력해 주세요.');
  const members = {};
  readRows(MEMBERS).forEach((m) => { members[m.id] = m.name; });
  const now = new Date().toISOString();
  const rows = ranks.map((r, i) => {
    const winners = (Array.isArray(r.winners) ? r.winners : []).map(String);
    if (!winners.length) throw new Error((i + 1) + '번째 등수에 수상자를 골라 주세요.');
    if (winners.length > 50) throw new Error('수상자가 너무 많습니다.');
    winners.forEach((id) => { if (!members[id]) throw new Error('회원을 찾을 수 없습니다.'); });
    return {
      month, rank: String(Number(r.rank) || i + 1), prize: String(r.prize || '').slice(0, 60),
      winnerIds: winners.join(','), winnerNames: winners.map((id) => members[id]).join(', '),
      note: String(body.note || '').slice(0, 100), updatedAt: now,
    };
  });
  removePrizeRows(month);
  appendRows(PRIZES, PRIZE_HEADERS, rows);
  return { ok: true, count: rows.length };
}

function deletePrizes(body) {
  if (!body.pin || !pinOk(body.pin)) throw new Error('관리자 비밀번호가 맞지 않습니다.');
  const month = String(body.month || '');
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('월을 확인해 주세요.');
  return { ok: true, removed: removePrizeRows(month) };
}

// ---------- 접속 퀴즈 ----------

function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// 정답은 돌려주지 않는다.
function quizQuestion() {
  const q = QUIZ[Math.floor(Math.random() * QUIZ.length)];
  const choices = shuffled([q.answer].concat(shuffled(q.wrong).slice(0, 3)));
  return { ok: true, qid: q.id, question: q.q, choices };
}

function validDeviceId(id) {
  if (!/^[A-Z0-9]{6}$/.test(id)) throw new Error('기기 번호가 올바르지 않습니다.');
  return id;
}

function deviceRow(id) {
  return readRows(DEVICES, true).filter((d) => d.id === id).pop() || null;
}

function deviceStatus(id) {
  if (!/^[A-Z0-9]{6}$/.test(id)) return 'none';
  const d = deviceRow(id);
  return d ? d.status : 'none';
}

function saveDevice(id, fields) {
  const sh = sheetOf(DEVICES, DEVICE_HEADERS);
  const headers = ensureHeaders(sh, DEVICE_HEADERS);
  const values = sh.getDataRange().getValues();
  const now = new Date().toISOString();
  for (let r = values.length - 1; r >= 1; r--) {
    if (String(values[r][headers.indexOf('id')]) !== id) continue;
    Object.keys(fields).concat(['updatedAt']).forEach((k) => {
      const col = headers.indexOf(k);
      if (col >= 0) sh.getRange(r + 1, col + 1).setNumberFormat('@').setValue(k === 'updatedAt' ? now : String(fields[k]));
    });
    return;
  }
  const row = Object.assign({ id, createdAt: now, updatedAt: now }, fields);
  appendRows(DEVICES, DEVICE_HEADERS, [row]);
}

function answerQuiz(body) {
  const id = validDeviceId(String(body.deviceId || ''));
  if (deviceStatus(id) === 'blocked') return { ok: true, status: 'blocked' };
  const q = QUIZ.filter((x) => x.id === String(body.qid || ''))[0];
  if (!q) throw new Error('문제를 다시 불러와 주세요.');
  const choice = String(body.choice || '').slice(0, 40);
  const status = choice === q.answer ? 'allowed' : 'blocked';
  saveDevice(id, { status, question: q.q, choice, userAgent: String(body.userAgent || '').slice(0, 160) });
  return { ok: true, status };
}

function unblockDevice(body) {
  if (!body.pin || !pinOk(body.pin)) throw new Error('관리자 비밀번호가 맞지 않습니다.');
  const id = validDeviceId(String(body.deviceId || '').trim().toUpperCase());
  saveDevice(id, { status: 'allowed' });
  return { ok: true, status: 'allowed' };
}

function listDevices(body) {
  if (!body.pin || !pinOk(body.pin)) throw new Error('관리자 비밀번호가 맞지 않습니다.');
  const rows = readRows(DEVICES, true)
    .sort((a, b) => (String(a.updatedAt) < String(b.updatedAt) ? 1 : -1))
    .slice(0, 100);
  return { ok: true, devices: rows };
}

// ---------- 기록 사진 ----------

function photoFolder() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('PHOTO_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (err) { /* 지워졌으면 새로 만든다 */ }
  }
  const folder = DriveApp.createFolder(PHOTO_FOLDER_NAME);
  props.setProperty('PHOTO_FOLDER_ID', folder.getId());
  return folder;
}

function uploadPhoto(body) {
  const date = String(body.date || '');
  const mime = String(body.mime || 'image/jpeg');
  const data = String(body.data || '');
  const uploaderId = String(body.uploaderId || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜를 확인해 주세요.');
  if (['image/jpeg', 'image/png', 'image/webp'].indexOf(mime) < 0) throw new Error('사진 파일만 올릴 수 있습니다.');
  if (!data || data.length > PHOTO_MAX_CHARS) throw new Error('사진이 너무 큽니다.');
  if (uploaderId && !readRows(MEMBERS).some((m) => m.id === uploaderId)) throw new Error('올린 사람을 찾을 수 없습니다.');
  sheetOf(PHOTOS, PHOTO_HEADERS);
  const count = readRows(PHOTOS).filter((p) => p.date === date).length;
  if (count >= PHOTO_MAX_PER_DATE) throw new Error('한 날짜에는 사진을 ' + PHOTO_MAX_PER_DATE + '장까지 올릴 수 있습니다.');
  const id = newId();
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const blob = Utilities.newBlob(Utilities.base64Decode(data), mime, date + '_' + id + '.' + ext);
  const file = photoFolder().createFile(blob);
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const row = {
    id, date, fileId: file.getId(),
    memo: String(body.memo || '').slice(0, 60),
    uploaderId,
    width: String(Number(body.width) || ''), height: String(Number(body.height) || ''),
    createdAt: new Date().toISOString(),
  };
  appendRows(PHOTOS, PHOTO_HEADERS, [row]);
  return { ok: true, photo: row };
}

// 사진 삭제는 관리자 비밀번호가 필요하다. 드라이브 파일은 휴지통으로 보낸다.
function deletePhoto(body) {
  if (!body.pin) throw new Error('사진 삭제는 관리자 비밀번호가 필요합니다.');
  if (!pinOk(body.pin)) throw new Error('관리자 비밀번호가 맞지 않습니다.');
  const sh = sheetOf(PHOTOS, PHOTO_HEADERS);
  const headers = ensureHeaders(sh, PHOTO_HEADERS);
  const values = sh.getDataRange().getValues();
  const idCol = headers.indexOf('id');
  const fileCol = headers.indexOf('fileId');
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][idCol]) !== String(body.id)) continue;
    try { DriveApp.getFileById(String(values[r][fileCol])).setTrashed(true); } catch (err) { /* 이미 없는 파일 */ }
    sh.deleteRow(r + 1);
    return { ok: true };
  }
  throw new Error('사진을 찾을 수 없습니다.');
}

// ---------- helpers ----------

function sheetOf(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    ensureHeaders(sh, headers);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), headers.length).setNumberFormat('@');
  }
  return sh;
}

function readRows(name, optional) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh && optional) return [];
  if (!sh) throw new Error(name + ' 시트가 없습니다. setup 을 먼저 실행해 주세요.');
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const headers = values[0].map(String);
  return values.slice(1)
    .filter((row) => row.some((v) => v !== ''))
    .map((row) => {
      const obj = {};
      headers.forEach((h, i) => {
        let v = row[i];
        if (v instanceof Date) {
          v = h === 'date'
            ? Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd')
            : v.toISOString();
        }
        obj[h] = v;
      });
      return obj;
    });
}

// 시트 머리글 순서에 맞춰 여러 행을 한 번에 붙인다.
function appendRows(name, headers, objs) {
  if (!objs.length) return;
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  const cols = ensureHeaders(sh, headers);
  const rows = objs.map((o) => cols.map((h) => (o[h] === undefined ? '' : String(o[h]))));
  const r = sh.getLastRow() + 1;
  sh.getRange(r, 1, rows.length, cols.length).setNumberFormat('@').setValues(rows);
}

function isScore(n) {
  return Number.isInteger(n) && n >= 0 && n <= 99;
}

function newId() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 10);
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
