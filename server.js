// 익명 1:1 랜덤 매칭 서버 (WebSocket)
// - 메시지, 프로필, 대화 기록을 디스크나 데이터베이스에 저장하지 않습니다. 모든 상태는 메모리에만 있고, 연결이 끊기면 사라집니다.
// - 실행: npm install && node server.js   (환경변수 PORT, ALLOWED_ORIGIN 사용 가능)

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || '';

const PRIVATE = '비공개';
const SWITCH = '스위치';
const AGES = ['20대', '30대', '40대'];
const GENDERS = ['여성', '남성'];
const MAX_TRAITS = 5;
const MAX_NAME = 10;
const MAX_TEXT = 500;
const MSG_GAP_MS = 400;
const WAIT_LIMIT_MS = 10 * 60 * 1000;

const waiting = new Set();
const partnerOf = new Map();
const profileOf = new Map();
const lastSentAt = new Map();

function cleanTraits(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const t of list) {
    if (typeof t !== 'string') continue;
    if (!out.includes(t)) out.push(t);
  }
  return out.slice(0, MAX_TRAITS + 2);
}

function parseProfile(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? Array.from(raw.name.trim()).slice(0, MAX_NAME).join('') : '';
  if (!name) return null;
  if (!AGES.includes(raw.age) || !GENDERS.includes(raw.gender)) return null;
  if (!AGES.includes(raw.wAge) || !GENDERS.includes(raw.wGender)) return null;
  return {
    name,
    age: raw.age,
    gender: raw.gender,
    dom: cleanTraits(raw.dom),
    sub: cleanTraits(raw.sub),
    wAge: raw.wAge,
    wGender: raw.wGender,
    wDom: cleanTraits(raw.wDom),
    wSub: cleanTraits(raw.wSub),
  };
}

function traitsFit(wantList, theirTraits) {
  if (wantList.length === 0) return true;
  if (wantList.includes(PRIVATE)) return true;
  if (theirTraits.includes(PRIVATE)) return true;
  return wantList.some((t) => theirTraits.includes(t));
}

function compatible(a, b) {
  if (a.wGender !== b.gender || b.wGender !== a.gender) return false;
  if (a.wAge !== b.age || b.wAge !== a.age) return false;
  const aWant = [...a.wDom, ...a.wSub].filter((t) => t !== SWITCH);
  const bWant = [...b.wDom, ...b.wSub].filter((t) => t !== SWITCH);
  const aTraits = [...a.dom, ...a.sub];
  const bTraits = [...b.dom, ...b.sub];
  return traitsFit(aWant, bTraits) && traitsFit(bWant, aTraits);
}server.listen(PORT, () => {
  console.log(`익명 매칭 서버 실행 중: 포트 ${PORT}`);
});setInterval(