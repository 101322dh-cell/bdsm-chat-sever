# bdsm-chat-sever
// 익명 1:1 랜덤 매칭 서버 (WebSocket)
// - 메시지, 프로필, 대화 기록을 디스크나 데이터베이스에 저장하지 않습니다. 모든 상태는 메모리에만 있고, 연결이 끊기면 사라집니다.
// - 실행: npm install && node server.js   (환경변수 PORT, ALLOWED_ORIGIN 사용 가능)

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || ''; // 예: https://내도메인.com (비우면 모든 출처 허용)

const PRIVATE = '비공개';
const SWITCH = '스위치';
const AGES = ['20대', '30대', '40대'];
const GENDERS = ['여성', '남성'];
const MAX_TRAITS = 5;
const MAX_NAME = 10;
const MAX_TEXT = 500;
const MSG_GAP_MS = 400;          // 메시지 최소 간격 (도배 방지)
const WAIT_LIMIT_MS = 10 * 60 * 1000; // 대기 시간 상한

const waiting = new Set();   // 매칭 대기 중인 연결
const partnerOf = new Map(); // 연결 -> 상대 연결
const profileOf = new Map(); // 연결 -> 프로필 (메모리만 사용)
const lastSentAt = new Map(); // 연결 -> 마지막 메시지 시각

function cleanTraits(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const t of list) {
    if (typeof t !== 'string') continue;
    if (t === SWITCH || t === PRIVATE) { if (!out.includes(t)) out.push(t); continue; }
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

// 상대의 성향이 내가 고른 조건과 맞는지 확인
function traitsFit(wantList, theirTraits) {
  if (wantList.length === 0) return true;
  if (wantList.includes(PRIVATE)) return true;
  if (theirTraits.includes(PRIVATE)) return true;
  return wantList.some((t) => theirTraits.includes(t));
}

function compatible(a, b) {
  // 성별은 서로 반대, 연령대는 서로 원하는 범위 안
  if (a.wGender !== b.gender || b.wGender !== a.gender) return false;
  if (a.wAge !== b.age || b.wAge !== a.age) return false;
  const aWant = [...a.wDom, ...a.wSub].filter((t) => t !== SWITCH);
  const bWant = [...b.wDom, ...b.wSub].filter((t) => t !== SWITCH);
  const aTraits = [...a.dom, ...a.sub];
  const bTraits = [...b.dom, ...b.sub];
  return traitsFit(aWant, bTraits) && traitsFit(bWant, aTraits);
}

function send(ws, obj) {
  if (ws.readyState === 1) ws.send(JSON.stringify(obj));
}

function tryMatch(ws) {
  const me = profileOf.get(ws);
  for (const other of waiting) {
    if (other === ws) continue;
    if (compatible(me, profileOf.get(other))) {
      waiting.delete(other);
      waiting.delete(ws);
      partnerOf.set(ws, other);
      partnerOf.set(other, ws);
      send(ws, { type: 'matched', partnerName: profileOf.get(other).name });
      send(other, { type: 'matched', partnerName: me.name });
      return true;
    }
  }
  ws.joinedAt = Date.now();
  waiting.add(ws);
  send(ws, { type: 'waiting' });
  return false;
}

function endChat(ws, reason) {
  const other = partnerOf.get(ws);
  partnerOf.delete(ws);
  if (other) {
    partnerOf.delete(other);
    send(other, { type: 'ended', reason });
  }
}

function leaveQueue(ws) {
  waiting.delete(ws);
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('ok');
});

const wss = new WebSocketServer({
  server,
  maxPayload: 4096,
  verifyClient: (info, done) => {
    if (!ALLOWED_ORIGIN) return done(true);
    done(info.origin === ALLOWED_ORIGIN);
  },
});

wss.on('connection', (ws) => {
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data.toString()); } catch { return send(ws, { type: 'error', message: '형식이 올바르지 않아요.' }); }

    if (msg.type === 'join') {
      if (profileOf.has(ws)) return;
      const profile = parseProfile(msg.profile);
      if (!profile) return send(ws, { type: 'error', message: '프로필 정보가 올바르지 않아요.' });
      profileOf.set(ws, profile);
      tryMatch(ws);
      return;
    }

    if (msg.type === 'msg') {
      const other = partnerOf.get(ws);
      if (!other) return send(ws, { type: 'error', message: '연결된 상대가 없어요.' });
      const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, MAX_TEXT) : '';
      if (!text) return;
      const now = Date.now();
      if (lastSentAt.has(ws) && now - lastSentAt.get(ws) < MSG_GAP_MS) return;
      lastSentAt.set(ws, now);
      // 저장하지 않고 상대에게만 바로 전달
      send(other, { type: 'msg', text, t: now });
      return;
    }

    if (msg.type === 'next') {
      if (!profileOf.has(ws)) return;
      endChat(ws, 'next');
      tryMatch(ws);
      return;
    }

    if (msg.type === 'leave') {
      endChat(ws, 'left');
      leaveQueue(ws);
      profileOf.delete(ws); // 다시 시작할 수 있도록 프로필 비움
      return;
    }

    if (msg.type === 'report') {
      // 신고 내용은 저장하지 않고, 대화만 끝냅니다. 실제 서비스에서는 신고 처리 체계가 필요합니다.
      endChat(ws, 'reported');
      leaveQueue(ws);
      return;
    }
  });

  ws.on('close', () => {
    endChat(ws, 'disconnected');
    leaveQueue(ws);
    profileOf.delete(ws);
    lastSentAt.delete(ws);
  });
});

// 오래 기다린 대기자 정리
setInterval(() => {
  const now = Date.now();
  for (const ws of waiting) {
    if (now - (ws.joinedAt || now) > WAIT_LIMIT_MS) {
      waiting.delete(ws);
      send(ws, { type: 'timeout' });
    }
  }
}, 30 * 1000).unref();

server.listen(PORT, () => {
  console.log(`익명 매칭 서버 실행 중: 포트 ${PORT}`);
});

