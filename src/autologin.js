'use strict';
// Login automático por conta: quando a tela de login do jogo aparece (ao abrir, depois de
// uma reconexão ou se o jogo deslogar no meio), preenche usuário e senha e clica em "Entrar".
//  - Procura na página e nos iframes, mas só nos do site da conta (ou do domínio de login).
//  - Login em duas etapas (usuário -> "Continuar" -> senha) também funciona.
//  - Confere se deu certo (a tela de login sumiu). 3 tentativas sem sucesso em 15 min:
//    pausa por 15 min, para não bloquear a conta por senha errada.

const MAX_TRIES = 3;
const TRY_WINDOW_MS = 15 * 60 * 1000;
const FAST_MS = 2000;        // logo depois de carregar: confere a cada 2s...
const FAST_FOR_MS = 60000;   // ...por 1 minuto
const SLOW_MS = 10000;       // depois: a cada 10s (jogo que desloga no meio)
const CHECK_AFTER_MS = 10000; // confere se o login deu certo

function hostOf(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch (_) { return ''; }
}
function baseHost(h) { return h.replace(/^www\./, ''); }

// A página (ou iframe) pertence ao jogo desta conta?
function allowedHost(pageUrl, site) {
  const page = baseHost(hostOf(pageUrl));
  if (!page) return false;
  const hosts = [baseHost(hostOf(site.url))];
  const extra = String(site.login.host || '').trim().toLowerCase();
  if (extra) hosts.push(baseHost(extra.replace(/^https?:\/\//, '').split('/')[0]));
  return hosts.some((h) => h && (page === h || page.endsWith('.' + h) || h.endsWith('.' + page)));
}

// Roda dentro da página. Recebe tudo por JSON; não usa nada do app.
//  mode 'probe': só diz se há tela de login ('senha' | 'usuario' | '').
//  mode 'fill' : preenche e envia ('enviado' | 'etapa-usuario' | 'sem-formulario' | 'ja-preenchido').
const PAGE_SCRIPT = `(async (cfg) => {
  const vis = (el) => !!el && !el.disabled && !el.readOnly && el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== 'hidden' && el.offsetWidth > 0;
  const q = (s) => { if (!s) return null; try { const e = document.querySelector(s); return vis(e) ? e : null; } catch (_) { return null; } };
  const pass = q(cfg.passSel) || [...document.querySelectorAll('input[type=password]')].find(vis) || null;
  // Etapa só de usuário: bem restrito, para nunca digitar o usuário num campo do jogo
  // (chat, nome de guilda...).
  const looksUser = (i) => /^(username|email)$/i.test(i.getAttribute('autocomplete') || '') ||
    (i.getAttribute('type') || '').toLowerCase() === 'email' ||
    [i.name, i.id].some((v) => /^(user(name)?|login|e-?mail|usuario|usuário|identifier)$/i.test(v || ''));
  const textInputs = (scope) => [...scope.querySelectorAll('input')].filter((i) =>
    vis(i) && /^(text|email|tel|)$/i.test(i.getAttribute('type') || ''));
  let user = q(cfg.userSel);
  if (!user && pass) {
    const inputs = textInputs(pass.form || document);
    const before = inputs.filter((i) => i.compareDocumentPosition(pass) & Node.DOCUMENT_POSITION_FOLLOWING);
    user = before[before.length - 1] || inputs[0] || null;
  }
  // Etapa só de usuário (sem campo de senha ainda).
  const userStep = !pass && cfg.user ? (q(cfg.userSel) || textInputs(document).find(looksUser) || null) : null;
  if (cfg.mode === 'probe') return pass ? 'senha' : (userStep && !userStep.value ? 'usuario' : '');
  // Página de entrada sem formulário ("Já tenho conta" leva ao login): clica no botão.
  // Só textos que não existem dentro de um jogo já logado; "Entrar" sozinho fica de fora
  // (jogos têm "Entrar" na dungeon, na guilda...).
  if (cfg.mode === 'opener') {
    if (pass || userStep) return '';
    const all = [...document.querySelectorAll('button,a,[role=button],input[type=button],input[type=submit]')].filter(vis);
    const txt = (b) => (b.textContent || b.value || b.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
    let target = null;
    const own = String(cfg.openSel || '').trim();
    if (own) {
      try { const e = document.querySelector(own); if (vis(e)) target = e; } catch (_) { /* não é seletor: é texto */ }
      if (!target) target = all.find((b) => txt(b).toLowerCase() === own.toLowerCase()) || null;
    }
    if (!target && !own) {
      const re = /^(j[aá] (tenho|possuo) (uma )?conta|fazer login|fa[cç]a login|entrar na (minha )?conta|i (already )?have an account|already have an account\\??|sign in|log in|ya tengo (una )?cuenta|iniciar sesi[oó]n)\\s*[→›>]?$/i;
      target = all.find((b) => txt(b).length <= 40 && re.test(txt(b))) || null;
    }
    if (!target) return '';
    target.click();
    return 'clicado';
  }
  if (!pass && !userStep) return 'sem-formulario';
  if (pass && pass.value) return 'ja-preenchido';
  // Preenche de um jeito que sites feitos em React/Vue também percebem.
  const setVal = (el, v) => {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    el.focus();
    desc.set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  };
  const clickables = (scope) => [...scope.querySelectorAll('button,input[type=submit],input[type=button],a,[role=button]')].filter(vis);
  const label = (b) => (b.textContent || b.value || b.getAttribute('aria-label') || '').trim();
  if (!pass) {
    if (userStep.value) return 'ja-preenchido';
    setVal(userStep, cfg.user);
    await new Promise((r) => setTimeout(r, 400));
    const scope = userStep.form || document;
    const next = q(cfg.submitSel) || clickables(scope).find((b) => /continuar|pr[oó]ximo|avan[cç]ar|next|seguinte|entrar|login|sign in/i.test(label(b)));
    if (next) next.click(); else userStep.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    return 'etapa-usuario';
  }
  if (user && cfg.user && !user.value) setVal(user, cfg.user);
  setVal(pass, cfg.pass);
  await new Promise((r) => setTimeout(r, 400));
  let btn = q(cfg.submitSel);
  const form = pass.form;
  if (!btn && form) btn = form.querySelector('button[type=submit],input[type=submit]') || clickables(form)[0];
  if (!btn) btn = clickables(document).find((b) => /entrar|login|log in|logar|sign in|acessar|conectar|jogar/i.test(label(b)));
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
  let pausedUntil = 0;
  let fastUntil = 0;
  let timer = null;
  let busy = false;
  let checkTimer = null;
  let opens = []; // cliques em "Já tenho conta"

  // Frames do site da conta onde há tela de login. O principal primeiro.
  function frames(s) {
    let list = [];
    try { list = wc.mainFrame.framesInSubtree; } catch (_) { return []; }
    return list.filter((f) => { try { return !f.isDestroyed?.() && allowedHost(f.url, s); } catch (_) { return false; } });
  }
  const run = (frame, cfg) => frame.executeJavaScript(`${PAGE_SCRIPT}(${JSON.stringify(cfg)})`, true);
  function cfgOf(s, mode) {
    const L = s.login;
    return { mode, user: L.user, pass: L.pass, userSel: L.userSel, passSel: L.passSel, submitSel: L.submitSel, openSel: L.openSel };
  }
  // Ainda tem tela de login em algum frame?
  async function loginVisible(s) {
    for (const f of frames(s)) {
      try { if (await run(f, cfgOf(s, 'probe'))) return true; } catch (_) { /* frame trocou */ }
    }
    return false;
  }

  async function attempt(manual) {
    const s = getSite();
    if (!s || wc.isDestroyed() || busy || wc.isLoadingMainFrame()) return;
    const L = s.login;
    if (!L.pass || (!L.auto && !manual)) return;
    const list = frames(s);
    if (!list.length) { if (manual) onStatus('Login: esta página não é do jogo da conta'); return; }
    const now = Date.now();
    tries = tries.filter((t) => now - t < TRY_WINDOW_MS);
    if (!manual && now < pausedUntil) return;
    busy = true;
    try {
      for (const f of list) {
        let probe = '';
        try { probe = await run(f, cfgOf(s, 'probe')); } catch (_) { continue; }
        if (!probe) continue;
        if (!manual && tries.length >= MAX_TRIES) {
          pausedUntil = now + TRY_WINDOW_MS;
          onStatus('Login automático pausado por 15 min: 3 tentativas sem sucesso. Confira usuário e senha.');
          return;
        }
        const r = await run(f, cfgOf(s, 'fill'));
        if (r === 'etapa-usuario') { onStatus('Login: usuário enviado, esperando a senha…'); fastUntil = Date.now() + FAST_FOR_MS; return; }
        if (r !== 'enviado') { if (manual) onStatus('Login: campos já preenchidos'); return; }
        tries.push(now);
        onStatus(`Login enviado automaticamente (tentativa ${tries.length})`);
        // Deu certo? A tela de login tem que sumir.
        clearTimeout(checkTimer);
        checkTimer = setTimeout(async () => {
          const cur = getSite();
          if (!cur || wc.isDestroyed()) return;
          if (!(await loginVisible(cur))) { tries = []; onStatus('Login feito ✓'); }
          else if (tries.length >= MAX_TRIES) {
            pausedUntil = Date.now() + TRY_WINDOW_MS;
            onStatus('Login automático pausado por 15 min: 3 tentativas sem sucesso. Confira usuário e senha.');
          } else onStatus(`Login não passou (tentativa ${tries.length} de ${MAX_TRIES})`);
        }, CHECK_AFTER_MS);
        fastUntil = Date.now() + FAST_FOR_MS;
        return;
      }
      // Sem formulário: talvez seja a página de entrada ("Já tenho conta"). Clica no botão
      // (no máximo a cada 20 s e 3 vezes em 15 min) e volta a procurar o formulário logo.
      opens = opens.filter((t) => now - t < TRY_WINDOW_MS);
      if (opens.length < MAX_TRIES && (manual || !opens.length || now - opens[opens.length - 1] > 20000)) {
        for (const f of list) {
          let r = '';
          try { r = await run(f, cfgOf(s, 'opener')); } catch (_) { continue; }
          if (r === 'clicado') {
            opens.push(now);
            onStatus('Login: abrindo a tela de entrar…');
            fastUntil = Date.now() + FAST_FOR_MS; // procura o formulário a cada 2 s
            return;
          }
        }
      }
      if (manual) onStatus('Login: não achei o formulário nesta página');
    } catch (_) {
      /* página trocou no meio */
    } finally {
      busy = false;
    }
  }

  // Confere sempre: rápido logo depois de carregar, devagar depois (o jogo pode deslogar).
  function loop() {
    clearTimeout(timer);
    if (wc.isDestroyed()) return;
    attempt(false).finally(() => {
      if (wc.isDestroyed()) return;
      timer = setTimeout(loop, Date.now() < fastUntil ? FAST_MS : SLOW_MS);
    });
  }
  function kick() { fastUntil = Date.now() + FAST_FOR_MS; loop(); }

  wc.on('did-finish-load', kick);
  wc.on('did-frame-finish-load', (_e, isMain) => { if (!isMain) kick(); });
  wc.on('did-navigate-in-page', (_e, _url, isMain) => { if (isMain) kick(); });
  wc.on('destroyed', () => { clearTimeout(timer); clearTimeout(checkTimer); });

  return {
    // Usuário mudou a senha: zera as tentativas e a pausa.
    reset() { tries = []; opens = []; pausedUntil = 0; kick(); },
    // Botão "Entrar agora".
    now() { tries = []; opens = []; pausedUntil = 0; return attempt(true); },
    // Reconexão/assistente recarregou a conta: procura a tela de login de novo.
    kick
  };
}

module.exports = { attach, allowedHost };
