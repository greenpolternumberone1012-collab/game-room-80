// Сервер игры «Призрак-пожиратель»: одна общая комната, максимум 80 игроков.
import http from 'node:http';
import { WebSocketServer } from 'ws';

const PORT = process.env.PORT || 3000;
const MAX_PLAYERS = 80;
const SNAPSHOT_MS = 125;   // 8 снимков в секунду
const PING_MS = 30000;     // ping каждые 30 секунд
const WW = 5600, WH = 4800; // размер карты (как в клиенте)
const SKINS = new Set(['green', 'red', 'pink', 'blue', 'orange', 'yellow', 'gold', 'psycho', 'fish', 'home', 'pac']);

const players = new Map(); // id -> игрок
let nextId = 1;

const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

// Обычный HTTP-запрос (проверка «живой ли сервер») -> OK
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('OK');
});

const wss = new WebSocketServer({ server, maxPayload: 4096 });

function sendTo(p, obj) {
  if (p.ws.readyState === 1) p.ws.send(JSON.stringify(obj));
}

wss.on('connection', (ws) => {
  // Комната заполнена: сообщаем и закрываем соединение
  if (players.size >= MAX_PLAYERS) {
    ws.send(JSON.stringify({ t: 'full', m: 'Комната заполнена' }));
    ws.close(1013, 'Комната заполнена');
    return;
  }

  const id = nextId++;
  const p = {
    id, ws, x: WW / 2, y: WH / 2, f: 1, sk: 'green', hp: 100,
    nm: 'Игрок ' + id, ac: 0, jx: 0, jy: 0, msgs: 0, hitAt: 0,
  };
  players.set(id, p);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  sendTo(p, { t: 'welcome', id, max: MAX_PLAYERS, n: players.size });

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    if (++p.msgs > 40) return; // не больше 40 сообщений в секунду от одного игрока
    let m;
    try { m = JSON.parse(data.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;

    if (m.t === 'u') { // обновление состояния игрока
      p.x = num(m.x, 0, WW, p.x);
      p.y = num(m.y, 0, WH, p.y);
      p.f = m.f === -1 ? -1 : 1;
      if (SKINS.has(m.sk)) p.sk = m.sk;
      p.hp = num(m.hp, 0, 100, p.hp);
      p.ac = num(m.ac, 0, 1, 0);
      p.jx = num(m.jx, -1, 1, 0);
      p.jy = num(m.jy, -1, 1, 0);
      const nm = String(m.nm || '').replace(/[^\p{L}\p{N}_\- ]/gu, '').slice(0, 16);
      if (nm) p.nm = nm;
    } else if (m.t === 'fx') { // эффект удара: показываем остальным
      const c = typeof m.c === 'string' && /^#[0-9a-f]{3,6}$/i.test(m.c) ? m.c : '#fff';
      const out = JSON.stringify({ t: 'fx', id, x: num(m.x, 0, WW, 0), y: num(m.y, 0, WH, 0), cr: m.cr ? 1 : 0, c });
      for (const o of players.values()) if (o !== p && o.ws.readyState === 1) o.ws.send(out);
    } else if (m.t === 'hit') { // урон другому игроку
      const now = Date.now();
      if (now - p.hitAt < 150) return;
      p.hitAt = now;
      const to = players.get(m.to);
      if (to && to !== p) sendTo(to, { t: 'hit', from: id, d: Math.round(num(m.d, 0, 60, 0)) });
    }
  });

  ws.on('close', () => { players.delete(id); });
  ws.on('error', () => {});
});

// Общий снимок позиций всех игроков — 8 раз в секунду
setInterval(() => {
  if (!players.size) return;
  const list = [];
  for (const p of players.values()) {
    list.push([p.id, Math.round(p.x), Math.round(p.y), p.f, p.sk, Math.round(p.hp), p.nm,
      Math.round(p.ac * 100), Math.round(p.jx * 100), Math.round(p.jy * 100)]);
  }
  const msg = JSON.stringify({ t: 's', n: list.length, p: list });
  for (const p of players.values()) if (p.ws.readyState === 1) p.ws.send(msg);
}, SNAPSHOT_MS);

// Сброс счётчика сообщений раз в секунду
setInterval(() => { for (const p of players.values()) p.msgs = 0; }, 1000);

// Ping каждые 30 секунд; кто не ответил на прошлый ping — отключается
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, PING_MS);

server.listen(PORT, () => console.log('Сервер запущен на порту ' + PORT));
