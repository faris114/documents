// Stamp It! live server — no database, no dependencies.
// Serves the game (/), the teacher screen (/teacher), and a live feed (/api/events).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PIN = process.env.TEACHER_PIN || '1234';
const MAX_PLAYERS = 300;
const TOTAL = 4; // number of documents in the game

let round = 1;
let players = new Map(); // id -> {name, step, score, right, trap, done, best, t}
const clients = new Set();

const pages = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/teacher': 'teacher.html',
  '/teacher.html': 'teacher.html',
};

function state() {
  const list = [...players.values()].map(p => ({
    id: p.id, name: p.name, step: p.step, score: p.score, right: p.right,
    trap: p.trap, done: p.done, best: p.best,
  }));
  list.sort((a, b) => (b.best - a.best) || (b.score - a.score) || a.name.localeCompare(b.name, 'he'));
  return { round, total: TOTAL, players: list };
}

let pending = null;
function broadcast() {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    const msg = `data: ${JSON.stringify(state())}\n\n`;
    for (const res of clients) res.write(msg);
  }, 250);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 2000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch { resolve({}); } });
  });
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
const cleanName = s => String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 20);

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');

  if (req.method === 'GET' && pages[url.pathname]) {
    fs.readFile(path.join(__dirname, pages[url.pathname]), (err, buf) => {
      if (err) { res.writeHead(500); return res.end('missing file'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(buf);
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`retry: 2000\ndata: ${JSON.stringify(state())}\n\n`);
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true });

  if (req.method === 'POST' && url.pathname === '/api/join') {
    const b = await readBody(req);
    const name = cleanName(b.name);
    if (!name) return json(res, 400, { error: 'name' });
    if (players.size >= MAX_PLAYERS) return json(res, 429, { error: 'full' });
    const id = crypto.randomBytes(8).toString('hex');
    players.set(id, { id, name, step: 0, score: 0, right: 0, trap: null, done: false, best: 0, t: Date.now() });
    broadcast();
    return json(res, 200, { id, round });
  }

  if (req.method === 'POST' && url.pathname === '/api/progress') {
    const b = await readBody(req);
    const p = players.get(String(b.id || ''));
    if (!p) return json(res, 404, { error: 'unknown' });
    if (b.restart) { p.step = 0; p.score = 0; p.right = 0; p.trap = null; p.done = false; }
    else {
      p.step = num(b.step, 0, TOTAL);
      p.score = num(b.score, 0, 5000);
      p.right = num(b.right, 0, TOTAL);
      if (b.trap === true || b.trap === false) p.trap = b.trap;
      p.done = !!b.done;
      if (p.done) p.best = Math.max(p.best, p.score);
    }
    p.t = Date.now();
    broadcast();
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && url.pathname === '/api/reset') {
    const b = await readBody(req);
    if (String(b.pin || '') !== PIN) return json(res, 403, { error: 'pin' });
    players = new Map();
    round++;
    broadcast();
    return json(res, 200, { ok: true, round });
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

// Keep live connections open through proxies.
setInterval(() => { for (const res of clients) res.write(': ping\n\n'); }, 20000);

server.listen(PORT, () => console.log(`Stamp It! live on port ${PORT}`));
