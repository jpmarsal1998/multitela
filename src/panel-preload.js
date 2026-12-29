'use strict';
// Roda em cada página de jogo (e iframes) antes do código do jogo.
//  - Limite de FPS: só é instalado quando o usuário escolhe um valor (60, 144, ...).
//    No "Automático" a página fica 100% original — verificações anti-robô
//    (Cloudflare, reCAPTCHA, hCaptcha) recusam páginas com funções alteradas.
//  - Medidor de FPS: conta quadros num "mundo isolado" (invisível para a página).
// Não expõe nada do app para a página.
const { ipcRenderer, webFrame } = require('electron');

// Páginas de verificação e de login nunca são tocadas.
const CAPTCHA = /(^|\.)(challenges\.cloudflare\.com|hcaptcha\.com|recaptcha\.net|arkoselabs\.com|funcaptcha\.com)$/i;
function isCaptcha() {
  try {
    const h = location.hostname;
    if (CAPTCHA.test(h)) return true;
    if (/(^|\.)(google\.com|gstatic\.com)$/i.test(h) && /recaptcha/i.test(location.pathname)) return true;
    // Páginas de login de terceiros (Google, Apple, Facebook, Discord, Microsoft, Twitch).
    if (/(^|\.)(accounts\.google\.com|accounts\.youtube\.com|appleid\.apple\.com|facebook\.com|discord\.com|login\.live\.com|login\.microsoftonline\.com|id\.twitch\.tv)$/i.test(h)) return true;
    return /\/cdn-cgi\/challenge-platform\//.test(location.pathname);
  } catch (_) { return false; }
}

const LIMITER = `(() => {
  if (window.__mtRaf) return;
  const raf = window.requestAnimationFrame.bind(window);
  const queue = new Map();
  let nextId = 0, scheduled = false, last = 0;
  // Próximo quadro:
  //  - jogo escondido (__mtBg): por relógio. Fora da tela o Chrome só entrega quadros
  //    enquanto a página desenha em todos; pulando quadros ele cairia para 1 FPS.
  //  - sem sincronia de tela (__mtExact): espera com timer (senão seriam milhares de
  //    pedidos por segundo).
  //  - normal: o próximo ciclo do monitor.
  // gen: só o pedido mais recente vale (ao trocar de modo, o antigo é ignorado).
  let gen = 0;
  function schedule(wait) {
    scheduled = true;
    const g = ++gen;
    const go = (ts) => { if (g === gen) pump(ts); };
    if (window.__mtBg) setTimeout(() => go(performance.now()), Math.max(0, wait - 0.5));
    else if (window.__mtExact && wait > 2) setTimeout(() => raf(go), wait - 1);
    else raf(go);
  }
  // Mudou o modo (ex.: a tela foi escondida e o Chrome parou de entregar quadros):
  // refaz o pedido pendente no modo novo para o jogo não ficar parado.
  window.__mtKick = () => { if (queue.size) schedule(0); };
  window.__mtFrames = 0;
  function pump(ts) {
    scheduled = false;
    // Relógio real: sem sincronia de tela, o "ts" do navegador continua preso ao ritmo de
    // 60 Hz e seguraria o jogo em 60. O jogo continua recebendo o ts normal.
    const now = performance.now();
    const fps = window.__mtFps || 0;
    if (fps > 0 && last) {
      const min = 1000 / fps;
      const elapsed = now - last;
      // Ainda cedo para o próximo quadro: espera (veja schedule).
      if (elapsed < min - 0.25) { schedule(min - elapsed); return; }
      // Marca-passo: avança exatamente 1 intervalo, para a média bater com o alvo
      // (ex.: 144 num monitor de 240 Hz alterna 1 e 2 ciclos e dá 144, não 120).
      last = elapsed < 2 * min ? last + min : now;
    } else {
      last = now;
    }
    window.__mtFrames++;
    const cbs = [...queue.values()];
    queue.clear();
    for (const cb of cbs) { try { cb(ts); } catch (e) { setTimeout(() => { throw e; }); } }
  }
  window.__mtRaf = true;
  window.requestAnimationFrame = function (cb) {
    const id = ++nextId;
    queue.set(id, cb);
    if (!scheduled) schedule(0);
    return id;
  };
  window.cancelAnimationFrame = function (id) { queue.delete(id); };
})();`;

// Modo leve: some com imagens, o desenho do jogo (canvas), vídeos, fundos e animações.
// Ficam só textos e números. O jogo continua rodando por baixo.
const LIGHT_CSS = `
img, picture, video, canvas, embed, object, svg image { visibility: hidden !important; }
*, *::before, *::after {
  background-image: none !important; animation: none !important; transition: none !important;
  box-shadow: none !important; text-shadow: none !important; filter: none !important; backdrop-filter: none !important;
}
html, body { background: #101216 !important; color-scheme: dark; }`;

// Live da Kick: pede 160p antes do player abrir (o player lê isso da sessão da aba).
// O app também escolhe 160p no menu do player, se a Kick ignorar isto.
if (/(^|\.)kick\.com$/.test(location.hostname)) { try { sessionStorage.setItem('stream_quality', '160'); } catch (_) {} }

if (!isCaptcha()) {
  let installed = false;
  let lightKey = null;
  function setLight(on) {
    if (on && !lightKey) lightKey = webFrame.insertCSS(LIGHT_CSS, { cssOrigin: 'user' });
    else if (!on && lightKey) { webFrame.removeInsertedCSS(lightKey); lightKey = null; }
  }
  const num = (m) => Math.max(0, Number(m && typeof m === 'object' ? m.fps : m) || 0);
  const wantsLimit = (m) => !!(m && typeof m === 'object' && m.limit);
  function apply(m) {
    setLight(!!(m && typeof m === 'object' && m.light));
    const o = m && typeof m === 'object' ? m : {};
    const code = `window.__mtFps = ${num(m)}; window.__mtExact = ${!!o.exact}; window.__mtBg = ${!!o.bg};`;
    if (!installed && wantsLimit(m)) {
      installed = true;
      webFrame.executeJavaScript(code + LIMITER).catch(() => {});
    } else if (installed) {
      webFrame.executeJavaScript(code + 'window.__mtKick && window.__mtKick();').catch(() => {});
    }
  }
  let first = null;
  try { first = ipcRenderer.sendSync('mt:fps'); } catch (_) { /* sem limite */ }
  apply(first);
  ipcRenderer.on('mt:fps', (_e, m) => apply(m));

  // Medição de FPS (o app pede a cada poucos segundos).
  const SAMPLE_MS = 600;
  ipcRenderer.on('mt:measure', () => {
    // Iframes pequenos (anúncios, botões) não interessam.
    if (window !== window.top && window.innerWidth * window.innerHeight < 300 * 200) return;
    if (installed) {
      const read = () => webFrame.executeJavaScript('window.__mtFrames|0').catch(() => 0);
      read().then((a) => setTimeout(() => read().then((b) => {
        ipcRenderer.send('mt:measured', Math.round((b - a) * 1000 / SAMPLE_MS));
      }), SAMPLE_MS));
      return;
    }
    let n = 0, t0 = 0;
    const tick = (ts) => {
      if (!t0) t0 = ts;
      else n++;
      if (ts - t0 >= SAMPLE_MS) { ipcRenderer.send('mt:measured', Math.round(n * 1000 / (ts - t0))); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
