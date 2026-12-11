'use strict';
// Acesso ao MultiTela com usuário e senha (Supabase Auth).
// - Os usuários são criados por você no painel do Supabase (Authentication → Users).
// - O app guarda só o "token de sessão" criptografado (nunca a senha).
// - A cada 30 min confere se o usuário ainda existe / não foi bloqueado.
// - Sem internet: continua liberado por até 3 dias desde a última conferência.
// Se src/auth-config.json não tiver url e anonKey, o login fica desligado.
const fs = require('fs');
const path = require('path');
const { app, net, safeStorage } = require('electron');

const CHECK_MS = 30 * 60 * 1000;
const OFFLINE_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

let config = { url: '', anonKey: '', emailDomain: 'multitela.app' };
try { config = { ...config, ...JSON.parse(fs.readFileSync(path.join(__dirname, 'auth-config.json'), 'utf8')) }; } catch (_) { /* sem login */ }
config.url = String(config.url || '').replace(/\/+$/, '');

const FILE = () => path.join(app.getPath('userData'), 'acesso.json');
const st = { ok: false, user: '', error: '', busy: false };
let refresh = '';       // token de sessão (só em memória se "lembrar" estiver desligado)
let remember = true;
let lastOk = 0;
let timer = null;
let onChange = () => {};

const enabled = () => !!(config.url && config.anonKey);

function enc(t) {
  if (!t) return '';
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(t).toString('base64');
  return 'b64:' + Buffer.from(t).toString('base64');
}
function dec(t) {
  try {
    if (t.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(t.slice(4), 'base64'));
    if (t.startsWith('b64:')) return Buffer.from(t.slice(4), 'base64').toString();
  } catch (_) { /* inválido */ }
  return '';
}
function load() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    st.user = String(d.user || '');
    remember = d.remember !== false;
    refresh = d.refresh ? dec(String(d.refresh)) : '';
    lastOk = Number(d.lastOk) || 0;
  } catch (_) { /* primeira vez */ }
}
function persist() {
  const d = { user: st.user, remember, lastOk, refresh: remember && refresh ? enc(refresh) : '' };
  try { fs.writeFileSync(FILE(), JSON.stringify(d)); } catch (_) { /* disco cheio etc. */ }
}

// "joao" vira "joao@multitela.app" (no Supabase o usuário é criado com esse e-mail).
function toEmail(user) {
  const u = String(user || '').trim().toLowerCase();
  return u.includes('@') ? u : `${u}@${config.emailDomain}`;
}
function showName(email) {
  const e = String(email || '');
  return e.endsWith('@' + config.emailDomain) ? e.slice(0, -(config.emailDomain.length + 1)) : e;
}

async function call(grant, body) {
  const res = await net.fetch(`${config.url}/auth/v1/token?grant_type=${grant}`, {
    method: 'POST',
    // Só "apikey": vale tanto para a chave anon antiga quanto para a nova "publishable".
    headers: { apikey: config.anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  let data = {};
  try { data = await res.json(); } catch (_) { /* resposta vazia */ }
  return { status: res.status, data };
}

function message(status, data) {
  const m = String(data.error_description || data.msg || data.message || data.error || '').toLowerCase();
  if (m.includes('banned')) return 'Acesso bloqueado. Fale com quem te passou o login.';
  if (m.includes('invalid login') || m.includes('invalid_grant') || m.includes('credentials')) return 'Usuário ou senha incorretos.';
  if (m.includes('not confirmed')) return 'Usuário ainda não confirmado no painel.';
  if (status === 429) return 'Muitas tentativas. Espere um minuto.';
  if (status >= 500) return 'Servidor de login fora do ar. Tente de novo.';
  return 'Sessão expirada. Entre de novo.';
}

function accept(data) {
  refresh = String(data.refresh_token || '');
  st.user = showName(data.user && data.user.email);
  st.ok = true; st.error = '';
  lastOk = Date.now();
  persist();
}

function lock(error) {
  st.ok = false; st.error = error || '';
  refresh = '';
  persist();
  onChange();
}

// Confere/renova a sessão. Falha de rede não derruba quem conferiu há menos de 3 dias.
async function check() {
  if (!enabled() || !refresh) return;
  try {
    const { status, data } = await call('refresh_token', { refresh_token: refresh });
    if (status === 200 && data.refresh_token) { accept(data); onChange(); return; }
    if (status >= 500 || status === 429) throw new Error('servidor');
    lock(message(status, data));
  } catch (_) {
    if (Date.now() - lastOk > OFFLINE_GRACE_MS) lock('Sem conexão com o servidor de login há mais de 3 dias.');
  }
}

module.exports = {
  enabled,
  state: () => ({ required: enabled(), ok: !enabled() || st.ok, user: st.user, error: st.error, busy: st.busy, remember }),
  start(cb) {
    onChange = cb || onChange;
    if (!enabled()) return;
    load();
    if (refresh) {
      // Abre liberado na hora se a última conferência foi recente; confere em seguida
      // (sem fazer o app esperar a internet para abrir).
      st.ok = Date.now() - lastOk < OFFLINE_GRACE_MS;
      check();
    }
    clearInterval(timer);
    timer = setInterval(check, CHECK_MS);
  },
  async signIn(user, pass, rememberMe) {
    if (!enabled()) return;
    remember = rememberMe !== false;
    if (!String(user || '').trim() || !pass) { st.error = 'Digite usuário e senha.'; onChange(); return; }
    st.busy = true; st.error = ''; onChange();
    try {
      const { status, data } = await call('password', { email: toEmail(user), password: String(pass) });
      if (status === 200 && data.refresh_token) accept(data);
      else { st.ok = false; st.error = message(status, data); }
    } catch (_) {
      st.ok = false; st.error = 'Sem conexão com o servidor de login.';
    }
    st.busy = false;
    onChange();
  },
  async signOut() {
    if (!enabled()) return;
    const old = refresh;
    lock('');
    if (old) {
      // Avisa o servidor (se não der, tudo bem: o token local já foi apagado).
      try {
        const { data } = await call('refresh_token', { refresh_token: old });
        if (data.access_token) {
          await net.fetch(`${config.url}/auth/v1/logout`, {
            method: 'POST', headers: { apikey: config.anonKey, Authorization: `Bearer ${data.access_token}` }
          });
        }
      } catch (_) { /* offline */ }
    }
  }
};
