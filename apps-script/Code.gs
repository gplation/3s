/**
 * 3S 스쿼시 경기 기록 - 구글 Apps Script 백엔드
 *
 * 1) 구글 시트를 새로 만들고  확장 프로그램 > Apps Script 를 연다.
 * 2) 이 파일 내용을 Code.gs 에 붙여넣고 저장한다.
 * 3) 상단 함수 선택에서 setup 을 골라 한 번 실행한다(권한 승인).
 * 4) 배포 > 새 배포 > 유형: 웹 앱, 실행 계정: 나, 액세스 권한: 모든 사용자 로 배포한다.
 * 5) 나온 웹 앱 URL(.../exec)을 config.js 의 API_URL 에 넣는다.
 *
 * 관리자 PIN(오래된 기록 삭제용): 프로젝트 설정 > 스크립트 속성 에 ADMIN_PIN 을 추가한다.
 * 탈퇴 회원: members 시트의 active 칸을 FALSE 로 바꾸면 목록에서 숨겨진다(지난 기록은 레이팅 계산에 그대로 쓰인다).
 */

const MEMBERS = 'members';
const MATCHES = 'matches';
const MEMBER_HEADERS = ['id', 'name', 'level', 'active', 'createdAt'];
const MATCH_HEADERS = ['id', 'date', 'p1', 'p2', 's1', 's2', 'handicap', 'note', 'createdAt'];
const SELF_DELETE_MINUTES = 10;

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  [[MEMBERS, MEMBER_HEADERS], [MATCHES, MATCH_HEADERS]].forEach(([name, headers]) => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.appendRow(headers);
      sh.setFrozenRows(1);
    }
    // 날짜·ID 가 자동 변환되지 않도록 일반 텍스트로 둔다.
    sh.getRange(1, 1, sh.getMaxRows(), headers.length).setNumberFormat('@');
  });
}

function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'all';
  if (action === 'all') {
    return json({ ok: true, members: readRows(MEMBERS), matches: readRows(MATCHES) });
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
  const level = String(body.level || '').toUpperCase();
  if (!name || name.length > 20) throw new Error('이름을 1~20자로 입력해 주세요.');
  if (['A', 'B', 'C'].indexOf(level) < 0) throw new Error('레벨은 A, B, C 중 하나입니다.');
  const members = readRows(MEMBERS);
  if (members.some((m) => m.name === name)) throw new Error('이미 등록된 이름입니다.');
  const row = { id: newId(), name, level, active: 'TRUE', createdAt: new Date().toISOString() };
  appendRow(MEMBERS, MEMBER_HEADERS, row);
  return { ok: true, member: row };
}

function addMatch(body) {
  const members = readRows(MEMBERS);
  const ids = members.map((m) => m.id);
  const p1 = String(body.p1 || '');
  const p2 = String(body.p2 || '');
  const s1 = Number(body.s1);
  const s2 = Number(body.s2);
  const date = String(body.date || '');
  if (ids.indexOf(p1) < 0 || ids.indexOf(p2) < 0) throw new Error('선수를 선택해 주세요.');
  if (p1 === p2) throw new Error('같은 선수끼리는 입력할 수 없습니다.');
  if (!isScore(s1) || !isScore(s2) || s1 === s2) throw new Error('점수를 확인해 주세요. (0~99, 동점 불가)');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('날짜를 확인해 주세요.');
  const row = {
    id: newId(), date, p1, p2, s1, s2,
    handicap: body.handicap ? 'TRUE' : 'FALSE',
    note: String(body.note || '').slice(0, 50),
    createdAt: new Date().toISOString(),
  };
  appendRow(MATCHES, MATCH_HEADERS, row);
  return { ok: true, match: row };
}

function deleteMatch(body) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(MATCHES);
  const values = sh.getDataRange().getValues();
  const idCol = MATCH_HEADERS.indexOf('id');
  const createdCol = MATCH_HEADERS.indexOf('createdAt');
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][idCol]) !== String(body.id)) continue;
    const created = new Date(values[r][createdCol]);
    const recent = (Date.now() - created.getTime()) / 60000 <= SELF_DELETE_MINUTES;
    const pin = PropertiesService.getScriptProperties().getProperty('ADMIN_PIN');
    if (!recent && !(pin && String(body.pin) === pin)) {
      throw new Error('입력 후 ' + SELF_DELETE_MINUTES + '분이 지난 기록은 관리자 PIN이 필요합니다.');
    }
    sh.deleteRow(r + 1);
    return { ok: true };
  }
  throw new Error('기록을 찾을 수 없습니다.');
}

// ---------- helpers ----------

function readRows(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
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

function appendRow(name, headers, obj) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  const row = headers.map((h) => (obj[h] === undefined ? '' : String(obj[h])));
  const r = sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, headers.length).setNumberFormat('@').setValues([row]);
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
