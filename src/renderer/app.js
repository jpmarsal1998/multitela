'use strict';
/* global multitela */
const $ = (id) => document.getElementById(id);
const cmd = (name, args) => multitela.cmd(name, args);

let state = null;
let panes = { mode: 'grade', panes: [] };
let memory = { perSite: {}, total: 0 };
const items = new Map(); // id -> <li>
let editingId = null; // conta aberta no editor
let update = { state: 'idle', version: '' };

const siteById = (id) => state.sites.find((s) => s.id === id);

function status(s) {
  if (!s.running) return { text: 'Em espera', cls: 'off' };
  if (s.reconnect) return { text: s.reconnect, cls: 'warn' };
  if (s.watch) return { text: s.watch, cls: 'warn' };
  if (/pausado|não passou|proxy vazia/i.test(s.loginStatus || '')) {
    return { text: /proxy/i.test(s.loginStatus) ? '🔑 Senha do proxy vazia' : /pausado/i.test(s.loginStatus) ? '🔑 Login automático pausado' : '🔑 Login não passou', cls: 'warn' };
  }
  if (s.minimized) return { text: 'Minimizado', cls: 'min' };
  if (!s.active) return { text: 'Oculto', cls: 'off' };
  if (state.crashed.includes(s.id)) return { text: 'Travou', cls: 'off' };
  return { text: 'Jogo aberto', cls: '' };
}

// ---------- Barra lateral (contas agrupadas por jogo) ----------
const groups = new Map(); // nome do jogo -> <li class="group">

function slotOf(id) {
  const p = panes.panes.find((x) => x.id === id);
  return p && p.slot ? p.slot : null;
}

// Jogo mostrado na tela agora ('' = todos).
function currentGame() {
  const g = state.viewGame;
  return g && state.sites.some((s) => s.game === g) ? g : '';
}

function layoutOf(game) {
  const l = state.gameLayout?.[game];
  return ['grade', 'destaque', 'janelas'].includes(l) ? l : state.layout;
}
function viewMode() { return currentGame() ? layoutOf(currentGame()) : state.layout; }

function statusText(s) {
  const st = statusBase(s);
  return s.light && s.running ? { ...st, text: st.text + ' · leve' } : st;
}

function statusBase(s) {
  const st = status(s);
  if (st.text !== 'Jogo aberto') return st;
  if (layoutOf(s.game) === 'janelas') return { text: 'Jogando · janela', cls: '' };
  const slot = slotOf(s.id);
  if (!slot && currentGame() && s.game !== currentGame()) return { text: 'Jogando · em 2º plano', cls: '' };
  return { text: slot ? `Jogando · painel ${slot}` : 'Jogando', cls: '' };
}

// ---------- Barra de jogos (um botão por jogo, como abas) ----------
const railBtns = new Map();
function initials(name) {
  const w = String(name).replace(/\.(com|io|net|org|gg|br|app|online)\b.*$/i, '').split(/[\s._-]+/).filter(Boolean);
  return ((w[0] || '?')[0] + (w[1] ? w[1][0] : (w[0] || '')[1] || '')).toUpperCase();
}
function hue(name) { let h = 0; for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
function railButton(key, label, title) {
  let b = railBtns.get(key);
  if (!b) {
    b = document.createElement('button');
    b.className = 'railBtn';
    b.dataset.game = key;
    b.addEventListener('click', () => cmd('viewGame', { value: b.dataset.game }));
    railBtns.set(key, b);
  }
  b.title = title;
  return b;
}
function renderRail() {
  const games = [...new Set(state.sites.map((s) => s.game))];
  const cur = currentGame();
  const out = [];
  if (games.length > 1) {
    const all = railButton('', '', 'Todos os jogos juntos');
    all.textContent = '▦';
    all.classList.toggle('on', !cur);
    out.push(all, Object.assign(document.createElement('div'), { className: 'railSep' }));
  }
  for (const game of games) {
    const sites = state.sites.filter((s) => s.game === game);
    const playing = sites.filter((s) => state.running.includes(s.id)).length;
    const b = railButton(game, game, `${game} — ${playing} jogando · ${sites.length} salva${sites.length === 1 ? '' : 's'}`);
    const icon = state.gameIcons?.[game];
    const key = (icon ? 'i' : 't') + (icon || initials(game)) + '|' + playing;
    if (b.dataset.key !== key) {
      b.dataset.key = key;
      b.replaceChildren();
      if (icon) { const img = document.createElement('img'); img.src = icon; img.alt = ''; b.append(img); }
      else { b.textContent = initials(game); b.style.color = `hsl(${hue(game)} 70% 70%)`; }
      if (playing) b.append(Object.assign(document.createElement('span'), { className: 'badge', textContent: String(playing) }));
    }
    b.classList.toggle('on', game === cur || games.length === 1);
    b.classList.toggle('sleep', !playing);
    out.push(b);
  }
  for (const k of [...railBtns.keys()]) if (k && !games.includes(k)) railBtns.delete(k);
  $('gameRail').replaceChildren(...out);
}

// Explica o que vai acontecer com o FPS escolhido para a conta.
function siteFpsHint(li, choice, custom) {
  const hz = state.monitorHz;
  const n = choice === 'custom' ? Number(custom) || 60 : Number(choice);
  const el = li.querySelector('.siteFpsInfo');
  if (!el) return;
  el.textContent = !choice ? '' :
    n > hz && !state.fpsLock ? `Seu monitor é de ${hz} Hz: esta conta roda a ${hz} FPS (o máximo que a tela mostra). Para passar disso, marque "Fixar FPS" na aba Tela.` :
    n > hz ? `${n} FPS sem sincronia de tela ("Fixar FPS" ligado).` : '';
}

function fillForm(li, s) {
  li.querySelector('.editName').value = s.name;
  li.querySelector('.editGame').value = s.game;
  li.querySelector('.editUrl').value = s.url;
  li.querySelector('.watchText').value = s.watchText || '';
  const pos = li.querySelector('.editPos');
  const n = state.sites.filter((x) => x.active && x.url && !x.minimized && (!currentGame() || x.game === s.game)).length + (s.active && !s.minimized ? 0 : 1);
  pos.replaceChildren(...[...Array(Math.max(1, n))].map((_, i) => new Option(String(i + 1), String(i + 1))));
  pos.value = String(slotOf(s.id) || n);
  li.querySelector('.autoStart').checked = s.autoStart;
  li.querySelector('.siteFps').value = s.fps || '';
  li.querySelector('.siteFpsCustom').value = s.fpsCustom || '';
  li.querySelector('.siteFpsCustom').hidden = s.fps !== 'custom';
  siteFpsHint(li, s.fps, s.fpsCustom);
  li.querySelector('.lAuto').checked = s.login.auto;
  li.querySelector('.lUser').value = s.login.user;
  li.querySelector('.lPass').value = s.login.pass || '';
  li.querySelector('.lPass').placeholder = 'Senha';
  li.querySelector('.lHost').value = s.login.host;
  li.querySelector('.lUserSel').value = s.login.userSel;
  li.querySelector('.lPassSel').value = s.login.passSel;
  li.querySelector('.lSubmitSel').value = s.login.submitSel;
  li.querySelector('details').open = !!(s.login.host || s.login.userSel || s.login.passSel || s.login.submitSel);
  li.querySelector('.pType').value = s.proxy.type;
  li.querySelector('.pHost').value = s.proxy.host;
  li.querySelector('.pPort').value = s.proxy.port || '';
  li.querySelector('.pUser').value = s.proxy.user;
  li.querySelector('.pPass').value = s.proxy.pass || '';
  li.querySelector('.pPass').placeholder = 'Senha';
  updateProxyFields(li);
}
function updateProxyFields(li) {
  const t = li.querySelector('.pType').value;
  li.querySelectorAll('.proxyFields').forEach((r) => { r.hidden = t === 'none'; });
  li.querySelector('.authFields').hidden = t === 'none' || t === 'socks5';
}

function renderItem(s) {
  let li = items.get(s.id);
  if (!li) {
    li = $('itemTpl').content.firstElementChild.cloneNode(true);
    li.dataset.id = s.id;
    items.set(s.id, li);
  }
  const st = statusText(s);
  const chip = li.querySelector('.chip');
  chip.textContent = st.text;
  chip.title = st.text;
  chip.className = 'chip ' + st.cls;
  li.classList.toggle('hidden-site', !s.active);
  li.classList.toggle('is-solo', state.soloId === s.id);
  li.querySelector('.name').textContent = s.name;
  li.querySelector('.name').title = s.url;
  li.querySelector('.solo').classList.toggle('on', state.soloId === s.id);
  li.querySelector('.standby').classList.toggle('on', s.running);
  li.querySelector('.min').classList.toggle('on', s.minimized);
  li.querySelector('.light').classList.toggle('on', !!s.light);
  const ip = s.proxy.type !== 'none' ? `proxy ${s.proxy.host}` : '';
  li.querySelector('.ipinfo').textContent = ip;
  li.querySelector('.ipinfo').title = ip;
  const mb = memory.perSite[s.id];
  const fps = memory.fps?.[s.id];
  li.querySelector('.mem').textContent = state.running.includes(s.id) && mb
    ? mb + ' MB' + (fps ? ` · ${fps} fps` : '') : (s.running ? '' : '0 MB');
  li.classList.toggle('editing', editingId === s.id);
  return li;
}

function renderGroup(game, sites) {
  let g = groups.get(game);
  if (!g) {
    g = $('groupTpl').content.firstElementChild.cloneNode(true);
    groups.set(game, g);
  }
  g.dataset.game = game;
  g.querySelector('.gname').textContent = game;
  const playing = sites.filter((s) => s.running && s.active && state.running.includes(s.id)).length;
  g.querySelector('.gcount').textContent = `${playing} jogando · ${sites.length} salva${sites.length === 1 ? '' : 's'}`;
  const ul = g.querySelector('.accounts');
  sites.forEach((s, i) => {
    const li = renderItem(s);
    if (ul.children[i] !== li) ul.insertBefore(li, ul.children[i] || null);
  });
  return g;
}

function renderSidebar() {
  $('sidebar').classList.toggle('closed', !state.sidebarOpen || !!state.soloId);
  $('rightClickFocus').checked = state.rightClickFocus;
  $('zoomFull').checked = !!state.zoomFull;
  $('openAtLogin').checked = state.openAtLogin;
  if (document.activeElement !== $('fps')) $('fps').value = state.fps;
  $('fpsCustom').hidden = state.fps !== 'custom';
  if (document.activeElement !== $('fpsCustom')) $('fpsCustom').value = state.fpsCustom;
  $('fpsLock').checked = state.fpsLock;
  $('manyCap').checked = state.manyCap;
  if (document.activeElement !== $('hiddenFps')) $('hiddenFps').value = String(state.hiddenFps);
  $('fpsLock').disabled = state.fps === 'unlimited';
  const hz = state.monitorHz;
  const n = state.fps === 'custom' ? state.fpsCustom : Number(state.fps);
  const exact = state.uncapped && !state.needsRestart;
  $('fpsInfo').textContent = `Seu monitor: ${hz} Hz. ` + (
    state.fps === 'auto' ? 'Os jogos acompanham o monitor.' :
    state.fps === 'unlimited' ? 'Sem limite: usa bem mais CPU e placa de vídeo.' :
    state.fpsLock ? (exact ? `Fixado em ${n} FPS.` : `Será fixado em ${n} FPS depois de reiniciar.`) :
    n < hz ? `Até ${n} FPS (economiza CPU/placa de vídeo).` :
    n === hz ? `${n} FPS, igual ao monitor.` :
    `${n} FPS: acima do monitor, roda sem sincronia de tela.`);
  $('restartBtn').hidden = !state.needsRestart;
  $('forceGpu').checked = !!state.forceGpu;
  $('gpuWarn').hidden = !state.gpuOff;
  $('gpuWarnText').textContent = state.gpuCrashes
    ? `⚠️ A placa de vídeo parou de ser usada depois que o processo de vídeo travou (${state.gpuCrashes}x). Os jogos ficam bem mais lentos.`
    : '⚠️ A placa de vídeo não está sendo usada: os jogos estão sendo desenhados pelo processador. Atualize o driver ou marque "Forçar placa de vídeo" (aba Tela → Diagnóstico).';
  if (document.activeElement !== $('perfMode')) $('perfMode').value = state.perfMode;
  $('startHidden').checked = state.startHidden;
  $('startHidden').disabled = !state.openAtLogin;
  $('columns').value = String(state.columns);
  if (document.activeElement !== $('layout')) $('layout').value = viewMode();
  $('layout').title = currentGame() ? `Vale só para ${currentGame()}` : 'Vale para todos os jogos';
  $('layoutLabel').textContent = currentGame() ? `Layout de ${currentGame()}` : 'Layout (todos)';
  $('aspect').value = state.aspect;
  $('borderless').checked = state.borderless;
  $('autoReconnect').checked = state.autoReconnect;
  $('watch').checked = state.watch;
  $('watchNotify').checked = state.watchNotify;
  $('watchNotify').disabled = !state.watch;
  if (document.activeElement !== $('watchReload')) $('watchReload').value = String(state.watchReload);
  if (document.activeElement !== $('fitWidth')) $('fitWidth').value = state.fitWidth;
  $('columns').disabled = viewMode() !== 'grade';

  // Agrupa na ordem em que os jogos aparecem.
  const byGame = new Map();
  for (const s of state.sites) {
    if (!byGame.has(s.game)) byGame.set(s.game, []);
    byGame.get(s.game).push(s);
  }
  for (const [id, li] of items) if (!siteById(id)) { li.remove(); items.delete(id); }
  for (const [game, g] of groups) if (!byGame.has(game)) { g.remove(); groups.delete(game); }
  const list = $('list');
  [...byGame].forEach(([game, sites], i) => {
    const g = renderGroup(game, sites);
    if (list.children[i] !== g) list.insertBefore(g, list.children[i] || null);
    // Separado por jogo: a lista mostra só o jogo escolhido na barra de jogos.
    g.hidden = !!currentGame() && game !== currentGame();
    g.classList.toggle('current', !!currentGame() && game === currentGame());
  });
  // Contas que mudaram de jogo: tira do grupo antigo.
  for (const g of groups.values()) {
    for (const li of [...g.querySelector('.accounts').children]) {
      const s = siteById(li.dataset.id);
      if (!s || s.game !== g.dataset.game) li.remove();
    }
  }
  $('gamesList').replaceChildren(...[...byGame.keys()].map((k) => new Option(k)));
  $('empty').hidden = state.sites.length > 0;
  renderStats();
  renderEditor();
}

// ---------- Abas e editor de conta ----------
function showTab(name) {
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === name);
  $('tab-contas').hidden = name !== 'contas';
  $('tab-tela').hidden = name !== 'tela';
  $('editor').hidden = name !== 'editor';
}
document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) { editingId = null; showTab(b.dataset.tab); render(); }
});

function openEditor(id) {
  const s = siteById(id);
  if (!s) return;
  editingId = id;
  const ed = $('editor');
  ed.dataset.id = id;
  fillForm(ed, s);
  showTab('editor');
  ed.scrollTop = 0;
  render();
}
function closeEditor() {
  editingId = null;
  showTab('contas');
  render();
}
function renderEditor() {
  if (!editingId) return;
  const s = siteById(editingId);
  if (!s) { closeEditor(); return; }
  const ed = $('editor');
  ed.querySelector('.edtitle').textContent = `${s.game} · ${s.name}`;
  ed.querySelector('.showBtn').textContent = s.active ? '👁 Tirar da tela' : '👁 Pôr na tela';
  ed.querySelector('.edip').textContent = s.ip || '';
  ed.querySelector('.lStatus').textContent = s.loginStatus || (s.login.hasPass ? (s.login.auto ? 'Senha salva. Entra sozinho quando a tela de login aparecer.' : 'Senha salva.') : '');
}
$('editor').querySelector('.pType').addEventListener('change', () => updateProxyFields($('editor')));

// ---------- Rodapé: CPU, painéis e atualização ----------
function renderStats() {
  const parts = [];
  parts.push(memory.cpu != null ? `CPU ${memory.cpu}%` : 'CPU —');
  const n = memory.panels ?? state.running.length;
  parts.push(`${n} ${n === 1 ? 'painel' : 'painéis'}`);
  if (memory.total) parts.push(`${memory.total} MB`);
  // Média só das telas que estão aparecendo (as escondidas rodam a 30 de propósito).
  const seen = memory.diag?.seen;
  const f = Object.entries(memory.fps || {}).filter(([id, x]) => x > 0 && (!seen || !seen.length || seen.includes(id))).map(([, x]) => x);
  if (f.length) parts.push(`FPS ${Math.round(f.reduce((a, b) => a + b, 0) / f.length)}`);
  $('stats').textContent = parts.join(' · ');
}
// Mostra onde está o gargalo, em português claro.
function renderDiag() {
  const d = memory.diag;
  if (!d || !$('diag').open) return;
  const lines = [];
  const g = d.gpu;
  if (g) {
    const st = g.status || {};
    const hw = String(st.gpu_compositing || '').startsWith('enabled');
    const webgl = String(st.webgl || '');
    const c2d = String(st['2d_canvas'] || '');
    lines.push(['Placa de vídeo', (g.device || g.vendor || g.renderer || 'desconhecida') + (g.driver ? ` (driver ${g.driver})` : '')]);
    lines.push(['Aceleração', hw ? '✅ ligada' : '❌ DESLIGADA: os jogos estão sendo desenhados pelo processador', hw ? '' : 'bad']);
    lines.push(['WebGL / Canvas', `${webgl.startsWith('enabled') ? '✅' : '❌ ' + webgl} / ${c2d.startsWith('enabled') ? '✅' : '❌ ' + c2d}`, webgl.startsWith('enabled') && c2d.startsWith('enabled') ? '' : 'bad']);
  } else lines.push(['Placa de vídeo', 'lendo…']);
  lines.push(['Processo de vídeo', `${d.gpuCpu}% de 1 núcleo` + (d.gpuCpu >= 80 ? ' ⚠️ no limite (é o gargalo)' : ''), d.gpuCpu >= 80 ? 'bad' : '']);
  lines.push(['Jogo mais pesado', `${d.tabMax}% de 1 núcleo` + (d.tabMax >= 85 ? ' ⚠️ o jogo em si está no limite' : ''), d.tabMax >= 85 ? 'bad' : '']);
  lines.push(['Interface do app', `${d.browserCpu}% de 1 núcleo` + (d.browserCpu >= 80 ? ' ⚠️ no limite' : ''), d.browserCpu >= 80 ? 'bad' : '']);
  lines.push(['Processador (PC todo)', `${Math.round(memory.cpu || 0)}% (${d.cores} núcleos)`]);
  if (d.gpuCrashes) lines.push(['Travamentos do processo de vídeo', String(d.gpuCrashes), 'bad']);
  const seen = d.seen || [];
  const fl = seen.map((id) => memory.fps?.[id]).filter((x) => x > 0);
  if (fl.length) lines.push(['FPS das telas visíveis', `mín ${Math.min(...fl)} · média ${Math.round(fl.reduce((a, b) => a + b, 0) / fl.length)} · máx ${Math.max(...fl)} (${seen.length} telas, monitor ${d.monitorHz} Hz)`]);
  $('diagBody').replaceChildren(...lines.map(([k, v, cls]) => {
    const row = document.createElement('div');
    row.className = 'drow ' + (cls || '');
    row.append(Object.assign(document.createElement('span'), { textContent: k }), Object.assign(document.createElement('b'), { textContent: v }));
    return row;
  }));
}

function renderUpdate() {
  const b = $('updateBtn');
  const v = update.version ? 'Versão ' + update.version : 'Versão';
  const map = {
    latest: [`✓ ${v} atualizada`, 'ok'],
    checking: ['Procurando atualização…', 'busy'],
    downloading: [update.text || 'Baixando atualização…', 'busy'],
    ready: [`⟳ Reiniciar e atualizar para ${update.next}`, 'ready'],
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

// ---------- Barras dos painéis e telas em espera ----------
function place(el, r) {
  el.style.left = r.x + 'px';
  el.style.top = r.y + 'px';
  el.style.width = r.w + 'px';
  if (r.h != null) el.style.height = r.h + 'px';
}

function renderPanes() {
  const layer = $('panesLayer');
  const out = [];
  if (panes.mode === 'janelas') {
    const msg = document.createElement('div');
    msg.className = 'message';
    const left = state.sidebarOpen && !state.soloId ? 366 : 46;
    msg.style.left = (left + 40) + 'px';
    msg.style.top = '40px';
    msg.textContent = (currentGame() ? `Modo Janelas em ${currentGame()}: cada conta aberta fica na sua própria janela. ` : 'Modo Janelas: cada jogo aberto fica na sua própria janela. ') +
      'Mova, redimensione e minimize como qualquer janela do Windows. ' +
      'Fechar a janela de um jogo coloca ele em espera.';
    out.push(msg);
  }
  for (const p of panes.panes) {
    const s = siteById(p.id);
    if (!s || !p.bar) continue;
    if (panes.barH) {
      const bar = $('barTpl').content.firstElementChild.cloneNode(true);
      bar.dataset.id = s.id;
      place(bar, p.bar);
      bar.classList.toggle('narrow', p.bar.w < 430);
      bar.classList.toggle('tiny', p.bar.w < 300);
      const st = status(s);
      bar.querySelector('.chip').textContent = st.text;
      bar.querySelector('.chip').className = 'chip ' + st.cls;
      bar.querySelector('.pname').textContent = `${s.game} · ${s.name}`;
      bar.querySelector('.pname').title = `${s.game} · ${s.name}`;
      bar.querySelector('.mute').textContent = s.muted ? '🔇' : '🔊';
      bar.querySelector('.zoom').textContent = Math.round(s.zoom * 100) + '%';
      bar.querySelector('.fit').classList.toggle('on', s.autoFit);
      bar.querySelector('.light').classList.toggle('on', !!s.light);
      bar.querySelector('.solo').classList.toggle('on', state.soloId === s.id);
      const feat = bar.querySelector('.feat');
      feat.hidden = panes.mode !== 'destaque';
      feat.classList.toggle('on', state.featuredId === s.id);
      out.push(bar);
    }
    if (p.kind === 'standby') {
      const body = document.createElement('div');
      body.className = 'pbody';
      body.dataset.id = s.id;
      place(body, p.body);
      body.innerHTML = '<div class="standbyCard"><div class="big">⏸</div><div class="t"></div>' +
        '<div class="hint">Em espera — não está usando memória</div>' +
        '<button class="primary" data-act="open">▶ Abrir jogo</button></div>';
      body.querySelector('.t').textContent = `${s.game} · ${s.name}`;
      body.classList.toggle('small', p.body.h < 170 || p.body.w < 240);
      out.push(body);
    }
  }
  layer.replaceChildren(...out);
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
  if (state.edition) {
    document.querySelector('.brand').textContent = state.edition;
    document.title = state.edition;
    $('updateBtn').textContent = 'Edição de teste (sem atualização automática)';
  }
  renderAuth();
  renderRail();
  renderSidebar();
  renderPanes();
}

// ---------- Ações ----------
async function runAction(act, id, li) {
  const s = siteById(id);
  if (!s) return;
  switch (act) {
    case 'toggle': case 'standby': case 'minimize': case 'reload': case 'home': case 'mute':
    case 'fit': case 'feature': case 'open': case 'external': case 'testIp': case 'light':
      return cmd(act, { id });
    case 'zoomIn': return cmd('zoom', { id, delta: 0.1 });
    case 'zoomOut': return cmd('zoom', { id, delta: -0.1 });
    case 'solo':
      if (!s.running || !s.active || s.minimized) await cmd('open', { id });
      return cmd('solo', { id });
    case 'more': return openEditor(id);
    case 'closeEditor': return closeEditor();
    case 'loginNow': return cmd('loginNow', { id });
    case 'clearLoginPass':
      if (confirm(`Apagar a senha salva de "${s.name}"?`)) {
        return cmd('edit', { id, login: { ...s.login, pass: '', clearPass: true, auto: false } }).then(() => {
          li.querySelector('.lAuto').checked = false;
          li.querySelector('.lPass').value = '';
          li.querySelector('.lPass').placeholder = 'Senha';
        });
      }
      return;
    case 'save': {
      const q = (c) => li.querySelector(c).value;
      closeEditor();
      const pos = q('.editPos');
      if (s.active && !s.minimized && pos && Number(pos) !== slotOf(id)) await cmd('moveTo', { id, pos });
      return cmd('edit', {
        id, name: q('.editName'), game: q('.editGame'), url: q('.editUrl'), watchText: q('.watchText'),
        proxy: { type: q('.pType'), host: q('.pHost'), port: q('.pPort'), user: q('.pUser'), pass: q('.pPass') },
        autoStart: li.querySelector('.autoStart').checked,
        login: {
          auto: li.querySelector('.lAuto').checked, user: q('.lUser'), pass: q('.lPass'), host: q('.lHost'),
          userSel: q('.lUserSel'), passSel: q('.lPassSel'), submitSel: q('.lSubmitSel')
        }
      });
    }
    case 'clear':
      if (confirm(`Apagar login, cookies e dados salvos de "${s.name}"?`)) return cmd('clear', { id });
      return;
    case 'remove':
      if (confirm(`Excluir "${s.name}" da lista?`)) { closeEditor(); await cmd('clear', { id }); return cmd('remove', { id }); }
  }
}

function delegate(container, selector) {
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    const holder = e.target.closest(selector);
    if (btn && holder) runAction(btn.dataset.act, holder.dataset.id, holder);
  });
}
delegate($('list'), '.item');
delegate($('panesLayer'), '[data-id]');
delegate($('editor'), '#editor');

$('addForm').addEventListener('submit', (e) => {
  e.preventDefault();
  cmd('add', { name: $('addName').value, url: $('addUrl').value, game: $('addGame').value });
  $('addName').value = '';
  $('addGame').value = '';
  $('addUrl').value = '';
  $('addUrl').focus();
});
$('list').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-gact]');
  const g = e.target.closest('.group');
  if (btn && g) cmd(btn.dataset.gact, { game: g.dataset.game });
});
$('list').addEventListener('dblclick', (e) => {
  const name = e.target.closest('.gname');
  const g = e.target.closest('.group');
  if (!name || !g) return;
  // Edita o nome do jogo direto no título: Enter salva, Esc cancela.
  const old = g.dataset.game;
  name.contentEditable = 'plaintext-only';
  name.focus();
  document.getSelection().selectAllChildren(name);
  const done = (ok) => {
    name.contentEditable = 'false';
    name.removeEventListener('keydown', onKey);
    const value = name.textContent.trim();
    if (ok && value && value !== old) cmd('renameGame', { game: old, value });
    else name.textContent = old;
  };
  const onKey = (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); name.blur(); }
    if (ev.key === 'Escape') { name.textContent = old; name.blur(); }
  };
  name.addEventListener('keydown', onKey);
  name.addEventListener('blur', () => done(true), { once: true });
});
$('toggleSidebar').addEventListener('click', () => cmd('sidebar'));
$('columns').addEventListener('change', (e) => cmd('columns', { value: e.target.value }));
$('layout').addEventListener('change', (e) => cmd('layout', { value: e.target.value }));
$('aspect').addEventListener('change', (e) => cmd('aspect', { value: e.target.value }));
$('fitWidth').addEventListener('change', (e) => cmd('fitWidth', { value: e.target.value }));
$('borderless').addEventListener('change', () => cmd('borderless'));
$('autoReconnect').addEventListener('change', () => cmd('autoReconnect'));
$('watch').addEventListener('change', () => cmd('watch'));
$('watchNotify').addEventListener('change', () => cmd('watchNotify'));
$('watchReload').addEventListener('change', (e) => cmd('watchReload', { value: e.target.value }));
$('rightClickFocus').addEventListener('change', () => cmd('rightClickFocus'));
$('zoomFull').addEventListener('change', () => cmd('zoomFull'));
$('openAtLogin').addEventListener('change', () => cmd('openAtLogin'));
$('fpsCustom').addEventListener('change', (e) => cmd('fps', { value: 'custom', custom: e.target.value }));
$('fpsLock').addEventListener('change', () => cmd('fpsLock'));
// FPS da conta: aplica na hora (não precisa clicar em Salvar).
$('editor').querySelector('.siteFps').addEventListener('change', (e) => {
  const ed = $('editor');
  ed.querySelector('.siteFpsCustom').hidden = e.target.value !== 'custom';
  siteFpsHint(ed, e.target.value, ed.querySelector('.siteFpsCustom').value);
  cmd('siteFps', { id: ed.dataset.id, value: e.target.value, custom: ed.querySelector('.siteFpsCustom').value || 60 });
});
$('editor').querySelector('.siteFpsCustom').addEventListener('change', (e) => {
  cmd('siteFps', { id: $('editor').dataset.id, value: 'custom', custom: e.target.value });
});
$('manyCap').addEventListener('change', () => cmd('manyCap'));
$('forceGpu').addEventListener('change', () => cmd('forceGpu'));
$('gpuRestart').addEventListener('click', () => cmd('restart'));
$('hiddenFps').addEventListener('change', (e) => cmd('hiddenFps', { value: e.target.value }));
$('lightOn').addEventListener('click', () => cmd('lightAll', { value: true }));
$('lightOff').addEventListener('click', () => cmd('lightAll', { value: false }));
$('authForm').addEventListener('submit', (e) => {
  e.preventDefault();
  cmd('login', { user: $('authUser').value, pass: $('authPass').value, remember: $('authRemember').checked });
});
$('logoutBtn').addEventListener('click', () => cmd('logout'));
$('perfMode').addEventListener('change', (e) => cmd('perfMode', { value: e.target.value }));
$('fps').addEventListener('change', (e) => cmd('fps', { value: e.target.value }));
$('restartBtn').addEventListener('click', () => {
  if (confirm('O MultiTela vai fechar e abrir de novo para aplicar o FPS. Contas e logins continuam. Continuar?')) cmd('restart');
});
$('startHidden').addEventListener('change', () => cmd('startHidden'));
// Botão direito na barra de um painel (ou na tela "em espera") também destaca.
$('panesLayer').addEventListener('contextmenu', async (e) => {
  const holder = e.target.closest('[data-id]');
  if (!holder || !state.rightClickFocus) return;
  e.preventDefault();
  const s = siteById(holder.dataset.id);
  if (s && !s.running) await cmd('open', { id: s.id });
  cmd('solo', { id: holder.dataset.id });
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state?.soloId) cmd('unsolo'); });
$('tray').addEventListener('click', () => cmd('tray'));
$('muteAll').addEventListener('click', () => cmd('muteAll'));
$('reloadAll').addEventListener('click', () => cmd('reloadAll'));
$('allOpen').addEventListener('click', () => cmd('standbyAll', { value: false }));
$('allStandby').addEventListener('click', () => cmd('standbyAll', { value: true }));

multitela.on('state', (s) => { state = s; render(); });
multitela.on('update', (u) => { update = u; renderUpdate(); });
renderUpdate();
multitela.on('panes', (p) => { panes = p; if (state) renderPanes(); });
multitela.on('memory', (m) => { memory = m; if (state) { renderSidebar(); renderDiag(); } });
$('diag').addEventListener('toggle', renderDiag);
