'use strict';
// Bot por conta: de tempos em tempos abre uma rodada na conta, uma conta de cada vez.
const { Painel } = require('./painel');
const { rodada, MODELOS } = require('./agente');

const CADA = [15, 30, 60, 120, 240];
const TIQUE_MS = 5000;

function limpar(b) {
  b = b || {};
  return {
    on: !!b.on,
    ordens: String(b.ordens || '').slice(0, 10000),
    cada: CADA.includes(Number(b.cada)) ? Number(b.cada) : 30,
    notas: String(b.notas || '').slice(0, 2000),
    log: (Array.isArray(b.log) ? b.log : []).slice(-100)
      .map((l) => ({ quando: Number(l && l.quando) || 0, texto: String((l && l.texto) || '').slice(0, 600) }))
  };
}
function limparGeral(g) {
  g = g || {};
  return {
    chave: String(g.chave || ''), // criptografada pelo Windows
    modelo: Object.hasOwn(MODELOS, g.modelo) ? g.modelo : 'claude-opus-5-6',
    limite: Number.isFinite(Number(g.limite)) && g.limite != null ? Math.max(0, Math.min(1000, Number(g.limite))) : 2,
    gasto: { dia: String((g.gasto && g.gasto.dia) || ''), usd: Number(g.gasto && g.gasto.usd) || 0 }
  };
}

// app: { state(), site(id), wc(id), chave(), liberado(), save(), avisar() }
function criar(app) {
  const vivo = {}; // id -> { proxima, erros, texto }
  let atual = null; // { id, corte: AbortController }
  const de = (id) => vivo[id] || (vivo[id] = { proxima: 0, erros: 0, texto: '' });

  function gasto() {
    const g = app.state().bot, d = new Date();
    const dia = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    if (g.gasto.dia !== dia) g.gasto = { dia, usd: 0 };
    return g.gasto;
  }
  function log(id, texto) {
    const s = app.site(id);
    if (!s) return;
    s.bot.log = [...s.bot.log, { quando: Date.now(), texto: String(texto).slice(0, 600) }].slice(-100);
    app.save(); app.avisar();
  }
  const hora = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  function impedimento(s) {
    const wc = app.wc(s.id);
    if (!app.liberado()) return 'Esperando você entrar no MultiTela';
    if (!s.bot.ordens.trim()) return 'Escreva as ordens';
    if (!app.chave()) return 'Falta a chave da API (Configurações > Bot)';
    if (!s.running || !wc || wc.isDestroyed()) return 'A conta está em espera';
    if (wc.isLoadingMainFrame() || wc.isCrashed()) return 'Esperando o jogo carregar';
    if (gasto().usd >= app.state().bot.limite) return 'Limite de gasto do dia atingido';
    return '';
  }

  async function rodar(s) {
    const id = s.id, v = de(id), corte = new AbortController();
    atual = { id, corte };
    v.texto = 'Jogando agora';
    app.avisar();
    const p = new Painel(app.wc(id), s.url);
    try {
      if (!p.noJogo() || await p.precisaLogin()) {
        v.texto = 'Esperando o login do jogo';
        v.proxima = Date.now() + 60000;
        return;
      }
      p.iniciar();
      const g = app.state().bot;
      const r = await rodada(p, {
        chave: app.chave(), modelo: g.modelo, ordens: s.bot.ordens, notas: s.bot.notas, sinal: corte.signal,
        log: (t) => log(id, t),
        gastar: (usd) => { gasto().usd += usd; app.save(); },
        podeGastar: () => gasto().usd < app.state().bot.limite
      });
      if (r.notas !== undefined) s.bot.notas = r.notas;
      log(id, `Fim da rodada: ${r.resumo}`);
      v.erros = 0;
      v.proxima = Date.now() + s.bot.cada * 60000;
    } catch (e) {
      v.proxima = Date.now() + s.bot.cada * 60000;
      if (corte.signal.aborted) return;
      v.erros++;
      log(id, `Erro: ${e.status === 401 ? 'a chave da API foi recusada.' : e.message.split('\n')[0]}`);
      if (v.erros >= 3) { s.bot.on = false; log(id, 'Bot desligado depois de 3 erros seguidos.'); }
    } finally {
      p.encerrar();
      atual = null;
      app.save(); app.avisar();
    }
  }

  function tique() {
    if (!app.state()) return;
    let mudou = false, vez = null;
    for (const s of app.state().sites) {
      if (!s.bot.on || (atual && atual.id === s.id)) continue;
      const v = de(s.id), falta = impedimento(s);
      let texto = falta;
      if (!falta) {
        if (v.proxima > Date.now()) texto = v.texto === 'Esperando o login do jogo' ? v.texto : `Próxima rodada às ${hora(v.proxima)}`;
        else { texto = 'Na fila'; if (!vez || v.proxima < de(vez.id).proxima) vez = s; }
      }
      if (texto !== v.texto) { v.texto = texto; mudou = true; }
    }
    if (vez && !atual) rodar(vez);
    else if (mudou) app.avisar();
  }

  return {
    iniciar() { setInterval(tique, TIQUE_MS); },
    parar(id) { if (atual && atual.id === String(id)) atual.corte.abort(); },
    agora(id) { Object.assign(de(String(id)), { proxima: 0, erros: 0 }); tique(); },
    texto(id) {
      const s = app.site(id), jogando = !!atual && atual.id === id;
      if (!s.bot.on) return jogando ? 'Parando…' : 'Desligado';
      return (jogando ? 'Jogando agora' : de(id).texto) || 'Ligado';
    },
    gastoHoje: () => gasto().usd
  };
}
module.exports = { criar, limpar, limparGeral, CADA };
