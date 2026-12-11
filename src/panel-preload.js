'use strict';
// Roda em cada página de jogo (e iframes) antes do código do jogo.
// Controla quantos quadros por segundo o jogo desenha (requestAnimationFrame)
// e conta os quadros para mostrar o FPS real na barra lateral.
// Não expõe nada do app para a página.
const { ipcRenderer, webFrame } = require('electron');

const LIMITER = `(() => {
  if (window.__mtRaf) return;
  const raf = window.requestAnimationFrame.bind(window);
  const queue = new Map();
  let nextId = 0, scheduled = false, last = 0;
  window.__mtFrames = 0;
  function pump(ts) {
    scheduled = false;
    const fps = window.__mtFps || 0;
    if (fps > 0 && last) {
      const min = 1000 / fps;
      const elapsed = ts - last;
      // Ainda cedo para o próximo quadro: espera o próximo ciclo.
      if (elapsed < min - 0.25) { scheduled = true; raf(pump); return; }
      // Marca-passo: avança exatamente 1 intervalo, para a média bater com o alvo
      // (ex.: 144 num monitor de 240 Hz alterna 1 e 2 ciclos e dá 144, não 120).
      last = elapsed < 2 * min ? last + min : ts;
    } else {
      last = ts;
    }
    window.__mtFrames++;
    const cbs = [...queue.values()];
    queue.clear();
    for (const cb of cbs) { try { cb(ts); } catch (e) { setTimeout(() => { throw e; }); } }
  }
  window.__mtRaf = true;
  window.requestAnimationFrame = function (cb) {
    const id = ++nextId;
    queue.set(id, cb);
    if (!scheduled) { scheduled = true; raf(pump); }
    return id;
  };
  window.cancelAnimationFrame = function (id) { queue.delete(id); };
})();`;

const num = (m) => Math.max(0, Number(m && typeof m === 'object' ? m.fps : m) || 0);
function setFps(m) {
  webFrame.executeJavaScript(`window.__mtFps = ${num(m)};`).catch(() => {});
}

let first = 0;
try { first = ipcRenderer.sendSync('mt:fps'); } catch (_) { /* sem limite */ }
webFrame.executeJavaScript(`window.__mtFps = ${num(first)};` + LIMITER).catch(() => {});
ipcRenderer.on('mt:fps', (_e, m) => setFps(m));
