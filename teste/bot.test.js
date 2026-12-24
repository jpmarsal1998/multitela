'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { motivoBloqueio, requisicaoProibida } = require('../src/bot/trava');

const d = (o) => ({ nome: 'Coletar', proprio: '', contexto: '', href: '', url: '/jogo', senha: false, ...o });

test('trava por nome, contexto, endereço e página', () => {
  const b = (o) => motivoBloqueio(d(o), 'https://jogo.com/');
  for (const t of ['Market', 'Mercado', 'Comprar', 'VENDER tudo', 'Leilão', 'btnBuy', 'open-market', 'Trade', 'Negociar'])
    assert.ok(b({ nome: t, proprio: t }), t);
  for (const t of ['Coletar', 'Treinar', 'Equipar', 'Desmontar', 'Masmorra', 'Recompensas', 'Vendaval'])
    assert.equal(b({ nome: t, proprio: t }), null, t);
  assert.ok(b({ nome: 'Confirmar', contexto: 'modal Vender item por 500?' }));
  assert.ok(b({ nome: 'Confirmar', url: '/market' }));
  assert.equal(b({ nome: 'Fechar', contexto: 'modal Vender item?' }), null);
  assert.ok(b({ nome: 'Voltar', href: 'https://jogo.com/market' }));
  assert.ok(b({ href: 'https://outro.com/' }));
  assert.ok(b({ nome: '' }));
  assert.ok(b({ senha: true }));
  assert.ok(requisicaoProibida('POST', 'https://jogo.com/api/market/order'));
  assert.ok(!requisicaoProibida('GET', 'https://jogo.com/js/market.js'));
  assert.ok(!requisicaoProibida('POST', 'https://jogo.com/api/collect'));
});


const { ler, erro, achar } = require('../src/bot/roteiro');
test('roteiro: blocos, erros com número da linha e market recusado', () => {
  const r = ler('clicar "A" # oi\nse aparecer "Mochila #1":\n  tentar clicar "B" 2\n  repetir 3:\n    esperar 1,5\nsenão:\n  digitar 10 em "Qtd"\nparar');
  assert.deepEqual(r.map((n) => n.tipo), ['clicar', 'se', 'parar']);
  assert.equal(r[1].bloco[1].bloco[0].seg, 1.5);
  assert.equal(r[1].senao[0].numero, 10);
  assert.match(erro('clicar "A"\nabrir "B"'), /^Linha 2: não entendi/);
  assert.match(erro('repetir 2:\nclicar "A"'), /^Linha 1: falta/);
  assert.match(erro('clicar "A"\n  clicar "B"'), /^Linha 2: o recuo/);
  assert.match(erro('senão:\n  parar'), /senão/);
  assert.match(erro('clicar "Vender tudo"'), /bloqueado/);
});
test('roteiro: acha o botão pelo nome', () => {
  const itens = ['Coletar (3)', 'Treinar força', 'Treinar vida', 'Coletar (5)'].map((nome) => ({ d: d({ nome, campo: false, desativado: nome.includes('(3)') }) }));
  const f = (alvo, qual = 0) => achar(itens, { tipo: 'clicar', alvo, qual }, 'https://jogo.com/');
  assert.equal(f('coletar').id, 3); // pula o desativado
  assert.equal(f('Coletar', 1).id, 0);
  assert.equal(f('vida').id, 2);
  assert.match(f('Treinar').motivo, /mais de um/);
  assert.equal(f('Nada').id, undefined);
});

const { numero, valorDe, venceu } = require('../src/bot/roteiro');
test('roteiro: números do jogo, comparação e horários', () => {
  for (const [t, n] of [['1.234', 1234], ['1,5k', 1500], ['2 mi', 2e6], ['1.234,5', 1234.5], ['1,234.5', 1234.5], ['50', 50], ['0,5', 0.5]]) assert.equal(numero(t), n, t);
  assert.equal(valorDe('Nível 12\nEnergia:\n45/100', 'energia'), 45);
  assert.ok(Number.isNaN(valorDe('Energia cheia', 'Energia')));
  const [a, b, c, e] = ler('se "Energia" >= 1,5k:\n  parar\nsenão:\n  parar\na cada 4 horas:\n  parar\ntodo dia às 09:00:\n  parar\nrepetir enquanto aparecer "X":\n  parar');
  assert.deepEqual([a.op, a.numero, a.senao.length, b.ms, c.min, e.tipo], ['>=', 1500, 1, 14400000, 540, 'enquanto']);
  const h = (dia, hora) => new Date(2026, 0, dia, hora).getTime();
  assert.equal(venceu(b, h(1, 8), h(1, 11)), false);
  assert.equal(venceu(b, h(1, 8), h(1, 12)), true);
  assert.equal(venceu(c, h(1, 10), h(2, 8)), false);
  assert.equal(venceu(c, h(1, 10), h(2, 10)), true);
  assert.equal(venceu(c, h(2, 9), h(2, 10)), false);
});

const { classificar, notaSecao, palavras } = require('../src/bot/piloto');
test('piloto: reconhece o útil e foge do perigoso', () => {
  const o = { objetivos: ['coletar', 'missoes', 'equipar'], evitar: palavras('guilda'), sempre: palavras('orar, vender') };
  const c = (nome, x) => classificar(d({ nome, proprio: nome, modal: '', ...x }), 'https://jogo.com/', o);
  for (const n of ['Coletar tudo', 'Resgatar (3)', 'Entregar missão', 'Equipar melhor', 'Auto Equipar', 'Orar']) assert.equal(c(n)?.tipo, 'util', n);
  for (const n of ['Evoluir', 'Equipar', 'Vender', 'Resetar atributos', 'Desmontar tudo', 'Coletar por 50 diamantes', 'Loja', 'Sair', 'Guilda', 'Chat']) assert.equal(c(n), null, n);
  assert.equal(c('Missões')?.tipo, 'secao');
  assert.equal(c('Ranking', { menu: true })?.tipo, 'secao');
  assert.equal(c('OK', { modal: 'Você ganhou 10 de ouro' })?.tipo, 'fechar');
  assert.equal(c('OK', { modal: 'Resetar atributos?' }), null);
  assert.equal(c('X', { modal: 'Resetar atributos?' })?.tipo, 'fechar');
  const h = 3600000;
  assert.equal(notaSecao({ visitas: 3, ganhos: 0, ultima: 0 }, h), -1);
  assert.ok(notaSecao({ visitas: 3, ganhos: 0, ultima: 0 }, 4 * h) > 0);
  assert.ok(notaSecao({ visitas: 3, ganhos: 3, ultima: 0 }, h) > notaSecao({ visitas: 3, ganhos: 1, ultima: 0 }, h));
});

test('piloto: nomes reais do Leveling Idle 2D', () => {
  const o = { objetivos: ['coletar', 'missoes', 'equipar', 'evoluir', 'batalhar'], evitar: [], sempre: [] };
  const c = (nome, x) => classificar(d({ nome, proprio: nome, modal: '', ...x }), 'https://jogo.com/', o);
  for (const n of ['Reivindicar tudo', 'Resgatar', 'Resgatar tudo (4)', 'Coletar tudo (2)', 'Equipar melhores']) assert.equal(c(n)?.tipo, 'util', n);
  for (const n of ['Correio', 'Expedições', 'Exército', 'Coleções', 'Recompensas Diárias']) assert.equal(c(n, { menu: true })?.tipo, 'secao', n);
  for (const n of ['Redefinir atributos', 'Redefinir talentos', 'Renomear Personagem', 'Desafiar para duelo', 'Cancelar evento', 'Mercado', 'Loja', 'Wiki', 'Discord', 'Sair', 'Configurações', 'Instalar app']) assert.equal(c(n, { menu: true }), null, n);
});
