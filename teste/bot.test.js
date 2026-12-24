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

