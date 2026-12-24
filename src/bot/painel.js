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
  const janela = el.closest('dialog,[role=dialog],[role=alertdialog],[class*="modal" i],[class*="popup" i],[class*="dialog" i]');
  return {
    nome: String(nome).replace(/\s+/g, ' ').slice(0, 120),
    proprio: [texto, attr(el), img ? attr(img) : ''].join(' '),
    contexto: contexto.filter((x) => typeof x === 'string' && x).join(' '),
    href: (a && typeof a.href === 'string' && a.href) || '',
    url: location.pathname + location.search + location.hash,
    modal: janela ? (janela.innerText || '').slice(0, 2000) : '',
    menu: !!el.closest('nav,[role=tablist],[role=navigation],[role=menu],[class*="nav" i],[class*="menu" i],[class*="sidebar" i],[class*="tabs" i],[class*="tab-" i]') || el.matches('[role=tab]'),
    ativo: !!el.closest('[aria-current]:not([aria-current=false]),[aria-selected=true]') || /(^|[\s_-])(active|ativo|ativa|selected|selecionad[oa]|current)([\s_-]|$)/i.test(el.getAttribute('class') || ''),
    aviso: !!el.querySelector('[class*="badge" i],[class*="notif" i],[class*="dot" i],[class*="alert" i]'),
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
const agir = (i, assinatura, numero, recusar) => `(() => {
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
  window.confirm = (m) => !new RegExp(${JSON.stringify(recusar)}).test(normalizar(m));
  setTimeout(() => { window.confirm = antes; }, 1500);
  el.click();
  return 'ok'; })()`;

// Liga a escuta (uma vez por página) e esvazia o que já foi anotado.
const GRAVAR = `(() => { const descrever = ${descrever};
  if (!window.__mtGravar) {
    const fila = [];
    const ouvir = (e) => {
      if (!e.isTrusted) return;
      const el = (${listar})().filter((x) => x.contains(e.target)).pop();
      if (!el) return;
      const d = descrever(el);
      if (d.campo) return;
      const iguais = (${listar})().filter((x) => descrever(x).nome === d.nome);
      fila.push({ d, qual: iguais.length > 1 ? iguais.indexOf(el) + 1 : 0 });
    };
    document.addEventListener('click', ouvir, true);
    Object.defineProperty(window, '__mtGravar', { configurable: true, value: { fila, fim() { document.removeEventListener('click', ouvir, true); delete window.__mtGravar; } } });
  }
  return window.__mtGravar.fila.splice(0); })()`;

function recusa(texto, final) { return Object.assign(new Error(texto), { recusa: true, final: !!final }); }

class Painel {
  constructor(wc, urlDoJogo) { this.wc = wc; this.url = urlDoJogo; this.itens = []; this.recusarConfirm = PROIBIDO.source; }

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
    const textos = [];
    let canvas = 0;
    for (const f of this.quadros()) {
      const r = await comLimite(f.executeJavaScript(LER), 10000).catch(() => null); // o quadro mudou
      if (!r) continue;
      textos.push(r.texto);
      canvas += r.canvas;
      r.itens.forEach((d, i) => this.itens.push({ f, i, d }));
    }
    return { itens: this.itens, canvas, texto: textos.join('\n') };
  }

  async #fazer(id, numero) {
    const it = this.itens[id];
    const motivo = motivoBloqueio(it.d, this.url);
    if (motivo) throw recusa(`bloqueado pela trava (${motivo})`, true);
    const r = await comLimite(it.f.executeJavaScript(agir(it.i, assinar(it.d), numero, this.recusarConfirm), true), 10000);
    if (r === 'mudou') throw recusa('a tela mudou antes da ação');
    if (r === 'desativado') throw recusa(`"${it.d.nome}" está desativado agora`);
    await dormir(800);
    // O jogo refez o botão? É sinal de que o clique valeu, mesmo com a tela igual.
    this.refeito = await comLimite(it.f.executeJavaScript(`!(window.__mtBot || [])[${it.i}]?.isConnected`), 5000).catch(() => true);
    return it.d.nome;
  }
  clicar(id) { return this.#fazer(id, null); }
  preencher(id, numero) { return this.#fazer(id, numero); }

  // Gravação: anota o nome do que você clica no jogo. Devolve os cliques novos.
  async gravados() {
    const novos = [];
    for (const f of this.quadros()) {
      const r = await comLimite(f.executeJavaScript(GRAVAR), 5000).catch(() => []);
      for (const c of r) novos.push({ ...c, motivo: motivoBloqueio(c.d, this.url) });
    }
    return novos;
  }
  async pararGravacao() {
    for (const f of this.quadros()) await comLimite(f.executeJavaScript('window.__mtGravar && window.__mtGravar.fim()'), 5000).catch(() => {});
  }
}
module.exports = { Painel };
