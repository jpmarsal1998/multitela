'use strict';
// Trava do bot: decide em código, antes de cada clique, sem depender do Claude.
// O bot nunca compra nem vende (market, NPC, loja, dinheiro real).
const PROIBIDO =
  /market|mercad|\bcompr(a|ar|e|as)\b|\bvend(a|er|e|as)\b|leil(ao|oes)|auction|\btrade|\bnegoci|\bbuy|\bsell|\bpix\b|checkout|pagamento|payment|recarga|\bexcluir conta|\bdeletar conta/;
const SAIDA = /^(x|×|✕|✖|fechar|cancelar|voltar|nao|sair|close|cancel|back|no)$/;

// Também é enviada para dentro da página (confirm do jogo): não pode usar nada de fora dela.
function normalizar(s) {
  return String(s == null ? '' : s)
    .replace(/([a-z])([A-Z])/g, '$1 $2') // btnBuy -> btn Buy
    .replace(/[_\-./?=&#]+/g, ' ')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}
const proibido = (s) => PROIBIDO.test(normalizar(s));

const semWww = (h) => String(h || '').toLowerCase().replace(/^www\./, '');
function mesmoSite(url, base) {
  try {
    const a = semWww(new URL(url).hostname), b = semWww(new URL(base).hostname);
    return a === b || a.endsWith('.' + b);
  } catch (_) { return false; }
}

// Motivo do bloqueio, ou null se o clique é permitido.
function motivoBloqueio(d, urlDoJogo) {
  if (d.senha) return 'campo de senha';
  if (/^https?:/.test(d.href) && !mesmoSite(d.href, urlDoJogo)) return 'link para outro site';
  if (proibido(d.href)) return 'leva ao market/compra/venda';
  if (SAIDA.test(normalizar(d.nome)) || /^[×✕✖]$/.test(d.nome.trim())) return null;
  if (!d.nome.trim()) return 'sem nome: não dá para confirmar o que faz';
  if (proibido(d.proprio)) return 'market/compra/venda';
  if (proibido(d.contexto)) return 'dentro de uma tela de market/compra/venda';
  if (proibido(d.url)) return 'a página aberta é de market/compra/venda';
  return null;
}

// Segunda camada: requisições feitas durante a rodada do bot.
function requisicaoProibida(metodo, url) {
  let u;
  try { u = new URL(url); } catch (_) { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  if (/\.(js|css|png|jpe?g|gif|webp|svg|woff2?|mp3|ogg)$/i.test(u.pathname)) return false;
  const alvo = u.pathname + u.search;
  return metodo === 'GET' ? /\b(buy|sell|comprar|vender)\b/.test(normalizar(alvo)) : proibido(alvo);
}

module.exports = { PROIBIDO, normalizar, proibido, mesmoSite, motivoBloqueio, requisicaoProibida };
