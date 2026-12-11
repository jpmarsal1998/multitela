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
      // Ainda cedo para o próximo quadro: espera o próximo ciclo do monitor.
      if (ts - last < min - 1) { scheduled = true; raf(pump); return; }
    }
    last = ts;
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

function setFps(n) {
  webFrame.executeJavaScript(`window.__mtFps = ${Number(n) || 0};`).catch(() => {});
}

let fps = 0;
try { fps = ipcRenderer.sendSync('mt:fps'); } catch (_) { /* sem limite */ }
webFrame.executeJavaScript(`window.__mtFps = ${Number(fps) || 0};` + LIMITER).catch(() => {});
ipcRenderer.on('mt:fps', (_e, n) => setFps(n));
