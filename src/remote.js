// Acesso pelo celular: o MultiTela do PC vira um pequeno servidor na rede de casa.
// O celular abre uma página leve no navegador, vê UMA conta por vez (imagens JPEG só
// quando a tela muda) e manda toques/teclas de volta. O jogo continua rodando no PC.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const DIR = path.join(__dirname, 'remote');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

// Qualidade: largura máxima da imagem, qualidade do JPEG e FPS máximo.
const QUALITY = {
  eco: { w: 720, q: 45, fps: 8 },
  normal: { w: 1080, q: 60, fps: 15 },
  hd: { w: 1600, q: 75, fps: 24 }
};

let hooks = null;      // { publicState, views, site, run, onChange }
let server = null, wss = null, current = { port: 0 };
let client = null;     // só um aparelho por vez: o último que conectar assume
let failures = new Map(); // ip -> { n, until }
const info = { connected: false, device: '', since: 0, error: '' };

function newToken() { return crypto.randomBytes(18).toString('base64url'); }
function sameToken(a, b) {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// Endereços para abrir no celular: rede de casa e, se tiver, Tailscale (fora de casa).
function addresses(port) {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const [p, q] = a.address.split('.').map(Number);
      const tailscale = p === 100 && q >= 64 && q <= 127;
      const lan = p === 10 || (p === 172 && q >= 16 && q <= 31) || (p === 192 && q === 168);
      if (!tailscale && !lan) continue;
      if (/vEthernet|VirtualBox|VMware|WSL|Hyper-V|docker/i.test(name) && !tailscale) continue;
      out.push({ kind: tailscale ? 'tailscale' : 'lan', name, url: `http://${a.address}:${port}` });
    }
  }
  // Rede de casa primeiro (192.168 antes de 10/172).
  return out.sort((a, b) => (a.kind === b.kind ? (b.url.includes('//192.168.') - a.url.includes('//192.168.')) : a.kind === 'lan' ? -1 : 1));
}

function status() {
  const cfg = hooks ? hooks.cfg() : null;
  return {
    running: !!server && current.port > 0,
    port: current.port,
    addresses: server ? addresses(current.port) : [],
    connected: info.connected, device: info.device, since: info.since, error: info.error,
    watching: client && client.id ? client.id : ''
  };
}

function init(h) { hooks = h; }

// Liga/desliga conforme a configuração (chamado sempre que ela muda).
function apply() {
  const cfg = hooks.cfg();
  if (!cfg.on) return stop();
  if (server && current.port === cfg.port) return;
  stop();
  info.error = '';
  const srv = http.createServer(serveFile);
  const ws = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
  srv.on('upgrade', (req, socket, head) => {
    const ip = req.socket.remoteAddress || '';
    const f = failures.get(ip);
    if (f && f.until > Date.now()) { socket.destroy(); return; }
    const u = new URL(req.url, 'http://x');
    if (u.pathname !== '/ws' || !sameToken(u.searchParams.get('t'), hooks.cfg().token)) {
      const n = (f && f.until > Date.now() - 600000 ? f.n : 0) + 1;
      failures.set(ip, { n, until: n >= 5 ? Date.now() + 60000 : 0 }); // 5 erros: 1 min bloqueado
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return;
    }
    failures.delete(ip);
    if (hooks.allowed && !hooks.allowed()) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    ws.handleUpgrade(req, socket, head, (sock) => connect(sock, req));
  });
  srv.on('error', (e) => {
    info.error = e.code === 'EADDRINUSE' ? `A porta ${cfg.port} já está em uso. Troque a porta.` : 'Não deu para ligar: ' + e.message;
    stop(true); hooks.onChange();
  });
  srv.listen(cfg.port, '0.0.0.0', () => { hooks.onChange(); });
  server = srv; wss = ws; current = { port: cfg.port };
}

function stop(keepError) {
  if (client) { try { client.sock.close(1001, 'desligado'); } catch (_) {} endClient(client); }
  if (wss) { for (const c of wss.clients) try { c.terminate(); } catch (_) {} wss.close(); }
  if (server) server.close();
  server = null; wss = null; current = { port: 0 };
  if (!keepError) info.error = '';
}

// Arquivos da página do celular (pasta src/remote). Sem a senha só sai a página "abra pelo QR".
function serveFile(req, res) {
  const u = new URL(req.url, 'http://x');
  let p = u.pathname === '/' ? '/index.html' : u.pathname;
  p = path.normalize(p).replace(/^([/\\])+/, '');
  const file = path.join(DIR, p);
  if (!file.startsWith(DIR + path.sep) || !TYPES[path.extname(file)]) { res.writeHead(404); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)], 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(data);
  });
}

// ---------- Um aparelho conectado ----------
function connect(sock, req) {
  if (client) { try { client.sock.close(4000, 'outro aparelho'); } catch (_) {} endClient(client); }
  const ua = String(req.headers['user-agent'] || '');
  const m = /Android [\d.]+; ([^;)]+)/.exec(ua) || /(iPhone|iPad)/.exec(ua);
  const c = {
    sock, id: '', wc: null, q: QUALITY.normal, maxW: 1080, paused: false,
    latest: null, latestN: 0, sentN: 0, waiting: false, lastSent: 0, timer: null, size: '', down: false
  };
  client = c;
  info.connected = true; info.device = m ? m[1].trim() : 'Navegador'; info.since = Date.now();
  sock.on('message', (data, binary) => { if (!binary) { try { onMessage(c, JSON.parse(String(data))); } catch (_) {} } });
  sock.on('close', () => { if (client === c) endClient(c); });
  sock.on('error', () => {});
  sendJson(c, { type: 'hello', name: os.hostname() });
  sendList(c);
  hooks.onChange();
}

function endClient(c) {
  unwatch(c);
  if (client === c) { client = null; info.connected = false; info.device = ''; hooks.onChange(); }
}

function sendJson(c, obj) { if (c.sock.readyState === 1) c.sock.send(JSON.stringify(obj)); }

// Lista de contas (pequena): nome, jogo e situação.
function accounts() {
  const st = hooks.publicState();
  return st.sites.filter((s) => s.url).map((s) => ({
    id: s.id, name: s.name, game: s.game, running: !!s.running, minimized: !!s.minimized,
    warn: !s.running ? '' : s.reconnect || s.watch || (/pausado|não passou|proxy vazia/i.test(s.loginStatus || '') ? s.loginStatus : '') || (st.crashed.includes(s.id) ? 'A página travou' : ''),
    keep: !!(s.keepAlive && s.keepAlive.on), solo: st.soloId === s.id, muted: !!s.muted
  }));
}
let lastList = '';
function sendList(c) {
  const list = accounts();
  lastList = JSON.stringify(list);
  sendJson(c, { type: 'list', accounts: list, watching: c.id });
}
// O app mudou algo (conta caiu, entrou em espera...): avisa o celular se a lista mudou.
function stateChanged() {
  if (!client) return;
  const j = JSON.stringify(accounts());
  if (j !== lastList) sendList(client);
  // Conta aberta no celular foi para a espera ou voltou: troca a fonte da imagem.
  if (client.id) {
    const v = hooks.views.get(client.id);
    const wc = v && !v.webContents.isDestroyed() ? v.webContents : null;
    if (wc !== client.wc) { unwatch(client, true); watch(client, client.id); }
  }
}

async function onMessage(c, m) {
  switch (m.type) {
    case 'watch':
      c.maxW = Math.max(320, Math.min(2400, Number(m.maxW) || 1080));
      c.q = QUALITY[m.quality] || QUALITY.normal;
      if (m.id !== c.id) { unwatch(c); watch(c, String(m.id || '')); } else { c.size = ''; pushNow(c); }
      break;
    case 'quality': c.q = QUALITY[m.quality] || c.q; c.size = ''; pushNow(c); break;
    case 'ack': c.waiting = false; pump(c); break;
    case 'pause': c.paused = !!m.on; if (!c.paused) pushNow(c); hooks.onChange(); break;
    case 'pointer': pointer(c, m); break;
    case 'wheel': wheel(c, m); break;
    case 'text': text(c, String(m.text || '').slice(0, 200)); break;
    case 'key': key(c, String(m.key || '')); break;
    case 'cmd': {
      const id = String(m.id || c.id);
      const allowed = { reload: 1, standby: 1, open: 1, solo: 1, mute: 1, keepAlive: 1, minimize: 1 };
      if (!allowed[m.name] || !hooks.site(id)) return;
      const args = m.name === 'keepAlive' ? { id, on: !!m.on } : { id };
      await hooks.run(m.name, args);
      sendList(c);
      break;
    }
  }
}

// ---------- Imagem da conta ----------
function watch(c, id) {
  c.id = id;
  const v = hooks.views.get(id);
  if (!v || v.webContents.isDestroyed()) { c.wc = null; sendJson(c, { type: 'nosignal', id }); hooks.onChange(); return; }
  const wc = v.webContents;
  c.wc = wc; c.view = v; c.size = ''; c.latest = null; c.latestN = 0; c.sentN = 0; c.waiting = false;
  try {
    // Só chega imagem quando a tela do jogo muda: jogo parado = quase zero de internet.
    wc.beginFrameSubscription(false, (img) => { if (client === c && c.wc === wc) { c.lastFrame = Date.now(); c.latest = img; c.latestN++; pump(c); } });
  } catch (_) {}
  pushNow(c);
  // Garantia: com o PC minimizado/na bandeja o Windows pode parar de desenhar a conta.
  // Se a imagem parar, tira fotos (no máx. 5 por segundo) e só manda se algo mudou.
  c.lastFrame = Date.now();
  clearInterval(c.poll);
  c.poll = setInterval(async () => {
    if (client !== c || c.wc !== wc || wc.isDestroyed() || c.paused || c.waiting || c.polling) return;
    if (Date.now() - c.lastFrame < 1500) return;
    c.polling = true;
    try {
      const img = await wc.capturePage(undefined, { stayHidden: true });
      if (!img.isEmpty() && client === c && c.wc === wc) {
        const sig = img.resize({ width: 32, quality: 'good' }).toBitmap();
        if (!c.sig || !sig.equals(c.sig)) { c.sig = sig; c.latest = img; c.latestN++; pump(c); }
      }
    } catch (_) {}
    c.polling = false;
  }, 1000 / Math.min(5, c.q.fps));
  hooks.onChange();
}
function unwatch(c, keepId) {
  if (c.wc && !c.wc.isDestroyed()) { try { c.wc.endFrameSubscription(); } catch (_) {} }
  clearTimeout(c.timer); c.timer = null;
  clearInterval(c.poll); c.poll = null; c.sig = null;
  c.wc = null; c.view = null; c.latest = null;
  if (!keepId) c.id = '';
}
// Primeira imagem (ou depois de trocar qualidade): tira uma foto na hora.
async function pushNow(c) {
  if (!c.wc || c.wc.isDestroyed()) return;
  try {
    const img = await c.wc.capturePage();
    if (client !== c || !c.wc || img.isEmpty()) return;
    c.latest = img; c.latestN++; c.waiting = false; pump(c);
  } catch (_) {}
}
// Manda a imagem mais nova quando o celular terminou de desenhar a anterior (não acumula atraso).
function pump(c) {
  if (c.paused || c.waiting || !c.latest || c.latestN === c.sentN || c.sock.readyState !== 1) return;
  const wait = c.lastSent + 1000 / c.q.fps - Date.now();
  if (wait > 0) { if (!c.timer) c.timer = setTimeout(() => { c.timer = null; pump(c); }, wait); return; }
  let img = c.latest;
  c.sentN = c.latestN;
  const sz = img.getSize();
  const w = Math.min(sz.width, c.maxW, c.q.w);
  if (w < sz.width) img = img.resize({ width: w, quality: 'good' });
  const out = img.getSize();
  const key = `${out.width}x${out.height}`;
  if (key !== c.size) { c.size = key; sendJson(c, { type: 'size', w: out.width, h: out.height }); }
  const jpg = img.toJPEG(c.q.q);
  c.waiting = true; c.lastSent = Date.now();
  c.sock.send(jpg, { binary: true });
  // Celular sumiu sem avisar: depois de 4 s sem resposta manda de novo.
  setTimeout(() => { if (c.waiting && Date.now() - c.lastSent >= 3900) { c.waiting = false; pump(c); } }, 4000);
}

// ---------- Toques e teclas ----------
// Posição relativa (0–1) dentro da imagem -> ponto na tela da conta no PC.
function point(c, m) {
  const b = c.view.getBounds();
  const x = Math.max(0, Math.min(1, Number(m.x) || 0)), y = Math.max(0, Math.min(1, Number(m.y) || 0));
  // Coordenadas da tela da conta (já contam o zoom da página).
  return { x: Math.round(x * b.width), y: Math.round(y * b.height) };
}
function pointer(c, m) {
  if (!c.wc || c.wc.isDestroyed()) return;
  const p = point(c, m);
  const button = m.button === 'right' ? 'right' : 'left';
  if (m.kind === 'down') {
    c.down = true;
    c.wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
    c.wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button, clickCount: 1 });
  } else if (m.kind === 'move') {
    c.wc.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y, modifiers: c.down ? ['leftButtonDown'] : [] });
  } else if (m.kind === 'up') {
    c.down = false;
    c.wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button, clickCount: 1 });
  }
}
function wheel(c, m) {
  if (!c.wc || c.wc.isDestroyed()) return;
  const p = point(c, m);
  const dy = Math.max(-2000, Math.min(2000, Number(m.dy) || 0)), dx = Math.max(-2000, Math.min(2000, Number(m.dx) || 0));
  c.wc.sendInputEvent({ type: 'mouseWheel', x: p.x, y: p.y, deltaX: -dx, deltaY: -dy, canScroll: true });
}
function text(c, t) {
  if (!c.wc || c.wc.isDestroyed()) return;
  for (const ch of t) {
    // Letras e números: tecla completa (alguns jogos só ouvem keydown). Resto: só o caractere.
    const plain = /^[a-zA-Z0-9]$/.test(ch);
    if (plain) c.wc.sendInputEvent({ type: 'keyDown', keyCode: ch });
    c.wc.sendInputEvent({ type: 'char', keyCode: ch });
    if (plain) c.wc.sendInputEvent({ type: 'keyUp', keyCode: ch });
  }
}
const KEYS = { Backspace: 'Backspace', Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Space: 'Space', Up: 'Up', Down: 'Down', Left: 'Left', Right: 'Right', Delete: 'Delete', Shift: 'Shift' };
function key(c, k) {
  if (!c.wc || c.wc.isDestroyed() || !KEYS[k]) return;
  c.wc.sendInputEvent({ type: 'keyDown', keyCode: KEYS[k] });
  if (k === 'Enter') c.wc.sendInputEvent({ type: 'char', keyCode: '\r' });
  c.wc.sendInputEvent({ type: 'keyUp', keyCode: KEYS[k] });
}

function watchingId() { return client && client.id && !client.paused ? client.id : ''; }

module.exports = { watchingId, init, apply, stop, status, stateChanged, newToken, addresses };
