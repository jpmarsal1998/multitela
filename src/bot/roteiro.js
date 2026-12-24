'use strict';
// Roteiro de ações: linguagem simples, com blocos por recuo como no Python.
const { createHash } = require('crypto');
const { normalizar, proibido, motivoBloqueio } = require('./trava');

const MAX_ACOES = 500, MAX_RODADA_MS = 30 * 60000, ACHAR_MS = 5000;
const erroNa = (n, t) => new Error(`Linha ${n}: ${t}`);
const TXT = '"([^"]+)"';
// Número como o jogo mostra: "1.234", "1,5k", "2 mi".
function numero(t) {
  const m = String(t).trim().toLowerCase().match(/^(-?[\d.,]*\d)\s*(k|mil|mi|m|bi|b)?/);
  if (!m) return NaN;
  let n = m[1];
  if (/^-?\d{1,3}([.,]\d{3})+$/.test(n)) n = n.replace(/[.,]/g, ''); // separador de milhar
  else if (n.includes(',') && n.includes('.')) n = n.lastIndexOf(',') > n.lastIndexOf('.') ? n.replace(/\./g, '').replace(',', '.') : n.replace(/,/g, '');
  else n = n.replace(',', '.');
  return Number(n) * ({ k: 1e3, mil: 1e3, m: 1e6, mi: 1e6, b: 1e9, bi: 1e9 }[m[2]] || 1);
}
// Primeiro número logo depois do nome: em "Energia: 45/100" dá 45. Sem nada: NaN.
function valorDe(texto, nome) {
  const simples = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const t = simples(texto), q = simples(nome);
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + 1)) {
    const m = t.slice(i + q.length, i + q.length + 60).match(/^[^\d]{0,25}?(-?\d[\d.,]*(?:\s*(?:k|mil|mi|m|bi|b)\b)?)/);
    if (m) return numero(m[1]);
  }
  return NaN;
}
const COMPARA = { '>': (a, b) => a > b, '<': (a, b) => a < b, '>=': (a, b) => a >= b, '<=': (a, b) => a <= b, '=': (a, b) => a === b };

const COMANDOS = [
  [new RegExp(`^(tentar\\s+)?clicar\\s+${TXT}(?:\\s+(\\d+))?$`, 'i'), (m) => ({ tipo: 'clicar', tentar: !!m[1], alvo: m[2], qual: Number(m[3] || 0) })],
  [new RegExp(`^(tentar\\s+)?digitar\\s+(-?\\d+(?:[.,]\\d+)?)\\s+em\\s+${TXT}(?:\\s+(\\d+))?$`, 'i'), (m) => ({ tipo: 'digitar', tentar: !!m[1], numero: Number(m[2].replace(',', '.')), alvo: m[3], qual: Number(m[4] || 0) })],
  [new RegExp(`^esperar\\s+aparecer\\s+${TXT}(?:\\s+(\\d+))?$`, 'i'), (m) => ({ tipo: 'aguardar', alvo: m[1], seg: Math.min(600, Number(m[2] || 30)) })],
  [/^esperar\s+(\d+(?:[.,]\d+)?)$/i, (m) => ({ tipo: 'esperar', seg: Math.min(600, Number(m[1].replace(',', '.'))) })],
  [/^parar$/i, () => ({ tipo: 'parar' })],
  [new RegExp(`^se\\s+(n[aã]o\\s+)?aparecer\\s+${TXT}\\s*:$`, 'i'), (m) => ({ tipo: 'se', nao: !!m[1], alvo: m[2], bloco: [] })],
  [new RegExp(`^se\\s+${TXT}\\s*(>=|<=|>|<|=)\\s*(-?[\\d.,]+\\s*(?:k|m|b|mil|mi|bi)?)\\s*:$`, 'i'), (m) => ({ tipo: 'comparar', alvo: m[1], op: m[2], numero: numero(m[3]), bloco: [] })],
  [new RegExp(`^repetir\\s+enquanto\\s+aparecer\\s+${TXT}\\s*:$`, 'i'), (m) => ({ tipo: 'enquanto', alvo: m[1], bloco: [] })],
  [/^a\s+cada\s+(\d+)\s*(min|minutos?|h|horas?)\s*:$/i, (m) => ({ tipo: 'acada', ms: Math.max(1, Number(m[1])) * (/^h/i.test(m[2]) ? 3600000 : 60000), bloco: [] })],
  [/^todo\s+dia\s+[aà]s\s+([01]?\d|2[0-3])[:h]([0-5]\d)\s*:$/i, (m) => ({ tipo: 'diario', min: Number(m[1]) * 60 + Number(m[2]), bloco: [] })],
  [/^sen[aã]o\s*:$/i, () => ({ tipo: 'senao', bloco: [] })],
  [/^repetir\s+(\d+)\s*:$/i, (m) => ({ tipo: 'repetir', vezes: Math.min(500, Number(m[1])), bloco: [] })]
];

// Tira o comentário (# fora das aspas).
const semComentario = (l) => l.replace(/^((?:[^"#]|"[^"]*")*)#.*$/, '$1');

function ler(texto) {
  const raiz = [], pilha = [{ recuo: 0, lista: raiz }];
  let abre = null; // bloco que acabou de abrir e espera linhas recuadas
  String(texto || '').split(/\r?\n/).forEach((bruta, i) => {
    const n = i + 1, l = semComentario(bruta.replace(/[“”]/g, '"').replace(/\t/g, '    ')).trimEnd();
    if (!l.trim()) return;
    const recuo = l.length - l.trimStart().length;
    if (abre) {
      if (recuo <= pilha.at(-1).recuo) throw erroNa(abre.linha, 'falta uma linha recuada depois dos dois-pontos.');
      pilha.push({ recuo, lista: abre.bloco });
      abre = null;
    } else {
      while (pilha.length > 1 && recuo < pilha.at(-1).recuo) pilha.pop();
      if (recuo !== pilha.at(-1).recuo) throw erroNa(n, 'o recuo não combina com as linhas de cima.');
    }
    const lista = pilha.at(-1).lista;
    let no = null;
    for (const [re, criar] of COMANDOS) { const m = l.trim().match(re); if (m) { no = { ...criar(m), linha: n }; break; } }
    if (!no) throw erroNa(n, `não entendi "${l.trim().slice(0, 60)}".`);
    if ((no.tipo === 'clicar' || no.tipo === 'digitar') && proibido(no.alvo)) throw erroNa(n, `"${no.alvo}" é bloqueado (compra, venda e market).`);
    if (no.tipo === 'comparar' && !Number.isFinite(no.numero)) throw erroNa(n, 'não entendi o número.');
    if (no.tipo === 'senao') {
      const antes = lista.at(-1);
      if (!antes || !['se', 'comparar'].includes(antes.tipo) || antes.senao) throw erroNa(n, '"senão" precisa vir logo depois de um "se".');
      antes.senao = no.bloco;
    } else lista.push(no);
    if (no.bloco) abre = no;
  });
  if (abre) throw erroNa(abre.linha, 'falta uma linha recuada depois dos dois-pontos.');
  return raiz;
}
function erro(texto) { try { ler(texto); return ''; } catch (e) { return e.message; } }

// Compara nomes sem acento, maiúscula nem número: "Coletar" acha "Coletar (3)".
const chave = (s) => normalizar(s).replace(/\d+/g, '').replace(/[^\p{L} ]+/gu, ' ').replace(/\s+/g, ' ').trim() || normalizar(s);
function achar(itens, no, url) {
  const quer = normalizar(no.alvo), quase = chave(no.alvo);
  const campo = no.tipo === 'digitar';
  const lista = itens.map((it, id) => ({ id, d: it.d })).filter((x) => x.d.campo === campo);
  let r = lista.filter((x) => normalizar(x.d.nome) === quer);
  if (!r.length) r = lista.filter((x) => chave(x.d.nome) === quase);
  if (!r.length) {
    r = lista.filter((x) => normalizar(x.d.nome).includes(quer));
    const nomes = [...new Set(r.map((x) => x.d.nome))];
    if (nomes.length > 1 && !no.qual) return { motivo: `"${no.alvo}" serve para mais de um botão (${nomes.slice(0, 3).map((x) => `"${x.slice(0, 40)}"`).join(', ')}). Escreva o nome completo.` };
  }
  if (no.qual) return r[no.qual - 1] || {};
  // Sem número: o primeiro que dá para usar agora.
  return r.find((x) => !x.d.desativado && !motivoBloqueio(x.d, url)) || r[0] || {};
}

class Parou extends Error {} // fim normal da rodada (não conta como erro)

// Blocos com horário ("a cada", "todo dia"): lembra quando cada um rodou pela última vez.
const semLinha = (k, v) => (k === 'linha' ? undefined : v);
const marcaDe = (no) => createHash('sha1').update(JSON.stringify(no, semLinha)).digest('hex').slice(0, 12);
function venceu(no, ultima, agora) {
  if (no.tipo === 'acada') return agora - ultima >= no.ms;
  const d = new Date(agora);
  const alvo = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, no.min).getTime();
  return agora >= alvo && ultima < alvo;
}

// o: { sinal (AbortSignal), log(texto), marcas (objeto guardado entre rodadas) }
async function executar(painel, texto, o) {
  const fim = Date.now() + MAX_RODADA_MS;
  let acoes = 0;
  const conferir = () => {
    if (o.sinal.aborted) throw new Parou('parado por você.');
    if (Date.now() > fim) throw new Parou('passou de 30 minutos.');
  };
  const dormir = async (ms) => {
    for (const ate = Date.now() + ms; Date.now() < ate;) { conferir(); await new Promise((k) => setTimeout(k, Math.min(250, Math.max(1, ate - Date.now())))); }
    conferir();
  };
  const olhar = async () => {
    conferir();
    if (!painel.noJogo()) throw new Parou('a página saiu do site do jogo.');
    if (await painel.precisaLogin()) throw new Parou('o jogo pediu login de novo.');
    return painel.ler();
  };
  const aparece = async (alvo) => {
    const t = await olhar(), q = normalizar(alvo);
    return normalizar(t.texto).includes(q) || t.itens.some((it) => normalizar(it.d.nome).includes(q));
  };
  async function agir(no) {
    if (++acoes > MAX_ACOES) throw new Parou(`passou de ${MAX_ACOES} ações.`);
    const ate = Date.now() + (no.tentar ? 1500 : ACHAR_MS);
    let falha;
    do {
      const t = await olhar();
      const r = achar(t.itens, no, painel.url);
      if (r.id === undefined) {
        falha = r.motivo || `não achei "${no.alvo}"` + (t.canvas && t.itens.length < 3 ? '. O jogo é desenhado em canvas, sem botões para ler' : '');
      } else {
        conferir();
        try {
          if (no.tipo === 'clicar') { o.log(`Clicou em "${await painel.clicar(r.id)}"`); } else { o.log(`Digitou ${no.numero} em "${await painel.preencher(r.id, no.numero)}"`); }
          return;
        } catch (e) {
          if (!e.recusa) throw e;
          falha = e.message;
          if (e.final) break; // trava: não adianta insistir
        }
      }
      await dormir(500);
    } while (Date.now() < ate);
    if (no.tentar) { o.log(`Linha ${no.linha}: pulou, ${falha}`); return; }
    throw new Parou(`linha ${no.linha}: ${falha}`);
  }
  async function bloco(lista) {
    for (const no of lista) {
      conferir();
      if (no.tipo === 'clicar' || no.tipo === 'digitar') await agir(no);
      else if (no.tipo === 'esperar') await dormir(no.seg * 1000);
      else if (no.tipo === 'aguardar') {
        const ate = Date.now() + no.seg * 1000;
        while (!(await aparece(no.alvo))) {
          if (Date.now() > ate) throw new Parou(`linha ${no.linha}: "${no.alvo}" não apareceu em ${no.seg} s`);
          await dormir(1000);
        }
      } else if (no.tipo === 'parar') throw new Parou('chegou em "parar".');
      else if (no.tipo === 'se') await bloco((await aparece(no.alvo)) !== no.nao ? no.bloco : no.senao || []);
      else if (no.tipo === 'comparar') {
        const v = valorDe((await olhar()).texto, no.alvo);
        if (Number.isNaN(v)) throw new Parou(`linha ${no.linha}: não achei um número depois de "${no.alvo}"`);
        const sim = COMPARA[no.op](v, no.numero);
        o.log(`${no.alvo} = ${v}: ${sim ? 'sim' : 'não'}`);
        await bloco(sim ? no.bloco : no.senao || []);
      } else if (no.tipo === 'enquanto') {
        for (let i = 0; await aparece(no.alvo); i++) {
          if (i >= 500) throw new Parou(`linha ${no.linha}: repetiu 500 vezes.`);
          await bloco(no.bloco);
          await dormir(300);
        }
      } else if (no.tipo === 'acada' || no.tipo === 'diario') {
        const k = marcaDe(no), agora = Date.now();
        if (!venceu(no, o.marcas[k] || 0, agora)) continue;
        await bloco(no.bloco);
        o.marcas[k] = agora; // só conta se o bloco terminou
      } else if (no.tipo === 'repetir') for (let i = 0; i < no.vezes; i++) { conferir(); await bloco(no.bloco); }
    }
  }
  try { await bloco(ler(texto)); return 'roteiro completo.'; } catch (e) {
    if (e instanceof Parou) return e.message;
    throw e;
  }
}
module.exports = { ler, erro, executar, achar, numero, valorDe, venceu };
