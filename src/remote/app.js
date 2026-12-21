// MultiTela no celular: mostra UMA conta que roda no PC e manda toques/teclas para ela.
'use strict';
const $ = (id) => document.getElementById(id);
const store = { get: (k, d) => { try { const v = localStorage.getItem('mt.' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } }, set: (k, v) => { try { localStorage.setItem('mt.' + k, JSON.stringify(v)); } catch (_) {} } };

// O código vem no QR depois do "#": não vai para o servidor em pedidos comuns e some da barra.
if (location.hash.length > 10) { store.set('token', location.hash.slice(1)); history.replaceState(null, '', location.pathname); }
const token = store.get('token', '');

const canvas = $('screen'), ctx = canvas.getContext('2d', { alpha: false });
let ws = null, retry = 0, accounts = [], watching = store.get('watching', ''), frameW = 16, frameH = 9;
let quality = store.get('quality', '');
if (!quality) {
  const c = navigator.connection || {};
  quality = c.saveData || c.type === 'cellular' || /2g|3g/.test(c.effectiveType || '') ? 'eco' : 'normal';
}
let rightNext = false, lastWarn = '', bytes = 0, frames = 0;

// ---------- Conexão ----------
function connect() {
  if (!token) { cover('Leia o QR do PC', 'No MultiTela do PC: Configurações → Acesso pelo celular. Aponte a câmera do celular para o QR.'); return; }
  cover('Conectando ao PC…', 'O MultiTela precisa estar aberto no PC e o celular na mesma rede (ou no Tailscale).');
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?t=${encodeURIComponent(token)}`);
  ws.binaryType = 'blob';
  let opened = false;
  ws.onopen = () => { opened = true; retry = 0; };
  ws.onmessage = (e) => (typeof e.data === 'string' ? onJson(JSON.parse(e.data)) : onFrame(e.data));
  ws.onclose = (e) => {
    ws = null;
    document.body.classList.remove('live');
    if (e.code === 4000) { cover('Aberto em outro aparelho', 'Outro celular ou navegador assumiu a conexão.', 'Conectar de novo', connect); return; }
    if (!opened && retry >= 2) cover('Não conectou', 'Confira se o MultiTela está aberto no PC, com "Acesso pelo celular" ligado, e se o código ainda é o mesmo (se trocou, leia o QR de novo).');
    retry++;
    setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(retry, 4)));
  };
}
function send(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }

function onJson(m) {
  if (m.type === 'hello') { $('pcName').textContent = '· ' + m.name; }
  if (m.type === 'list') {
    accounts = m.accounts;
    renderList();
    const cur = accounts.find((a) => a.id === watching);
    if (!cur) {
      const first = accounts.find((a) => a.running) || accounts[0];
      if (accounts.length === 1 || (first && !watching)) watch(first.id);
      else { cover('Escolha uma conta', 'Toque para ver a lista de contas do PC.', 'Escolher conta', () => openSheet('sheet')); }
    } else if (m.watching !== watching) watch(watching);
    renderHead();
  }
  if (m.type === 'size') { frameW = m.w; frameH = m.h; canvas.width = m.w; canvas.height = m.h; layout(); }
  if (m.type === 'nosignal') {
    const a = accounts.find((x) => x.id === m.id);
    cover(a ? a.name : 'Conta', a && !a.running ? 'Está em espera no PC.' : 'Sem imagem agora.', a && !a.running ? 'Abrir o jogo' : '', () => cmd('open'));
  }
}

async function onFrame(blob) {
  bytes += blob.size; frames++;
  try {
    const bmp = await createImageBitmap(blob);
    if (bmp.width !== canvas.width || bmp.height !== canvas.height) { canvas.width = frameW = bmp.width; canvas.height = frameH = bmp.height; layout(); }
    ctx.drawImage(bmp, 0, 0);
    bmp.close && bmp.close();
    document.body.classList.add('live');
  } catch (_) {}
  send({ type: 'ack' });
}

function watch(id) {
  if (!id) return;
  watching = id; store.set('watching', id);
  send({ type: 'watch', id, quality, maxW: Math.round(Math.max(screen.width, screen.height) * Math.min(2, devicePixelRatio || 1)) });
  renderHead(); renderList();
}
function cmd(name, extra) { send({ type: 'cmd', name, id: watching, ...(extra || {}) }); }

// Uso de internet (aprox.), atualizado a cada 2 s.
setInterval(() => {
  $('net').textContent = document.body.classList.contains('live') && frames ? `${(bytes / 2048).toFixed(0)} KB/s · ${(frames / 2).toFixed(0)} fps` : '';
  bytes = 0; frames = 0;
}, 2000);

// ---------- Tela cheia / economia ----------
function cover(title, text, btn, fn) {
  document.body.classList.remove('live');
  $('coverTitle').textContent = title; $('coverText').textContent = text || '';
  const b = $('coverBtn'); b.hidden = !btn; b.textContent = btn || ''; b.onclick = fn || null;
}
document.addEventListener('visibilitychange', () => send({ type: 'pause', on: document.hidden }));

// ---------- Topo, aviso e listas ----------
function renderHead() {
  const a = accounts.find((x) => x.id === watching);
  $('title').textContent = a ? a.name : 'MultiTela';
  $('dot').className = 'dot ' + (!a ? '' : !a.running ? 'off' : a.warn ? 'warn' : 'ok');
  const w = a && a.warn ? a.warn : '';
  $('warn').hidden = !w; $('warnText').textContent = w;
  if (w && w !== lastWarn && store.get('vibe', true) && navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 400]);
  lastWarn = w;
  $('optKeep').checked = !!(a && a.keep);
  $('optMute').checked = !!(a && a.muted);
  $('standbyBtn').textContent = a && a.running ? 'Pôr em espera' : 'Abrir o jogo';
  $('standbyBtn').dataset.cmd = a && a.running ? 'standby' : 'open';
  document.querySelector('[data-cmd="solo"]').classList.toggle('on', !!(a && a.solo));
  for (const b of document.querySelectorAll('#quality button')) b.classList.toggle('on', b.dataset.q === quality);
}
function renderList() {
  const ul = $('list'); ul.replaceChildren();
  let game = null;
  for (const a of accounts) {
    if (a.game !== game) { game = a.game; const g = document.createElement('li'); g.className = 'g'; g.textContent = game; ul.append(g); }
    const li = document.createElement('li');
    li.className = 'acc' + (a.id === watching ? ' sel' : '');
    li.innerHTML = '<i class="dot"></i><div class="t"><div class="n"></div><div class="s"></div></div>';
    li.querySelector('.dot').className = 'dot ' + (!a.running ? 'off' : a.warn ? 'warn' : 'ok');
    li.querySelector('.n').textContent = a.name;
    const s = li.querySelector('.s');
    s.textContent = !a.running ? 'Em espera' : a.warn || (a.keep ? 'Rodando · anti-AFK' : 'Rodando');
    if (a.warn) s.classList.add('w');
    if (!a.running) {
      const b = document.createElement('button'); b.textContent = 'Abrir';
      b.onclick = (e) => { e.stopPropagation(); send({ type: 'cmd', name: 'open', id: a.id }); watch(a.id); closeSheets(); };
      li.append(b);
    }
    li.onclick = () => { watch(a.id); closeSheets(); };
    ul.append(li);
  }
}
function openSheet(id) { closeSheets(); $(id).hidden = false; wake(); }
function closeSheets() { $('sheet').hidden = true; $('more').hidden = true; }
$('pick').onclick = () => ($('sheet').hidden ? openSheet('sheet') : closeSheets());

// ---------- Botões ----------
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd],[data-act],[data-q]');
  if (!b) return;
  if (b.dataset.cmd) { cmd(b.dataset.cmd); if (b.closest('.sheet')) closeSheets(); }
  if (b.dataset.q) { quality = b.dataset.q; store.set('quality', quality); send({ type: 'quality', quality }); renderHead(); }
  const act = b.dataset.act;
  if (act === 'more') $('more').hidden ? openSheet('more') : closeSheets();
  if (act === 'right') { rightNext = !rightNext; b.classList.toggle('on', rightNext); }
  if (act === 'keyboard') { const k = $('kbd'); k.value = ''; prevText = ''; k.focus(); }
});
$('optKeep').onchange = (e) => cmd('keepAlive', { on: e.target.checked });
$('optMute').onchange = () => cmd('mute');
$('optVibe').checked = store.get('vibe', true);
$('optVibe').onchange = (e) => store.set('vibe', e.target.checked);
$('fullBtn').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else { await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); try { await screen.orientation.lock('landscape'); } catch (_) {} }
  } catch (_) {}
  closeSheets();
};

// ---------- Barras somem sozinhas ----------
let idleT = 0;
function wake() { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => { if ($('sheet').hidden && $('more').hidden && document.activeElement !== $('kbd')) document.body.classList.add('idle'); }, 4000); }
wake();

// ---------- Encaixe da imagem + zoom com pinça ----------
let fit = 1, zoom = 1, panX = 0, panY = 0;
function layout() {
  const W = innerWidth, H = innerHeight;
  fit = Math.min(W / frameW, H / frameH);
  canvas.style.width = Math.round(frameW * fit) + 'px';
  canvas.style.height = Math.round(frameH * fit) + 'px';
  clampPan(); applyCam();
}
function clampPan() {
  // Com zoom, dá para arrastar até a borda da imagem encostar na borda da tela.
  const lx = Math.max(0, (frameW * fit * zoom - innerWidth) / 2), ly = Math.max(0, (frameH * fit * zoom - innerHeight) / 2);
  panX = Math.max(-lx, Math.min(lx, panX));
  panY = Math.max(-ly, Math.min(ly, panY));
}
function applyCam() {
  const w = frameW * fit, h = frameH * fit;
  $('cam').style.transform = `translate(${panX - (w * zoom - w) / 2}px, ${panY - (h * zoom - h) / 2}px) scale(${zoom})`;
}
addEventListener('resize', layout);

// Posição do dedo -> 0..1 dentro da imagem.
function rel(x, y) {
  const r = canvas.getBoundingClientRect();
  return { x: (x - r.left) / r.width, y: (y - r.top) / r.height };
}

// ---------- Toques ----------
// Um dedo = mouse (toque = clique, arrastar = arrastar). Dois dedos = pinça/arrastar a imagem
// (com zoom) ou rolar a página (sem zoom).
const touches = new Map();
let mode = '', downAt = null, startT = 0, holdT = 0, pinch = null, lastWheel = null;
const stage = $('stage');
stage.addEventListener('pointerdown', (e) => {
  wake();
  if (!$('sheet').hidden || !$('more').hidden) { closeSheets(); return; }
  stage.setPointerCapture(e.pointerId);
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 1) {
    mode = 'wait'; downAt = { x: e.clientX, y: e.clientY }; startT = Date.now();
    // Espera um instante para saber se vem o segundo dedo (pinça) antes de clicar.
    clearTimeout(holdT); holdT = setTimeout(() => { if (mode === 'wait') startMouse(); }, 70);
  } else if (touches.size === 2) {
    if (mode === 'mouse') endMouse(true);
    clearTimeout(holdT);
    mode = 'two';
    const [a, b] = [...touches.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, zoom, panX, panY, moved: 0 };
  }
});
function startMouse() {
  mode = 'mouse';
  const p = rel(downAt.x, downAt.y);
  send({ type: 'pointer', kind: 'down', ...p, button: rightNext ? 'right' : 'left' });
}
function endMouse(cancel) {
  const t = [...touches.values()][0] || downAt;
  const p = rel(t.x, t.y);
  send({ type: 'pointer', kind: 'up', ...p, button: rightNext ? 'right' : 'left' });
  if (rightNext && !cancel) { rightNext = false; document.querySelector('[data-act="right"]').classList.remove('on'); }
}
stage.addEventListener('pointermove', (e) => {
  if (!touches.has(e.pointerId)) return;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (mode === 'wait' && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) { clearTimeout(holdT); startMouse(); }
  if (mode === 'mouse') send({ type: 'pointer', kind: 'move', ...rel(e.clientX, e.clientY) });
  if (mode === 'two' && touches.size >= 2) {
    const [a, b] = [...touches.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    const ratio = d / pinch.d;
    if (pinch.zoom > 1.01 || Math.abs(ratio - 1) > 0.08 || pinch.zooming) {
      pinch.zooming = true;
      zoom = Math.max(1, Math.min(5, pinch.zoom * ratio));
      panX = pinch.panX + (cx - pinch.cx); panY = pinch.panY + (cy - pinch.cy);
      if (zoom === 1) { panX = 0; panY = 0; }
      clampPan(); applyCam();
    } else {
      // Sem zoom: dois dedos rolam a página do jogo.
      const dy = cy - (lastWheel ? lastWheel.y : pinch.cy), dx = cx - (lastWheel ? lastWheel.x : pinch.cx);
      lastWheel = { x: cx, y: cy };
      if (Math.abs(dy) + Math.abs(dx) > 1) send({ type: 'wheel', ...rel(cx, cy), dx: dx * 2, dy: dy * 2 });
    }
  }
});
function up(e) {
  if (!touches.has(e.pointerId)) return;
  touches.delete(e.pointerId);
  if (mode === 'wait') { clearTimeout(holdT); startMouse(); setTimeout(() => endMouse(), 40); mode = ''; return; }
  if (mode === 'mouse') { endMouse(); mode = ''; }
  if (mode === 'two' && touches.size === 0) { mode = ''; pinch = null; lastWheel = null; }
}
stage.addEventListener('pointerup', up);
stage.addEventListener('pointercancel', up);
stage.addEventListener('contextmenu', (e) => e.preventDefault());
// Dois toques rápidos com dois dedos: volta o zoom.
let lastTwo = 0;
stage.addEventListener('touchend', (e) => {
  if (e.touches.length === 0 && e.changedTouches.length === 2) {
    if (Date.now() - lastTwo < 350) { zoom = 1; panX = panY = 0; applyCam(); }
    lastTwo = Date.now();
  }
});

// ---------- Teclado do celular ----------
// O teclado do Android nem sempre manda as teclas certas: compara o texto antes/depois.
const kbd = $('kbd');
let prevText = '';
kbd.addEventListener('input', () => {
  const v = kbd.value;
  let i = 0;
  while (i < prevText.length && i < v.length && prevText[i] === v[i]) i++;
  for (let n = prevText.length - i; n > 0; n--) send({ type: 'key', key: 'Backspace' });
  if (v.length > i) send({ type: 'text', text: v.slice(i) });
  prevText = v;
  if (v.length > 60) { kbd.value = ''; prevText = ''; }
});
kbd.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); send({ type: 'key', key: 'Enter' }); kbd.value = ''; prevText = ''; }
  else if (e.key === 'Backspace' && !kbd.value) send({ type: 'key', key: 'Backspace' });
  else if (e.key === 'Tab') { e.preventDefault(); send({ type: 'key', key: 'Tab' }); }
});
kbd.addEventListener('blur', () => { kbd.value = ''; prevText = ''; wake(); });

layout();
renderHead();
connect();
