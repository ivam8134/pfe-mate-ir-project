const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const L = require('./lib'), PR = require('./providers'); const E = process.env;
const PORT = +E.PORT || 3000, MAX = +E.MAX_ACTIVE || 3, DB = path.join(__dirname, 'data', 'sessions.json');
const sessions = new Map(), queue = [], hits = new Map(); let active = 0;
try { for (const s of JSON.parse(fs.readFileSync(DB))) { if (s.status !== 'done') { s.status = 'error'; s.error = 'Server restarted during research'; } sessions.set(s.id, s); } } catch {}
let t; const save = () => { clearTimeout(t); t = setTimeout(() => { fs.mkdirSync(path.dirname(DB), { recursive: true }); fs.writeFileSync(DB, JSON.stringify([...sessions.values()].map(({ clients, emit, ...r }) => r))); }, 500); };
const pub = ({ clients, emit, ...r }) => r;
function start(s) {
  active++; s.clients = s.clients || new Set();
  s.emit = () => { s.v++; const d = `data:${JSON.stringify(pub(s))}\n\n`; s.clients.forEach((c) => c.write(d)); save(); };
  L.orchestrate(s).catch((e) => { console.error(`[${s.id}]`, e.message); s.status = 'error'; s.error = e.message; s.emit(); })
    .finally(() => { active--; const n = queue.shift(); if (n) start(n); });
}
function enqueue(input, mode) {
  const s = L.newSession(crypto.randomBytes(6).toString('hex'), input, mode); s.clients = new Set(); s.emit = () => { s.v++; const d = `data:${JSON.stringify(pub(s))}\n\n`; s.clients.forEach((c) => c.write(d)); save(); };
  sessions.set(s.id, s);
  if (active < MAX) start(s); else { queue.push(s); s.log.push({ t: Date.now(), text: 'Queued: waiting for a free slot' }); }
  return s;
}
const clean = (v, n) => String(v ?? '').trim().slice(0, n);
function validate(b) {
  const i = { title: clean(b.title, 150), description: clean(b.description, 1500), field: clean(b.field, 100) };
  for (const k of ['languages', 'technologies', 'hardware', 'duration', 'objectives', 'questions']) i[k] = clean(b[k], 500);
  if (i.title.length < 5) return 'Title must be at least 5 characters.';
  if (i.description.length < 20) return 'Description must be at least 20 characters.';
  if (!i.field) return 'Academic field is required.';
  return i;
}
const json = (res, c, o) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = (req) => new Promise((ok, no) => { let d = ''; req.on('data', (c) => { d += c; if (d.length > 20000) { req.destroy(); no(); } }); req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch { no(); } }); });
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  try {
    if (p === '/api/config') return json(res, 200, { publicUrl: E.PUBLIC_URL || '', realAvailable: PR.configured(), provider: PR.provider(), active, queued: queue.length, max: MAX });
    if (p === '/api/sessions' && req.method === 'POST') {
      const ip = req.socket.remoteAddress, now = Date.now(), h = (hits.get(ip) || []).filter((x) => now - x < 60000);
      if (h.length >= 8) return json(res, 429, { error: 'Too many submissions. Wait a minute and retry.' });
      hits.set(ip, [...h, now]);
      const b = await body(req), i = validate(b); if (typeof i === 'string') return json(res, 400, { error: i });
      const mode = b.mode === 'real' ? 'real' : 'demo';
      if (mode === 'real' && !PR.configured()) return json(res, 400, { error: `Real AI mode is not configured for provider "${PR.provider()}". See the health page and .env. You can use demo mode instead.`, canDemo: true });
      return json(res, 201, { id: enqueue(i, mode).id });
    }
    if (p === '/api/health') return json(res, 200, await PR.health());
    let m = p.match(/^\/api\/sessions\/([a-f0-9]{12})(\/events|\/ask|\/pause|\/resume)?$/);
    if (m) {
      const s = sessions.get(m[1]); if (!s) return json(res, 404, { error: 'Session not found' });
      if (m[2] === '/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(`data:${JSON.stringify(pub(s))}\n\n`); s.clients = s.clients || new Set(); s.clients.add(res);
        const ka = setInterval(() => res.write(': ka\n\n'), 20000); req.on('close', () => { clearInterval(ka); s.clients.delete(res); }); return;
      }
      if (m[2] === '/pause' || m[2] === '/resume') { s.paused = m[2] === '/pause'; s.log.push({ t: Date.now(), text: s.paused ? 'Workflow paused (running tasks will finish)' : 'Workflow resumed' }); s.emit && s.emit(); return json(res, 200, { paused: s.paused }); }
      if (m[2] === '/ask') {
        if (!s.report) return json(res, 409, { error: 'Report not ready' });
        const b = await body(req), q = clean(b.question, 500); if (!q) return json(res, 400, { error: 'Question required' });
        try { return json(res, 200, { answer: await L.ask(s, clean(b.section, 20), q) }); } catch (e) { return json(res, 502, { error: e.message }); }
      }
      return json(res, 200, pub(s));
    }
    if (p.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
    const f = path.join(__dirname, 'public', p === '/' ? 'index.html' : p);
    if (!f.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end(fs.readFileSync(path.join(__dirname, 'public', 'index.html'))); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
  } catch (e) { console.error(e); if (!res.headersSent) json(res, 400, { error: 'Bad request' }); }
});
if (require.main === module) server.listen(PORT, '0.0.0.0', () => console.log(`PFE MATE on :${PORT} | public URL: ${E.PUBLIC_URL || '(set PUBLIC_URL)'} | real AI: ${!!E.OPENAI_API_KEY}`));
module.exports = { server, sessions, enqueue };
