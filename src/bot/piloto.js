'use strict';
// Piloto automático: sem roteiro. Lê a tela, reconhece botões úteis pelo nome, passeia pelos
// menus e aprende quais valem a visita. Roda só no PC (regras + memória, sem serviço de IA).
const { PROIBIDO, normalizar, motivoBloqueio } = require('./trava');

const MAX_CLIQUES = 120, MAX_MS = 10 * 60000, DIA = 86400000;
const OBJETIVOS = {
  coletar: /\b(coletar|colete|resgatar|resgate|receber|reivindicar|reclamar|pegar|claim|collect)\b|\babrir (o )?bau\b|\bbau gratis\b|\b(giro|sorteio) gratis\b/,
  missoes: /\b(concluir|completar|entregar|finalizar|aceitar)\b.*\b(missao|missoes|quest|tarefas?)\b|^(concluir|completar|entregar)( tudo| todas)?$/,
  equipar: /\b(equipar|usar) (o |a |os |as )?melhor(es)?\b|\bauto ?equipar\b|\bequipar (tudo|auto|automatico)\b|\botimizar\b|\bequip best\b/,
  evoluir: /\b(evoluir|melhorar|aprimorar|upar|upgrade|treinar|subir (de )?nivel|level up)\b/,
  batalhar: /\b(batalhar|lutar|cacar|desafiar|explorar|proxim[ao] (fase|andar|onda|estagio)|iniciar (batalha|caca|masmorra|fase)|entrar na (masmorra|dungeon|torre))\b/
};
const PADRAO = ['coletar', 'missoes', 'equipar'];
// Coisas que não voltam atrás, gastam moeda rara, falam com gente ou mexem na conta.
const PERIGO = /\bredefin|\brenome|\bcancelar .|\bdissolver|\btransfer|\bdeixar\b|\bremover\b|\bcriar\b|\bduelo|\bwiki\b|\bdiscord\b|\binstal|\bbaixar\b|\bcompartilh|\breset|\breinici|\bexclu|\bdelet|\bapagar|\bdescart|\bdestru|\bsacrific|\bdesmont|\breciclar|\bfundir|\brenasc|\bprestig|\bascen|\blogout|\bdesconect|\bsair\b|\btrocar (de )?(conta|senha|nome|classe)|\bdiamante|\bgemas?\b|\bcash\b|\bvip\b|\bpremium\b|\bassin(ar|atura)|\bdoar\b|\babandon|\bconfigura|\bdenunci|\bchat\b|\benviar\b|\bconvid|\bdesafiar jogador|\bpvp\b|\bloja\b|\bshop\b|\bexpuls/;
const SECAO = /\b(missoes|missao|quests?|tarefas|correio|caixa de entrada|eventos?|recompensas?|diari[oa]s?|conquistas|inventario|mochila|personagem|heroi|equipamentos?|masmorras?|torre|passe|presentes?|baus?|calendario|colecao|colecoes|exercito|expedic(ao|oes)|cacador|codex|linhagens|aventura|jornada|pets?|mascotes?|treino|campanha|guilda|cla)\b/;
const FECHAR = /^(x|fechar|ok|okay|entendi|certo|continuar|voltar|close|toque para continuar|legal|show)$/;

const chave = (s) => normalizar(s).replace(/\d+/g, '').replace(/[^\p{L} ]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
const palavras = (t) => String(t || '').split(/[,\n;]/).map(chave).filter(Boolean).slice(0, 50);
const contem = (nome, lista) => lista.some((p) => ` ${nome} `.includes(` ${p} `));

function classificar(d, url, o) {
  const nome = chave(d.nome) || (/^[x×✕✖]$/i.test(d.nome.trim()) ? 'x' : '');
  if (!nome || d.campo || d.desativado || motivoBloqueio(d, url)) return null;
  if (contem(nome, o.evitar)) return null;
  const sempre = contem(nome, o.sempre);
  if (!sempre && (PERIGO.test(normalizar(d.proprio)) || PERIGO.test(normalizar(d.nome)))) return null;
  const perigoso = PERIGO.test(normalizar(d.modal));
  if (FECHAR.test(nome) || /^[×✕✖]$/.test(d.nome.trim())) {
    // Janela perigosa: só sai pelo X, nunca pelo "OK".
    return d.modal && (!perigoso || /^(x|fechar|voltar|close)$/.test(nome) || /^[×✕✖]$/.test(d.nome.trim())) ? { tipo: 'fechar', nome } : null;
  }
  if (perigoso) return null;
  if (sempre) return { tipo: 'util', nome, objetivo: 'sempre' };
  if (nome.length <= 50) {
    const objetivo = o.objetivos.find((k) => OBJETIVOS[k].test(nome));
    if (objetivo) return { tipo: 'util', nome, objetivo };
    if (Object.values(OBJETIVOS).some((re) => re.test(nome))) return null; // útil, mas você não marcou
  }
  if (nome.length <= 28 && !d.modal && (d.menu || SECAO.test(nome))) return { tipo: 'secao', nome };
  return null;
}

// Vale visitar? Menu que nunca rende vai ficando para trás, mas é conferido de novo às vezes.
function notaSecao(m, agora) {
  if (!m) return 5; // novidade
  const taxa = m.ganhos / m.visitas;
  if (m.visitas >= 3 && m.ganhos === 0 && agora - m.ultima < Math.min(DIA, m.visitas * 3600000)) return -1;
  return 1 + taxa * 10 + Math.min(3, (agora - m.ultima) / (4 * 3600000));
}
function limparMapa(m) {
  const n = (v) => Math.max(0, Number(v) || 0);
  const r = {};
  for (const [k, v] of Object.entries(m && typeof m === 'object' ? m : {}).slice(-300)) {
    if (v && typeof v === 'object') r[k.slice(0, 70)] = { visitas: Math.max(1, n(v.visitas)), ganhos: n(v.ganhos), ultima: n(v.ultima), nada: n(v.nada) };
  }
  return r;
}

// o: { sinal, log(texto), objetivos, evitar, sempre, mapa (guardado entre rodadas), salvar() }
async function pilotar(painel, o) {
  const opc = { objetivos: o.objetivos, evitar: palavras(o.evitar), sempre: palavras(o.sempre) };
  const fim = Date.now() + MAX_MS, mapa = o.mapa;
  const visitadas = new Set(), puladas = new Set(), contagem = {}, iguais = {};
  let cliques = 0, uteis = 0, secao = '', parou = '';
  painel.recusarConfirm = `${PROIBIDO.source}|${PERIGO.source}`;

  async function olhar() {
    if (o.sinal.aborted) parou = 'parado por você';
    else if (!painel.noJogo()) parou = 'a página saiu do site do jogo';
    else if (await painel.precisaLogin()) parou = 'o jogo pediu login de novo';
    else if (Date.now() > fim) parou = 'passou de 10 minutos';
    else if (cliques >= MAX_CLIQUES) parou = `chegou a ${MAX_CLIQUES} cliques`;
    if (parou) return null;
    const t = await painel.ler();
    if (t.canvas && t.itens.length < 3) { parou = 'o jogo é desenhado em canvas, sem botões para ler'; return null; }
    return { ...t, foto: t.texto + '|' + t.itens.map((i) => i.d.nome + (i.d.desativado ? '-' : '')).join('|') };
  }
  // Números que correm sozinhos (ouro, cronômetro) não contam como resultado do clique.
  const forma = (t) => t.foto.replace(/\d+/g, '0');
  async function clicar(id) {
    cliques++;
    try { return await painel.clicar(id); } catch (e) { if (e.recusa) return null; throw e; }
  }

  const inicio = await olhar();
  if (!inicio) return `${parou}.`;
  const casa = inicio.itens.find((i) => i.d.ativo && i.d.menu);
  const casaNome = casa ? chave(casa.d.nome) : '', casaUrl = painel.wc.getURL();
  if (casaNome) { secao = casaNome; visitadas.add(casaNome); }

  for (let t = inicio; t;) {
    const lista = t.itens.map((it, id) => ({ id, d: it.d, c: classificar(it.d, painel.url, opc) })).filter((x) => x.c);
    // Janela aberta: resolve ela antes de mexer no que está atrás.
    const naJanela = t.itens.some((i) => i.d.modal && !puladas.has('janela ' + chave(i.d.modal)));
    const agora = lista.filter((x) => (naJanela ? x.d.modal : !x.d.modal));
    const util = agora.filter((x) => x.c.tipo === 'util' && !puladas.has(secao + '>' + x.c.nome) && (contagem[secao + '>' + x.c.nome] || 0) < 30 &&
      !((mapa['botao ' + x.c.nome]?.nada || 0) >= 3 && Date.now() - mapa['botao ' + x.c.nome].ultima < DIA))
      // "tudo" primeiro; aviso (bolinha) antes do resto
      .sort((a, b) => (/\b(tudo|todas|todos|all)\b/.test(b.c.nome) - /\b(tudo|todas|todos|all)\b/.test(a.c.nome)) || (b.d.aviso - a.d.aviso))[0];
    if (util) {
      const k = secao + '>' + util.c.nome, b = mapa['botao ' + util.c.nome] || (mapa['botao ' + util.c.nome] = { visitas: 0, ganhos: 0, ultima: 0, nada: 0 });
      const nome = await clicar(util.id);
      const n = await olhar();
      contagem[k] = (contagem[k] || 0) + 1;
      if (nome === null) { puladas.add(k); t = n; continue; }
      b.visitas++; b.ultima = Date.now();
      const igual = n && n.foto === t.foto;
      // Tela idêntica pode ser o próximo item igual (missões em fila): insiste um pouco.
      if (igual && (iguais[k] = (iguais[k] || 0) + 1) >= (painel.refeito ? 10 : 3)) puladas.add(k);
      if (igual && !painel.refeito) { if (puladas.has(k)) b.nada++; } else if (n) {
        b.nada = 0; b.ganhos++; uteis++;
        if (secao && mapa['menu ' + secao]) mapa['menu ' + secao].ganhos++;
        o.log(`Clicou em "${nome}"${secao ? ` (em ${secao})` : ''}`);
      }
      o.salvar();
      t = n; continue;
    }
    if (naJanela) {
      const f = agora.find((x) => x.c.tipo === 'fechar');
      const janela = 'janela ' + chave(t.itens.find((i) => i.d.modal && !puladas.has('janela ' + chave(i.d.modal))).d.modal);
      if (f) await clicar(f.id);
      const n = await olhar();
      if (!f || (n && forma(n) === forma(t))) puladas.add(janela); // não fecha: segue sem ela
      t = n; continue;
    }
    const prox = lista.filter((x) => x.c.tipo === 'secao' && !x.d.modal && !visitadas.has(x.c.nome))
      .map((x) => ({ ...x, nota: notaSecao(mapa['menu ' + x.c.nome], Date.now()) + (x.d.aviso ? 20 : 0) }))
      .filter((x) => x.nota >= 0).sort((a, b) => b.nota - a.nota)[0];
    if (!prox) break;
    visitadas.add(prox.c.nome);
    if ((await clicar(prox.id)) !== null) {
      secao = prox.c.nome;
      const m = mapa['menu ' + secao] || (mapa['menu ' + secao] = { visitas: 0, ganhos: 0, ultima: 0, nada: 0 });
      m.visitas++; m.ultima = Date.now();
      o.salvar();
    }
    t = await olhar();
  }

  // Volta para onde você estava (tela de caça, por exemplo).
  if (!o.sinal.aborted && painel.noJogo() && secao !== casaNome) {
    const t = await painel.ler();
    const id = casaNome ? t.itens.findIndex((i) => i.d.menu && chave(i.d.nome) === casaNome && !motivoBloqueio(i.d, painel.url)) : -1;
    if (id >= 0) await clicar(id);
    else if (painel.wc.getURL() !== casaUrl) await painel.wc.loadURL(casaUrl).catch(() => {});
  }
  const menus = visitadas.size;
  return `${uteis} ${uteis === 1 ? 'ação útil' : 'ações úteis'}, ${menus} ${menus === 1 ? 'menu visto' : 'menus vistos'}${parou ? ` (${parou})` : ''}.`;
}
module.exports = { pilotar, classificar, notaSecao, limparMapa, palavras, OBJETIVOS, PADRAO };
