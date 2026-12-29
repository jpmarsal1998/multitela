'use strict';
const {
  app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, Tray, net, safeStorage, nativeImage, Notification
} = require('electron');
const path = require('path');
const fs = require('fs');

// ---------- Edição de teste (outra identidade, para rodar junto com a versão normal) ----------
// Existe só quando o build inclui src/edition.json. Muda o nome e a pasta de dados, então
// não disputa a "uma janela só" nem o arquivo de contas da versão normal.
const EDITION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'edition.json'), 'utf8')); } catch (_) { return null; }
})();
const APP_TITLE = (EDITION && EDITION.title) || 'MultiTela';
if (EDITION && EDITION.id) {
  const appData = app.getPath('appData');
  const mine = path.join(appData, 'MultiTela-' + String(EDITION.id).replace(/[^\w-]/g, ''));
  app.setName(APP_TITLE);
  app.setPath('userData', mine);
  // Primeira vez: copia a lista de contas da versão normal (os logins dos jogos não vêm junto).
  try {
    if (!fs.existsSync(path.join(mine, 'estado.json'))) {
      const src = ['MultiTela', 'multitela'].map((n) => path.join(appData, n, 'estado.json')).find((f) => fs.existsSync(f));
      if (src) { fs.mkdirSync(mine, { recursive: true }); fs.copyFileSync(src, path.join(mine, 'estado.json')); }
    }
  } catch (_) { /* começa vazia */ }
}

const updater = require('./updater');
const autologin = require('./autologin');
const auth = require('./auth');
const remote = require('./remote');

const DISABLED_FEATURES = [
  'BackForwardCache',               // não guarda páginas antigas na memória
  'MediaSessionService',
  'HardwareMediaKeyHandling',
  'CalculateNativeWinOcclusion'
];
// Jogos continuam rodando com tudo minimizado, escondido na bandeja ou atrás de outras janelas.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// O app se identifica como é (Chrome + Electron), igual a um navegador comum baseado em Chrome:
// o Google e a Cloudflare desconfiam quando o nome do navegador não bate com o resto.

if (!app.requestSingleInstanceLock()) app.quit();

// ---------- Constantes de layout (iguais ao CSS da barra lateral) ----------
// Barra de jogos (sempre visível) + painel de contas.
const RAIL_W = 64; // barra de jogos (ícones)
const SIDEBAR_OPEN = RAIL_W + 290;
const SIDEBAR_CLOSED = RAIL_W;
const TOP_H = 48; // barra de cima (layout, colunas, CPU/RAM/FPS)
const BOTTOM_H = 28; // barra de status (avisos, atalhos, versão)
const BAR_H = 28; // faixa de cada painel (nome, FPS, botões)
const GAP = 6; // espaço entre painéis (a moldura de seleção fica nele)
const ASPECTS = { livre: 0, '16:9': 16 / 9, '16:10': 16 / 10, '4:3': 4 / 3, '21:9': 21 / 9 };
const LAYOUTS = ['grade', 'destaque', 'janelas'];

// ---------- Estado salvo ----------
const STATE_FILE = () => path.join(app.getPath('userData'), 'estado.json');

// ---------- Taxa de quadros (FPS) ----------
// 'auto' = igual ao monitor; número = limite; 'unlimited' = sem limite.
const FPS_CHOICES = ['auto', '60', '144', '240', '280', '320', 'custom', 'unlimited'];
const clampFps = (n) => Math.max(10, Math.min(1000, Math.round(Number(n) || 0)));
// FPS próprio de uma conta: número (ex.: '30') ou 'custom'; '' = igual ao geral.
const siteFpsChoice = (v) => (/^\d+$/.test(String(v)) || v === 'custom' ? String(v) : '');
// Valor numérico de uma escolha (0 = sem limitador: 'auto' ou 'unlimited').
function fpsValue(choice, custom) {
  if (choice === 'custom') return clampFps(custom || 60);
  return /^\d+$/.test(String(choice)) ? Number(choice) : 0;
}
// Precisa rodar sem sincronia de tela (vsync)? Só dá para decidir ao abrir o app.
//  - "Sem limite";  - FPS geral acima do monitor;  - "Fixar FPS" com algum alvo numérico.
function wantsUncapped(d) {
  const hz = Number(d.monitorHz) || 60;
  const targets = [fpsValue(d.fps, d.fpsCustom), ...(Array.isArray(d.sites) ? d.sites : [])
    .map((s) => (s && s.fps ? fpsValue(s.fps, s.fpsCustom) : 0))].filter((n) => n > 0);
  // Conta individual acima do monitor NÃO desliga a sincronia do app inteiro (isso fazia
  // as outras contas e a interface travarem): ela só roda na taxa do monitor.
  return d.fps === 'unlimited' || fpsValue(d.fps, d.fpsCustom) > hz || (!!d.fpsLock && targets.length > 0);
}
const early = (() => { try { return JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')) || {}; } catch (_) { return {}; } })();
const UNCAPPED = wantsUncapped(early);
// Modo de desempenho (padrão): troca RAM por CPU. Decidido ao abrir o app.
//  - JavaScript com memória "jovem" maior: menos coletas de lixo por segundo;
//  - cada site/iframe no próprio processo: espalha o trabalho pelos núcleos.
// "Economizar RAM" faz o contrário (para PCs com pouca memória).
const PERF = early.perfMode !== 'ram';
// (Não usar 'disable-gpu-process-crash-limit': se o processo de vídeo travar em sequência,
// o Chrome fica reiniciando ele sem parar e o app congela. Melhor cair para o processador.)
// Opcional: usar a placa de vídeo mesmo se o Chrome tiver ela (ou o driver) na lista de bloqueio.
if (early.forceGpu) app.commandLine.appendSwitch('ignore-gpu-blocklist');
// Anúncios e iframes de outros sites (login, chat, estatísticas) rodam no mesmo processo
// do jogo, em vez de cada site abrir um processo próprio. Menos processos e menos RAM;
// o isolamento entre sites fica menor. Padrão: ligado. Decidido ao abrir o app.
const JOIN_FRAMES = early.joinFrames !== false || !PERF;
if (JOIN_FRAMES) {
  app.commandLine.appendSwitch('disable-site-isolation-trials');
  DISABLED_FEATURES.push('SpareRendererForSitePerProcess'); // sem processo "reserva" ocioso
}
if (PERF) app.commandLine.appendSwitch('js-flags', '--max-semi-space-size=32');
else app.commandLine.appendSwitch('js-flags', '--optimize-for-size --max-semi-space-size=2');
app.commandLine.appendSwitch('disable-features', DISABLED_FEATURES.join(','));
if (UNCAPPED) {
  app.commandLine.appendSwitch('disable-frame-rate-limit');
  app.commandLine.appendSwitch('disable-gpu-vsync');
}

function encrypt(text) {
  if (!text) return '';
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(text).toString('base64');
  return 'b64:' + Buffer.from(text).toString('base64');
}
// Senha do proxy: guardada só codificada (o app é pessoal). A criptografia do Windows às
// vezes não conseguia ler a senha ao abrir o app, e aí o proxy recusava a conta (tela preta).
function proxySecret(text) { return text ? 'b64:' + Buffer.from(String(text)).toString('base64') : ''; }
function decrypt(text) {
  if (!text) return '';
  try {
    if (text.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(text.slice(4), 'base64'));
    if (text.startsWith('b64:')) return Buffer.from(text.slice(4), 'base64').toString();
  } catch (_) { /* senha salva em outro PC */ }
  return '';
}

// Aceita o proxy colado de vários jeitos no campo Servidor:
//   ip:porta:usuário:senha (Webshare), usuário:senha@ip:porta, http://ip:porta
// e tira espaços do começo/fim (copiar e colar costuma trazer).
function parseProxyInput(p) {
  const out = { ...p };
  let host = String(p.host || '').trim();
  const scheme = host.match(/^(https?|socks5h?):\/\//i);
  if (scheme) {
    host = host.slice(scheme[0].length);
    out.type = scheme[1].toLowerCase().startsWith('socks') ? 'socks5' : scheme[1].toLowerCase();
  }
  host = host.replace(/\/.*$/, '');
  const at = host.lastIndexOf('@');
  if (at > 0) {
    const [u, ...pw] = host.slice(0, at).split(':');
    out.user = u; if (pw.length) out.pass = pw.join(':');
    host = host.slice(at + 1);
  }
  const parts = host.split(':');
  if (parts.length >= 2 && /^\d+$/.test(parts[1])) {
    host = parts[0]; out.port = parts[1];
    if (parts.length >= 4) { out.user = parts[2]; out.pass = parts.slice(3).join(':'); }
  }
  out.host = host;
  out.user = String(out.user || '').trim();
  out.pass = String(out.pass || '').trim();
  return out;
}

function cleanProxy(p) {
  p = p || {};
  const type = ['none', 'http', 'https', 'socks5'].includes(p.type) ? p.type : 'none';
  return {
    type,
    host: String(p.host || '').trim(),
    port: Math.max(0, Math.min(65535, parseInt(p.port, 10) || 0)),
    user: String(p.user || '').trim(),
    pass: String(p.pass || '') // já criptografada
  };
}

function gameFromUrl(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return 'Outros'; }
}

function cleanLogin(l) {
  l = l || {};
  const sel = (v) => String(v || '').trim().slice(0, 200);
  return {
    auto: !!l.auto,                     // entrar sozinho quando aparecer a tela de login
    user: String(l.user || '').slice(0, 200),
    pass: String(l.pass || ''),         // codificada (proxySecret)
    host: sel(l.host),                  // domínio da página de login, se for outro
    userSel: sel(l.userSel), passSel: sel(l.passSel), submitSel: sel(l.submitSel),
    openSel: sel(l.openSel)             // botão que abre a tela de login ("Já tenho conta"), se precisar
  };
}

// Manter ativo (anti-AFK): a cada X minutos sem ninguém mexer na conta, manda um movimento
// de mouse e/ou uma tecla para dentro do jogo. Não mexe no mouse do Windows.
const KEEP_KEYS = ['Shift', 'Space', 'Up', 'Down', 'Left', 'Right', 'W', 'A', 'S', 'D'];
const KEEP_EVERY = [1, 2, 3, 5, 10, 15];
function cleanKeep(k) {
  k = k && typeof k === 'object' ? k : {};
  return {
    on: !!k.on,
    every: KEEP_EVERY.includes(Number(k.every)) ? Number(k.every) : 5, // minutos
    mode: ['mouse', 'key', 'both'].includes(k.mode) ? k.mode : 'mouse',
    key: KEEP_KEYS.includes(k.key) ? k.key : 'Shift'
  };
}

function cleanRemote(r) {
  r = r && typeof r === 'object' ? r : {};
  const port = Number(r.port);
  return {
    on: !!r.on,
    port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 8787,
    token: typeof r.token === 'string' && /^[\w-]{20,64}$/.test(r.token) ? r.token : remote.newToken()
  };
}
// QR do endereço para o celular (gerado só quando o endereço muda).
let remoteQr = { url: '', data: '' };
function remoteLink(st) {
  const a = st.addresses.find((x) => x.kind === 'lan') || st.addresses[0];
  return a ? `${a.url}/#${state.remote.token}` : '';
}
function remotePublic() {
  const st = remote.status();
  const links = st.addresses.map((a) => ({ ...a, link: `${a.url}/#${state.remote.token}` }));
  const link = remoteLink(st);
  if (link && remoteQr.url !== link) {
    remoteQr = { url: link, data: '' };
    require('qrcode').toDataURL(link, { margin: 1, width: 240, color: { dark: '#0d0f14', light: '#ffffff' } })
      .then((d) => { if (remoteQr.url === link) { remoteQr.data = d; sendState(); } }).catch(() => {});
  }
  return { on: state.remote.on, port: state.remote.port, ...st, links, qr: link && remoteQr.url === link ? remoteQr.data : '' };
}

// Clique automático: "quando aparecer X, clicar em Y" (ex.: Você caiu -> Renascer).
function cleanClicks(list) {
  return (Array.isArray(list) ? list : []).slice(0, 5).map((c) => ({
    on: c && c.on !== false,
    when: String((c && c.when) || '').trim().slice(0, 60),
    click: String((c && c.click) || '').trim().slice(0, 40)
  })).filter((c) => c.when || c.click);
}

function cleanIcons(o) {
  const out = {};
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'string' && /^data:image\/[\w.+-]+;base64,/.test(v) && v.length < 90000) out[String(k).slice(0, 40)] = v;
  }
  return out;
}

// Jogo que está na tela agora ('' = todos). Se o jogo escolhido não existe mais, mostra todos.
// Layout de cada jogo (Grade/Destaque/Janelas). Sem escolha própria, usa o geral.
function layoutOf(game) {
  const l = state.gameLayout[game];
  return LAYOUTS.includes(l) ? l : state.layout;
}
// Layout do que está na tela agora (o jogo escolhido, ou o geral em "Todos").
function viewMode() { return currentGame() ? layoutOf(currentGame()) : state.layout; }

function currentGame() {
  const g = state.viewGame;
  return g && state.sites.some((s) => s.game === g) ? g : '';
}

function loadState() {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')) || {}; } catch (_) { /* primeira vez */ }
  // Migração das versões anteriores ("panels") – mantém o id, então os logins continuam.
  const list = Array.isArray(data.sites) ? data.sites : Array.isArray(data.panels) ? data.panels : [];
  return {
    columns: data.columns || 'auto',
    layout: LAYOUTS.includes(data.layout) ? data.layout : 'grade',
    aspect: Object.hasOwn(ASPECTS, data.aspect) ? data.aspect : 'livre',
    borderless: !!data.borderless,
    fitWidth: Number(data.fitWidth) || 1280,
    sidebarOpen: data.sidebarOpen !== false,
    featuredId: data.featuredId || null,
    autoReconnect: data.autoReconnect !== false,
    watch: data.watch !== false,               // assistente: avisa tela preta / jogo parado
    watchNotify: data.watchNotify !== false,   // ...com notificação do Windows
    // Zoom do jogo inteiro (desenho incluído) é opcional: pesa na placa de vídeo com zoom < 100%.
    zoomFull: data.zoomFull === true,
    diagBounds: data.diagBounds && [data.diagBounds.x, data.diagBounds.y, data.diagBounds.width, data.diagBounds.height].every(Number.isFinite) ? data.diagBounds : null,
    watchReload: [0, 2, 5, 10].includes(Number(data.watchReload)) ? Number(data.watchReload) : 0, // recarregar após N min (0 = só avisar)
    rightClickFocus: data.rightClickFocus !== false, // botão direito = destacar a tela
    openAtLogin: !!data.openAtLogin,   // iniciar junto com o Windows
    fps: FPS_CHOICES.includes(String(data.fps)) ? String(data.fps) : 'auto',
    fpsCustom: clampFps(data.fpsCustom || 75),
    fpsLock: !!data.fpsLock,            // fixar: exato, sem depender do monitor
    manyCap: data.manyCap !== false,
    remote: cleanRemote(data.remote),     // acesso pelo celular
    keepAwake: data.keepAwake !== false,  // não deixar o PC dormir com live/anti-AFK rodando
    joinFrames: data.joinFrames !== false, // anúncios/iframes no processo do jogo (precisa reiniciar)    // Automático com 2 telas ou mais: no máximo 60 FPS
    hiddenFps: data.hiddenFps === 'leve' ? 'leve' : [0, 10, 30, 60].includes(Number(data.hiddenFps)) ? Number(data.hiddenFps) : 'leve', // jogos escondidos ('leve' = modo leve, 0 = igual)
    monitorHz: Number(data.monitorHz) || 60,
    startHidden: !!data.startHidden,   // ...já escondido na bandeja
    perfMode: data.perfMode === 'ram' ? 'ram' : 'cpu', // cpu = desempenho (mais RAM)
    forceGpu: !!data.forceGpu,         // ignorar a lista de bloqueio de placas de vídeo
    // Jogo mostrado na tela ('' = todos juntos). Os outros continuam rodando escondidos.
    viewGame: typeof data.viewGame === 'string' ? data.viewGame : (list[0] ? String(list[0].game || gameFromUrl(list[0].url)) : ''),
    gameIcons: cleanIcons(data.gameIcons),
    gameLayout: Object.fromEntries(Object.entries(data.gameLayout && typeof data.gameLayout === 'object' ? data.gameLayout : {})
      .filter(([, v]) => LAYOUTS.includes(v)).map(([k, v]) => [String(k).slice(0, 40), v])),
    sites: list.map((s) => ({
      id: String(s.id),
      name: String(s.name || 'Conta'),
      url: String(s.url || ''),
      game: String(s.game || gameFromUrl(s.url)),
      active: s.active !== false,        // aparece na tela
      running: s.running !== false,      // false = em espera (0 MB)
      minimized: !!s.minimized,          // rodando, mas escondido
      muted: !!s.muted,
      zoom: Number(s.zoom) || 1,
      autoFit: !!s.autoFit,
      proxy: cleanProxy(s.proxy),
      watchText: String(s.watchText || ''), // recarrega se este texto aparecer na página
      login: cleanLogin(s.login),
      autoStart: s.autoStart !== false,   // abre sozinha quando o MultiTela inicia
      light: !!s.light,                  // modo leve: só textos/números, 5 FPS
      fps: siteFpsChoice(s.fps), // '' = igual ao geral
      fpsCustom: clampFps(s.fpsCustom || 75),
      keepAlive: cleanKeep(s.keepAlive),
      autoClick: cleanClicks(s.autoClick),
      winBounds: s.winBounds || null
    }))
  };
}

let state;
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const file = STATE_FILE();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(state, null, 2));
    fs.renameSync(file + '.tmp', file);
  }, 300);
}
const site = (id) => state.sites.find((s) => s.id === String(id));

// ---------- Proxy por painel ----------
function partitionOf(id) { return 'persist:painel-' + id; }
function proxyKey(p) { return `${p.host}:${p.port}`.toLowerCase(); }

async function applyProxy(s) {
  const ses = session.fromPartition(partitionOf(s.id));
  const p = s.proxy;
  if (p.type === 'none' || !p.host || !p.port) {
    await ses.setProxy({ mode: 'system' });
  } else {
    await ses.setProxy({ proxyRules: `${p.type}://${p.host}:${p.port}`, proxyBypassRules: '<local>' });
  }
  await ses.closeAllConnections();
}

// Usuário/senha do proxy (HTTP/HTTPS). Usa a conta dona da página (pela sessão dela);
// só se não achar, procura pelo endereço do proxy.
const proxyAsks = {}; // id -> momentos em que o proxy pediu a senha (para notar senha recusada)
function siteOfSession(ses) {
  if (!ses) return null;
  return state.sites.find((x) => session.fromPartition(partitionOf(x.id)) === ses) || null;
}
function proxyCredentials(authInfo, owner) {
  if (!authInfo?.isProxy) return null;
  let s = owner && owner.proxy.type !== 'none' && owner.proxy.user ? owner : null;
  if (!s) {
    const key = `${authInfo.host}:${authInfo.port}`.toLowerCase();
    s = state.sites.find((x) => x.proxy.type !== 'none' && proxyKey(x.proxy) === key && x.proxy.user);
  }
  if (!s) return null;
  // O proxy pedindo a senha várias vezes seguidas = ele está recusando.
  const now = Date.now();
  const asks = (proxyAsks[s.id] || []).filter((t) => now - t < 30000);
  asks.push(now);
  proxyAsks[s.id] = asks;
  if (asks.length > 6) {
    loginStatus[s.id] = 'O proxy recusou o usuário/senha: confira em ✎';
    sendState();
  }
  return { user: s.proxy.user, pass: decrypt(s.proxy.pass) };
}
app.on('login', (event, wc, _details, authInfo, callback) => {
  let owner = null;
  try { owner = wc ? (siteOfContents(wc) || siteOfSession(wc.session)) : null; } catch (_) { /* aba fechando */ }
  const c = proxyCredentials(authInfo, owner);
  if (c) { event.preventDefault(); callback(c.user, c.pass); }
});

// Pergunta direto ao proxy (sem o Chrome no meio) o que ele responde a um pedido de túnel.
// O Chrome só diz "ERR_TUNNEL_CONNECTION_FAILED"; aqui aparece o motivo real (402, 403, 407…).
function askProxy(p, pass) {
  return new Promise((resolve) => {
    const sock = require('net').connect({ host: p.host, port: p.port });
    let buf = '';
    const done = (r) => { clearTimeout(timer); sock.destroy(); resolve(r); };
    const timer = setTimeout(() => done({ error: 'o proxy não respondeu em 10 s' }), 10000);
    sock.on('connect', () => {
      const auth = p.user ? `Proxy-Authorization: Basic ${Buffer.from(`${p.user}:${pass}`).toString('base64')}\r\n` : '';
      sock.write(`CONNECT api.ipify.org:443 HTTP/1.1\r\nHost: api.ipify.org:443\r\n${auth}\r\n`);
    });
    sock.on('data', (d) => {
      buf += d.toString('latin1');
      const end = buf.indexOf('\r\n\r\n');
      if (end < 0 && buf.length < 4000) return;
      const m = buf.match(/^HTTP\/[\d.]+\s+(\d{3})\s*([^\r\n]*)/);
      const body = end >= 0 ? buf.slice(end + 4, end + 160).replace(/\s+/g, ' ').trim() : '';
      done(m ? { code: Number(m[1]), text: m[2], body } : { error: 'resposta estranha do proxy' });
    });
    sock.on('error', (e) => done({ error: 'não consegui conectar no proxy (' + (e.code || e.message) + ')' }));
  });
}
function proxyAnswer(r) {
  if (r.error) return r.error;
  const why = {
    200: 'o proxy aceitou (o problema pode ser passageiro: teste de novo)',
    402: 'o proxy diz que acabou o tráfego/plano',
    403: 'o proxy bloqueou este acesso (site bloqueado ou seu IP não autorizado)',
    407: 'usuário ou senha do proxy recusados',
    429: 'muitas conexões: o proxy está limitando',
    502: 'o proxy não conseguiu chegar ao site', 503: 'o proxy está fora do ar/sobrecarregado', 504: 'o proxy demorou demais para chegar ao site'
  }[r.code] || 'resposta do proxy';
  return `${why} — resposta: ${r.code} ${r.text}${r.body ? ' · ' + r.body : ''}`;
}
// Erro do "Testar IP" em português (o código fica no fim, para pesquisar).
function ipError(e) {
  const m = String(e || '');
  const why = /ERR_ABORTED|PROXY_AUTH/.test(m) ? 'o proxy não aceitou o usuário/senha'
    : /TUNNEL_CONNECTION_FAILED/.test(m) ? 'o proxy recusou a conexão (fora do ar, sem tráfego ou bloqueou o site)'
    : /PROXY_CONNECTION_FAILED|CONNECTION_REFUSED|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE/.test(m) ? 'não consegui falar com o proxy (servidor/porta errados ou fora do ar)'
    : /tempo esgotado|TIMED_OUT/.test(m) ? 'o proxy não respondeu a tempo'
    : '';
  return why ? `${why} (${m})` : m;
}
function testIp(s) {
  return new Promise((resolve) => {
    const req = net.request({
      url: 'https://api.ipify.org?format=json',
      session: session.fromPartition(partitionOf(s.id)),
      useSessionCookies: false
    });
    const timer = setTimeout(() => { req.abort(); resolve({ error: 'tempo esgotado' }); }, 15000);
    req.on('login', (authInfo, cb) => {
      const c = proxyCredentials(authInfo, s);
      c ? cb(c.user, c.pass) : cb();
    });
    req.on('response', (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => {
        clearTimeout(timer);
        try { resolve({ ip: JSON.parse(body).ip }); } catch (_) { resolve({ error: 'resposta inválida (' + res.statusCode + ')' }); }
      });
    });
    req.on('error', (e) => { clearTimeout(timer); resolve({ error: e.message }); });
    req.end();
  });
}


// ---------- Reconexão automática ----------
// Cobre: aba travou/fechou, erro de rede ao carregar, página congelada e
// (opcional) um texto como "Desconectado" aparecendo na página.
const reconnect = {}; // id -> { tries, timer, label }
const IGNORE_ERRORS = new Set([-3]); // ERR_ABORTED: navegação cancelada, não é queda

function scheduleReconnect(s, view, reason) {
  if (!state.autoReconnect) { sendState(); return; }
  const r = reconnect[s.id] || (reconnect[s.id] = { tries: 0, timer: null, label: '' });
  if (r.timer) return; // já agendado
  r.tries += 1;
  const delay = Math.min(60, 5 * 2 ** Math.min(r.tries - 1, 4)); // 5s, 10s, 20s, 40s, 60s...
  r.label = `Reconectando em ${delay}s (${reason})`;
  sendState();
  r.timer = setTimeout(async () => {
    r.timer = null;
    if (views.get(s.id) !== view || view.webContents.isDestroyed()) return;
    r.label = `Reconectando… (tentativa ${r.tries})`;
    sendState();
    // Com proxy: refaz a ligação com ele (o mesmo que tirar e pôr o proxy de novo).
    // Conexões antigas pelo proxy podem ter morrido sem aviso e o jogo ficaria preso nelas.
    const cur = site(s.id) || s;
    if (cur.proxy && cur.proxy.type !== 'none') { try { await applyProxy(cur); } catch (_) { /* tenta assim mesmo */ } }
    if (views.get(s.id) !== view || view.webContents.isDestroyed()) return;
    view.webContents.loadURL(cur.url).catch(() => {});
  }, delay * 1000);
}

function clearReconnect(id) {
  const r = reconnect[id];
  if (r?.timer) clearTimeout(r.timer);
  delete reconnect[id];
}

function setupReconnect(s, view) {
  const wc = view.webContents;
  let frozenTimer = null;
  wc.on('render-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    scheduleReconnect(s, view, d.reason === 'oom' ? 'faltou memória' : 'a página caiu');
  });
  wc.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (!isMainFrame || IGNORE_ERRORS.has(code)) return;
    scheduleReconnect(s, view, 'sem conexão: ' + desc);
  });
  wc.on('did-start-navigation', (d) => { if (d.isMainFrame && !d.isSameDocument) view.loadStart = Date.now(); });
  wc.on('did-finish-load', () => {
    view.loadedAt = Date.now(); // o assistente espera 30s depois de carregar
    // Recomeça a observação, mas o aviso de tela vazia fica até a tela voltar de verdade.
    const w = watchInfo[s.id];
    if (w) {
      Object.assign(w, { sig: null, moved: false, frames: -1, blackSince: 0, stillSince: 0 });
      for (const k of ['still', 'frozen']) watchUnflag(s.id, k);
    }
    // Carregou de verdade: zera as tentativas.
    if (reconnect[s.id] && !reconnect[s.id].timer) { clearReconnect(s.id); sendState(); }
  });
  wc.on('unresponsive', () => {
    watchFlag(s.id, 'frozen');
    // Página congelada por 30s seguidos: reinicia a aba.
    clearTimeout(frozenTimer);
    frozenTimer = setTimeout(() => {
      if (wc.isDestroyed() || !state.autoReconnect) return;
      wc.forcefullyCrashRenderer(); // dispara render-process-gone -> reconecta
    }, 30000);
  });
  wc.on('responsive', () => { clearTimeout(frozenTimer); watchUnflag(s.id, 'frozen'); });
  wc.on('destroyed', () => { clearTimeout(frozenTimer); clearReconnect(s.id); setImmediate(() => { if (win && !win.isDestroyed()) sendState(); }); });
}

// Telas de "sem internet" que os próprios jogos mostram. Só contam quando a página
// tem pouco texto (é a tela de erro, não um chat ou notícia mencionando isso).
const OFFLINE_TEXTS = [
  'sem conexão com a internet', 'sem conexao com a internet', 'precisa estar online',
  'você está offline', 'voce esta offline', 'no internet connection', 'you are offline',
  'check your internet connection', 'verifique sua conexão'
];
// Aviso de queda que o próprio jogo mostra por cima do jogo ("Conexão perdida. Reconectando…").
// O jogo tenta voltar sozinho; se o aviso continuar por ~1 min, o app recarrega a conta.
// (Não usa só "reconectando": o jogo mostra isso também para outros jogadores do grupo.)
const LOST_TEXTS = ['conexão perdida', 'conexao perdida', 'connection lost', 'lost connection', 'disconnected from server', 'desconectado do servidor'];
const LOST_CHECKS = 3; // 3 verificações seguidas (de 20 em 20 s)
const lostCount = {};
// Verifica a cada 20s se o texto de queda (o do usuário ou uma tela de "sem internet") apareceu.
setInterval(async () => {
  if (!state?.autoReconnect) return;
  for (const s of state.sites) {
    const v = views.get(s.id);
    const text = s.watchText.trim();
    if (!v || v.webContents.isDestroyed() || v.webContents.isLoadingMainFrame() || reconnect[s.id]?.timer) continue;
    try {
      const found = await v.webContents.executeJavaScript(`(() => {
        const t = (document.body ? document.body.innerText : '').toLowerCase();
        const mine = ${JSON.stringify(text.toLowerCase())};
        if (mine && t.includes(mine)) return 'mine';
        if (t.length < 600 && ${JSON.stringify(OFFLINE_TEXTS)}.some((x) => t.includes(x))) return 'offline';
        if (${JSON.stringify(LOST_TEXTS)}.some((x) => t.includes(x))) return 'lost';
        return '';
      })()`, false);
      lostCount[s.id] = found === 'lost' ? (lostCount[s.id] || 0) + 1 : 0;
      if (found === 'mine') scheduleReconnect(s, v, `apareceu "${text}"`);
      else if (found === 'offline') scheduleReconnect(s, v, 'o jogo ficou sem conexão');
      else if (found === 'lost' && lostCount[s.id] >= LOST_CHECKS) {
        lostCount[s.id] = 0;
        scheduleReconnect(s, v, 'conexão perdida há 1 min');
      }
    } catch (_) { /* página trocando */ }
  }
}, 20000);

// ---------- Assistente: tela preta, jogo parado, sem resposta ----------
// A cada 15s olha cada jogo aberto:
//  - tela que aparece: tira uma miniatura da imagem. Toda preta = "tela preta";
//    igual por 2 min, depois de já ter se mexido = "parou de se mover";
//  - tela escondida (roda por relógio): conta os quadros que o jogo pede; parou de pedir
//    depois de já ter pedido = "parou de se mover";
//  - página travada (o Chrome avisa) = "não responde".
// Só avisa (no status da conta e numa notificação). Opcional: recarrega após N minutos.
const WATCH_MS = 15000;
const BLACK_AFTER = 30000, STILL_AFTER = 120000;
const watchInfo = {}; // id -> { sig, moved, frames, blackSince, stillSince, flags:{kind:since}, notified:Set }
const WATCH_TEXT = { black: 'Tela vazia', still: 'Parou de se mover', frozen: 'Não responde', loading: 'Não carregou' };
const LOAD_STUCK = 45000;
// Recupera uma conta com tela vazia ou presa carregando. Com proxy: recria a conta do
// zero (o mesmo que tirar e pôr a senha do proxy de novo), porque recarregar não basta
// quando a ligação com o proxy morreu. Espera cada vez mais entre tentativas.
const recoverInfo = {}; // id -> { n, next }
function recoverAccount(s, v, kind) {
  if (!state.autoReconnect) return;
  const r = recoverInfo[s.id] || (recoverInfo[s.id] = { n: 0, next: 0 });
  const now = Date.now();
  if (now < r.next) return;
  r.n += 1;
  r.next = now + Math.min(10, 2 ** (r.n - 1)) * 60000; // 1, 2, 4, 8, 10 min
  if (s.proxy && s.proxy.type !== 'none') {
    loginStatus[s.id] = `Recriada pelo assistente (${WATCH_TEXT[kind].toLowerCase()})`;
    destroyView(s.id);
    syncViews();
  } else {
    scheduleReconnect(s, v, WATCH_TEXT[kind].toLowerCase());
  }
}
function watchOf(id) { return watchInfo[id] || (watchInfo[id] = { sig: null, moved: false, frames: -1, blackSince: 0, stillSince: 0, flags: {}, notified: new Set() }); }
function watchFlag(id, kind) {
  const w = watchOf(id);
  if (w.flags[kind]) return;
  w.flags[kind] = Date.now();
  sendState();
  const s = site(id);
  if (s && state.watch && state.watchNotify && !w.notified.has(kind) && Notification.isSupported()) {
    w.notified.add(kind);
    const n = new Notification({ title: `${APP_TITLE}: ${s.name}`, body: `${WATCH_TEXT[kind]} (${s.game || s.url})`, silent: false });
    n.on('click', () => { if (win) { fromTray(); if (win.isMinimized()) win.restore(); win.focus(); } showGameOf(s); syncViews(); });
    n.show();
  }
}
function watchUnflag(id, kind) {
  const w = watchInfo[id];
  if (!w || !w.flags[kind]) return;
  delete w.flags[kind];
  w.notified.delete(kind);
  sendState();
}
function watchReset(id) { delete watchInfo[id]; }
// Texto do aviso mais antigo da conta, ex.: "⚠ Tela preta há 2 min".
function watchLabel(id) {
  const w = watchInfo[id];
  if (!state.watch || !w) return '';
  const k = Object.keys(w.flags).sort((a, b) => w.flags[a] - w.flags[b])[0];
  if (!k) return '';
  const min = Math.floor((Date.now() - w.flags[k]) / 60000);
  return `⚠ ${WATCH_TEXT[k]}` + (min >= 1 ? ` há ${min} min` : '');
}
// Miniatura 32x18: brilho médio/máximo e uma "assinatura" para comparar com a anterior.
function thumbStats(img) {
  const small = img.resize({ width: 32, height: 18, quality: 'good' });
  const { width, height } = small.getSize();
  const bmp = small.toBitmap(); // BGRA
  const sig = new Uint8Array(width * height);
  let max = 0;
  for (let i = 0, j = 0; i + 3 < bmp.length && j < sig.length; i += 4, j++) {
    const l = (bmp[i] * 0.114 + bmp[i + 1] * 0.587 + bmp[i + 2] * 0.299) | 0;
    sig[j] = l; if (l > max) max = l;
  }
  return { sig, max, min: sig.length ? Math.min(...sig) : 0, n: sig.length };
}
function sigDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 255;
  let d = 0;
  for (let i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
  return d / a.length;
}
async function watchOne(s, v) {
  const wc = v.webContents;
  const w = watchOf(s.id);
  const now = Date.now();
  if (wc.isDestroyed() || reconnect[s.id]) return;
  // Presa carregando (comum quando a ligação com o proxy morreu).
  if (wc.isLoadingMainFrame()) {
    if (now - (v.loadStart || now) >= LOAD_STUCK) { watchFlag(s.id, 'loading'); recoverAccount(s, v, 'loading'); }
    return;
  }
  watchUnflag(s.id, 'loading');
  if (now - (v.loadedAt || now) < 30000) return;
  if (seenIds.has(s.id) && !isLight(s)) {
    const b = v.getBounds();
    if (b.width < 50 || b.height < 50) return;
    let st;
    try {
      const img = await wc.capturePage();
      // Imagem vazia: a página não desenhou nada ainda.
      st = img.isEmpty() ? { sig: null, max: 0, min: 0, n: 0 } : thumbStats(img);
    } catch (_) { return; }
    // Tela vazia: a imagem inteira de uma cor só (preta ou o fundo sem nada desenhado).
    const blank = st.max < 24 || st.max - st.min < 6;
    if (blank) {
      w.blackSince = w.blackSince || now;
      if (now - w.blackSince >= BLACK_AFTER) { watchFlag(s.id, 'black'); recoverAccount(s, v, 'black'); }
    } else { w.blackSince = 0; watchUnflag(s.id, 'black'); if (recoverInfo[s.id] && w.moved) delete recoverInfo[s.id]; }
    const d = sigDiff(st.sig, w.sig);
    w.sig = st.sig;
    if (d > 0.5) { w.moved = true; w.stillSince = 0; watchUnflag(s.id, 'still'); }
    else if (w.moved && !blank) { w.stillSince = w.stillSince || now; if (now - w.stillSince >= STILL_AFTER) watchFlag(s.id, 'still'); }
    w.frames = -1;
  } else {
    // Escondida: quadros pedidos pelo jogo (contador do limitador). Sem limitador: não dá para saber.
    let f = -1;
    try { f = await wc.executeJavaScript('typeof window.__mtFrames === "number" ? window.__mtFrames : -1', false); } catch (_) { return; }
    w.sig = null; w.blackSince = 0; watchUnflag(s.id, 'black');
    if (f < 0) { w.frames = -1; return; }
    if (w.frames >= 0 && f > w.frames) { w.moved = true; w.stillSince = 0; watchUnflag(s.id, 'still'); }
    else if (w.frames >= 0 && w.moved) { w.stillSince = w.stillSince || now; if (now - w.stillSince >= STILL_AFTER) watchFlag(s.id, 'still'); }
    w.frames = f;
  }
  // Recarregar sozinho depois de N minutos com aviso.
  if (state.watchReload && state.autoReconnect) {
    const since = Math.min(...Object.values(w.flags), Infinity);
    if (since !== Infinity && now - since >= state.watchReload * 60000) {
      const kind = Object.keys(w.flags)[0];
      watchReset(s.id);
      scheduleReconnect(s, v, WATCH_TEXT[kind].toLowerCase());
    }
  }
}
setInterval(async () => {
  if (!state || !state.watch) return;
  for (const s of state.sites) {
    const v = views.get(s.id);
    if (!v || !s.running) { if (watchInfo[s.id]) watchReset(s.id); continue; }
    try { await watchOne(s, v); } catch (_) { /* página trocando */ }
  }
  for (const id of Object.keys(watchInfo)) if (!views.has(id)) delete watchInfo[id];
  // Atualiza o "há N min" dos avisos.
  if (Object.values(watchInfo).some((w) => Object.keys(w.flags).length)) sendState();
}, WATCH_MS);

// ---------- Painéis ----------
let win;          // janela principal
let tray = null;
const views = new Map();      // id -> WebContentsView (só painéis "abertos" existem na memória)
const childWins = new Map();  // id -> BrowserWindow (modo janelas)
let soloId = null;
const lastIp = {};
const loginStatus = {};       // id -> último aviso do login automático            // id -> texto do último teste de IP

// Zoom da conta: aumenta/diminui TUDO, inclusive o desenho do jogo (canvas).
// O zoom comum do navegador só mudava a interface do site: o jogo se ajustava ao novo
// tamanho e o mundo continuava do mesmo tamanho. Aqui a página "acha" que a tela é
// maior/menor (tamanho do painel ÷ zoom) e a imagem inteira é reduzida/ampliada,
// como uma foto. Os cliques são convertidos junto.
// Sai da emulação de tela. O Chromium mantém a escala antiga até a página recarregar
// (testado: desligar e redimensionar não bastam), então recarrega a conta uma vez.
function endEmulation(view) {
  const wc = view.webContents;
  view.emu = null;
  try { wc.disableDeviceEmulation(); } catch (_) { return; }
  if (view.pageReady && !wc.isDestroyed()) wc.reload();
}

function applyZoom(s, view) {
  if (!view || view.webContents.isDestroyed()) return;
  const wc = view.webContents;
  const zl = Math.min(3, Math.max(0.25, Number(s && s.zoom) || 1));
  // Padrão: zoom comum do navegador (leve). Só a interface do site muda de tamanho.
  if (!state.zoomFull) {
    if (view.emu) endEmulation(view);
    if (Math.abs(wc.getZoomFactor() - zl) > 0.001) wc.setZoomFactor(zl);
    return;
  }
  // Só com a página já montada: ligar a emulação antes de a aba ter processo/tela
  // derruba o app inteiro (fecha na hora ao abrir com contas que têm zoom).
  if (!view.pageReady || wc.isCrashed()) return;
  const z = Math.min(3, Math.max(0.25, Number(s && s.zoom) || 1));
  const b = view.getBounds();
  if (Math.abs(z - 1) < 0.005 || b.width < 20 || b.height < 20) {
    if (view.emu) endEmulation(view);
    if (wc.getZoomFactor() !== 1) wc.setZoomFactor(1);
    return;
  }
  const width = Math.round(b.width / z), height = Math.round(b.height / z);
  const key = `${width}x${height}@${z}`;
  if (wc.getZoomFactor() !== 1) wc.setZoomFactor(1);
  if (view.emu === key) return;
  view.emu = key;
  try {
    wc.enableDeviceEmulation({
      screenPosition: 'desktop', screenSize: { width, height },
      viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 0, viewSize: { width, height }, scale: z
    });
  } catch (_) { view.emu = null; }
}

// Ícone do jogo na barra de jogos: o favicon do site, guardado uma vez por jogo.
const iconBusy = new Set();
async function saveGameIcon(id, icons) {
  const s = site(id), v = views.get(id);
  if (!s || !v || state.gameIcons[s.game] || iconBusy.has(s.game)) return;
  const url = (icons || []).find((u) => /^https?:/i.test(u));
  if (!url) return;
  iconBusy.add(s.game);
  try {
    const res = await v.webContents.session.fetch(url);
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    const buf = Buffer.from(await res.arrayBuffer());
    if (res.ok && /^image\//.test(type) && buf.length > 0 && buf.length < 60000) {
      state.gameIcons[s.game] = `data:${type};base64,${buf.toString('base64')}`;
      save(); sendState();
    }
  } catch (_) { /* sem ícone: usa as iniciais */ }
  iconBusy.delete(s.game);
}

// Janela de login (Google, Discord...): navegador limpo, só com a sessão da conta.
// Sem scripts do app, sem limitador de FPS, sem acesso a iframes.
function popupOptions(ses) {
  return {
    parent: win || undefined, width: 540, height: 760, minWidth: 420, minHeight: 500,
    title: 'Entrar', autoHideMenuBar: true, backgroundColor: '#ffffff', icon: ICON,
    webPreferences: {
      session: ses, preload: path.join(__dirname, 'popup-preload.js'),
      nodeIntegration: false, nodeIntegrationInSubFrames: false,
      contextIsolation: true, sandbox: true, webSecurity: true, spellcheck: false
    }
  };
}

function createView(s) {
  const view = new WebContentsView({
    webPreferences: {
      partition: partitionOf(s.id),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,          // corretor ortográfico gasta memória à toa
      backgroundThrottling: false, // jogos continuam rodando com a janela minimizada
      preload: path.join(__dirname, 'panel-preload.js'), // limite de FPS + contador
      nodeIntegrationInSubFrames: true // o limite de FPS vale também para jogos em iframe
    }
  });
  view.setBackgroundColor('#0f1115');
  view.host = null;
  const wc = view.webContents;
  wc.setAudioMuted(s.muted);
  // Página nova: aplica o zoom de novo (a emulação pode não sobreviver à troca de página).
  wc.on('did-start-navigation', (d) => {
    if (d && d.isMainFrame && !d.isSameDocument) { view.pageReady = false; view.emu = null; }
  });
  wc.on('dom-ready', () => {
    view.pageReady = true; view.emu = null; applyZoom(site(s.id) || s, view);
    // Live: grava a qualidade mínima; na primeira vez recarrega para o player já abrir em 160p.
    const cur = site(s.id);
    if (cur && liveOf(cur.url) && liveOf(wc.getURL())) {
      runIn(wc.mainFrame, livePrep).then((changed) => { if (changed && !view.livePrepped) { view.livePrepped = true; wc.reload(); } }).catch(() => {});
    }
  });
  wc.on('did-finish-load', () => { view.pageReady = true; applyZoom(site(s.id) || s, view); });
  wc.on('render-process-gone', () => { view.pageReady = false; view.emu = null; });
  wc.on('page-favicon-updated', (_e, icons) => saveGameIcon(s.id, icons));
  wc.setWindowOpenHandler(({ url }) => {
    // "Entrar com Google/Facebook/Discord" costuma abrir um pop-up em branco (about:blank)
    // e só depois mandar para a página de login: os dois precisam ser aceitos.
    if (!/^https?:/i.test(url) && url !== 'about:blank' && url !== '') return { action: 'deny' };
    // Pop-ups herdam a sessão (e o proxy) do painel, e o login volta para o jogo.
    return { action: 'allow', overrideBrowserWindowOptions: popupOptions(wc.session) };
  });
  wc.on('did-create-window', (child) => {
    child.setMenuBarVisibility(false);
    child.webContents.setWindowOpenHandler(({ url }) =>
      (/^https?:/i.test(url) || url === 'about:blank' || url === '')
        ? { action: 'allow', overrideBrowserWindowOptions: popupOptions(child.webContents.session) }
        : { action: 'deny' });
  });
  setupReconnect(s, view);
  view.autologin = autologin.attach(wc, () => {
    const cur = site(s.id);
    return cur ? { ...cur, login: { ...cur.login, pass: decrypt(cur.login.pass) } } : null;
  }, (text) => { loginStatus[s.id] = text; sendState(); });
  // Botão direito no jogo: destaca esta tela (de novo = volta). Se o jogo usa o
  // botão direito para algo, ele bloqueia o menu e nada muda.
  wc.on('context-menu', () => { if (state.rightClickFocus) focusToggle(s.id); });
  // Qualquer clique, tecla, roda ou movimento na conta: o anti-AFK espera de novo.
  wc.on('input-event', () => { lastInput[s.id] = Date.now(); });
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'Escape' && soloId) { soloId = null; syncViews(); return; }
    // Atalhos do MultiTela funcionam mesmo com o jogo em foco: Alt+1..9, Ctrl+Tab, Ctrl+K.
    const k = String(input.key || '');
    if ((input.alt && !input.control && /^[1-9]$/.test(k)) || (input.control && !input.alt && (k === 'Tab' || k.toLowerCase() === 'k'))) {
      e.preventDefault();
      if (win && !win.isDestroyed()) win.webContents.send('key', { key: k, shift: !!input.shift, control: !!input.control, alt: !!input.alt });
    }
  });
  views.set(s.id, view);
  if (s.proxy.type !== 'none') wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); // não vazar o IP real
  applyProxy(s).catch(() => {}).then(async () => {
    // Com proxy: antes de abrir o jogo, faz uma conexão de teste pelo proxy (igual ao botão
    // "Testar IP"). Assim o usuário/senha já ficam aceitos e o jogo não começa travado.
    if (s.proxy.type !== 'none' && !wc.isDestroyed()) {
      const r = await testIp(s).catch(() => ({ error: 'falhou' }));
      lastIp[s.id] = r.ip ? 'IP: ' + r.ip : 'Falhou: ' + ipError(r.error);
      if (!r.ip && s.proxy.type === 'http' && /TUNNEL/.test(String(r.error))) {
        lastIp[s.id] = 'Falhou: ' + proxyAnswer(await askProxy(s.proxy, decrypt(s.proxy.pass)));
      }
      if (!r.ip && s.proxy.user && !decrypt(s.proxy.pass)) loginStatus[s.id] = 'Senha do proxy vazia: digite de novo em ✎';
      sendState();
    }
  }).finally(() => {
    if (!wc.isDestroyed() && s.url) staggeredLoad(wc, s.url);
  });
}

// Várias contas abrindo juntas (ao iniciar, "Abrir todas"): cada jogo começa a carregar
// ~0,9 s depois do anterior. Todos carregando ao mesmo tempo travavam o PC no começo.
// Uma conta sozinha abre na hora.
let loadSlot = 0;
// ---------- Clique automático ----------
// A cada 3 s, nas contas com regras: se o texto "quando" está VISÍVEL na tela, acha o botão
// com o texto "clicar em" na mesma caixa e clica nele com o mouse (clique de verdade).
// Procura também dentro de iframes e de "shadow DOM" (partes escondidas da página).
const clickInfo = {};  // id -> "Clicou em Renascer 3× · último às 14:32"
const clickState = {}; // id -> { [regra]: { last, times: [], total, pausedUntil } }

// Roda DENTRO da página (cada frame). Devolve onde clicar ou, no modo teste, o que viu.
function pageScan(rules, debug) {
  const norm = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const hosts = (root) => { const out = []; for (const e of root.querySelectorAll('*')) if (e.shadowRoot) out.push(e); return out; };
  const textOf = (el) => {
    let t = el.textContent || '';
    if (el.shadowRoot) t += ' ' + textOf(el.shadowRoot);
    for (const h of hosts(el)) t += ' ' + textOf(h.shadowRoot);
    return t;
  };
  const kids = (el) => (el.shadowRoot ? [...el.shadowRoot.children, ...el.children] : [...el.children]);
  const allIn = (root) => { const out = [...root.querySelectorAll('*')]; for (const h of hosts(root)) out.push(...allIn(h.shadowRoot)); return out; };
  const up = (el) => el.parentElement || (el.parentNode && el.parentNode.host) || null;
  const inside = (a, b) => { for (let e = b; e; e = up(e)) if (e === a) return true; return false; }; // b dentro de a
  const deepPoint = (x, y) => { let e = document.elementFromPoint(x, y); while (e && e.shadowRoot) { const i = e.shadowRoot.elementFromPoint(x, y); if (!i || i === e) break; e = i; } return e; };
  const shown = (el) => {
    if (!el || !el.getBoundingClientRect) return null;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return null;
    return r;
  };
  const body = document.body;
  if (!body) return null;
  const all = norm(textOf(body));
  const rep = [];
  for (let i = 0; i < rules.length; i++) {
    const { when, click } = rules[i];
    const d = { when, found: all.includes(when), shown: 0, buttons: 0, covered: 0 };
    rep.push(d);
    if (!d.found) continue;
    // Elementos mais internos com o texto (pode aparecer em mais de um lugar, ex.: no chat).
    const leaves = (el) => { const k = kids(el).filter((c) => norm(textOf(c)).includes(when)); return k.length ? k.flatMap(leaves) : [el]; };
    for (const leaf of leaves(body)) {
      if (leaf === body || !shown(leaf)) continue;
      d.shown++;
      // O botão precisa estar na mesma caixa do texto (sobe no máx. 7 níveis, nunca a página inteira).
      let box = up(leaf);
      for (let n = 0; n < 7 && box && box !== body && box !== document.documentElement; n++, box = up(box)) {
        const cands = [];
        for (const b of allIn(box)) {
          const t = norm(b.tagName === 'INPUT' ? b.value : textOf(b));
          if (!t || t.length > click.length + 12 || !(t === click || t.startsWith(click))) continue;
          const r = shown(b);
          if (!r) continue;
          const btn = /^(BUTTON|A|INPUT)$/.test(b.tagName) || b.getAttribute('role') === 'button' || getComputedStyle(b).cursor === 'pointer';
          cands.push({ b, r, exact: t === click, btn, area: r.width * r.height });
        }
        if (!cands.length) continue;
        d.buttons = Math.max(d.buttons, cands.length);
        cands.sort((a, b) => (b.exact - a.exact) || (b.btn - a.btn) || (a.area - b.area));
        for (const { b, r } of cands) {
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          const top = deepPoint(x, y);
          if (top && (inside(b, top) || inside(top, b))) {
            if (debug) d.ok = (b.tagName + (b.className && typeof b.className === 'string' ? '.' + b.className.split(' ')[0] : '')).slice(0, 40);
            else return { i, x, y, w: innerWidth };
            break;
          }
          d.covered++;
        }
        break;
      }
      if (debug && d.ok) break;
    }
  }
  return debug ? { url: location.host + location.pathname.slice(0, 30), rep } : null;
}

// Onde fica o iframe deste frame na página de cima (posição em pixels da página de cima).
function frameOffsetScript(childUrl, childName) {
  for (const f of document.querySelectorAll('iframe, frame')) {
    let src = '';
    try { src = new URL(f.getAttribute('src') || '', location.href).href; } catch (_) {}
    if ((childName && f.name === childName) || src === childUrl || (src && childUrl.startsWith(src.split('#')[0]))) {
      const r = f.getBoundingClientRect();
      return { x: r.left + f.clientLeft, y: r.top + f.clientTop };
    }
  }
  return null;
}

const normText = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
const runIn = (frame, fn, ...args) => frame.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`);

// Procura em todos os frames da conta. Devolve { frame, hit } ou, no teste, o relatório.
async function scanAccount(v, rules, debug) {
  const wc = v.webContents;
  const frames = wc.mainFrame.framesInSubtree.filter((f) => !f.detached && f.url && !f.url.startsWith('about:'));
  const out = [];
  for (const f of frames) {
    let r = null;
    try { r = await runIn(f, pageScan, rules, debug); } catch (_) { continue; }
    if (debug) { if (r) out.push({ main: f === wc.mainFrame, ...r }); continue; }
    if (r) return { frame: f, hit: r };
  }
  return debug ? out : null;
}

// Clique de mouse no ponto (pixels da página do frame) -> tela da conta.
async function clickAt(v, frame, hit) {
  const wc = v.webContents;
  let x = hit.x, y = hit.y;
  for (let f = frame; f && f.parent; f = f.parent) {
    let o = null;
    try { o = await runIn(f.parent, frameOffsetScript, f.url, f.name); } catch (_) {}
    if (!o) return false;
    x += o.x; y += o.y;
  }
  let mainW = hit.w;
  if (frame !== wc.mainFrame) { try { mainW = await wc.mainFrame.executeJavaScript('innerWidth'); } catch (_) {} }
  const b = v.getBounds();
  const k = (b.width || mainW) / (mainW || 1); // pixels da página -> pixels da tela da conta
  x = Math.round(x * k); y = Math.round(y * k);
  wc.sendInputEvent({ type: 'mouseMove', x, y });
  wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
  setTimeout(() => { if (!wc.isDestroyed()) wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); }, 60);
  return true;
}

const activeRules = (s) => (s.autoClick || []).filter((c) => c.on && c.when && c.click);
setInterval(async () => {
  if (!state) return;
  for (const s of state.sites) {
    const rules = activeRules(s);
    if (!rules.length) continue;
    const v = views.get(s.id);
    if (!v || v.webContents.isDestroyed() || v.webContents.isLoadingMainFrame() || v.webContents.isCrashed()) continue;
    const st = clickState[s.id] || (clickState[s.id] = {});
    const now = Date.now();
    // Regras em espera (acabou de clicar ou pausada por clicar demais) ficam de fora.
    const ready = rules.filter((c) => { const k = st[c.when + '|' + c.click]; return !k || (now - k.last > 4000 && !(k.pausedUntil > now)); });
    if (!ready.length) continue;
    let found = null;
    try { found = await scanAccount(v, ready.map((c) => ({ when: normText(c.when), click: normText(c.click) })), false); } catch (_) { continue; }
    if (!found || !views.has(s.id)) continue;
    if (!(await clickAt(v, found.frame, found.hit))) continue;
    const rule = ready[found.hit.i];
    const key = rule.when + '|' + rule.click;
    const info = st[key] || (st[key] = { last: 0, times: [], total: 0 });
    info.last = now; info.total++;
    info.times = info.times.filter((t) => now - t < 600000).concat(now);
    const hhmm = new Date(now).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    // Segurança: mais de 20 cliques em 10 min = algo errado (botão não some). Pausa 10 min.
    if (info.times.length > 20) {
      info.pausedUntil = now + 600000; info.times = [];
      clickInfo[s.id] = `⚠ Clique automático pausado 10 min: "${rule.click}" não resolveu (clicou demais)`;
    } else {
      clickInfo[s.id] = `Clicou em "${rule.click}" ${info.total}× · último às ${hhmm}`;
    }
    sendState();
  }
}, 3000);

// "Testar agora": diz o que o app enxerga na tela da conta (para achar o problema).
async function clickTest(s) {
  const v = views.get(s.id);
  const rules = (s.autoClick || []).filter((c) => c.when && c.click);
  if (!rules.length) return 'Teste: crie uma regra primeiro.';
  if (!v || v.webContents.isDestroyed()) return 'Teste: a conta está em espera. Abra o jogo.';
  const rep = await scanAccount(v, rules.map((c) => ({ when: normText(c.when), click: normText(c.click) })), true);
  const lines = [];
  rules.forEach((c, i) => {
    const seen = rep.map((f) => ({ f, d: f.rep[i] })).filter((x) => x.d && x.d.found);
    if (!seen.length) { lines.push(`"${c.when}": não achei esse texto na página (${rep.length} parte(s) lidas). Confira se está escrito igual, ou o jogo desenha a tela como imagem.`); return; }
    const best = seen.find((x) => x.d.ok) || seen.find((x) => x.d.buttons) || seen.find((x) => x.d.shown) || seen[0];
    const where = best.f.main ? '' : ` (dentro de ${best.f.url})`;
    if (best.d.ok) lines.push(`✓ "${c.when}" → "${c.click}": achei os dois${where}. Clicaria em ${best.d.ok}.`);
    else if (!best.d.shown) lines.push(`"${c.when}": o texto existe, mas não está aparecendo agora${where}. Teste com a tela aberta.`);
    else if (!best.d.buttons) lines.push(`"${c.when}" aparece${where}, mas não achei o botão "${c.click}" perto dele. Confira o texto do botão.`);
    else lines.push(`"${c.when}" e "${c.click}" aparecem${where}, mas tem algo por cima do botão (${best.d.covered}x).`);
  });
  return lines.join('\n');
}

// ---------- Lives (Twitch e Kick) ----------
// Conta cujo endereço é um canal da Twitch/Kick vira "live": qualidade mínima (160p),
// sem som no app, baú de pontos resgatado sozinho, volta a tocar se pausar, volta ao
// canal depois de um raid e recarrega se o vídeo travar. Mostra pontos e status.
const LIVE_SKIP = /^(directory|videos|settings|subscriptions|inventory|drops|wallet|search|downloads|turbo|p|u|categories|browse|following)$/i;
function liveOf(url) {
  let u; try { u = new URL(url); } catch (_) { return null; }
  const host = u.hostname.replace(/^www\.|^m\./, '');
  const platform = host === 'twitch.tv' ? 'twitch' : host === 'kick.com' ? 'kick' : '';
  const channel = (u.pathname.split('/')[1] || '').toLowerCase();
  if (!platform || !channel || LIVE_SKIP.test(channel)) return null;
  return { platform, channel };
}
const liveInfo = {}; // id -> { live, playing, points, start, chests, h, note }

// Antes do player abrir: pede a menor qualidade (a Twitch lê isso do armazenamento da página).
function livePrep() {
  try {
    const want = location.hostname.endsWith('twitch.tv')
      ? { 'video-quality': JSON.stringify({ default: '160p30' }), 'video-muted': JSON.stringify({ default: false }) }
      : {};
    let changed = false;
    for (const [k, v] of Object.entries(want)) if (localStorage.getItem(k) !== v) { localStorage.setItem(k, v); changed = true; }
    return changed;
  } catch (_) { return false; }
}

// Roda na página da live a cada 10 s. Não clica nada: devolve o que viu e onde clicar.
function liveScan(channel) {
  const $ = (s) => document.querySelector(s);
  // Visível = o centro do elemento está dentro da tela (onde o clique vai cair).
  const vis = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return r.width > 2 && r.height > 2 && x > 0 && y > 0 && x < innerWidth && y < innerHeight ? r : null; };
  const twitch = location.hostname.endsWith('twitch.tv');
  const here = (location.pathname.split('/')[1] || '').toLowerCase();
  const v = [...document.querySelectorAll('video')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  const out = { here, video: !!v, paused: v ? v.paused : true, time: v ? v.currentTime : 0, h: v ? v.videoHeight : 0, click: null, what: '' };
  const num = (t) => {
    const m = /([\d.,]+)\s*(mil|k|m)?/i.exec(String(t || '').replace(/\s/g, ''));
    if (!m) return null;
    let n = Number(m[1].replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'));
    if (/k|mil/i.test(m[2] || '')) n *= 1000; else if (/m/i.test(m[2] || '')) n *= 1e6;
    return Math.round(n);
  };
  if (twitch) {
    out.live = !!$('[data-a-target="animated-channel-viewers-count"], .live-indicator-container, .tw-channel-status-text-indicator, [data-a-target="player-live-indicator"]')
      && !$('.channel-status-info--offline');
    const bal = $('[data-test-selector="copo-balance-string"]');
    out.points = bal ? num(bal.textContent) : null;
    out.logged = !$('[data-a-target="login-button"]');
    // Baú de bônus, avisos de conteúdo e "assistir": o app clica com o mouse.
    const targets = [
      ['bau', '.claimable-bonus__icon, [aria-label="Claim Bonus"], [aria-label="Resgatar bônus"], [aria-label="Resgatar Bônus"], .community-points-summary button[aria-label*="onus"]'],
      ['aviso', '[data-a-target="content-classification-gate-overlay-start-watching-button"], [data-a-target="player-overlay-mature-accept"]']
    ];
    for (const [what, sel] of targets) {
      if (!sel) continue;
      const el = $(sel);
      const r = vis(el);
      if (r) { out.click = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: innerWidth }; out.what = what; break; }
    }
    // Pausada: manda tocar direto (a página permite tocar sem clique).
    if (v && v.paused && out.live && out.what !== 'aviso') { try { v.play().catch(() => {}); if (!out.what) out.what = 'play'; } catch (_) {} }
  } else {
    out.live = !!v && !$('[class*="offline" i]') && (v.readyState > 1 || !v.paused);
    out.logged = !![...document.querySelectorAll('button')].every((b) => !/^(entrar|log in|login|sign up|cadastr)/i.test((b.textContent || '').trim()));
    // Pontos da Kick (quando aparecem na página do canal).
    const p = [...document.querySelectorAll('button, span, div')].find((e) => e.children.length < 3 && /^[\d.,]+\s*(k|mil)?\s*(pts|pontos|points)$/i.test((e.textContent || '').trim()));
    out.points = p ? num(p.textContent) : null;
    if (v && v.paused && out.live) { try { v.play(); out.what = 'play'; } catch (_) {} }
    // Qualidade: a Kick só obedece ao menu da engrenagem do player. Se o vídeo está acima de
    // 160p, abre o menu (1ª vez) e escolhe a menor opção (vez seguinte). Clique de verdade.
    if (v && out.live && v.videoHeight > 200) {
      const items = [...document.querySelectorAll('[role="menuitemradio"]')].filter(vis)
        .map((e) => ({ e, h: parseInt(String(e.textContent || '').replace(/\D+/g, ' ').trim(), 10) || 0 })).filter((x) => x.h > 0);
      if (items.length) {
        const low = items.sort((a, b) => a.h - b.h)[0];
        const r = vis(low.e);
        if (r && low.e.getAttribute('aria-checked') !== 'true') { out.click = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: innerWidth }; out.what = 'qualidade'; }
      } else {
        const vr = v.getBoundingClientRect();
        const near = [...document.querySelectorAll('button[aria-haspopup="menu"]')].filter((b) => { const r = b.getBoundingClientRect(); return r.top >= vr.top - 8 && r.bottom <= vr.bottom + 60 && r.left >= vr.left - 8 && r.right <= vr.right + 8; });
        const cog = near.find((b) => /settings|quality|configura|qualidade|ajustes|calidad/i.test((b.getAttribute('aria-label') || '') + ' ' + (b.title || '') + ' ' + b.textContent)) || (near.length === 1 ? near[0] : null);
        const r = vis(cog);
        if (r) { out.click = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: innerWidth }; out.what = 'menu'; }
      }
    }
  }
  return out;
}

const fmtPts = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' mi' : n >= 1e4 ? (n / 1000).toFixed(1).replace('.', ',') + ' mil' : n.toLocaleString('pt-BR'));
const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const fmtDur = (ms) => { const m = Math.floor(ms / 60000); return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m} min`; };
// Histórico da live (últimos 40 acontecimentos), para entender o que houve durante a noite.
function liveEvent(i, text, t) {
  i.events = (i.events || []).concat({ t: t || Date.now(), text }).slice(-40);
}
function liveLabel(id) {
  const i = liveInfo[id];
  if (!i) return '';
  const parts = [i.live ? (i.playing ? '🔴 Ao vivo' : '⏸ Ao vivo (parado)') : '⚫ Offline'];
  if (i.h) parts.push(i.h + 'p');
  if (i.points != null) parts.push(fmtPts(i.points) + ' pts' + (i.start != null && i.points > i.start ? ` (+${fmtPts(i.points - i.start)})` : ''));
  if (i.chests) parts.push(`🎁 ${i.chests}×`);
  if (i.watched >= 60000) parts.push('⏱ ' + fmtDur(i.watched));
  if (i.logged === false) parts.push('sem login');
  return parts.join(' · ');
}

let liveTick = 0;
setInterval(async () => {
  if (!state) return;
  let changed = false;
  // O relógio pulou (PC dormiu/travou): anota em todas as lives abertas.
  const now = Date.now();
  if (liveTick && now - liveTick > 90000) {
    for (const s of state.sites) if (liveOf(s.url) && liveInfo[s.id]) {
      liveEvent(liveInfo[s.id], `⚠ O PC ficou parado das ${hhmm(liveTick)} às ${hhmm(now)} (dormiu ou travou): nesse tempo a live não contou`, now);
      changed = true;
    }
  }
  liveTick = now;
  for (const s of state.sites) {
    const L = liveOf(s.url);
    const v = views.get(s.id);
    if (!L || !v || v.webContents.isDestroyed() || v.webContents.isLoadingMainFrame() || v.webContents.isCrashed()) continue;
    const wc = v.webContents;
    let r;
    try { r = await runIn(wc.mainFrame, liveScan, L.channel); } catch (_) { continue; }
    if (!r || !views.has(s.id)) continue;
    const i = liveInfo[s.id] || (liveInfo[s.id] = { chests: 0, stall: 0, away: 0 });
    const before = liveLabel(s.id);
    // Raid ou outro canal: espera 20 s e volta para o canal da conta.
    if (r.here && r.here !== L.channel) {
      i.away++;
      if (i.away >= 2) { i.away = 0; wc.loadURL(s.url).catch(() => {}); liveEvent(i, `Raid/outro canal (${r.here}): voltei para ${L.channel}`); changed = true; }
      continue;
    }
    i.away = 0;
    // Vídeo parado no mesmo ponto por 1 min estando ao vivo: recarrega.
    const moving = r.video && !r.paused && Math.abs(r.time - (i.time || 0)) > 0.5;
    i.stall = r.live && r.video && !r.paused && !moving ? i.stall + 1 : 0;
    i.time = r.time;
    if (i.stall >= 6) { i.stall = 0; wc.reload(); liveEvent(i, 'O vídeo travou: recarreguei'); changed = true; }
    // Mudanças que valem anotar.
    if (i.live !== undefined && r.live !== i.live) liveEvent(i, r.live ? '🔴 A live começou' : '⚫ A live terminou (offline: não conta pontos)');
    if (i.live === undefined) liveEvent(i, r.live ? '🔴 Abri a live (ao vivo)' : '⚫ Abri a live (offline)');
    if (i.logged !== false && r.logged === false) liveEvent(i, '⚠ Sem login: entre na sua conta no painel, senão não conta');
    // Menu de qualidade da Kick: no máx. 6 tentativas por vídeo (não fica clicando à toa).
    if (r.h && r.h <= 200) i.qTries = 0;
    if (r.click && (r.what === 'menu' || r.what === 'qualidade') && (i.qTries = (i.qTries || 0) + 1) > 6) r.click = null;
    if (r.click) {
      await clickAt(v, wc.mainFrame, { ...r.click, i: 0 });
      if (r.what === 'bau') { i.chests++; liveEvent(i, '🎁 Peguei o baú de pontos'); }
    }
    const playing = !!(moving || (!r.paused && r.video));
    if (r.live && playing) i.watched = (i.watched || 0) + 10000; // tempo assistindo ao vivo
    Object.assign(i, { live: r.live, playing, h: r.h, logged: r.logged });
    if (r.points != null) {
      if (i.points == null || r.points > i.points) i.ptsAt = now;
      i.points = r.points; if (i.start == null) i.start = r.points;
    }
    // Ao vivo, tocando e logado, mas os pontos não sobem há 30 min: avisa uma vez.
    if (r.live && playing && r.logged && i.ptsAt && now - i.ptsAt > 1800000 && !i.ptsWarned) { i.ptsWarned = true; liveEvent(i, '⚠ Ao vivo há 30 min e os pontos não subiram'); }
    if (i.ptsAt && now - i.ptsAt < 60000) i.ptsWarned = false;
    if (liveLabel(s.id) !== before) changed = true;
  }
  if (changed) sendState();
}, 10000);

// ---------- Não deixar o PC dormir ----------
// Com live, anti-AFK ou clique automático rodando, pede ao Windows para não suspender o PC
// (a tela pode apagar normalmente). Ao acordar de uma suspensão, recarrega as lives.
let awakeId = null;
function needsAwake() {
  return !!state && state.keepAwake && state.sites.some((s) => views.has(s.id) && (liveOf(s.url) || (s.keepAlive && s.keepAlive.on) || activeRules(s).length));
}
function updateAwake() {
  const { powerSaveBlocker } = require('electron');
  const want = needsAwake();
  if (want && (awakeId == null || !powerSaveBlocker.isStarted(awakeId))) awakeId = powerSaveBlocker.start('prevent-app-suspension');
  else if (!want && awakeId != null) { if (powerSaveBlocker.isStarted(awakeId)) powerSaveBlocker.stop(awakeId); awakeId = null; }
}
setInterval(() => { try { updateAwake(); } catch (_) {} }, 20000);
app.whenReady().then(() => {
  const { powerMonitor } = require('electron');
  const note = (text) => { for (const s of state ? state.sites : []) if (liveOf(s.url) && liveInfo[s.id]) liveEvent(liveInfo[s.id], text); };
  powerMonitor.on('suspend', () => { note(`💤 O Windows colocou o PC para dormir às ${hhmm(Date.now())}`); liveTick = 0; });
  powerMonitor.on('resume', () => {
    note(`☀ O PC acordou às ${hhmm(Date.now())}: recarreguei a live`);
    liveTick = 0;
    setTimeout(() => {
      for (const s of state ? state.sites : []) { const v = views.get(s.id); if (liveOf(s.url) && v && !v.webContents.isDestroyed()) v.webContents.reload(); }
      sendState();
    }, 5000);
  });
});

// ---------- Manter ativo (anti-AFK) ----------
const lastInput = {}; // id -> última vez que alguém (você ou o anti-AFK) mexeu na conta
const keepInfo = {};  // id -> "Ativo: último movimento às 14:32"
const KEEP_CODES = { Shift: 'Shift', Space: 'Space', Up: 'Up', Down: 'Down', Left: 'Left', Right: 'Right', W: 'W', A: 'A', S: 'S', D: 'D' };
function nudge(s, view) {
  const wc = view.webContents;
  const k = s.keepAlive;
  const b = view.getBounds();
  // Centro da tela do jogo (em pixels da página). Só move: nunca clica.
  const cx = Math.round((b.width || 800) / 2), cy = Math.round((b.height || 600) / 2);
  const dx = 6 + Math.round(Math.random() * 10), dy = 4 + Math.round(Math.random() * 8);
  if (k.mode !== 'key') {
    wc.sendInputEvent({ type: 'mouseMove', x: cx, y: cy });
    setTimeout(() => { if (!wc.isDestroyed()) wc.sendInputEvent({ type: 'mouseMove', x: cx + dx, y: cy + dy }); }, 150);
    setTimeout(() => { if (!wc.isDestroyed()) wc.sendInputEvent({ type: 'mouseMove', x: cx, y: cy }); }, 300);
  }
  if (k.mode !== 'mouse') {
    const code = KEEP_CODES[k.key] || 'Shift';
    wc.sendInputEvent({ type: 'keyDown', keyCode: code });
    setTimeout(() => { if (!wc.isDestroyed()) wc.sendInputEvent({ type: 'keyUp', keyCode: code }); }, 90);
  }
}
setInterval(() => {
  if (!state) return;
  const now = Date.now();
  for (const s of state.sites) {
    const k = s.keepAlive;
    if (!k || !k.on) continue;
    const v = views.get(s.id);
    if (!v || v.webContents.isDestroyed() || v.webContents.isLoadingMainFrame() || v.webContents.isCrashed()) continue;
    if (!lastInput[s.id]) lastInput[s.id] = now;
    if (now - lastInput[s.id] < k.every * 60000) continue;
    try { nudge(s, v); } catch (_) { continue; }
    lastInput[s.id] = now;
    const t = new Date(now).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    keepInfo[s.id] = `Manter ativo: último ${k.mode === 'key' ? 'toque de tecla' : k.mode === 'both' ? 'movimento e tecla' : 'movimento'} às ${t}`;
    sendState();
  }
}, 15000);

function staggeredLoad(wc, url) {
  const now = Date.now();
  const at = Math.max(now, loadSlot);
  loadSlot = at + 900;
  setTimeout(() => { if (!wc.isDestroyed()) wc.loadURL(url).catch(() => {}); }, at - now);
}

function detach(view) {
  if (view.host && !view.host.isDestroyed()) view.host.contentView.removeChildView(view);
  view.host = null;
}
function attach(view, host) {
  if (view.host === host) return;
  detach(view);
  host.contentView.addChildView(view);
  view.host = host;
}

function destroyView(id) {
  const view = views.get(id);
  if (!view) return;
  detach(view);
  view.webContents.close(); // libera o processo e a memória
  views.delete(id);
}

function closeChildWin(id) {
  const w = childWins.get(id);
  if (!w) return;
  childWins.delete(id);
  w.removeAllListeners('close');
  if (!w.isDestroyed()) w.destroy();
}

function ensureChildWin(s) {
  let w = childWins.get(s.id);
  if (w && !w.isDestroyed()) return w;
  const b = s.winBounds || {};
  w = new BrowserWindow({
    width: b.width || 900, height: b.height || 560, x: b.x, y: b.y,
    title: s.name, icon: ICON, autoHideMenuBar: true, backgroundColor: '#0f1115',
    frame: !state.borderless, minWidth: 200, minHeight: 150,
    webPreferences: { sandbox: true, spellcheck: false, backgroundThrottling: false }
  });
  w.setMenu(null);
  w.loadURL('about:blank');
  for (const ev of ['minimize', 'restore', 'hide', 'show', 'closed']) w.on(ev, () => setTimeout(refreshSeen, 50));
  const fitChild = () => {
    const v = views.get(s.id);
    if (!v || w.isDestroyed()) return;
    const { width, height } = w.getContentBounds();
    v.setBounds(aspectFit({ x: 0, y: 0, w: width, h: height }));
    v.setVisible(true);
    autoFit(s, v);
    s.winBounds = w.getBounds();
    save();
  };
  w.on('resize', fitChild);
  w.on('move', () => { s.winBounds = w.getBounds(); save(); });
  // Fechar a janela de um jogo = colocar em espera.
  w.on('close', () => { childWins.delete(s.id); s.running = false; save(); setTimeout(syncViews, 0); });
  w.fitChild = fitChild;
  childWins.set(s.id, w);
  return w;
}

function focusToggle(id) {
  const s0 = site(id);
  if (s0 && layoutOf(s0.game) === 'janelas') {
    const w = childWins.get(id);
    if (w) w.isMaximized() ? w.unmaximize() : w.maximize();
    return;
  }
  soloId = soloId === id ? null : id;
  syncViews();
}

function syncViews() {
  if (!win) return;
  // Sem login liberado: nenhum jogo roda e a tela de entrada aparece.
  if (!auth.state().ok) {
    for (const id of [...views.keys()]) destroyView(id);
    for (const id of [...childWins.keys()]) closeChildWin(id);
    soloId = null;
    win.webContents.send('panes', { mode: viewMode(), barH: 0, panes: [] });
    sendState();
    return;
  }
  for (const s of state.sites) {
    const shouldRun = s.active && s.running && !!s.url;
    if (shouldRun && !views.has(s.id)) createView(s);
    if (!shouldRun && views.has(s.id)) destroyView(s.id);
  }
  for (const id of [...views.keys()]) if (!site(id)) destroyView(id);
  // Modo janelas: cada painel aberto ganha sua janela.
  for (const id of [...childWins.keys()]) {
    const s = site(id);
    if (!s || !views.has(id) || layoutOf(s.game) !== 'janelas') {
      const v = views.get(id);
      if (v) detach(v);
      closeChildWin(id);
    }
  }
  if (soloId && !views.has(soloId)) soloId = null;
  layout();
  sendState();
}

let shownNow = new Set(); // ids na tela agora
// size: tamanho que o painel vai ter quando voltar para a tela. Manter o mesmo tamanho
// escondido evita que o jogo refaça a tela inteira (mini travada) ao trocar de jogo.
function parkOffscreen(v, size) {
  const b = v.getBounds();
  const width = Math.max(320, size ? size.width : b.width), height = Math.max(240, size ? size.height : b.height);
  if (b.x === -20000 && b.width === width && b.height === height) return;
  v.setBounds({ x: -20000, y: 0, width, height });
  v.setVisible(true);
}

// Maior retângulo com a proporção escolhida, centralizado.
function aspectFit(r) {
  const ratio = ASPECTS[state.aspect];
  let { x, y, w, h } = r;
  if (ratio && w > 0 && h > 0) {
    if (w / h > ratio) { const nw = Math.floor(h * ratio); x += Math.floor((w - nw) / 2); w = nw; }
    else { const nh = Math.floor(w / ratio); y += Math.floor((h - nh) / 2); h = nh; }
  }
  return { x, y, width: Math.max(0, w), height: Math.max(0, h) };
}

function autoFit(s, view) {
  if (!view) return;
  if (!s.autoFit) { applyZoom(s, view); return; } // tamanho do painel mudou: refaz o zoom
  const { width } = view.getBounds();
  if (!width) return;
  const z = Math.min(3, Math.max(0.25, Math.round((width / state.fitWidth) * 100) / 100));
  if (z !== s.zoom) { s.zoom = z; save(); }
  applyZoom(s, view);
}

// Colunas automáticas: testa todas e fica com a que deixa cada jogo MAIOR
// (área útil na proporção do jogo, descontando a barra). Empate: menos espaços vazios.
function bestCols(area, n, gap) {
  const ratio = ASPECTS[state.aspect] || 16 / 9;
  const barH = state.borderless ? 0 : BAR_H;
  let best = 1, bestScore = -1;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const cw = (area.w - gap * (cols + 1)) / cols;
    const ch = (area.h - gap * (rows + 1)) / rows - barH;
    if (cw <= 0 || ch <= 0) continue;
    const w = Math.min(cw, ch * ratio);
    const score = w * (w / ratio) - (cols * rows - n) * 1e-3;
    if (score > bestScore + 1) { best = cols; bestScore = score; }
  }
  return best;
}

function gridCells(area, n, colsWanted) {
  if (n === 0) return [];
  const gap = state.borderless ? 0 : GAP;
  const cols = Math.min(n, colsWanted === 'auto' ? bestCols(area, n, gap) : Number(colsWanted));
  const rows = Math.ceil(n / cols);
  const cw = (area.w - gap * (cols + 1)) / cols;
  const ch = (area.h - gap * (rows + 1)) / rows;
  return [...Array(n)].map((_, i) => ({
    x: Math.round(area.x + gap + (i % cols) * (cw + gap)),
    y: Math.round(area.y + gap + Math.floor(i / cols) * (ch + gap)),
    w: Math.floor(cw), h: Math.floor(ch)
  }));
}

// Posição de cada conta na grade/destaque (sem mexer em nada).
function placeAll(list, area, barH, mode) {
  let shown = list, cells;
  if (mode === 'destaque' && shown.length > 1) {
    const featured = shown.find((s) => s.id === state.featuredId) || shown[0];
    shown = [featured, ...shown.filter((s) => s !== featured)];
    const bigW = Math.round(area.w * 0.72);
    const others = shown.length - 1;
    cells = [
      ...gridCells({ x: area.x, y: area.y, w: bigW, h: area.h }, 1, 1),
      ...gridCells({ x: area.x + bigW, y: area.y, w: area.w - bigW, h: area.h }, others, others > 4 ? 2 : 1)
    ];
  } else {
    cells = gridCells(area, shown.length, state.columns);
  }
  const rects = cells.map((c) => aspectFit({ x: c.x, y: c.y + barH, w: c.w, h: c.h - barH }));
  return { list: shown, rects };
}

function layout() {
  if (!win) return;
  const { width, height } = win.getContentBounds();
  // Tela destacada ocupa tudo: a barra lateral recolhe enquanto isso.
  const left = state.sidebarOpen && !soloId ? SIDEBAR_OPEN : SIDEBAR_CLOSED;
  const area = { x: left, y: TOP_H, w: width - left, h: Math.max(100, height - TOP_H - BOTTOM_H) };
  const barH = state.borderless ? 0 : BAR_H;
  const panes = [];

  // Sites que ocupam lugar na tela: ativos e não minimizados (em espera também aparecem).
  const active = state.sites.filter((s) => s.active && s.url && !s.minimized);
  const inWindow = (s) => layoutOf(s.game) === 'janelas';
  const mode = viewMode();

  // Jogos no modo Janelas: cada conta aberta fica na própria janela, esteja o jogo
  // na tela ou não (as janelas são livres). Vale só para os jogos com esse modo.
  for (const s of active.filter(inWindow)) {
    const v = views.get(s.id);
    if (!v) continue;
    const w = ensureChildWin(s);
    attach(v, w);
    w.setTitle(s.name + (s.muted ? ' (mudo)' : ''));
    w.fitChild();
  }
  // Minimizados no modo janelas: esconde a janela, o jogo continua rodando.
  for (const s of state.sites) {
    const w = childWins.get(s.id);
    if (w && s.minimized && !w.isMinimized()) w.minimize();
    if (w && !s.minimized && w.isMinimized()) w.restore();
  }

  // Grade/Destaque: só as contas do jogo escolhido que não estão em janela.
  let shown = active.filter((s) => !inWindow(s));
  if (soloId) shown = shown.filter((s) => s.id === soloId);
  else if (currentGame()) shown = shown.filter((s) => s.game === currentGame());

  const placed = placeAll(shown, area, barH, mode);
  shown = placed.list;

  shown.forEach((s, i) => {
    const r = placed.rects[i];
    const v = views.get(s.id);
    if (v) {
      attach(v, win);
      const b = v.getBounds();
      if (b.x !== r.x || b.y !== r.y || b.width !== r.width || b.height !== r.height) v.setBounds(r);
      v.setVisible(true);
      autoFit(s, v);
    }
    panes.push({
      id: s.id, slot: i + 1, kind: v ? 'open' : 'standby',
      bar: { x: r.x, y: r.y - barH, w: r.width },
      body: { x: r.x, y: r.y, w: r.width, h: r.height }
    });
  });
  // Minimizados / escondidos pelo modo "expandir" continuam rodando em segundo plano:
  // a página vai para fora da área visível (não é escondida), então o jogo não pausa.
  const shownIds = new Set(shown.map((s) => s.id));
  // Tamanho de cada conta dos outros jogos quando o jogo dela estiver na tela.
  const future = new Map();
  if (!soloId && currentGame()) {
    for (const g of new Set(state.sites.map((x) => x.game))) {
      if (g === currentGame()) continue;
      if (layoutOf(g) === 'janelas') continue;
      const list = active.filter((x) => x.game === g);
      const p = placeAll(list, area, barH, layoutOf(g));
      p.list.forEach((x, i) => future.set(x.id, p.rects[i]));
    }
  }
  // Também vale para quem nunca apareceu (ex.: jogo de outra aba da barra de jogos):
  // precisa estar preso à janela para o jogo rodar.
  for (const [id, v] of views) {
    if (shownIds.has(id) || (v.host && v.host !== win)) continue;
    if (!v.host) {
      // Nunca apareceu: o Chromium só "liga" a página depois de ela estar dentro da
      // janela uma vez. Entra por baixo dos outros painéis por um instante e sai.
      win.contentView.addChildView(v, 0);
      v.host = win;
      const f = future.get(id);
      v.setBounds(f ? { ...f, x: area.x, y: area.y } : { x: area.x, y: area.y, width: Math.max(320, area.w), height: Math.max(240, area.h) });
      v.setVisible(true);
      if (f) autoFit(site(id), v);
      setTimeout(() => { if (v.host === win && !shownNow.has(id)) parkOffscreen(v, future.get(id)); }, 1500);
      continue;
    }
    const f = future.get(id);
    parkOffscreen(v, f);
    if (f) autoFit(site(id), v);
  }
  shownNow = shownIds;
  refreshSeen();
  win.webContents.send('panes', { mode, barH, panes, left, top: TOP_H, bottom: BOTTOM_H });
}

function publicState() {
  return {
    ...state,
    sites: state.sites.map((s) => ({
      ...s,
      // App pessoal: a senha do proxy aparece preenchida no editor (no disco continua criptografada).
      proxy: { ...s.proxy, pass: decrypt(s.proxy.pass), hasPass: !!s.proxy.pass },
      login: { ...s.login, pass: decrypt(s.login.pass), hasPass: !!s.login.pass },
      ip: lastIp[s.id] || '', reconnect: reconnect[s.id]?.label || '', watch: watchLabel(s.id), loginStatus: loginStatus[s.id] || '', keepInfo: keepInfo[s.id] || '', clickInfo: clickInfo[s.id] || '', live: liveOf(s.url) ? { ...liveOf(s.url), label: liveLabel(s.id), events: (liveInfo[s.id] && liveInfo[s.id].events || []).map((e) => ({ at: hhmm(e.t), text: e.text })), watched: liveInfo[s.id] ? fmtDur(liveInfo[s.id].watched || 0) : '' } : null
    })),
    soloId,
    awake: awakeId != null,
    remote: remotePublic(),
    diagOpen: !!(diagWin && !diagWin.isDestroyed()),
    edition: EDITION ? APP_TITLE : '',
    auth: auth.state(),
    uncapped: UNCAPPED,
    needsRestart: wantsUncapped(state) !== UNCAPPED || (state.perfMode !== 'ram') !== PERF || (state.joinFrames || state.perfMode === 'ram') !== JOIN_FRAMES || state.forceGpu !== !!early.forceGpu,
    gpuOff: !!gpuDiag && !String(gpuDiag.status.gpu_compositing || '').startsWith('enabled'),
    gpuCrashes,
    running: [...views.keys()],
    crashed: [...views].filter(([, v]) => v.webContents.isCrashed()).map(([id]) => id)
  };
}
function sendState() {
  if (!win) return;
  const st = publicState();
  win.webContents.send('state', st);
  remote.stateChanged();
  if (diagWin && !diagWin.isDestroyed()) diagWin.webContents.send('state', st);
}

// Janela "Desempenho": pequena, fica por cima do jogo para acompanhar FPS, CPU e memória.
let diagWin = null;
function toggleDiagWindow() {
  if (diagWin && !diagWin.isDestroyed()) { diagWin.close(); return; }
  const b = win.getBounds();
  // Posição salva só vale se ainda cair dentro de algum monitor.
  const { screen } = require('electron');
  const inside = (r) => r && screen.getAllDisplays().some((d) => { const w = d.workArea; return r.x + 40 > w.x && r.x < w.x + w.width - 40 && r.y >= w.y - 10 && r.y < w.y + w.height - 40; });
  const saved = inside(state.diagBounds) ? state.diagBounds : null;
  diagWin = new BrowserWindow({
    width: 340, height: 520, minWidth: 260, minHeight: 200,
    x: saved ? saved.x : b.x + b.width - 360, y: saved ? saved.y : b.y + 70,
    ...(saved ? { width: saved.width, height: saved.height } : {}),
    parent: win, alwaysOnTop: true, title: 'Desempenho', icon: ICON, autoHideMenuBar: true,
    backgroundColor: '#0d0f14', minimizable: false, maximizable: false, fullscreenable: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  diagWin.loadFile(path.join(__dirname, 'renderer', 'diag.html'));
  diagWin.webContents.once('did-finish-load', () => sendState());
  const keep = () => { if (diagWin && !diagWin.isDestroyed()) { state.diagBounds = diagWin.getBounds(); save(); } };
  diagWin.on('moved', keep);
  diagWin.on('resized', keep);
  diagWin.on('closed', () => { diagWin = null; sendState(); });
  sendState();
}

// ---------- Janela principal e bandeja ----------
const ICON = path.join(__dirname, 'assets', 'icon.png');

function updateMonitorHz() {
  if (!win || win.isDestroyed() || !state) return;
  const { screen } = require('electron');
  const hz = Math.round(screen.getDisplayMatching(win.getBounds()).displayFrequency || 0);
  if (hz < 30 || hz === state.monitorHz) return;
  state.monitorHz = hz;
  save();
  broadcastFps();
  sendState();
}
function createWindow() {
  win = new BrowserWindow({
    width: 1600, height: 900, minWidth: 640, minHeight: 400,
    backgroundColor: '#14161b', title: APP_TITLE, autoHideMenuBar: true, icon: ICON,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.once('did-finish-load', () => syncViews());
  win.on('resize', layout);
  // Hz do monitor onde a janela está (não o maior entre todos os monitores).
  win.on('moved', updateMonitorHz);
  win.once('ready-to-show', updateMonitorHz);
  for (const ev of ['minimize', 'restore', 'hide', 'show']) win.on(ev, () => setTimeout(refreshSeen, 50));
  win.on('closed', () => {
    win = null;
    for (const id of [...childWins.keys()]) closeChildWin(id);
    app.quit();
  });
}

function toTray() {
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'tray.png')));
    tray.setToolTip(APP_TITLE + ' (os jogos continuam rodando)');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Mostrar MultiTela', click: fromTray },
      { type: 'separator' },
      { label: 'Sair', click: () => app.quit() }
    ]));
    tray.on('click', fromTray);
  }
  win.hide();
  for (const w of childWins.values()) w.hide();
}
function fromTray() {
  if (!win) return;
  win.show();
  win.focus();
  for (const w of childWins.values()) w.showInactive();
  layout(); // os minimizados voltam a ficar minimizados
  if (tray) { tray.destroy(); tray = null; }
}
app.on('second-instance', () => { if (win) { fromTray(); if (win.isMinimized()) win.restore(); } });

// ---------- FPS real de cada conta (quadros contados na página) ----------
const fpsNow = {};       // id -> fps medido
// Cada frame da página mede o próprio FPS (sem mexer na página) e responde.
// Fica o maior valor da rodada: o jogo pode estar dentro de um iframe.
const fpsRound = {};      // id -> maior valor da rodada atual
ipcMain.on('mt:measured', (e, n) => {
  const s = siteOfContents(e.sender);
  const v = Math.max(0, Math.min(2000, Number(n) || 0));
  if (s) fpsRound[s.id] = Math.max(fpsRound[s.id] || 0, v);
});
function measureFps() {
  for (const id of Object.keys(fpsRound)) { if (views.has(id)) fpsNow[id] = fpsRound[id]; delete fpsRound[id]; }
  for (const [, v] of views) {
    const wc = v.webContents;
    if (wc.isDestroyed() || wc.isLoadingMainFrame()) continue;
    for (const f of wc.mainFrame.framesInSubtree) { try { f.send('mt:measure'); } catch (_) { /* frame saiu */ } }
  }
  for (const id of Object.keys(fpsNow)) if (!views.has(id)) delete fpsNow[id];
  return { ...fpsNow };
}

// ---------- Diagnóstico de desempenho ----------
// Placa de vídeo em uso e se o Chrome está usando ela (ou desenhando no processador).
let gpuDiag = null;
let gpuCrashes = 0;
let gpuName = { device: '', vendor: '', driver: '', renderer: '' };
// Só o status (rápido, sem pedir nada à placa de vídeo). Lido junto com as métricas.
// Antes lia a informação "completa" a cada aviso do Chrome: no Windows isso virava um
// ciclo sem fim que travava os cliques no app.
function readGpuStatus() {
  const prevOff = gpuDiag && !String(gpuDiag.status.gpu_compositing || '').startsWith('enabled');
  let status = {};
  try { status = app.getGPUFeatureStatus(); } catch (_) { /* sem informação */ }
  gpuDiag = { status, ...gpuName };
  const off = !String(status.gpu_compositing || '').startsWith('enabled');
  if (prevOff != null && off !== prevOff) sendState();
}
// Nome da placa: uma vez só, a informação "básica" (rápida).
app.whenReady().then(() => setTimeout(() => {
  app.getGPUInfo('basic').then((info) => {
    const devs = info.gpuDevice || [];
    const dev = devs.find((x) => x.active) || devs[0] || {};
    gpuName = {
      device: String(dev.deviceString || ''), vendor: String(dev.vendorString || ''),
      driver: String(dev.driverVersion || ''), renderer: ''
    };
  }).catch(() => {});
}, 8000));
app.on('child-process-gone', (_e, d) => {
  if (d.type === 'GPU') { gpuCrashes++; sendState(); }
});
// CPU de cada processo em "% de 1 núcleo" (100 = um núcleo inteiro), pelo tempo acumulado.
const cpuPrev = new Map();
function corePct(m) {
  const cum = m.cpu?.cumulativeCPUUsage;
  const t = Date.now();
  const prev = cpuPrev.get(m.pid);
  cpuPrev.set(m.pid, { cum, t });
  if (cum == null || !prev || prev.cum == null || t <= prev.t) return 0;
  return Math.max(0, (cum - prev.cum) / ((t - prev.t) / 1000) * 100);
}

// ---------- Uso de memória por painel ----------
setInterval(() => {
  if (!win || win.isMinimized() || !win.isVisible()) return;
  const metrics = app.getAppMetrics();
  // No Windows usa a memória privada (igual ao Gerenciador de Tarefas).
  const mem = (m) => m.memory.privateBytes || m.memory.workingSetSize;
  const byPid = new Map(metrics.map((m) => [m.pid, mem(m)]));
  const perSite = {};
  for (const [id, v] of views) {
    const kb = byPid.get(v.webContents.getOSProcessId());
    if (kb) perSite[id] = Math.round(kb / 1024);
  }
  const total = Math.round(metrics.reduce((a, m) => a + mem(m), 0) / 1024);
  const cpu = Math.round(metrics.reduce((a, m) => a + (m.cpu?.percentCPUUsage || 0), 0) * 10) / 10;
  const fpsSite = measureFps();
  // CPU por parte do Chrome (em % de 1 núcleo; 100 = um núcleo inteiro ocupado).
  readGpuStatus();
  const core = new Map(metrics.map((m) => [m.pid, corePct(m)]));
  for (const pid of [...cpuPrev.keys()]) if (!core.has(pid)) cpuPrev.delete(pid);
  const pct = (m) => core.get(m.pid) || 0;
  const panelPids = new Set([...views.values()].map((v) => v.webContents.getOSProcessId()));
  const gpuCpu = metrics.filter((m) => m.type === 'GPU').reduce((a, m) => a + pct(m), 0);
  const tabs = metrics.filter((m) => panelPids.has(m.pid)).map(pct);
  const diag = {
    gpu: gpuDiag, gpuCpu: Math.round(gpuCpu),
    browserCpu: Math.round(metrics.filter((m) => m.type === 'Browser').reduce((a, m) => a + pct(m), 0)),
    tabMax: Math.round(Math.max(0, ...tabs)), tabsCpu: Math.round(tabs.reduce((a, b) => a + b, 0)),
    cores: require('os').cpus().length, seen: [...seenIds], monitorHz: state.monitorHz, gpuCrashes
  };
  const payload = { perSite, total, cpu, panels: views.size, fps: fpsSite, diag };
  win.webContents.send('memory', payload);
  if (diagWin && !diagWin.isDestroyed()) diagWin.webContents.send('memory', payload);
}, 3000);

// ---------- Comandos vindos da interface ----------
function normalizeUrl(text) {
  const t = String(text || '').trim();
  if (!t) return '';
  if (/^https?:\/\//i.test(t)) return t;
  return 'https://' + t;
}
// Abrir/ver uma conta de outro jogo troca a tela para aquele jogo.
function showGameOf(s) { if (s && currentGame() && s.game !== currentGame()) state.viewGame = s.game; }

const commands = {
  async login({ user, pass, remember }) { await auth.signIn(user, pass, remember); },
  async logout() { await auth.signOut(); },
  add({ name, url, game }) {
    const u = normalizeUrl(url);
    try { new URL(u); } catch (_) { return; }
    if (liveOf(u) && !game) return commands.addLive({ channel: u });
    const g = String(game || '').trim() || state.sites.find((x) => gameFromUrl(x.url) === gameFromUrl(u))?.game || gameFromUrl(u);
    const count = state.sites.filter((x) => x.game === g).length;
    const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    // Nova conta vai logo depois das outras contas do mesmo jogo.
    let at = state.sites.length;
    for (let i = state.sites.length - 1; i >= 0; i--) if (state.sites[i].game === g) { at = i + 1; break; }
    state.sites.splice(at, 0, {
      id, name: String(name || '').trim() || String(count + 1), game: g, url: u, active: true, running: true, minimized: false,
      muted: false, zoom: 1, autoFit: false, proxy: cleanProxy(), watchText: '', login: cleanLogin(), autoStart: true, light: false, keepAlive: cleanKeep(), autoClick: [], winBounds: null
    });
  },
  addAccount({ game }) {
    const first = state.sites.find((x) => x.game === String(game));
    if (first) commands.add({ url: first.url, game: first.game });
  },
  renameGame({ game, value }) {
    const v = String(value || '').trim().slice(0, 40);
    if (!v) return;
    for (const x of state.sites) if (x.game === String(game)) x.game = v;
    if (state.viewGame === String(game)) state.viewGame = v;
    if (state.gameLayout[String(game)]) { state.gameLayout[v] = state.gameLayout[String(game)]; delete state.gameLayout[String(game)]; }
    if (state.gameIcons[String(game)]) { state.gameIcons[v] = state.gameIcons[String(game)]; delete state.gameIcons[String(game)]; }
  },
  viewGame({ value }) {
    const v = String(value || '');
    state.viewGame = v && state.sites.some((s) => s.game === v) ? v : '';
    soloId = null;
  },
  moveTo({ id, pos }) {
    // pos = número do painel (1, 2, 3…) entre os que aparecem na tela.
    const s = site(id); if (!s) return;
    const visible = state.sites.filter((x) => x.active && x.url && !x.minimized && x !== s && (!currentGame() || x.game === s.game));
    const p = Math.max(1, Math.min(visible.length + 1, parseInt(pos, 10) || 1));
    state.sites.splice(state.sites.indexOf(s), 1);
    const target = visible[p - 1];
    state.sites.splice(target ? state.sites.indexOf(target) : state.sites.length, 0, s);
  },
  async edit({ id, name, url, proxy, watchText, game, login, autoStart }) {
    const s = site(id); if (!s) return;
    if (autoStart != null) s.autoStart = !!autoStart;
    if (login) {
      // O campo vem preenchido com a senha salva: igual = mantém; vazio = apaga.
      const pass = login.clearPass ? '' : (login.pass === decrypt(s.login.pass) ? s.login.pass : proxySecret(login.pass));
      s.login = cleanLogin({ ...login, pass });
      delete loginStatus[s.id];
      views.get(s.id)?.autologin?.reset();
    }
    if (game != null && String(game).trim()) s.game = String(game).trim().slice(0, 40);
    if (watchText != null) s.watchText = String(watchText).slice(0, 80);
    const u = normalizeUrl(url);
    s.name = String(name || '').trim() || s.name;
    let reload = false;
    if (u && u !== s.url) { s.url = u; reload = true; }
    if (proxy) {
      proxy = parseProxyInput(proxy);
      const old = JSON.stringify(s.proxy);
      // O campo vem preenchido com a senha salva: igual = mantém; vazio = apaga.
      const same = proxy.pass === decrypt(s.proxy.pass);
      const p = cleanProxy({ ...proxy, pass: same ? s.proxy.pass : proxySecret(proxy.pass) });
      if (p.type === 'none') { p.host = ''; p.port = 0; p.user = ''; p.pass = ''; }
      s.proxy = p;
      if (JSON.stringify(p) !== old) {
        delete lastIp[s.id];
        // Proxy mudou: reabre o painel para aplicar em tudo (inclusive WebRTC).
        if (views.has(s.id)) destroyView(s.id);
        else await applyProxy(s);
      }
    }
    if (reload) views.get(s.id)?.webContents.loadURL(s.url).catch(() => {});
  },
  remove({ id }) { state.sites = state.sites.filter((s) => s.id !== String(id)); closeChildWin(String(id)); },
  toggle({ id }) { const s = site(id); if (s) { s.active = !s.active; if (s.active) { s.minimized = false; showGameOf(s); } } },
  standby({ id }) { const s = site(id); if (s) s.running = !s.running; },
  open({ id }) { const s = site(id); if (s) { s.running = true; s.active = true; s.minimized = false; showGameOf(s); } },
  diagWindow() { toggleDiagWindow(); },
  minimize({ id }) { const s = site(id); if (s) s.minimized = !s.minimized; },
  reload({ id }) { clearReconnect(String(id)); const s = site(id); const v = views.get(String(id)); if (v && s) v.webContents.isCrashed() ? v.webContents.loadURL(s.url).catch(() => {}) : v.webContents.reload(); },
  home({ id }) { const s = site(id); const v = views.get(String(id)); if (s && v) v.webContents.loadURL(s.url).catch(() => {}); },
  mute({ id }) { const s = site(id); if (!s) return; s.muted = !s.muted; views.get(s.id)?.webContents.setAudioMuted(s.muted); },
  zoom({ id, delta }) {
    const s = site(id); if (!s) return;
    s.autoFit = false;
    s.zoom = Math.min(3, Math.max(0.25, Math.round((s.zoom + Number(delta)) * 100) / 100));
    applyZoom(s, views.get(s.id));
  },
  fit({ id }) {
    const s = site(id); if (!s) return;
    s.autoFit = !s.autoFit;
    if (!s.autoFit) { s.zoom = 1; applyZoom(s, views.get(s.id)); }
  },
  // Arrastar na lista: a conta vai para antes de outra (ou para o fim do jogo dela).
  reorder({ id, before }) {
    const s = site(id); if (!s) return;
    const b = before ? site(before) : null;
    if (b === s) return;
    state.sites.splice(state.sites.indexOf(s), 1);
    if (b) { if (b.game !== s.game) s.game = b.game; state.sites.splice(state.sites.indexOf(b), 0, s); return; }
    let at = state.sites.length;
    for (let i = state.sites.length - 1; i >= 0; i--) if (state.sites[i].game === s.game) { at = i + 1; break; }
    state.sites.splice(at, 0, s);
  },
  // Duplicar: mesma página e ajustes, login separado (sem senha nem proxy copiados).
  duplicate({ id }) {
    const s = site(id); if (!s) return;
    const nid = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const copy = {
      ...s, id: nid, name: (s.name + ' (cópia)').slice(0, 40), active: true, running: true, minimized: false,
      proxy: cleanProxy(), login: cleanLogin(), winBounds: null
    };
    state.sites.splice(state.sites.indexOf(s) + 1, 0, copy);
  },
  move({ id, delta }) {
    const i = state.sites.findIndex((s) => s.id === String(id)), j = i + Number(delta);
    if (i < 0 || j < 0 || j >= state.sites.length) return;
    [state.sites[i], state.sites[j]] = [state.sites[j], state.sites[i]];
  },
  solo({ id }) { soloId = soloId === String(id) ? null : String(id); if (soloId) showGameOf(site(soloId)); },
  feature({ id }) { state.featuredId = String(id); if (viewMode() !== 'destaque') commands.layout({ value: 'destaque' }); },
  async clear({ id }) {
    const ses = session.fromPartition(partitionOf(String(id)));
    await ses.clearStorageData(); await ses.clearCache();
    views.get(String(id))?.webContents.reload();
  },
  external({ id }) { const s = site(id); if (s && /^https?:/i.test(s.url)) shell.openExternal(s.url); },
  async testIp({ id }) {
    const s = site(id); if (!s) return;
    lastIp[s.id] = 'testando…'; sendState();
    // Sem refazer o proxy aqui: isso derrubava a conexão do jogo que estava rodando.
    const r = await testIp(s);
    lastIp[s.id] = r.ip ? 'IP: ' + r.ip : 'Falhou: ' + ipError(r.error);
    // Proxy HTTP recusou: mostra o que ele respondeu de verdade.
    if (!r.ip && s.proxy.type === 'http' && s.proxy.host && s.proxy.port) {
      sendState();
      lastIp[s.id] = 'Falhou: ' + proxyAnswer(await askProxy(s.proxy, decrypt(s.proxy.pass)));
    }
  },
  columns({ value }) { state.columns = value === 'auto' ? 'auto' : Math.max(1, Math.min(12, Number(value) || 1)); },
  // Com um jogo escolhido na barra de jogos, o layout vale só para ele.
  // Em "Todos", vira o padrão de todos os jogos.
  layout({ value }) {
    if (!LAYOUTS.includes(value)) return;
    if (currentGame()) state.gameLayout[currentGame()] = value;
    else { state.layout = value; state.gameLayout = {}; }
    soloId = null;
  },
  aspect({ value }) { if (Object.hasOwn(ASPECTS, value)) state.aspect = value; },
  borderless() {
    state.borderless = !state.borderless;
    // Janelas separadas precisam ser recriadas para tirar/colocar a moldura.
    for (const id of [...childWins.keys()]) { const v = views.get(id); if (v) detach(v); closeChildWin(id); }
  },
  fitWidth({ value }) { state.fitWidth = Math.max(320, Math.min(4000, Number(value) || 1280)); },
  sidebar() { if (soloId) soloId = null; else state.sidebarOpen = !state.sidebarOpen; },
  rightClickFocus() { state.rightClickFocus = !state.rightClickFocus; },
  unsolo() { soloId = null; },
  watch() { state.watch = !state.watch; if (!state.watch) for (const id of Object.keys(watchInfo)) watchReset(id); },
  watchNotify() { state.watchNotify = !state.watchNotify; },
  zoomFull() { state.zoomFull = !state.zoomFull; for (const [id, v] of views) applyZoom(site(id), v); },
  watchReload({ value }) { const n = Number(value); if ([0, 2, 5, 10].includes(n)) state.watchReload = n; },
  autoReconnect() {
    state.autoReconnect = !state.autoReconnect;
    if (!state.autoReconnect) for (const id of Object.keys(reconnect)) clearReconnect(id);
  },
  tray() { toTray(); },
  fps({ value, custom }) {
    if (FPS_CHOICES.includes(String(value))) state.fps = String(value);
    if (custom != null) state.fpsCustom = clampFps(custom);
    broadcastFps();
  },
  perfMode({ value }) { state.perfMode = value === 'ram' ? 'ram' : 'cpu'; },
  light({ id }) { const s = site(id); if (s) { s.light = !s.light; broadcastFps(); } },
  lightAll({ value }) { for (const s of state.sites) s.light = !!value; broadcastFps(); },
  forceGpu() { state.forceGpu = !state.forceGpu; },
  manyCap() { state.manyCap = !state.manyCap; broadcastFps(); },
  joinFrames() { state.joinFrames = !state.joinFrames; },
  hiddenFps({ value }) { const n = Number(value); if (value === 'leve') state.hiddenFps = 'leve'; else if ([0, 10, 30, 60].includes(n)) state.hiddenFps = n; broadcastFps(); },
  fpsLock() { state.fpsLock = !state.fpsLock; broadcastFps(); },
  keepAlive({ id, on, every, mode, key }) {
    const s = site(id); if (!s) return;
    const k = s.keepAlive || cleanKeep();
    s.keepAlive = cleanKeep({ on: on != null ? on : k.on, every: every ?? k.every, mode: mode ?? k.mode, key: key ?? k.key });
    if (s.keepAlive.on && !k.on) lastInput[s.id] = Date.now(); // primeira ação depois de X min
    if (!s.keepAlive.on) delete keepInfo[s.id];
  },
  autoClick({ id, rules }) {
    const s = site(id); if (!s) return;
    s.autoClick = cleanClicks(rules);
    delete clickState[s.id];
    if (!s.autoClick.some((c) => c.on && c.when && c.click)) delete clickInfo[s.id];
  },
  async clickTest({ id }) {
    const s = site(id); if (!s) return;
    clickInfo[s.id] = 'Testando…'; sendState();
    try { clickInfo[s.id] = await clickTest(s); } catch (e) { clickInfo[s.id] = 'Teste falhou: ' + e.message; }
    sendState();
  },
  autoClickGame({ id }) {
    // Copia as regras desta conta para as outras contas do mesmo jogo.
    const s = site(id); if (!s) return;
    for (const x of state.sites) if (x.game === s.game && x !== s) { x.autoClick = cleanClicks(s.autoClick); delete clickState[x.id]; }
  },
  keepAliveGame({ game, on }) {
    for (const s of state.sites) if (s.game === String(game)) commands.keepAlive({ id: s.id, on: !!on });
  },
  keepAwake({ on }) { state.keepAwake = !!on; updateAwake(); },
  addLive({ platform, channel }) {
    // Aceita nome do canal ou link (twitch.tv/canal, kick.com/canal).
    let c = String(channel || '').trim();
    const fromLink = liveOf(/^https?:/i.test(c) ? c : /\b(twitch\.tv|kick\.com)\//i.test(c) ? 'https://' + c : '');
    const pf = fromLink ? fromLink.platform : platform === 'kick' ? 'kick' : 'twitch';
    c = fromLink ? fromLink.channel : c.replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_.-]{2,40}$/i.test(c)) return;
    const url = pf === 'twitch' ? `https://www.twitch.tv/${c}` : `https://kick.com/${c}`;
    if (state.sites.some((x) => liveOf(x.url) && liveOf(x.url).platform === pf && liveOf(x.url).channel === c)) return;
    const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    state.sites.push({
      id, name: `${pf === 'twitch' ? 'Twitch' : 'Kick'} · ${c}`, url, game: 'Lives',
      active: true, running: true, minimized: false, muted: true, zoom: 1, autoFit: false, proxy: cleanProxy(), watchText: '',
      login: cleanLogin(), autoStart: true, light: false, fps: '30', fpsCustom: 30, keepAlive: cleanKeep(), autoClick: [], winBounds: null
    });
    if (state.viewGame) state.viewGame = 'Lives'; // mostra a aba das lives
  },
  remoteOn({ on }) { state.remote.on = !!on; remote.apply(); },
  remotePort({ port }) {
    const p = Number(port);
    if (Number.isInteger(p) && p >= 1024 && p <= 65535) { state.remote.port = p; remote.apply(); }
  },
  remoteNewCode() {
    // Código novo: o aparelho conectado cai e precisa ler o QR de novo.
    state.remote.token = remote.newToken();
    remote.stop(); remote.apply();
  },
  siteFps({ id, value, custom }) {
    const s = site(id); if (!s) return;
    s.fps = siteFpsChoice(value);
    if (custom != null) s.fpsCustom = clampFps(custom);
    broadcastFps();
  },
  restart() { save(); setTimeout(() => { app.relaunch(); app.exit(0); }, 400); },
  async loginNow({ id }) {
    const v = views.get(String(id));
    if (!v) { loginStatus[String(id)] = 'Abra o jogo primeiro'; return; }
    await v.autologin.now();
  },
  openAtLogin() { state.openAtLogin = !state.openAtLogin; applyLoginItem(); },
  startHidden() { state.startHidden = !state.startHidden; applyLoginItem(); },
  checkUpdate() { if (!EDITION) updater.check(true); },
  installUpdate() { if (!EDITION) updater.install(); },
  muteAll() {
    const m = state.sites.some((s) => !s.muted);
    for (const s of state.sites) { s.muted = m; views.get(s.id)?.webContents.setAudioMuted(m); }
  },
  reloadAll() { for (const v of views.values()) v.webContents.reload(); },
  standbyAll({ value }) { for (const s of state.sites) if (s.active) s.running = !value; }
};

// FPS alvo de uma conta: o dela, se tiver; senão o geral. 0 = sem limitador.
// O limitador só entra na página quando o usuário escolheu um FPS (não "Automático").
const LIGHT_FPS = 5; // modo leve: o jogo continua rodando, mas desenha 5 vezes por segundo
// Modo leve valendo agora: ligado na conta, ou a conta está escondida (minimizada, outro
// jogo, janela na bandeja) com "Jogos escondidos: modo leve".
function isLight(s) {
  return !!s && (!!s.light || (state.hiddenFps === 'leve' && !seenIds.has(s.id)));
}
function wantsLimit(s) {
  if (isLight(s)) return true;
  const choice = s && s.fps ? s.fps : state.fps;
  return choice !== 'auto' || UNCAPPED || targetFps(s) > 0;
}

// ---------- Quem está aparecendo (para economizar quadros de quem não está) ----------
const MANY_PANELS = 2; // 2 telas ou mais aparecendo
let seenIds = new Set();
function computeSeen() {
  const out = new Set();
  const mainOn = win && win.isVisible() && !win.isMinimized();
  if (mainOn) for (const id of shownNow) if (views.has(id)) out.add(id);
  for (const [id, w] of childWins) if (!w.isDestroyed() && w.isVisible() && !w.isMinimized()) out.add(id);
  // Conta aberta no celular conta como "na tela": roda no FPS normal, não no modo leve.
  const rw = remote.watchingId();
  if (rw && views.has(rw)) out.add(rw);
  return out;
}
// Chamado quando algo muda na tela: só avisa as páginas se o conjunto mudou.
function refreshSeen() {
  if (!state || !win) return;
  const now = computeSeen();
  const same = now.size === seenIds.size && [...now].every((id) => seenIds.has(id));
  if (same) return;
  seenIds = now;
  broadcastFps();
}
// O que cada página precisa saber. bg = escondida e com limite: roda por relógio.
function fpsMsg(s) {
  const fps = targetFps(s);
  return { fps, exact: UNCAPPED, limit: wantsLimit(s), light: isLight(s), bg: !!s && fps > 0 && !seenIds.has(s.id) };
}
function targetFps(s) {
  if (isLight(s)) return LIGHT_FPS;
  const choice = s && s.fps ? s.fps : state.fps;
  const hz = Number(state.monitorHz) || 60;
  let n = s && s.fps ? fpsValue(s.fps, s.fpsCustom) : fpsValue(state.fps, state.fpsCustom);
  // Sem sincronia de tela (alguma conta acima do monitor), quem está no Automático
  // continua na taxa do monitor. Só "Sem limite" fica sem limite.
  if (UNCAPPED && !n && choice !== 'unlimited') n = hz;
  // Só no Automático (escolha manual do usuário sempre vale):
  if (choice === 'auto' && s) {
    const auto = n || hz;
    if (!seenIds.has(s.id) && state.hiddenFps > 0) n = Math.min(auto, state.hiddenFps); // escondido
    else if (state.manyCap && seenIds.size >= MANY_PANELS && hz > 60) n = Math.min(auto, 60); // muitas telas
  }
  // Com sincronia de tela, alvo >= monitor = o próprio monitor já limita; segurar quadros
  // só derrubaria para a metade quando um quadro chega um pouco adiantado.
  return !UNCAPPED && n >= (Number(state.monitorHz) || 60) ? 0 : n;
}
function siteOfContents(wc) {
  for (const [id, v] of views) if (v.webContents === wc) return site(id);
  return null;
}
ipcMain.on('mt:fps', (e) => {
  const s = state ? siteOfContents(e.sender) : null;
  // Pop-ups (login etc.) não são painéis: ficam sem limitador.
  e.returnValue = state && s ? fpsMsg(s) : { fps: 0, exact: false, limit: false, light: false, bg: false };
});
function broadcastFps() {
  for (const [id, v] of views) {
    if (v.webContents.isDestroyed()) continue;
    const s = site(id);
    const msg = fpsMsg(s);
    for (const f of v.webContents.mainFrame.framesInSubtree) { try { f.send('mt:fps', msg); } catch (_) { /* frame saiu */ } }
  }
}

// Menu da conta (⋯ ou botão direito). É um menu do sistema porque os jogos ficam por
// cima do HTML da janela: um menu desenhado no HTML ficaria escondido atrás deles.
ipcMain.handle('menu', (_e, items, pos) => new Promise((resolve) => {
  if (!win || win.isDestroyed() || !Array.isArray(items)) return resolve(null);
  let chosen = null;
  const build = (list) => list.slice(0, 40).map((it) => {
    if (!it || it.type === 'separator') return { type: 'separator' };
    const o = { label: String(it.label || '').slice(0, 80), enabled: it.enabled !== false };
    if (it.type === 'checkbox') { o.type = 'checkbox'; o.checked = !!it.checked; }
    if (it.accelerator) { o.accelerator = String(it.accelerator).slice(0, 20); o.registerAccelerator = false; }
    if (Array.isArray(it.submenu)) o.submenu = build(it.submenu);
    else o.click = () => { chosen = String(it.id || ''); };
    return o;
  });
  const menu = Menu.buildFromTemplate(build(items));
  const opts = { window: win, callback: () => setTimeout(() => resolve(chosen), 30) };
  if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) Object.assign(opts, { x: Math.round(pos.x), y: Math.round(pos.y) });
  menu.popup(opts);
}));

const OPEN_WHEN_LOCKED = new Set(['login', 'checkUpdate', 'installUpdate']);
ipcMain.handle('cmd', async (_e, name, args = {}) => {
  if (!Object.hasOwn(commands, name)) return;
  if (!auth.state().ok && !OPEN_WHEN_LOCKED.has(name)) return;
  await commands[name](args || {});
  save();
  syncViews();
});

function applyLoginItem() {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  app.setLoginItemSettings({ openAtLogin: state.openAtLogin, args: state.startHidden ? ['--oculto'] : [] });
}

Menu.setApplicationMenu(null);
// Notificações do Windows precisam do id do app (o mesmo do instalador).
if (process.platform === 'win32') app.setAppUserModelId(EDITION ? 'local.multitela.' + String(EDITION.id).replace(/[^\w-]/g, '') : 'local.multitela.app');
app.whenReady().then(async () => {
  state = loadState();
  // Senhas de proxy antigas (criptografia do Windows) passam para o formato simples.
  let migrated = false;
  for (const x of state.sites) {
    for (const o of [x.proxy, x.login]) {
      if (o.pass && o.pass.startsWith('enc:')) {
        const plain = decrypt(o.pass);
        if (plain) { o.pass = proxySecret(plain); migrated = true; }
      }
    }
  }
  if (migrated) save();
  // Taxa do monitor principal até a janela abrir (depois: a do monitor onde ela está).
  const { screen } = require('electron');
  const hz = Math.round(screen.getPrimaryDisplay().displayFrequency || 0);
  if (hz >= 30) state.monitorHz = hz;
  // Autoinicialização: contas marcadas abrem sozinhas; as outras começam em espera.
  for (const s of state.sites) s.running = s.autoStart;
  await Promise.all(state.sites.map((s) => applyProxy(s).catch(() => {})));
  // Login: se já estava logado (e o servidor confirma), abre direto.
  auth.start(() => {
    // Sessão caiu com o app na bandeja: mostra a tela de entrada.
    if (!auth.state().ok && win && !win.isVisible()) fromTray();
    syncViews();
  });
  createWindow();
  remote.init({
    cfg: () => state.remote,
    allowed: () => auth.state().ok,
    publicState, views, site,
    run: async (name, args) => { await commands[name](args); save(); syncViews(); sendState(); },
    onChange: () => { refreshSeen(); sendState(); }
  });
  remote.apply();
  screen.on('display-metrics-changed', () => updateMonitorHz());
  screen.on('display-added', () => updateMonitorHz());
  screen.on('display-removed', () => updateMonitorHz());
  // Edição de teste: sem atualização automática e sem iniciar com o Windows.
  if (!EDITION) { updater.start(() => win); applyLoginItem(); }
  // Aberto pelo Windows com "iniciar escondido": vai direto para a bandeja.
  if (process.argv.includes('--oculto') && auth.state().ok) win.webContents.once('did-finish-load', () => toTray());
});
app.on('window-all-closed', () => app.quit());
