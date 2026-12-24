'use strict';
// Bot por conta: repete o roteiro de ações de cada conta no horário escolhido.
const { Painel } = require('./painel');
const { erro, executar } = require('./roteiro');
const { pilotar, limparMapa, OBJETIVOS, PADRAO } = require('./piloto');

const CADA = [1, 5, 10, 15, 30, 60, 120, 240];
const TIQUE_MS = 3000;

function limpar(b) {
  b = b || {};
  return {
    on: !!b.on,
    // Conta que já tinha roteiro continua com ele; as outras começam no piloto automático.
    modo: ['piloto', 'roteiro'].includes(b.modo) ? b.modo : b.roteiro ? 'roteiro' : 'piloto',
    objetivos: (Array.isArray(b.objetivos) ? b.objetivos : PADRAO).filter((k) => Object.hasOwn(OBJETIVOS, k)),
    evitar: String(b.evitar || '').slice(0, 1000),
    sempre: String(b.sempre || '').slice(0, 1000),
    mapa: limparMapa(b.mapa), // o que o piloto aprendeu desta conta
    roteiro: String(b.roteiro || '').slice(0, 10000),
    cada: CADA.includes(Number(b.cada)) ? Number(b.cada) : 30,
    // quando cada bloco com horário rodou (os que saíram do roteiro somem depois de 40 dias)
    marcas: Object.fromEntries(Object.entries(b.marcas && typeof b.marcas === 'object' ? b.marcas : {})
      .filter(([k, v]) => /^[0-9a-f]{12}$/.test(k) && Number(v) > Date.now() - 40 * 86400000 && Number(v) <= Date.now())),
    log: (Array.isArray(b.log) ? b.log : []).slice(-100)
      .map((l) => ({ quando: Number(l && l.quando) || 0, texto: String((l && l.texto) || '').slice(0, 300) }))
  };
}

// app: { state(), site(id), wc(id), liberado(), save(), avisar() }
function criar(app) {
  const vivo = {}; // id -> { proxima, erros, texto, login, corte }
  const gravacoes = new Map(); // id -> { p, timer }
  const de = (id) => vivo[id] || (vivo[id] = { proxima: 0, erros: 0, texto: '', login: false, corte: null });
  const hora = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function log(id, texto) {
    const s = app.site(id);
    if (!s) return;
    s.bot.log = [...s.bot.log, { quando: Date.now(), texto: String(texto).slice(0, 300) }].slice(-100);
    app.save(); app.avisar();
  }

  function impedimento(s) {
    const wc = app.wc(s.id);
    if (!app.liberado()) return 'Esperando você entrar no MultiTela';
    if (gravacoes.has(s.id)) return 'Pausado enquanto grava';
    if (s.bot.modo === 'piloto') { if (!s.bot.objetivos.length && !s.bot.sempre.trim()) return 'Marque o que o piloto pode fazer'; } else if (!s.bot.roteiro.trim()) return 'Escreva ou grave um roteiro';
    else if (erro(s.bot.roteiro)) return 'Corrija o roteiro';
    if (!s.running || !wc || wc.isDestroyed()) return 'A conta está em espera';
    if (wc.isLoadingMainFrame() || wc.isCrashed()) return 'Esperando o jogo carregar';
    return '';
  }

  async function rodar(s) {
    const id = s.id, v = de(id), corte = new AbortController();
    v.corte = corte;
    v.login = false;
    app.avisar();
    const p = new Painel(app.wc(id), s.url);
    try {
      if (!p.noJogo() || await p.precisaLogin()) {
        v.login = true;
        v.proxima = Date.now() + 30000;
        return;
      }
      p.iniciar();
      const r = s.bot.modo === 'piloto' ? await pilotar(p, {
        sinal: corte.signal, log: (t) => log(id, t), salvar: app.save, mapa: s.bot.mapa,
        objetivos: s.bot.objetivos, evitar: s.bot.evitar, sempre: s.bot.sempre
      }) : await executar(p, s.bot.roteiro, { sinal: corte.signal, marcas: new Proxy({}, { get: (_, k) => s.bot.marcas[k], set: (_, k, v) => { s.bot.marcas[k] = v; app.save(); return true; } }), log: (t) => log(id, t) });
      log(id, `Fim da rodada: ${r}`);
      v.erros = 0;
      v.proxima = Date.now() + s.bot.cada * 60000;
    } catch (e) {
      v.proxima = Date.now() + s.bot.cada * 60000;
      if (corte.signal.aborted) return;
      v.erros++;
      log(id, `Erro: ${e.message.split('\n')[0]}`);
      if (v.erros >= 3) { s.bot.on = false; log(id, 'Bot desligado depois de 3 erros seguidos.'); }
    } finally {
      p.encerrar();
      v.corte = null;
      app.save(); app.avisar();
    }
  }

  function tique() {
    if (!app.state()) return;
    let mudou = false;
    for (const s of app.state().sites) {
      const v = de(s.id);
      if (!s.bot.on || v.corte) continue;
      const falta = impedimento(s);
      if (!falta && v.proxima <= Date.now()) { rodar(s); continue; }
      const texto = falta || (v.login ? 'Esperando o login do jogo' : `Próxima rodada às ${hora(v.proxima)}`);
      if (texto !== v.texto) { v.texto = texto; mudou = true; }
    }
    if (mudou) app.avisar();
  }

  function fimGravacao(id) {
    const g = gravacoes.get(id);
    if (!g) return;
    clearInterval(g.timer);
    gravacoes.delete(id);
    app.avisar();
  }
  async function anotar(id, g) {
    const s = app.site(id);
    if (!s || g.ocupado) return;
    g.ocupado = true;
    try {
      const linhas = (await g.p.gravados()).map((c) => {
        const nome = c.d.nome.replace(/"/g, "'");
        if (!nome) return '# clique em algo sem nome: o bot não consegue repetir';
        return (c.motivo ? `# bloqueado (${c.motivo}): ` : '') + `clicar "${nome}"${c.qual ? ' ' + c.qual : ''}`;
      });
      if (!linhas.length) return;
      const antes = s.bot.roteiro.trimEnd();
      s.bot.roteiro = ((antes ? antes + '\n' : '') + linhas.join('\n') + '\n').slice(0, 10000);
      app.save(); app.avisar();
    } catch (_) { fimGravacao(id); } finally { g.ocupado = false; } // jogo fechado
  }

  return {
    iniciar() { setInterval(tique, TIQUE_MS); },
    parar(id) { de(String(id)).corte?.abort(); fimGravacao(String(id)); },
    agora(id) { Object.assign(de(String(id)), { proxima: 0, erros: 0 }); tique(); },
    gravando: (id) => gravacoes.has(id),
    async gravar(id) {
      const g = gravacoes.get(id);
      if (g) {
        while (g.ocupado) await new Promise((k) => setTimeout(k, 50));
        await anotar(id, g);
        await g.p.pararGravacao().catch(() => {});
        return fimGravacao(id);
      }
      const wc = app.wc(id);
      if (!wc || wc.isDestroyed()) return log(id, 'Abra a conta antes de gravar.');
      de(id).corte?.abort(); // o bot não joga enquanto você grava
      const novo = { p: new Painel(wc, app.site(id).url), ocupado: false };
      gravacoes.set(id, novo);
      await anotar(id, novo);
      novo.timer = setInterval(() => anotar(id, novo), 700);
    },
    texto(id) {
      const s = app.site(id), jogando = !!de(id).corte;
      if (gravacoes.has(id)) return 'Gravando: clique no jogo';
      if (!s.bot.on) return jogando ? 'Parando…' : 'Desligado';
      return (jogando ? 'Rodando agora' : de(id).texto) || 'Ligado';
    }
  };
}
module.exports = { criar, limpar, erro };
