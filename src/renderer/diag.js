'use strict';
/* global multitela */
// Janela "Desempenho": mostra o gargalo em português claro, atualizando sozinha.
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const mb = (n) => (n >= 1024 ? (n / 1024).toFixed(1).replace('.', ',') + ' GB' : n + ' MB');
let state = null;
let memory = null;

function kpi(id, value, pct, level) {
  const k = $(id);
  k.querySelector('b').textContent = value;
  k.querySelector('i').style.width = Math.max(0, Math.min(100, pct)) + '%';
  k.className = 'kpi ' + (level || '');
}

function render() {
  if (!memory || !memory.diag) return;
  const d = memory.diag;
  const seen = d.seen || [];
  const fpsSeen = seen.map((id) => memory.fps?.[id]).filter((x) => x > 0);
  const avg = fpsSeen.length ? Math.round(fpsSeen.reduce((a, b) => a + b, 0) / fpsSeen.length) : 0;
  const target = Math.min(60, d.monitorHz || 60);
  kpi('kFps', avg ? String(avg) : '—', avg / (d.monitorHz || 60) * 100, avg && avg < target * 0.6 ? 'bad' : avg && avg < target * 0.85 ? 'warn' : '');
  const cpu = Math.round(memory.cpu || 0);
  const cpuPc = Math.min(100, cpu); // já é do PC todo (igual ao Gerenciador de Tarefas)
  kpi('kCpu', Math.round(cpuPc) + '%', cpuPc, cpuPc >= 90 ? 'bad' : cpuPc >= 70 ? 'warn' : '');
  kpi('kGpu', d.gpuCpu + '%', d.gpuCpu, d.gpuCpu >= 80 ? 'bad' : d.gpuCpu >= 60 ? 'warn' : '');
  kpi('kRam', mb(memory.total || 0), 0, '');

  // O que está segurando o FPS, em uma frase.
  const g = d.gpu;
  const hw = g ? String(g.status?.gpu_compositing || '').startsWith('enabled') : true;
  let v = 'Tudo dentro do normal.';
  let bad = false;
  if (!hw) { v = 'A placa de vídeo não está sendo usada: os jogos estão sendo desenhados pelo processador. Atualize o driver ou ligue "Forçar placa de vídeo" nas configurações.'; bad = true; }
  else if (d.gpuCpu >= 80) { v = 'Gargalo: o processo de vídeo do Chrome está no limite (ele monta a imagem de todas as telas). Menos telas aparecendo, FPS menor ou "Leve nos escondidos" ajudam.'; bad = true; }
  else if (d.tabMax >= 85) { v = 'Gargalo: um dos jogos sozinho está usando um núcleo inteiro do processador. Tente o modo leve nessa conta.'; bad = true; }
  else if (cpuPc >= 85) { v = 'O processador do PC está quase no limite. Coloque contas em espera ou use o modo leve.'; bad = true; }
  else if (avg && avg < target * 0.85) { v = 'FPS abaixo do esperado sem um gargalo claro. Veja os detalhes abaixo.'; bad = true; }
  $('verdict').textContent = v;
  $('verdict').className = 'verdict' + (bad ? ' warn' : '');

  const rows = [];
  if (g) rows.push(['Placa de vídeo', (g.device || g.vendor || g.renderer || 'desconhecida')]);
  rows.push(['Aceleração da placa', hw ? 'ligada' : 'DESLIGADA', hw ? '' : 'bad']);
  rows.push(['Processo de vídeo', `${d.gpuCpu}% de 1 núcleo`, d.gpuCpu >= 80 ? 'bad' : '']);
  rows.push(['Jogo mais pesado', `${d.tabMax}% de 1 núcleo`, d.tabMax >= 85 ? 'bad' : '']);
  rows.push(['Todos os jogos', `${d.tabsCpu}% (de ${d.cores * 100}%)`]);
  rows.push(['Interface do app', `${d.browserCpu}% de 1 núcleo`, d.browserCpu >= 80 ? 'bad' : '']);
  rows.push(['Monitor', `${d.monitorHz} Hz`]);
  if (fpsSeen.length) rows.push(['FPS das telas visíveis', `mín ${Math.min(...fpsSeen)} · máx ${Math.max(...fpsSeen)}`]);
  if (d.gpuCrashes) rows.push(['Travamentos do vídeo', String(d.gpuCrashes), 'bad']);
  $('rows').replaceChildren(...rows.map(([k, val, cls]) => { const r = el('div', 'drow ' + (cls || '')); r.append(el('span', null, k), el('b', null, val)); return r; }));

  if (!state) return;
  const open = state.sites.filter((s) => state.running.includes(s.id));
  $('accts').querySelector('tbody').replaceChildren(...open.map((s) => {
    const tr = el('tr');
    const f = memory.fps?.[s.id] || 0;
    const name = el('td', null, s.name);
    if (!seen.includes(s.id)) name.append(' ', el('small', null, s.light ? '(leve)' : '(escondida)'));
    const fc = el('td', f && seen.includes(s.id) && f < target * 0.6 ? 'low' : '', f ? String(f) : '—');
    tr.append(name, fc, el('td', null, memory.perSite?.[s.id] ? mb(memory.perSite[s.id]) : '—'));
    return tr;
  }));
}

multitela.on('state', (s) => { state = s; render(); });
multitela.on('memory', (m) => { memory = m; render(); });
