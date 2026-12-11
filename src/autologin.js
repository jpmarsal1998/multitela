'use strict';
// Login automático por conta: quando a página de login do jogo aparece, preenche
// usuário e senha e clica em "Entrar". Só age no site da própria conta (ou no
// domínio de login informado) e para depois de 3 tentativas seguidas, para não
// bloquear a conta por senha errada.

const MAX_TRIES = 3;
const TRY_WINDOW_MS = 5 * 60 * 1000;   // conta tentativas dentro de 5 minutos
const WATCH_MS = 45 * 1000;            // após cada carregamento, procura o formulário por 45s
const POLL_MS = 2000;

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch (_) { return ''; }
}
function baseHost(h) { return h.replace(/^www\./, ''); }

// A página atual pertence ao jogo desta conta?
function allowedHost(pageUrl, site) {
  const page = baseHost(hostOf(pageUrl));
  if (!page) return false;
  const hosts = [baseHost(hostOf(site.url))];
  const extra = String(site.login.host || '').trim().toLowerCase();
  if (extra) hosts.push(baseHost(extra.replace(/^https?:\/\//, '').split('/')[0]));
  return hosts.some((h) => h && (page === h || page.endsWith('.' + h) || h.endsWith('.' + page)));
}

// Roda dentro da página. Recebe tudo por JSON; não usa nada do app.
const PAGE_SCRIPT = `(async (cfg) => {
  const vis = (el) => !!el && !el.disabled && !el.readOnly && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== 'hidden';
  const q = (s) => { if (!s) return null; try { return document.querySelector(s); } catch (_) { return null; } };
  const pass = q(cfg.passSel) || [...document.querySelectorAll('input[type=password]')].find(vis);
  if (!pass || !vis(pass)) return 'sem-formulario';
  if (pass.value && pass.value.length) return 'ja-preenchido';
  let user = q(cfg.userSel);
  if (!user) {
    const scope = pass.form || document;
    const inputs = [...scope.querySelectorAll('input')].filter((i) =>
      vis(i) && /^(text|email|tel|)$/i.test(i.getAttribute('type') || ''));
    const before = inputs.filter((i) => i.compareDocumentPosition(pass) & Node.DOCUMENT_POSITION_FOLLOWING);
    user = before[before.length - 1] || inputs[0] || null;
  }
  // Preenche de um jeito que sites feitos em React/Vue também percebem.
  const setVal = (el, v) => {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    el.focus();
    desc.set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  };
  if (user && cfg.user) setVal(user, cfg.user);
  setVal(pass, cfg.pass);
  await new Promise((r) => setTimeout(r, 400));
  let btn = q(cfg.submitSel);
  const form = pass.form;
  if (!btn && form) btn = form.querySelector('button[type=submit],input[type=submit]') || [...form.querySelectorAll('button')].find(vis);
  if (!btn) btn = [...document.querySelectorAll('button,input[type=submit],input[type=button],a,[role=button]')]
    .find((b) => vis(b) && /entrar|login|log in|logar|sign in|acessar|conectar|jogar/i.test((b.textContent || b.value || '').trim()));
  if (btn) btn.click();
  else if (form) (form.requestSubmit ? form.requestSubmit() : form.submit());
  else pass.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  return 'enviado';
})`;

/**
 * Liga o login automático numa aba.
 * getSite(): devolve a conta atual (com .login já com a senha em texto) ou null.
 * onStatus(texto): mostra o andamento na interface.
 */
function attach(wc, getSite, onStatus) {
  let tries = [];
  let watchUntil = 0;
  let timer = null;
  let busy = false;
  let blocked = false;

  async function attempt(manual) {
    const s = getSite();
    if (!s || wc.isDestroyed() || busy) return;
    const L = s.login;
    if (!L.pass || (!L.auto && !manual)) return;
    if (!allowedHost(wc.getURL(), s)) { if (manual) onStatus('Login: esta página não é do jogo da conta'); return; }
    const now = Date.now();
    tries = tries.filter((t) => now - t < TRY_WINDOW_MS);
    if (!manual && (blocked || tries.length >= MAX_TRIES)) {
      if (!blocked) { blocked = true; onStatus('Login automático pausado: 3 tentativas sem sucesso. Confira usuário e senha.'); }
      return;
    }
    busy = true;
    try {
      const cfg = { user: L.user, pass: L.pass, userSel: L.userSel, passSel: L.passSel, submitSel: L.submitSel };
      const r = await wc.executeJavaScript(`${PAGE_SCRIPT}(${JSON.stringify(cfg)})`, true);
      if (r === 'enviado') { tries.push(now); onStatus('Login enviado automaticamente'); }
      else if (manual) onStatus(r === 'sem-formulario' ? 'Login: não achei o formulário nesta página' : 'Login: campos já preenchidos');
    } catch (_) {
      /* página trocou no meio */
    } finally {
      busy = false;
    }
  }

  function watch() {
    clearInterval(timer);
    watchUntil = Date.now() + WATCH_MS;
    timer = setInterval(() => {
      if (wc.isDestroyed() || Date.now() > watchUntil) { clearInterval(timer); return; }
      attempt(false);
    }, POLL_MS);
    attempt(false);
  }

  wc.on('did-finish-load', watch);
  wc.on('did-navigate-in-page', (_e, _url, isMain) => { if (isMain) watch(); });
  wc.on('destroyed', () => clearInterval(timer));

  return {
    // Usuário mudou a senha ou clicou "Entrar agora": zera o bloqueio.
    reset() { tries = []; blocked = false; },
    now() { tries = []; blocked = false; return attempt(true); }
  };
}

module.exports = { attach, allowedHost };
