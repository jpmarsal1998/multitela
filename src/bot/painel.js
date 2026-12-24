'use strict';
// Mãos e olhos do bot: lê e clica dentro do painel já logado de uma conta.
const { PROIBIDO, normalizar, mesmoSite, motivoBloqueio, requisicaoProibida } = require('./trava');

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));
function comLimite(p, ms) {
  let t;
  return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('A página não respondeu.')), ms); })])
    .finally(() => clearTimeout(t));
}

// As duas funções abaixo rodam dentro da página (viram texto): não usam nada do app.
function descrever(el) {
  const attr = (e) => ['aria-label', 'title', 'alt', 'id', 'class', 'name', 'value', 'onclick', 'formaction', 'src', 'data-action']
    .map((a) => (a === 'value' && e.type === 'password' ? '' : e.getAttribute(a) || '')).join(' ');
  const img = el.querySelector('img,svg');
  const texto = (el.innerText || '').trim();
  const nome = texto || el.getAttribute('aria-label') || el.title || el.alt ||
    (img && (img.getAttribute('alt') || img.getAttribute('aria-label'))) ||
    (el.type !== 'password' && el.type !== 'checkbox' && typeof el.value === 'string' && el.value) ||
    el.placeholder || el.getAttribute('name') || el.id || '';
  const contexto = [];
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    contexto.push(p.id, p.getAttribute('class'), p.getAttribute('aria-label'));
    p.querySelectorAll(':scope > h1,:scope > h2,:scope > h3,:scope > h4,:scope > header,:scope > legend,:scope > [class*="title" i]')
      .forEach((h) => contexto.push(h.innerText));
    if (p.matches('dialog,[role=dialog],[role=alertdialog],[class*="modal" i],[class*="popup" i],[class*="dialog" i]')) contexto.push(p.innerText);
  }
  const a = el.closest('a');
  return {
    nome: String(nome).replace(/\s+/g, ' ').slice(0, 120),
    proprio: [texto, attr(el), img ? attr(img) : ''].join(' '),
    contexto: contexto.filter((x) => typeof x === 'string' && x).join(' '),
    href: (a && typeof a.href === 'string' && a.href) || '',
    url: location.pathname + location.search + location.hash,
    senha: el.type === 'password',
    campo: el.matches('input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]),textarea'),
    desativado: !!el.disabled || el.getAttribute('aria-disabled') === 'true'
  };
}
function listar() {
  const visivel = (e) => {
    const r = e.getBoundingClientRect(), s = getComputedStyle(e);
    return r.width > 3 && r.height > 3 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const base = 'button,a[href],input:not([type=hidden]),textarea,[role=button],[role=tab],[role=menuitem],[onclick]';
  return [...document.querySelectorAll('body *')].filter((e) => {
    if (!e.matches(base)) {
      if (getComputedStyle(e).cursor !== 'pointer') return false;
      if (e.parentElement && getComputedStyle(e.parentElement).cursor === 'pointer') return false;
    }
    return visivel(e);
  }).slice(0, 150);
}
// Assinatura do que foi aprovado pela trava. Números ficam de fora (cronômetros, ouro).
const assinar = (d) => [d.nome, d.proprio, d.contexto, d.href, d.url].join('|').replace(/\d+/g, '0');

const LER = `(() => { const descrever = ${descrever}; const els = (${listar})();
  Object.defineProperty(window, '__mtBot', { value: els, configurable: true });
  return { itens: els.map(descrever), texto: document.body ? document.body.innerText : '',
    canvas: document.querySelectorAll('canvas').length }; })()`;

// Confere de novo e age no mesmo instante: a página não tem como trocar o botão no meio.
const agir = (i, assinatura, numero) => `(() => {
  const el = (window.__mtBot || [])[${i}];
  if (!el || !el.isConnected) return 'mudou';
  const descrever = ${descrever}; const assinar = ${assinar};
  const d = descrever(el);
  if (assinar(d) !== ${JSON.stringify(assinatura)}) return 'mudou';
  if (d.desativado) return 'desativado';
  const numero = ${JSON.stringify(numero)};
  if (numero !== null) {
    Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, String(numero));
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  }
  const normalizar = ${normalizar}; const antes = window.confirm;
  window.confirm = (m) => !new RegExp(${JSON.stringify(PROIBIDO.source)}).test(normalizar(m));
  setTimeout(() => { window.confirm = antes; }, 1500);
  el.click();
  return 'ok'; })()`;

class Painel {
  constructor(wc, urlDoJogo) { this.wc = wc; this.url = urlDoJogo; this.itens = []; }

  // Barra pedidos de compra/venda só enquanto o bot joga; com você jogando, nada muda.
  iniciar() {
    this.wc.session.webRequest.onBeforeRequest((d, cb) => cb({ cancel: requisicaoProibida(d.method, d.url) }));
  }
  encerrar() {
    if (!this.wc.isDestroyed()) this.wc.session.webRequest.onBeforeRequest(null);
  }

  quadros() {
    if (this.wc.isDestroyed() || this.wc.isCrashed()) throw new Error('O jogo foi fechado.');
    return this.wc.mainFrame.framesInSubtree.filter((f) => mesmoSite(f.url, this.url));
  }
  noJogo() { return mesmoSite(this.wc.getURL(), this.url); }

  async precisaLogin() {
    for (const f of this.quadros()) {
      const tem = await comLimite(f.executeJavaScript(
        `[...document.querySelectorAll('input[type=password]')].some((e) => e.getClientRects().length > 0)`), 10000).catch(() => false);
      if (tem) return true;
    }
    return false;
  }

  async ler() {
    this.itens = [];
    const linhas = [], textos = [];
    let canvas = 0;
    for (const f of this.quadros()) {
      const r = await comLimite(f.executeJavaScript(LER), 10000).catch(() => null); // o quadro mudou
      if (!r) continue;
      textos.push(r.texto);
      canvas += r.canvas;
      r.itens.forEach((d, i) => {
        const motivo = motivoBloqueio(d, this.url);
        const id = this.itens.push({ f, i, d }) - 1;
        linhas.push(`[${id}] ${d.campo ? 'campo ' : ''}"${d.nome}"${d.desativado ? ' (desativado)' : ''}${motivo ? ` (BLOQUEADO: ${motivo})` : ''}`);
      });
    }
    const texto = textos.join('\n').replace(/\n{2,}/g, '\n');
    return { linhas, canvas, texto: texto.length > 12000 ? texto.slice(0, 12000) + '\n[texto cortado]' : texto };
  }

  async #fazer(id, numero) {
    const it = this.itens[id];
    if (!it) throw new Error(`Não existe elemento [${id}] na última leitura.`);
    const motivo = motivoBloqueio(it.d, this.url);
    if (motivo) throw new Error(`BLOQUEADO pela trava: ${motivo}. Não tente outro caminho para isso.`);
    if (numero !== null && !it.d.campo) throw new Error('Esse elemento não é um campo.');
    const r = await comLimite(it.f.executeJavaScript(agir(it.i, assinar(it.d), numero), true), 10000);
    if (r === 'mudou') throw new Error('A tela mudou antes da ação. Use a nova leitura.');
    if (r === 'desativado') throw new Error('Esse botão está desativado agora.');
    await dormir(800);
    return it.d.nome;
  }
  clicar(id) { return this.#fazer(id, null); }
  async preencher(id, numero) {
    if (typeof numero !== 'number' || !Number.isFinite(numero)) throw new Error('Só é permitido digitar números.');
    return this.#fazer(id, numero);
  }
}
module.exports = { Painel, dormir };
