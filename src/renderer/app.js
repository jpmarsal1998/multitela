'use strict';
/* global multitela */
const $ = (id) => document.getElementById(id);
const cmd = (name, args) => multitela.cmd(name, args);

let state = null;
let panes = { mode: 'grade', panes: [], left: 354, top: 48 };
let memory = { perSite: {}, total: 0 };
let update = { state: 'idle', version: '' };
const items = new Map(); // id -> <li>
const groups = new Map(); // jogo -> <li class="group">
let editingId = null; // conta aberta no editor
let selectedId = null; // conta selecionada (moldura colorida no painel)
let page = 'list'; // list | add | editor | settings | alerts
let filter = 'all'; // all | playing | warn
let query = '';
let cmdIndex = 0;

const siteById = (id) => state.sites.find((s) => s.id === id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const icon = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.append(u); return s; };
const setIcon = (btn, name) => { const u = btn.querySelector('use'); if (u && u.getAttribute('href') !== '#i-' + name) u.setAttribute('href', '#i-' + name); };
const mb = (n) => (n >= 1024 ? (n / 1024).toFixed(1).replace('.', ',') + ' GB' : n + ' MB');

// ---------- Estado de cada conta ----------
function warnOf(s) {
  if (!s.running) return '';
  if (s.reconnect) return s.reconnect;
  if (s.watch) return s.watch;
  if (/pausado|não passou|proxy vazia/i.test(s.loginStatus || '')) {
    return /proxy/i.test(s.loginStatus) ? 'Senha do proxy vazia' : /pausado/i.test(s.loginStatus) ? 'Login automático pausado' : 'Login não passou';
  }
  if (state.crashed.includes(s.id)) return 'A página travou';
  return '';
}
function status(s) {
  if (!s.running) return { text: 'Em espera', cls: 'off' };
  const w = warnOf(s);
  if (w) return { text: w, cls: 'warn' };
  if (s.minimized) return { text: 'Minimizado', cls: 'min' };
  if (!s.active) return { text: 'Fora da tela', cls: 'off' };
  return { text: 'Jogo aberto', cls: '' };
}
const isPlaying = (s) => s.running && state.running.includes(s.id);

function slotOf(id) {
  const p = panes.panes.find((x) => x.id === id);
  return p && p.slot ? p.slot : null;
}
function currentGame() {
  const g = state.viewGame;
  return g && state.sites.some((s) => s.game === g) ? g : '';
}
function games() { return [...new Set(state.sites.map((s) => s.game))]; }
function layoutOf(game) {
  const l = state.gameLayout?.[game];
  return ['grade', 'destaque', 'janelas'].includes(l) ? l : state.layout;
}
function viewMode() { return currentGame() ? layoutOf(currentGame()) : state.layout; }
function visibleSites() { const g = currentGame(); return state.sites.filter((s) => !g || s.game === g); }

// Linha de baixo da conta na lista: onde está e quanto gasta.
function subline(s) {
  const st = status(s);
  if (st.cls === 'warn') return { warn: st.text };
  if (!s.running) return { text: 'Em espera · clique para abrir' };
  if (s.live && s.live.label) return { text: s.live.label };
  const parts = [];
  if (s.minimized) parts.push('Minimizado');
  else if (!s.active) parts.push('Fora da tela');
  else if (layoutOf(s.game) === 'janelas') parts.push('Janela');
  else if (slotOf(s.id)) parts.push('Painel ' + slotOf(s.id));
  else if (currentGame() && s.game !== currentGame()) parts.push('2º plano');
  else parts.push('Abrindo…');
  const m = memory.perSite[s.id];
  if (m && state.running.includes(s.id)) parts.push(mb(m));
  const f = memory.fps?.[s.id];
  if (f) parts.push(f + ' fps');
  return { text: parts.join(' · ') };
}

// ---------- Cores e iniciais ----------
function initials(name) {
  const w = String(name).replace(/\.(com|io|net|org|gg|br|app|online)\b.*$/i, '').replace(/[^\p{L}\p{N}\s._-]+/gu, ' ').split(/[\s._-]+/).filter(Boolean);
  return ((w[0] || '?')[0] + (w[1] ? w[1][0] : (w[0] || '')[1] || '')).toUpperCase();
}
function hue(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
const tint = (name, l = 38) => `hsl(${hue(name)} 45% ${l}%)`;

// ---------- Barra de jogos ----------
const railBtns = new Map();
function renderRail() {
  const gs = games();
  const cur = currentGame();
  const out = [];
  for (const game of gs) {
    let b = railBtns.get(game);
    if (!b) {
      b = el('button', 'gbtn');
      b.addEventListener('click', () => { cmd('viewGame', { value: b.dataset.game }); showPage('list'); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); gameMenu(b.dataset.game); });
      railBtns.set(game, b);
    }
    b.dataset.game = game;
    const sites = state.sites.filter((s) => s.game === game);
    const playing = sites.filter(isPlaying).length;
    const warn = sites.some((s) => warnOf(s));
    b.title = `${game} — ${playing} jogando · ${sites.length} conta${sites.length === 1 ? '' : 's'}`;
    const ic = state.gameIcons?.[game];
    const key = (ic || initials(game)) + '|' + playing + '|' + warn;
    if (b.dataset.key !== key) {
      b.dataset.key = key;
      b.replaceChildren();
      if (ic) { const img = el('img'); img.src = ic; img.alt = ''; b.append(img); } else b.append(initials(game));
      b.append(el('span', 'badge', String(playing)));
      if (warn) b.append(el('span', 'wdot'));
    }
    b.style.background = tint(game, 30);
    b.querySelector('.badge').style.background = playing ? '' : '#5b6478';
    b.classList.toggle('on', game === cur || (gs.length === 1));
    b.classList.toggle('sleep', !playing);
    out.push(b);
  }
  for (const k of [...railBtns.keys()]) if (!gs.includes(k)) railBtns.delete(k);
  $('gameRail').replaceChildren(...out);
  $('railAll').hidden = gs.length < 2;
  $('railAll').classList.toggle('on', !cur && gs.length > 1);
  $('railSettings').classList.toggle('on', page === 'settings');
  $('railAlerts').classList.toggle('on', page === 'alerts');
  $('railAlerts').querySelector('.dot').hidden = !state.sites.some((s) => warnOf(s));
}

async function gameMenu(game) {
  const sites = state.sites.filter((s) => s.game === game);
  const anyRunning = sites.some((s) => s.running);
  const r = await multitela.menu([
    { id: 'add', label: 'Nova conta deste jogo' },
    { id: 'rename', label: 'Renomear jogo…' },
    { type: 'separator' },
    { id: anyRunning ? 'sleep' : 'wake', label: anyRunning ? 'Todas deste jogo em espera' : 'Abrir todas deste jogo' },
    { type: 'separator' },
    { id: 'keepOn', label: 'Manter ativo (anti-AFK) em todas deste jogo' },
    { id: 'keepOff', label: 'Desligar anti-AFK em todas deste jogo', enabled: sites.some((s) => s.keepAlive && s.keepAlive.on) }
  ]);
  if (r === 'keepOn' || r === 'keepOff') cmd('keepAliveGame', { game, on: r === 'keepOn' });
  if (r === 'add') cmd('addAccount', { game });
  if (r === 'rename') { await cmd('viewGame', { value: game }); showPage('list'); renameGame(); }
  if (r === 'sleep' || r === 'wake') for (const s of sites) if (s.running === (r === 'sleep')) await cmd('standby', { id: s.id });
}

// ---------- Lista de contas ----------
function matches(s) {
  if (filter === 'playing' && !s.running) return false;
  if (filter === 'warn' && !warnOf(s)) return false;
  if (query) {
    const q = query.toLowerCase();
    return s.name.toLowerCase().includes(q) || s.game.toLowerCase().includes(q) || s.url.toLowerCase().includes(q);
  }
  return true;
}

function renderItem(s) {
  let li = items.get(s.id);
  if (!li) {
    li = $('itemTpl').content.firstElementChild.cloneNode(true);
    li.dataset.id = s.id;
    items.set(s.id, li);
  }
  const st = status(s);
  const av = li.querySelector('.av');
  av.style.background = tint(s.name + s.id, 36);
  av.querySelector('b').textContent = initials(s.name);
  av.querySelector('.dot').className = 'dot ' + (st.cls || (s.light ? 'leve' : ''));
  li.querySelector('.name').textContent = s.name;
  li.title = `${s.game} · ${s.name}\n${s.url}`;
  const sub = li.querySelector('.sub');
  const sl = subline(s);
  const kids = [];
  if (sl.warn) kids.push(el('em', 'pill warn', sl.warn));
  else kids.push(el('span', null, sl.text));
  if (s.light && s.running && !sl.warn) kids.push(el('em', 'pill leve', 'leve'));
  if (s.keepAlive && s.keepAlive.on && s.running && !sl.warn) kids.push(Object.assign(el('em', 'pill keep', 'ativo'), { title: s.keepInfo || 'Manter ativo (anti-AFK) ligado' }));
  if (s.proxy.type !== 'none') {
    const ip = /^IP: (.+)/.exec(s.ip || '');
    kids.push(el('em', 'pill ip', ip ? 'IP ' + ip[1].replace(/\.\d+\.\d+$/, '.x') : 'proxy'));
  }
  sub.replaceChildren(...kids);
  const mn = li.querySelector('.mn');
  setIcon(mn, s.minimized ? 'restore' : 'minimize');
  mn.title = s.minimized ? 'Voltar para a tela' : 'Minimizar (continua rodando)';
  mn.hidden = !s.running;
  const pp = li.querySelector('.pp');
  setIcon(pp, s.running ? 'pause' : 'play');
  pp.title = s.running ? 'Colocar em espera (libera a memória)' : 'Abrir o jogo';
  li.classList.toggle('off', !s.running || !s.active || s.minimized);
  li.classList.toggle('sel', selectedId === s.id);
  li.classList.toggle('editing', editingId === s.id);
  li.hidden = !matches(s);
  return li;
}

function renderList() {
  const cur = currentGame();
  const multi = !cur && games().length > 1;
  const byGame = new Map();
  for (const s of state.sites) {
    if (cur && s.game !== cur) continue;
    if (!byGame.has(s.game)) byGame.set(s.game, []);
    byGame.get(s.game).push(s);
  }
  for (const [id, li] of items) if (!siteById(id)) { li.remove(); items.delete(id); }
  for (const [game, g] of groups) if (!state.sites.some((s) => s.game === game)) { g.remove(); groups.delete(game); }
  const list = $('list');
  list.classList.toggle('single', !multi);
  let gi = 0;
  for (const [game, sites] of byGame) {
    let g = groups.get(game);
    if (!g) { g = $('groupTpl').content.firstElementChild.cloneNode(true); groups.set(game, g); }
    g.dataset.game = game;
    g.querySelector('.gname').textContent = game;
    const playing = sites.filter(isPlaying).length;
    g.querySelector('.gcount').textContent = `${playing}/${sites.length}`;
    const ul = g.querySelector('.accounts');
    // Contas em espera vão para o fim do grupo.
    const ordered = [...sites.filter((s) => s.running), ...sites.filter((s) => !s.running)];
    ordered.forEach((s, i) => { const li = renderItem(s); if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null); });
    while (ul.children.length > ordered.length) ul.lastElementChild.remove();
    g.hidden = !sites.some(matches);
    if (list.children[gi] !== g) list.insertBefore(g, list.children[gi] || null);
    gi++;
  }
  while (list.children.length > gi) list.lastElementChild.remove();
  // Contadores dos filtros (do jogo mostrado).
  const vs = visibleSites();
  const counts = { all: vs.length, playing: vs.filter((s) => s.running).length, warn: vs.filter((s) => warnOf(s)).length };
  for (const b of $('filters').children) {
    b.classList.toggle('on', b.dataset.filter === filter);
    b.querySelector('i').textContent = counts[b.dataset.filter] || '';
  }
  const shown = vs.filter(matches).length;
  $('empty').hidden = shown > 0 || (query && cmdMatches().length > 0);
  $('empty').textContent = !state.sites.length ? 'Nenhuma conta ainda. Clique em "Adicionar conta" e cole o endereço do jogo.'
    : query ? 'Nenhuma conta com esse nome.' : filter === 'warn' ? 'Nenhum aviso agora. Tudo rodando.' : 'Nenhuma conta aqui.';
  $('gamesList').replaceChildren(...games().map((k) => new Option(k)));
}

function renderHead() {
  const cur = currentGame();
  const gs = games();
  const title = cur || (gs.length === 1 ? gs[0] : gs.length ? 'Todos os jogos' : (state.edition || 'MultiTela'));
  if ($('gameTitle').contentEditable !== 'plaintext-only') $('gameTitle').textContent = title;
  $('topTitle').textContent = title;
  const gi = $('gameIcon');
  const g1 = cur || (gs.length === 1 ? gs[0] : '');
  const key = g1 ? (state.gameIcons?.[g1] || initials(g1)) : '';
  if (gi.dataset.key !== key) {
    gi.dataset.key = key;
    gi.replaceChildren();
    if (g1 && state.gameIcons?.[g1]) { const img = el('img'); img.src = state.gameIcons[g1]; gi.append(img); } else if (g1) gi.append(initials(g1));
  }
  gi.style.background = g1 ? tint(g1, 30) : '';
  const vs = visibleSites();
  const playing = vs.filter(isPlaying).length;
  const sleeping = vs.filter((s) => !s.running).length;
  const parts = [`${playing} jogando`];
  if (sleeping) parts.push(`${sleeping} em espera`);
  const ram = vs.reduce((a, s) => a + (state.running.includes(s.id) ? memory.perSite[s.id] || 0 : 0), 0);
  if (ram) parts.push(mb(ram));
  $('gameSub').textContent = vs.length ? parts.join(' · ') : 'Adicione uma conta para começar';
}

// ---------- Busca e comandos (Ctrl+K) ----------
const COMMANDS = [
  { label: 'Adicionar conta', run: () => showPage('add'), keys: 'nova adicionar conta jogo' },
  { label: 'Configurações', run: () => showPage('settings'), keys: 'config opcoes fps' },
  { label: 'Janela de desempenho (FPS, CPU, memória)', run: () => cmd('diagWindow'), keys: 'desempenho diagnostico fps cpu lag monitor' },
  { label: 'Acesso pelo celular (QR)', run: () => { showPage('settings'); setTimeout(() => $('remoteOn').scrollIntoView({ block: 'start' }), 50); }, keys: 'celular android telefone remoto qr acesso' },
  { label: 'Avisos do assistente', run: () => showPage('alerts'), keys: 'avisos notificacoes assistente' },
  { label: 'Layout: Grade', run: () => cmd('layout', { value: 'grade' }), keys: 'layout grade' },
  { label: 'Layout: Destaque', run: () => cmd('layout', { value: 'destaque' }), keys: 'layout destaque' },
  { label: 'Layout: Janelas', run: () => cmd('layout', { value: 'janelas' }), keys: 'layout janelas' },
  { label: 'Abrir todas as contas', run: () => cmd('standbyAll', { value: false }), keys: 'abrir todas' },
  { label: 'Todas em espera', run: () => cmd('standbyAll', { value: true }), keys: 'espera pausar todas' },
  { label: 'Recarregar todas', run: () => cmd('reloadAll'), keys: 'recarregar todas reload' },
  { label: 'Modo leve em todas', run: () => cmd('lightAll', { value: true }), keys: 'leve todas' },
  { label: 'Modo completo em todas', run: () => cmd('lightAll', { value: false }), keys: 'completo todas' },
  { label: 'Som: ligar/desligar todas', run: () => cmd('muteAll'), keys: 'som mudo silenciar' },
  { label: 'Esconder na bandeja', run: () => cmd('tray'), keys: 'bandeja esconder' },
  { label: 'Procurar atualização', run: () => cmd('checkUpdate'), keys: 'atualizar versao' }
];
const norm = (t) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function cmdMatches() {
  if (!query) return [];
  const q = norm(query);
  return COMMANDS.filter((c) => norm(c.label + ' ' + c.keys).includes(q)).slice(0, 6);
}
function renderCmds() {
  const list = cmdMatches();
  const ul = $('cmdList');
  ul.hidden = !list.length;
  cmdIndex = Math.min(cmdIndex, Math.max(0, list.length - 1));
  ul.replaceChildren(...list.map((c, i) => {
    const li = el('li', 'cmd' + (i === cmdIndex ? ' on' : ''));
    li.append(icon('bolt'), el('span', null, c.label), el('small', null, i === cmdIndex ? 'Enter' : ''));
    li.addEventListener('click', () => { c.run(); clearSearch(); });
    return li;
  }));
}
function clearSearch() { query = ''; $('search').value = ''; cmdIndex = 0; renderCmds(); renderList(); }
$('search').addEventListener('input', (e) => { query = e.target.value.trim(); cmdIndex = 0; renderCmds(); renderList(); });
$('search').addEventListener('keydown', (e) => {
  const list = cmdMatches();
  if (e.key === 'ArrowDown') { cmdIndex = Math.min(list.length - 1, cmdIndex + 1); renderCmds(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { cmdIndex = Math.max(0, cmdIndex - 1); renderCmds(); e.preventDefault(); }
  if (e.key === 'Escape') { clearSearch(); e.target.blur(); }
  if (e.key === 'Enter') {
    e.preventDefault();
    // Conta encontrada vem primeiro (abre/seleciona); senão roda o comando.
    const acc = visibleSites().filter(matches);
    if (acc.length === 1 || (acc.length && !list.length)) { clickAccount(acc[0].id); clearSearch(); return; }
    if (list[cmdIndex]) { list[cmdIndex].run(); clearSearch(); }
  }
});
function focusSearch() {
  if (!state.sidebarOpen) cmd('sidebar');
  showPage('list');
  setTimeout(() => { $('search').focus(); $('search').select(); }, 30);
}

// ---------- Páginas da lateral ----------
function showPage(name) {
  page = name;
  if (name !== 'editor') editingId = null;
  for (const [id, p] of [['pg-list', 'list'], ['pg-add', 'add'], ['editor', 'editor'], ['pg-settings', 'settings'], ['pg-alerts', 'alerts']]) $(id).hidden = p !== name;
  if (name === 'add') { renderQuickAdd(); setTimeout(() => $('addUrl').focus(), 30); }
  if (state && !state.sidebarOpen && name !== 'list') cmd('sidebar');
  if (state) render();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-page]');
  if (b) showPage(b.dataset.page);
});

function renderQuickAdd() {
  const box = $('quickAdd');
  const gs = games();
  box.replaceChildren();
  if (!gs.length) return;
  box.append(el('div', 'qtitle', 'Nova conta de um jogo que você já tem'));
  for (const g of gs) {
    const b = el('button', null);
    b.type = 'button';
    const gi = el('span', 'gicon', initials(g));
    gi.style.background = tint(g, 30);
    b.append(gi, el('span', null, g));
    b.addEventListener('click', () => { cmd('addAccount', { game: g }); showPage('list'); });
    box.append(b);
  }
}

// ---------- Editor de conta ----------
function siteFpsHint(box, choice, custom) {
  const hz = state.monitorHz;
  const n = choice === 'custom' ? Number(custom) || 60 : Number(choice);
  const h = box.querySelector('.siteFpsInfo');
  h.textContent = !choice ? '' :
    n > hz && !state.fpsLock ? `Seu monitor é de ${hz} Hz: esta conta roda a ${hz} FPS. Para passar disso, ligue "Fixar FPS" nas configurações.` :
    n > hz ? `${n} FPS sem sincronia de tela ("Fixar FPS" ligado).` : '';
}
function fillForm(box, s) {
  const q = (c) => box.querySelector(c);
  q('.editName').value = s.name;
  q('.editGame').value = s.game;
  q('.editUrl').value = s.url;
  q('.watchText').value = s.watchText || '';
  const n = state.sites.filter((x) => x.active && x.url && !x.minimized && (!currentGame() || x.game === s.game)).length + (s.active && !s.minimized ? 0 : 1);
  q('.editPos').replaceChildren(...[...Array(Math.max(1, n))].map((_, i) => new Option(String(i + 1), String(i + 1))));
  q('.editPos').value = String(slotOf(s.id) || n);
  q('.autoStart').checked = s.autoStart;
  q('.siteFps').value = s.fps || '';
  q('.siteFpsCustom').value = s.fpsCustom || '';
  q('.siteFpsCustom').hidden = s.fps !== 'custom';
  siteFpsHint(box, s.fps, s.fpsCustom);
  fillKeep(box, s);
  fillClicks(box, s);
  fillLive(box, s);
  q('.lAuto').checked = s.login.auto;
  q('.lUser').value = s.login.user;
  q('.lPass').value = s.login.pass || '';
  q('.lHost').value = s.login.host;
  q('.lUserSel').value = s.login.userSel;
  q('.lPassSel').value = s.login.passSel;
  q('.lSubmitSel').value = s.login.submitSel;
  q('.lOpenSel').value = s.login.openSel || '';
  q('details').open = !!(s.login.host || s.login.userSel || s.login.passSel || s.login.submitSel || s.login.openSel);
  q('.pType').value = s.proxy.type;
  q('.pHost').value = s.proxy.host;
  q('.pPort').value = s.proxy.port || '';
  q('.pUser').value = s.proxy.user;
  q('.pPass').value = s.proxy.pass || '';
  updateProxyFields(box);
}
function updateProxyFields(box) {
  const t = box.querySelector('.pType').value;
  box.querySelectorAll('.proxyFields').forEach((r) => { r.hidden = t === 'none'; });
  box.querySelector('.authFields').hidden = t === 'none' || t === 'socks5';
}
function showEditorTab(name) {
  for (const b of document.querySelectorAll('.edtabs button')) b.classList.toggle('on', b.dataset.etab === name);
  for (const t of document.querySelectorAll('.etab')) t.hidden = t.dataset.etab !== name;
}
document.querySelector('.edtabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-etab]');
  if (b) showEditorTab(b.dataset.etab);
});
function openEditor(id, tab = 'geral') {
  const s = siteById(id);
  if (!s) return;
  selectedId = id;
  const ed = $('editor');
  ed.dataset.id = id;
  fillForm(ed, s);
  showPage('editor');
  editingId = id;
  showEditorTab(tab);
  ed.querySelector('.edbody').scrollTop = 0;
  render();
}
function closeEditor() { editingId = null; showPage('list'); }
function renderEditor() {
  if (page !== 'editor' || !editingId) return;
  const s = siteById(editingId);
  if (!s) { closeEditor(); return; }
  const ed = $('editor');
  ed.querySelector('.edtitle').textContent = `${s.name} · ${s.game}`;
  ed.querySelector('.showBtn').textContent = s.active ? 'Tirar da tela' : 'Pôr na tela';
  ed.querySelector('.edip').textContent = s.ip || '';
  ed.querySelector('.lStatus').textContent = s.loginStatus || (s.login.hasPass ? (s.login.auto ? 'Senha salva. Entra sozinho quando a tela de login aparecer.' : 'Senha salva.') : '');
  fillKeep(ed, s);
  fillClickInfo(ed, s);
  fillLive(ed, s);
}
$('editor').querySelector('.pType').addEventListener('change', () => updateProxyFields($('editor')));
$('editor').querySelector('.siteFps').addEventListener('change', (e) => {
  const ed = $('editor');
  ed.querySelector('.siteFpsCustom').hidden = e.target.value !== 'custom';
  siteFpsHint(ed, e.target.value, ed.querySelector('.siteFpsCustom').value);
  cmd('siteFps', { id: ed.dataset.id, value: e.target.value, custom: ed.querySelector('.siteFpsCustom').value || 60 });
});
// ---------- Histórico da live ----------
function fillLive(box, s) {
  const b = box.querySelector('.liveBox');
  b.hidden = !s.live;
  if (!s.live) return;
  box.querySelector('.liveSum').textContent = (s.live.label || 'Ainda abrindo…') + (s.running ? '' : ' · em espera');
  const ev = (s.live.events || []).slice().reverse();
  box.querySelector('.liveEvents').replaceChildren(...(ev.length ? ev : [{ at: '', text: 'Nada ainda. Aqui aparece quando a live começa/termina, baús, quedas e se o PC dormiu.' }]).map((e) => {
    const li = el('li', /^⚠/.test(e.text) ? 'warn' : null);
    li.append(el('b', null, e.at), el('span', null, e.text));
    return li;
  }));
}

// ---------- Clique automático ----------
function clickRow(c) {
  const li = document.createElement('div');
  li.className = 'clickRule';
  li.innerHTML = '<input type="checkbox" class="cOn" title="Ligada"><input class="cWhen" maxlength="60" placeholder="Quando aparecer (ex.: Você caiu)"><span>clicar em</span><input class="cClick" maxlength="40" placeholder="Clicar em (ex.: Renascer)"><button class="cDel" title="Apagar regra">✕</button>';
  li.querySelector('.cOn').checked = c.on !== false;
  li.querySelector('.cWhen').value = c.when || '';
  li.querySelector('.cClick').value = c.click || '';
  return li;
}
function fillClicks(box, s) {
  box.querySelector('.clickRules').replaceChildren(...(s.autoClick || []).map(clickRow));
  fillClickInfo(box, s);
}
function fillClickInfo(box, s) {
  const n = (s.autoClick || []).filter((c) => c.on && c.when && c.click).length;
  const info = box.querySelector('.clickInfo');
  info.textContent = s.clickInfo || (n ? `${n} regra(s) ligada(s). Ainda não precisou clicar.` : '');
  info.classList.toggle('warnTxt', /^⚠/.test(s.clickInfo || ''));
}
function readClicks(box) {
  return [...box.querySelectorAll('.clickRule')].map((r) => ({ on: r.querySelector('.cOn').checked, when: r.querySelector('.cWhen').value, click: r.querySelector('.cClick').value }));
}
function saveClicks() {
  const ed = $('editor');
  return cmd('autoClick', { id: ed.dataset.id, rules: readClicks(ed).filter((c) => c.when.trim() || c.click.trim()) });
}
{
  const ed = $('editor');
  ed.querySelector('.clickRules').addEventListener('change', saveClicks);
  ed.querySelector('.clickRules').addEventListener('click', (e) => {
    if (e.target.closest('.cDel')) { e.target.closest('.clickRule').remove(); saveClicks(); }
  });
  ed.querySelector('[data-act="clickAdd"]').addEventListener('click', (e) => {
    e.stopPropagation();
    const rows = ed.querySelector('.clickRules');
    if (rows.children.length >= 5) return toast('No máximo 5 regras por conta.');
    const r = clickRow({ on: true }); rows.append(r); r.querySelector('.cWhen').focus();
  }, true);
  ed.querySelector('[data-act="clickRevive"]').addEventListener('click', async (e) => {
    e.stopPropagation();
    const rows = ed.querySelector('.clickRules');
    if (readClicks(ed).some((c) => /caiu/i.test(c.when))) return toast('Essa regra já existe.');
    if (rows.children.length >= 5) return toast('No máximo 5 regras por conta.');
    rows.append(clickRow({ on: true, when: 'Você caiu', click: 'Renascer' }));
    await saveClicks();
    toast('Pronto: quando aparecer "Você caiu", o app clica em "Renascer".', true);
  }, true);
  ed.querySelector('[data-act="clickTest"]').addEventListener('click', async (e) => {
    e.stopPropagation();
    await saveClicks();
    await cmd('clickTest', { id: ed.dataset.id });
  }, true);
  ed.querySelector('[data-act="clickAll"]').addEventListener('click', async (e) => {
    e.stopPropagation();
    await saveClicks();
    await cmd('autoClickGame', { id: ed.dataset.id });
    toast('Regras copiadas para todas as contas deste jogo.', true);
  }, true);
}

// ---------- Manter ativo (anti-AFK) ----------
function fillKeep(box, s) {
  const k = s.keepAlive || { on: false, every: 5, mode: 'mouse', key: 'Shift' };
  const q = (c) => box.querySelector(c);
  q('.keepOn').checked = k.on;
  q('.keepEvery').value = String(k.every);
  q('.keepMode').value = k.mode;
  q('.keepKey').value = k.key;
  q('.keepKeyF').hidden = k.mode === 'mouse';
  for (const c of ['.keepEvery', '.keepMode', '.keepKey']) q(c).disabled = !k.on;
  q('.keepInfo').textContent = !k.on ? 'Desligado. Quando ligado, só age se ninguém mexer na conta pelo tempo escolhido.'
    : !s.running ? 'Ligado, mas a conta está em espera.'
    : s.keepInfo || `Ligado: depois de ${k.every} min sem ninguém mexer, ${k.mode === 'key' ? 'aperta ' + k.key : k.mode === 'both' ? 'mexe o mouse e aperta ' + k.key : 'mexe o mouse'} dentro do jogo.`;
}
for (const c of ['.keepOn', '.keepEvery', '.keepMode', '.keepKey']) {
  $('editor').querySelector(c).addEventListener('change', async () => {
    const ed = $('editor'), q = (x) => ed.querySelector(x);
    await cmd('keepAlive', { id: ed.dataset.id, on: q('.keepOn').checked, every: Number(q('.keepEvery').value), mode: q('.keepMode').value, key: q('.keepKey').value });
  });
}
$('editor').querySelector('.siteFpsCustom').addEventListener('change', (e) => cmd('siteFps', { id: $('editor').dataset.id, value: 'custom', custom: e.target.value }));
// Enter em qualquer campo do editor salva.
$('editor').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); runAction('save', $('editor').dataset.id, $('editor')); }
});

// ---------- Configurações ----------
const PRESETS = {
  max: { fps: 'auto', hiddenFps: '0', manyCap: false, perfMode: 'cpu' },
  eq: { fps: 'auto', hiddenFps: 'leve', manyCap: true, perfMode: 'cpu' },
  eco: { fps: 'custom', fpsCustom: 30, hiddenFps: 'leve', manyCap: true, perfMode: 'ram' }
};
function presetNow() {
  for (const [k, p] of Object.entries(PRESETS)) {
    if (state.fps === p.fps && String(state.hiddenFps) === p.hiddenFps && state.manyCap === p.manyCap && state.perfMode === p.perfMode &&
      (p.fps !== 'custom' || Number(state.fpsCustom) === p.fpsCustom)) return k;
  }
  return '';
}
async function applyPreset(k) {
  const p = PRESETS[k];
  await cmd('fps', p.fpsCustom ? { value: p.fps, custom: p.fpsCustom } : { value: p.fps });
  await cmd('hiddenFps', { value: p.hiddenFps });
  if (state.manyCap !== p.manyCap) await cmd('manyCap');
  await cmd('perfMode', { value: p.perfMode });
  toast('Perfil aplicado' + (state.needsRestart ? ': reinicie para valer por completo' : ''), true);
}
document.querySelector('.presets').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-preset]');
  if (b) applyPreset(b.dataset.preset);
});

function renderRemote() {
  const r = state.remote || {};
  $('remoteOn').checked = !!r.on;
  $('remoteBox').hidden = !r.on;
  if (!r.on) return;
  if (document.activeElement !== $('remotePort')) $('remotePort').value = r.port;
  const qr = $('remoteQr');
  if (r.qr && qr.getAttribute('src') !== r.qr) qr.src = r.qr;
  qr.hidden = !r.qr;
  $('remoteLinks').replaceChildren(...(r.links || []).map((l) => {
    const li = document.createElement('li');
    li.append(el('b', null, l.kind === 'tailscale' ? 'Fora de casa (Tailscale)' : 'Mesma Wi-Fi'), el('span', null, l.url));
    return li;
  }));
  $('remoteHow').textContent = r.error ? r.error
    : !r.running ? 'Ligando…'
    : !(r.links || []).length ? 'Não achei uma rede local neste PC. Conecte o PC ao roteador (cabo ou Wi-Fi).'
    : 'Na mesma Wi-Fi do PC, aponte a câmera do celular para o QR. Depois, no navegador do celular: ⋮ → "Adicionar à tela inicial".';
  const s = state.sites.find((x) => x.id === r.watching);
  $('remoteStatus').textContent = r.connected ? `📱 ${r.device} conectado${s ? ' · vendo ' + s.name : ''}` : 'Nenhum celular conectado.';
}
$('sbPhone').addEventListener('click', () => showPage('settings'));
$('keepAwake').addEventListener('change', (e) => cmd('keepAwake', { on: e.target.checked }));
$('remoteOn').addEventListener('change', (e) => cmd('remoteOn', { on: e.target.checked }));
$('remotePort').addEventListener('change', (e) => cmd('remotePort', { port: Number(e.target.value) }));
$('remoteNew').addEventListener('click', () => cmd('remoteNewCode'));
$('remoteCopy').addEventListener('click', () => {
  const l = (state.remote.links || [])[0];
  if (l) { navigator.clipboard.writeText(l.link).catch(() => {}); toast('Link copiado. Mande para o seu celular (só para você: tem o código de acesso).'); }
});

function renderSettings() {
  const act = document.activeElement;
  $('keepAwake').checked = state.keepAwake !== false;
  $('awakeInfo').textContent = state.awake ? 'Ativo agora: o PC não vai dormir.' : state.keepAwake !== false ? 'Nada rodando que precise do PC acordado.' : '';
  renderRemote();
  for (const b of document.querySelectorAll('.presets button')) b.classList.toggle('on', b.dataset.preset === presetNow());
  $('rightClickFocus').checked = state.rightClickFocus;
  $('zoomFull').checked = !!state.zoomFull;
  $('openAtLogin').checked = state.openAtLogin;
  if (act !== $('fps')) $('fps').value = state.fps;
  $('fpsCustom').hidden = state.fps !== 'custom';
  if (act !== $('fpsCustom')) $('fpsCustom').value = state.fpsCustom;
  $('fpsLock').checked = state.fpsLock;
  $('fpsLock').disabled = state.fps === 'unlimited';
  $('manyCap').checked = state.manyCap;
  $('joinFrames').checked = state.joinFrames || state.perfMode === 'ram';
  $('joinFrames').disabled = state.perfMode === 'ram'; // "Economizar RAM" já junta sempre
  // Mostra se a regra está valendo agora (e por que não, quando não está).
  const seenN = (memory.diag?.seen || []).length;
  $('manyCapInfo').textContent = !state.manyCap ? '' :
    state.fps !== 'auto' ? 'Só vale com a taxa em Automático.' :
    state.monitorHz <= 60 ? 'Seu monitor já é de 60 Hz: não muda nada.' :
    seenN >= 2 ? `Valendo agora: ${seenN} telas aparecendo, cada uma até 60 FPS.` :
    `Desligada agora: ${seenN} tela${seenN === 1 ? '' : 's'} aparecendo (liga a partir de 2).`;
  if (act !== $('hiddenFps')) $('hiddenFps').value = String(state.hiddenFps);
  const hz = state.monitorHz;
  const n = state.fps === 'custom' ? state.fpsCustom : Number(state.fps);
  const exact = state.uncapped && !state.needsRestart;
  $('fpsInfo').textContent = `Seu monitor: ${hz} Hz. ` + (
    state.fps === 'auto' ? 'Os jogos acompanham o monitor.' :
    state.fps === 'unlimited' ? 'Sem limite: usa bem mais CPU e placa de vídeo.' :
    state.fpsLock ? (exact ? `Fixado em ${n} FPS.` : `Será fixado em ${n} FPS depois de reiniciar.`) :
    n < hz ? `Até ${n} FPS (economiza CPU e placa de vídeo).` :
    n === hz ? `${n} FPS, igual ao monitor.` : `${n} FPS: acima do monitor, roda sem sincronia de tela.`);
  $('restartBtn').hidden = !state.needsRestart;
  $('forceGpu').checked = !!state.forceGpu;
  if (act !== $('perfMode')) $('perfMode').value = state.perfMode;
  $('startHidden').checked = state.startHidden;
  $('startHidden').disabled = !state.openAtLogin;
  $('borderless').checked = state.borderless;
  $('autoReconnect').checked = state.autoReconnect;
  $('watch').checked = state.watch;
  $('watchNotify').checked = state.watchNotify;
  $('watchNotify').disabled = !state.watch;
  if (act !== $('watchReload')) $('watchReload').value = String(state.watchReload);
  if (act !== $('fitWidth')) $('fitWidth').value = state.fitWidth;
}
function renderGpuWarn() {
  $('gpuWarn').hidden = !state.gpuOff;
  $('gpuWarnText').textContent = state.gpuCrashes
    ? `A placa de vídeo parou de ser usada depois que o processo de vídeo travou (${state.gpuCrashes}x). Os jogos ficam bem mais lentos.`
    : 'A placa de vídeo não está sendo usada: os jogos estão sendo desenhados pelo processador. Atualize o driver ou ligue "Forçar placa de vídeo" (Configurações → Diagnóstico).';
}

// ---------- Barra de cima ----------
function renderTop() {
  const mode = viewMode();
  for (const b of $('layoutSeg').children) b.classList.toggle('on', b.dataset.layout === mode);
  $('layoutSeg').title = currentGame() ? `Layout de ${currentGame()}` : 'Layout de todos os jogos';
  $('columns').value = String(state.columns);
  $('columns').disabled = mode !== 'grade';
  $('aspect').value = state.aspect;
  $('hiddenLight').classList.toggle('on', state.hiddenFps === 'leve');
  $('perfBtn').classList.toggle('on', !!state.diagOpen);
  const vs = visibleSites();
  const sleeping = vs.some((s) => s.active && !s.running);
  $('openAllTop').querySelector('span').textContent = sleeping ? 'Abrir todas' : 'Todas em espera';
  setIcon($('openAllTop'), sleeping ? 'play' : 'pause');
  renderStats();
}
function renderStats() {
  const parts = [['CPU', memory.cpu != null ? Math.round(memory.cpu) + '%' : '—']];
  if (memory.total) parts.push(['RAM', mb(memory.total)]);
  const seen = memory.diag?.seen;
  const f = Object.entries(memory.fps || {}).filter(([id, x]) => x > 0 && (!seen || !seen.length || seen.includes(id))).map(([, x]) => x);
  if (f.length) parts.push(['FPS', String(Math.round(f.reduce((a, b) => a + b, 0) / f.length))]);
  $('stats').replaceChildren(...parts.map(([k, v]) => { const s = el('span', null, k + ' '); s.append(el('b', null, v)); return s; }));
}
$('layoutSeg').addEventListener('click', (e) => { const b = e.target.closest('button[data-layout]'); if (b) cmd('layout', { value: b.dataset.layout }); });
$('columns').addEventListener('change', (e) => cmd('columns', { value: e.target.value }));
$('aspect').addEventListener('change', (e) => cmd('aspect', { value: e.target.value }));
$('perfBtn').addEventListener('click', () => cmd('diagWindow'));
$('perfWinBtn').addEventListener('click', () => cmd('diagWindow'));
$('hiddenLight').addEventListener('click', () => cmd('hiddenFps', { value: state.hiddenFps === 'leve' ? '30' : 'leve' }));
$('openAllTop').addEventListener('click', async () => {
  const vs = visibleSites().filter((s) => s.active);
  const sleeping = vs.some((s) => !s.running);
  if (!currentGame()) return cmd('standbyAll', { value: !sleeping });
  for (const s of vs) if (s.running !== sleeping) await cmd('standby', { id: s.id });
});

// ---------- Avisos e barra de status ----------
const alerts = []; // { id, name, game, text, time, ok }
const lastWarn = new Map();
let toastTimer = null;
// Só conta mudança de verdade (o texto "reconectando em 20s" muda sozinho a cada segundo).
const warnKind = (t) => String(t).replace(/\s*(em|há)?\s*\d+\s*(s|min)\b.*$/i, '').trim();
function trackAlerts() {
  for (const s of state.sites) {
    const w = warnOf(s);
    const before = lastWarn.get(s.id);
    if (before === undefined) { lastWarn.set(s.id, w); continue; }
    if (w && warnKind(w) !== warnKind(before)) pushAlert(s, w, false);
    if (!w && before) pushAlert(s, 'Voltou ao normal', true);
    lastWarn.set(s.id, w);
  }
  for (const id of [...lastWarn.keys()]) if (!siteById(id)) lastWarn.delete(id);
}
function pushAlert(s, text, ok) {
  alerts.unshift({ id: s.id, name: s.name, game: s.game, text, time: new Date(), ok });
  if (alerts.length > 60) alerts.length = 60;
  toast(`${s.name}: ${text}`, ok);
}
function toast(text, ok) {
  const t = $('sbToast');
  t.textContent = (ok ? '✓ ' : '⚠ ') + text;
  t.style.color = ok ? 'var(--ok)' : 'var(--warn)';
  t.classList.remove('fade');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('fade'), 8000);
}
function renderAlerts() {
  if (page !== 'alerts') return;
  $('alertsEmpty').hidden = alerts.length > 0;
  $('alertList').replaceChildren(...alerts.map((a) => {
    const li = el('li', a.ok ? 'ok' : '');
    li.append(el('time', null, a.time.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })), el('b', null, a.name), el('span', null, `${a.game} · ${a.text}`));
    li.addEventListener('click', () => { if (siteById(a.id)) { selectedId = a.id; cmd('viewGame', { value: a.game }); showPage('list'); } });
    return li;
  }));
}
$('alertsClear').addEventListener('click', () => { alerts.length = 0; render(); });
function renderStatusbar() {
  const open = state.sites.filter(isPlaying).length;
  $('sbCount').textContent = `● ${open} conta${open === 1 ? '' : 's'} aberta${open === 1 ? '' : 's'}`;
  $('sbCount').style.color = open ? 'var(--ok)' : '';
  const px = state.sites.filter((s) => s.proxy.type !== 'none').length;
  $('sbProxy').textContent = px ? `${px} com proxy` : '';
  const rm = state.remote || {};
  const rs = rm.connected ? state.sites.find((x) => x.id === rm.watching) : null;
  $('sbPhone').textContent = rm.on && rm.connected ? `📱 ${rm.device}${rs ? ' · ' + rs.name : ''}` : '';
  const w = state.sites.filter((s) => warnOf(s)).length;
  $('sbWarn').hidden = !w;
  $('sbWarn').textContent = `⚠ ${w} aviso${w === 1 ? '' : 's'}`;
}
$('sbWarn').addEventListener('click', () => { filter = 'warn'; showPage('list'); if (!state.sidebarOpen) cmd('sidebar'); });

function renderUpdate() {
  const b = $('updateBtn');
  if (state?.edition) { b.textContent = 'Edição de teste'; b.className = 'upd'; return; }
  const v = update.version ? 'v' + update.version : 'Versão';
  const map = {
    latest: [`${v} · atualizado`, 'ok'],
    checking: ['Procurando atualização…', ''],
    downloading: [update.text || 'Baixando atualização…', ''],
    ready: [`Reiniciar e atualizar para ${update.next}`, 'ready'],
    error: [update.text || 'Erro ao verificar', 'err'],
    portable: [`${v} (portátil)`, ''],
    dev: [`${v} (desenvolvimento)`, ''],
    idle: [`${v} · verificar atualização`, '']
  };
  const [text, cls] = map[update.state] || map.idle;
  b.textContent = text;
  b.title = update.state === 'ready' ? 'Fecha, instala a versão nova e abre de novo' : (update.text || 'Clique para verificar atualizações');
  b.className = 'upd ' + cls;
}
$('updateBtn').addEventListener('click', () => {
  if (update.state === 'ready') {
    if (confirm('O MultiTela vai fechar, instalar a versão nova e abrir de novo. Seus jogos e logins continuam salvos. Continuar?')) cmd('installUpdate');
  } else cmd('checkUpdate');
});

// ---------- Diagnóstico ----------
function renderDiag() {
  const d = memory.diag;
  if (!d || !$('diag').open || page !== 'settings') return;
  const lines = [];
  const g = d.gpu;
  if (g) {
    const st = g.status || {};
    const hw = String(st.gpu_compositing || '').startsWith('enabled');
    const webgl = String(st.webgl || '');
    const c2d = String(st['2d_canvas'] || '');
    lines.push(['Placa de vídeo', (g.device || g.vendor || g.renderer || 'desconhecida') + (g.driver ? ` (driver ${g.driver})` : '')]);
    lines.push(['Aceleração', hw ? 'ligada' : 'DESLIGADA: jogos desenhados pelo processador', hw ? '' : 'bad']);
    lines.push(['WebGL / Canvas', `${webgl.startsWith('enabled') ? 'ok' : webgl} / ${c2d.startsWith('enabled') ? 'ok' : c2d}`, webgl.startsWith('enabled') && c2d.startsWith('enabled') ? '' : 'bad']);
  } else lines.push(['Placa de vídeo', 'lendo…']);
  lines.push(['Processo de vídeo', `${d.gpuCpu}% de 1 núcleo` + (d.gpuCpu >= 80 ? ' (no limite: é o gargalo)' : ''), d.gpuCpu >= 80 ? 'bad' : '']);
  lines.push(['Jogo mais pesado', `${d.tabMax}% de 1 núcleo` + (d.tabMax >= 85 ? ' (no limite)' : ''), d.tabMax >= 85 ? 'bad' : '']);
  lines.push(['Interface do app', `${d.browserCpu}% de 1 núcleo` + (d.browserCpu >= 80 ? ' (no limite)' : ''), d.browserCpu >= 80 ? 'bad' : '']);
  lines.push(['Processador (PC todo)', `${Math.round(memory.cpu || 0)}% (${d.cores} núcleos)`]);
  if (d.gpuCrashes) lines.push(['Travamentos do processo de vídeo', String(d.gpuCrashes), 'bad']);
  const fl = (d.seen || []).map((id) => memory.fps?.[id]).filter((x) => x > 0);
  if (fl.length) lines.push(['FPS das telas visíveis', `mín ${Math.min(...fl)} · média ${Math.round(fl.reduce((a, b) => a + b, 0) / fl.length)} · máx ${Math.max(...fl)} (monitor ${d.monitorHz} Hz)`]);
  $('diagBody').replaceChildren(...lines.map(([k, v, cls]) => { const r = el('div', 'drow ' + (cls || '')); r.append(el('span', null, k), el('b', null, v)); return r; }));
}

// ---------- Painéis (faixa de cima, moldura e tela em espera) ----------
function place(e, r) {
  e.style.left = r.x + 'px';
  e.style.top = r.y + 'px';
  e.style.width = r.w + 'px';
  if (r.h != null) e.style.height = r.h + 'px';
}
let panesSig = '';
function renderPanes() {
  // Só redesenha as faixas quando algo mudou (redesenhar à toa custa para a placa de vídeo).
  const sig = JSON.stringify([panes, selectedId, state.soloId, state.featuredId, state.crashed, games().length, currentGame(),
    panes.panes.map((p) => { const s = siteById(p.id); return s && [s.name, s.game, s.muted, s.zoom, s.autoFit, s.light, s.running, s.minimized, warnOf(s), memory.fps?.[s.id]]; })]);
  if (sig === panesSig) return;
  panesSig = sig;
  const out = [];
  if (panes.mode === 'janelas') {
    const msg = el('div', 'message', (currentGame() ? `Modo Janelas em ${currentGame()}: cada conta aberta fica na própria janela. ` : 'Modo Janelas: cada jogo aberto fica na própria janela. ') +
      'Mova, redimensione e minimize como qualquer janela. Fechar a janela coloca o jogo em espera.');
    msg.style.left = ((panes.left ?? 354) + 32) + 'px';
    msg.style.top = ((panes.top ?? 48) + 32) + 'px';
    out.push(msg);
  }
  for (const p of panes.panes) {
    const s = siteById(p.id);
    if (!s || !p.bar) continue;
    const w = warnOf(s);
    const sel = selectedId === s.id || state.soloId === s.id;
    const barH = panes.barH || 0;
    // Moldura por trás do jogo: aparece no espaço entre os painéis.
    const fr = el('div', 'frame' + (w ? ' warn' : sel ? ' sel' : ''));
    place(fr, { x: p.body.x - 2, y: p.body.y - barH - 2, w: p.body.w + 4, h: p.body.h + barH + 4 });
    out.push(fr);
    if (barH) {
      const bar = $('barTpl').content.firstElementChild.cloneNode(true);
      bar.dataset.id = s.id;
      place(bar, p.bar);
      bar.classList.toggle('narrow', p.bar.w < 420);
      bar.classList.toggle('tiny', p.bar.w < 270);
      bar.classList.toggle('warn', !!w);
      bar.classList.toggle('sel', sel);
      const st = status(s);
      bar.querySelector('.dot').className = 'dot ' + (st.cls || (s.light ? 'leve' : ''));
      bar.querySelector('.pname').textContent = currentGame() || games().length < 2 ? s.name : `${s.name} · ${s.game}`;
      bar.querySelector('.pname').title = `${s.game} · ${s.name} (clique para selecionar, duplo clique para ampliar)`;
      const f = memory.fps?.[s.id];
      bar.querySelector('.meta').textContent = [s.live && s.live.label ? s.live.label : '', s.light ? 'leve' : '', f ? f + ' fps' : '', s.zoom !== 1 ? Math.round(s.zoom * 100) + '%' : ''].filter(Boolean).join(' · ');
      bar.querySelector('.warnTxt').textContent = w;
      bar.querySelector('.warnTxt').title = w;
      setIcon(bar.querySelector('.mute'), s.muted ? 'mute' : 'sound');
      bar.querySelector('.zoom').textContent = Math.round(s.zoom * 100) + '%';
      bar.querySelector('.fit').classList.toggle('on', s.autoFit);
      bar.querySelector('.solo').classList.toggle('on', state.soloId === s.id);
      if (p.kind === 'standby') bar.querySelector('.tools').hidden = true;
      out.push(bar);
    }
    if (p.kind === 'standby') {
      const body = el('div', 'pbody');
      body.dataset.id = s.id;
      place(body, p.body);
      const card = el('div', 'standbyCard');
      const big = el('div', 'big'); big.append(icon('pause'));
      const btn = el('button', 'primary'); btn.dataset.act = 'open'; btn.append(icon('play'), 'Abrir jogo');
      card.append(big, el('div', 't', s.name), el('div', 'hint', 'Em espera: não está usando memória'), btn);
      body.append(card);
      body.classList.toggle('small', p.body.h < 170 || p.body.w < 240);
      out.push(body);
    }
  }
  $('panesLayer').replaceChildren(...out);
}

function renderAuth() {
  const a = state.auth || { required: false, ok: true };
  const locked = a.required && !a.ok;
  const scr = $('authScreen');
  if (locked && scr.hidden) {
    scr.hidden = false;
    if (a.user && !$('authUser').value) $('authUser').value = a.user;
    setTimeout(() => ($('authUser').value ? $('authPass') : $('authUser')).focus(), 50);
  }
  if (!locked) { scr.hidden = true; $('authPass').value = ''; }
  $('authBtn').disabled = !!a.busy;
  $('authBtn').textContent = a.busy ? 'Entrando…' : 'Entrar';
  $('authError').textContent = a.error || '';
  $('accountBox').hidden = !a.required || !a.ok;
  $('accountName').textContent = a.user ? `Conectado como ${a.user}` : '';
}

function render() {
  if (!state) return;
  if (state.edition) { document.title = state.edition; $('toggleSidebar').textContent = String(state.edition)[0] || 'M'; }
  document.body.classList.toggle('closed', !state.sidebarOpen || !!state.soloId);
  if (selectedId && !siteById(selectedId)) selectedId = null;
  trackAlerts();
  renderAuth();
  renderRail();
  renderHead();
  renderGpuWarn();
  renderList();
  renderCmds();
  renderTop();
  renderStatusbar();
  if (page === 'settings') renderSettings();
  renderEditor();
  renderAlerts();
  renderPanes();
  renderUpdate();
}

// ---------- Ações ----------
function accountMenuItems(s) {
  const slot = slotOf(s.id);
  return [
    { id: 'solo', label: state.soloId === s.id ? 'Voltar ao layout' : 'Ampliar na tela', accelerator: slot && slot <= 9 ? 'Alt+' + slot : '' },
    { id: 'feature', label: 'Usar como tela grande (Destaque)' },
    { id: 'reload', label: 'Recarregar', enabled: s.running },
    { id: s.running ? 'standby' : 'open', label: s.running ? 'Colocar em espera' : 'Abrir jogo' },
    { id: 'minimize', label: s.minimized ? 'Restaurar' : 'Minimizar (continua rodando)', enabled: s.running },
    { id: 'toggle', label: s.active ? 'Tirar da tela' : 'Pôr na tela' },
    { type: 'separator' },
    { id: 'light', label: 'Modo leve', type: 'checkbox', checked: !!s.light },
    { id: 'mute', label: 'Sem som', type: 'checkbox', checked: !!s.muted },
    { id: 'keep', label: 'Manter ativo (anti-AFK)', type: 'checkbox', checked: !!(s.keepAlive && s.keepAlive.on) },
    { type: 'separator' },
    ...(s.live ? [{ id: 'liveHist', label: 'Histórico da live…' }] : []),
    { id: 'edit', label: 'Editar conta…' },
    { id: 'editLogin', label: 'Login automático…' },
    { id: 'editProxy', label: 'Proxy…' },
    { id: 'testIp', label: 'Testar IP' },
    { id: 'duplicate', label: 'Duplicar conta' },
    { id: 'external', label: 'Abrir no navegador' },
    { type: 'separator' },
    { id: 'remove', label: 'Excluir…' }
  ];
}
async function openMenu(id) {
  const s = siteById(id);
  if (!s) return;
  selectedId = id;
  renderPanes(); renderList();
  const r = await multitela.menu(accountMenuItems(s));
  if (!r) return;
  if (r === 'edit') return openEditor(id, 'geral');
  if (r === 'liveHist') return openEditor(id, 'avancado');
  if (r === 'editLogin') return openEditor(id, 'login');
  if (r === 'editProxy') return openEditor(id, 'proxy');
  if (r === 'testIp') { openEditor(id, 'proxy'); return cmd('testIp', { id }); }
  if (r === 'keep') return cmd('keepAlive', { id, on: !(s.keepAlive && s.keepAlive.on) });
  return runAction(r, id, null);
}

async function runAction(act, id, box) {
  const s = siteById(id);
  if (!s) return;
  switch (act) {
    case 'toggle': case 'standby': case 'minimize': case 'reload': case 'home': case 'mute':
    case 'fit': case 'feature': case 'open': case 'external': case 'testIp': case 'light': case 'duplicate':
      return cmd(act, { id });
    case 'zoomIn': return cmd('zoom', { id, delta: 0.1 });
    case 'zoomOut': return cmd('zoom', { id, delta: -0.1 });
    case 'solo':
      if (!s.running || !s.active || s.minimized) await cmd('open', { id });
      return cmd('solo', { id });
    case 'menu': return openMenu(id);
    case 'more': return openEditor(id);
    case 'closeEditor': return closeEditor();
    case 'loginNow': return cmd('loginNow', { id });
    case 'clearLoginPass':
      if (confirm(`Apagar a senha salva de "${s.name}"?`)) {
        return cmd('edit', { id, login: { ...s.login, pass: '', clearPass: true, auto: false } }).then(() => {
          box.querySelector('.lAuto').checked = false;
          box.querySelector('.lPass').value = '';
        });
      }
      return;
    case 'save': {
      const q = (c) => box.querySelector(c).value;
      const data = {
        id, name: q('.editName'), game: q('.editGame'), url: q('.editUrl'), watchText: q('.watchText'),
        proxy: { type: q('.pType'), host: q('.pHost'), port: q('.pPort'), user: q('.pUser'), pass: q('.pPass') },
        autoStart: box.querySelector('.autoStart').checked,
        login: { auto: box.querySelector('.lAuto').checked, user: q('.lUser'), pass: q('.lPass'), host: q('.lHost'), userSel: q('.lUserSel'), passSel: q('.lPassSel'), submitSel: q('.lSubmitSel'), openSel: q('.lOpenSel') }
      };
      const pos = q('.editPos');
      closeEditor();
      if (s.active && !s.minimized && pos && Number(pos) !== slotOf(id)) await cmd('moveTo', { id, pos });
      await cmd('edit', data);
      toast(`${data.name || s.name}: salvo`, true);
      return;
    }
    case 'clear':
      if (confirm(`Apagar login, cookies e dados salvos de "${s.name}"?`)) return cmd('clear', { id });
      return;
    case 'remove':
      if (confirm(`Excluir "${s.name}" da lista? O login e os dados dela também são apagados.`)) {
        if (editingId === id) closeEditor();
        await cmd('clear', { id });
        return cmd('remove', { id });
      }
  }
}

// Clique numa conta da lista: em espera = abre; aberta = seleciona (no Destaque vira a tela grande).
function clickAccount(id) {
  const s = siteById(id);
  if (!s) return;
  if (currentGame() && s.game !== currentGame()) cmd('viewGame', { value: s.game });
  if (!s.running || !s.active || s.minimized) { selectedId = id; cmd('open', { id }); return; }
  selectedId = selectedId === id ? null : id;
  if (selectedId && viewMode() === 'destaque' && state.featuredId !== id) cmd('feature', { id });
  render();
}

$('list').addEventListener('click', (e) => {
  const gbtn = e.target.closest('button[data-gact]');
  if (gbtn) { const g = e.target.closest('.group'); cmd(gbtn.dataset.gact, { game: g.dataset.game }); return; }
  const li = e.target.closest('.item');
  if (!li) return;
  const btn = e.target.closest('button[data-act]');
  if (btn) { runAction(btn.dataset.act, li.dataset.id, li); return; }
  clickAccount(li.dataset.id);
});
$('list').addEventListener('dblclick', (e) => {
  const li = e.target.closest('.item');
  if (li && !e.target.closest('button')) runAction('solo', li.dataset.id, li);
});
$('list').addEventListener('contextmenu', (e) => {
  const li = e.target.closest('.item');
  if (li) { e.preventDefault(); openMenu(li.dataset.id); }
});

// Arrastar para mudar a ordem (e a posição na tela).
let dragId = null;
$('list').addEventListener('dragstart', (e) => {
  const li = e.target.closest('.item');
  if (!li) return;
  dragId = li.dataset.id;
  li.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
});
$('list').addEventListener('dragover', (e) => {
  if (!dragId) return;
  e.preventDefault();
  for (const x of $('list').querySelectorAll('.dropBefore')) x.classList.remove('dropBefore');
  const li = e.target.closest('.item');
  if (li && li.dataset.id !== dragId) li.classList.add('dropBefore');
});
$('list').addEventListener('drop', (e) => {
  e.preventDefault();
  const li = e.target.closest('.item');
  const g = e.target.closest('.group');
  if (dragId && li && li.dataset.id !== dragId) cmd('reorder', { id: dragId, before: li.dataset.id });
  else if (dragId && g && !li) cmd('reorder', { id: dragId, before: null });
});
$('list').addEventListener('dragend', () => {
  dragId = null;
  for (const x of $('list').querySelectorAll('.dropBefore, .dragging')) x.classList.remove('dropBefore', 'dragging');
});

// Painéis: botões da faixa; clique no nome seleciona; duplo clique amplia.
$('panesLayer').addEventListener('click', (e) => {
  const holder = e.target.closest('[data-id]');
  if (!holder) return;
  const btn = e.target.closest('button[data-act]');
  if (btn) { runAction(btn.dataset.act, holder.dataset.id, holder); return; }
  if (e.target.closest('.pbar')) { selectedId = selectedId === holder.dataset.id ? null : holder.dataset.id; render(); }
});
$('panesLayer').addEventListener('dblclick', (e) => {
  const bar = e.target.closest('.pbar');
  if (bar && !e.target.closest('button')) runAction('solo', bar.dataset.id, bar);
});
$('panesLayer').addEventListener('contextmenu', (e) => {
  const holder = e.target.closest('[data-id]');
  if (!holder) return;
  e.preventDefault();
  openMenu(holder.dataset.id);
});
$('editor').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-act]');
  if (btn) runAction(btn.dataset.act, $('editor').dataset.id, $('editor'));
});

$('filters').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-filter]');
  if (b) { filter = b.dataset.filter; renderList(); }
});
$('addBtn').addEventListener('click', () => showPage('add'));
$('railAdd').addEventListener('click', () => showPage('add'));
$('railAll').addEventListener('click', () => { cmd('viewGame', { value: '' }); showPage('list'); });
$('railSettings').addEventListener('click', () => showPage(page === 'settings' ? 'list' : 'settings'));
$('railAlerts').addEventListener('click', () => showPage(page === 'alerts' ? 'list' : 'alerts'));
$('toggleSidebar').addEventListener('click', () => cmd('sidebar'));

$('liveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ch = $('liveCh').value.trim();
  if (!ch) return;
  if (!/(twitch\.tv|kick\.com)\/[\w.-]{2,}/i.test(ch) && !/^@?[\w.-]{2,40}$/.test(ch)) return toast('Confira o nome do canal: só letras, números e _ (ou cole o link).');
  await cmd('addLive', { platform: $('livePf').value, channel: ch });
  $('liveCh').value = '';
  toast('Live adicionada. Na primeira vez, entre na sua conta da ' + ($('livePf').value === 'kick' ? 'Kick' : 'Twitch') + ' dentro do painel.', true);
  showPage('list');
});
$('addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  await cmd('add', { name: $('addName').value, url: $('addUrl').value, game: $('addGame').value });
  $('addName').value = '';
  $('addGame').value = '';
  $('addUrl').value = '';
  showPage('list');
  toast('Conta adicionada: faça o login nela uma vez', true);
});

// Renomear o jogo: duplo clique no título da lateral.
function renameGame() {
  const game = currentGame() || (games().length === 1 ? games()[0] : '');
  if (!game) return;
  const name = $('gameTitle');
  name.contentEditable = 'plaintext-only';
  name.focus();
  document.getSelection().selectAllChildren(name);
  const onKey = (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); name.blur(); }
    if (ev.key === 'Escape') { name.textContent = game; name.blur(); }
  };
  name.addEventListener('keydown', onKey);
  name.addEventListener('blur', () => {
    name.contentEditable = 'false';
    name.removeEventListener('keydown', onKey);
    const value = name.textContent.trim();
    if (value && value !== game) cmd('renameGame', { game, value });
    else name.textContent = game;
  }, { once: true });
}
$('gameTitle').addEventListener('dblclick', renameGame);

// Configurações
$('fitWidth').addEventListener('change', (e) => cmd('fitWidth', { value: e.target.value }));
$('borderless').addEventListener('change', () => cmd('borderless'));
$('autoReconnect').addEventListener('change', () => cmd('autoReconnect'));
$('watch').addEventListener('change', () => cmd('watch'));
$('watchNotify').addEventListener('change', () => cmd('watchNotify'));
$('watchReload').addEventListener('change', (e) => cmd('watchReload', { value: e.target.value }));
$('rightClickFocus').addEventListener('change', () => cmd('rightClickFocus'));
$('zoomFull').addEventListener('change', () => cmd('zoomFull'));
$('openAtLogin').addEventListener('change', () => cmd('openAtLogin'));
$('startHidden').addEventListener('change', () => cmd('startHidden'));
$('fps').addEventListener('change', (e) => cmd('fps', { value: e.target.value }));
$('fpsCustom').addEventListener('change', (e) => cmd('fps', { value: 'custom', custom: e.target.value }));
$('fpsLock').addEventListener('change', () => cmd('fpsLock'));
$('manyCap').addEventListener('change', () => cmd('manyCap'));
$('joinFrames').addEventListener('change', () => cmd('joinFrames'));
$('hiddenFps').addEventListener('change', (e) => cmd('hiddenFps', { value: e.target.value }));
$('perfMode').addEventListener('change', (e) => cmd('perfMode', { value: e.target.value }));
$('forceGpu').addEventListener('change', () => cmd('forceGpu'));
$('gpuRestart').addEventListener('click', () => cmd('restart'));
$('restartBtn').addEventListener('click', () => {
  if (confirm('O MultiTela vai fechar e abrir de novo para aplicar. Contas e logins continuam. Continuar?')) cmd('restart');
});
$('tray').addEventListener('click', () => cmd('tray'));
$('muteAll').addEventListener('click', () => cmd('muteAll'));
$('reloadAll').addEventListener('click', () => cmd('reloadAll'));
$('allOpen').addEventListener('click', () => cmd('standbyAll', { value: false }));
$('allStandby').addEventListener('click', () => cmd('standbyAll', { value: true }));
$('lightOn').addEventListener('click', () => cmd('lightAll', { value: true }));
$('lightOff').addEventListener('click', () => cmd('lightAll', { value: false }));
$('diag').addEventListener('toggle', renderDiag);
$('authForm').addEventListener('submit', (e) => {
  e.preventDefault();
  cmd('login', { user: $('authUser').value, pass: $('authPass').value, remember: $('authRemember').checked });
});
$('logoutBtn').addEventListener('click', () => cmd('logout'));

// ---------- Atalhos ----------
function shortcut(k) {
  if (!state) return false;
  if (k.alt && !k.control && /^[1-9]$/.test(k.key)) {
    const p = panes.panes.find((x) => x.slot === Number(k.key));
    const id = state.soloId && !p ? state.soloId : p?.id;
    if (id) { selectedId = id; runAction('solo', id, null); }
    return true;
  }
  if (k.control && k.key === 'Tab') {
    const list = games().length > 1 ? ['', ...games()] : games();
    if (list.length < 2) return true;
    const i = list.indexOf(currentGame());
    cmd('viewGame', { value: list[(i + (k.shift ? -1 : 1) + list.length) % list.length] });
    return true;
  }
  if (k.control && k.key.toLowerCase() === 'k') { focusSearch(); return true; }
  return false;
}
document.addEventListener('keydown', (e) => {
  if (shortcut({ key: e.key, alt: e.altKey, control: e.ctrlKey, shift: e.shiftKey })) { e.preventDefault(); return; }
  if (e.key === 'Escape') {
    if (state?.soloId) cmd('unsolo');
    else if (page !== 'list' && !e.target.closest('input, select')) showPage('list');
    else if (selectedId) { selectedId = null; render(); }
  }
});
multitela.on('key', (k) => shortcut(k));

multitela.on('state', (s) => { state = s; render(); });
multitela.on('update', (u) => { update = u; renderUpdate(); });
multitela.on('panes', (p) => { panes = p; if (state) { renderPanes(); renderList(); } });
multitela.on('memory', (m) => {
  memory = m;
  if (!state) return;
  if (page === 'settings') renderSettings();
  renderHead(); renderList(); renderStats(); renderDiag();
  if (panes.panes.length) renderPanes();
});
renderUpdate();
