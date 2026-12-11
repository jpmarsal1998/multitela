'use strict';
// Atualização automática: consulta as "Releases" do GitHub (configuradas em
// package.json -> build.publish), baixa a versão nova em segundo plano e
// instala quando o usuário clica em "Reiniciar e atualizar" (ou ao fechar o app).
const { app } = require('electron');

let getWin = () => null;
let autoUpdater = null;
let status = { state: 'idle', version: app.getVersion(), text: '' };
const FEED = { provider: 'github', owner: 'jpmarsal1998', repo: 'multitela' };
const CHECK_EVERY_MS = 3 * 60 * 60 * 1000; // a cada 3 horas

function send(next) {
  status = { ...status, ...next, version: app.getVersion() };
  const win = getWin();
  if (win && !win.isDestroyed()) win.webContents.send('update', status);
}

function start(winGetter) {
  getWin = winGetter;
  const win = getWin();
  // Reenvia o estado quando a interface termina de carregar.
  win?.webContents.on('did-finish-load', () => send({}));

  if (!app.isPackaged) {
    send({ state: 'dev', text: 'Modo desenvolvimento (sem atualização)' });
    return;
  }
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    send({ state: 'portable', text: 'Versão portátil: instale pelo instalador para receber atualizações' });
    return;
  }
  ({ autoUpdater } = require('electron-updater'));
  // Onde ficam as versões (igual a build.publish do package.json). Fica fixo aqui
  // para funcionar também na versão .zip, que não traz o app-update.yml.
  autoUpdater.setFeedURL(FEED);
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => send({ state: 'checking', text: 'Procurando atualização…' }));
  autoUpdater.on('update-not-available', () => send({ state: 'latest', text: '' }));
  autoUpdater.on('update-available', (info) => send({ state: 'downloading', next: info.version, percent: 0, text: `Baixando versão ${info.version}…` }));
  autoUpdater.on('download-progress', (p) => send({ state: 'downloading', percent: Math.round(p.percent), text: `Baixando ${status.next || ''}… ${Math.round(p.percent)}%` }));
  autoUpdater.on('update-downloaded', (info) => send({ state: 'ready', next: info.version, text: `Versão ${info.version} pronta` }));
  autoUpdater.on('error', (err) => {
    // Erro de rede numa verificação automática não incomoda; só mostra se foi pedido.
    send({ state: status.manual ? 'error' : 'latest', text: status.manual ? 'Não foi possível verificar: ' + shortError(err) : '' });
  });
  setTimeout(() => check(false), 10 * 1000);
  setInterval(() => check(false), CHECK_EVERY_MS);
}

function shortError(err) {
  const msg = String(err?.message || err || '');
  if (/404|Cannot find latest|No published versions/i.test(msg)) return 'nenhuma versão publicada ainda';
  if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|net::/i.test(msg)) return 'sem internet';
  return msg.split('\n')[0].slice(0, 80);
}

function check(manual) {
  if (!autoUpdater) { send({}); return; }
  if (status.state === 'downloading' || status.state === 'ready') { send({}); return; }
  status.manual = !!manual;
  autoUpdater.checkForUpdates().catch(() => { /* tratado no evento "error" */ });
}

function install() {
  if (autoUpdater && status.state === 'ready') autoUpdater.quitAndInstall(true, true);
}

module.exports = { start, check, install };
