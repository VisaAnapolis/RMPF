// tests/acesso-log.test.js — log histórico de acessos do RMPF (js/acesso-log.js)
// 1 doc em rmpf_logs_paginas por carregamento; 1 doc em rmpf_logs_acesso por
// sessão de navegador (sessionStorage); dispositivo classificado como no VISA.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';
process.env.TZ = 'America/Sao_Paulo';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

const fake = require('../js/fake-firestore.js');
const RAIZ = path.resolve(__dirname, '..');

global.window = global;
global.firebase = fake.firebase;
global.matchMedia = () => ({ matches: false });
let _sessao = new Map();
global.sessionStorage = {
  getItem: k => (_sessao.has(k) ? _sessao.get(k) : null),
  setItem: (k, v) => { _sessao.set(k, String(v)); },
  removeItem: k => { _sessao.delete(k); },
};
global.screen = { width: 1920, height: 1080 };
global.APP_VERSION = '9.9.9';
const UA_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const UA_CEL = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
let _ua = UA_WIN;
Object.defineProperty(global, 'navigator', { configurable: true, get: () => ({ userAgent: _ua, maxTouchPoints: 0 }) });

vm.runInThisContext(fs.readFileSync(path.join(RAIZ, 'js/acesso-log.js'), 'utf8'), { filename: 'js/acesso-log.js' });

// Grupo VISA Administrador + Perfil RMPF Fiscal: o log registra o papel do RMPF.
const FISCAL = { email: 'Ana@Teste', nome: 'Ana Alves', grupo: 'Administrador', perfil: 'Fiscal' };
let db;
beforeEach(() => { db = new fake.FakeFirestore(); _sessao = new Map(); _ua = UA_WIN; });

test('1ª página da sessão grava página + sessão; as seguintes só página', async () => {
  await window.rmpfRegistrarAcessoLog(FISCAL, { db, pagina: 'dashboard.html' });
  await window.rmpfRegistrarAcessoLog(FISCAL, { db, pagina: 'lancamento.html' });
  const pags = db.todos('rmpf_logs_paginas');
  const sess = db.todos('rmpf_logs_acesso');
  assert.equal(pags.length, 2);
  assert.deepEqual(pags.map(p => p.pagina).sort(), ['dashboard.html', 'lancamento.html']);
  assert.equal(sess.length, 1);
  const s = sess[0];
  assert.equal(s.email, 'ana@teste');          // normalizado (rules: == token.email)
  assert.equal(s.nome, 'Ana Alves');
  assert.equal(s.grupo, 'Administrador');
  assert.equal(s.perfil, 'Fiscal');
  assert.equal(pags[0].perfil, 'Fiscal');
  assert.equal(s.pageLast, 'dashboard.html');
  assert.equal(s.appVersion, '9.9.9');
  assert.equal(s.sistemaOperacional, 'Windows');
  assert.equal(s.navegador, 'Chrome');
  assert.equal(s.tipoDispositivo, 'desktop');
  assert.equal(s.modoAcesso, 'Navegador');
  assert.ok(s.timestamp && typeof s.timestamp.toMillis === 'function');
  assert.equal(pags[0].versao, '9.9.9');
  assert.equal(pags[0].dispositivo, 'windows_chrome');
});

test('nova sessão de navegador grava nova sessão', async () => {
  await window.rmpfRegistrarAcessoLog(FISCAL, { db, pagina: 'dashboard.html' });
  _sessao = new Map();
  await window.rmpfRegistrarAcessoLog(FISCAL, { db, pagina: 'dashboard.html' });
  assert.equal(db.todos('rmpf_logs_acesso').length, 2);
});

test('celular Android é classificado como mobile', async () => {
  _ua = UA_CEL;
  await window.rmpfRegistrarAcessoLog(FISCAL, { db, pagina: 'dashboard.html' });
  const s = db.todos('rmpf_logs_acesso')[0];
  assert.equal(s.sistemaOperacional, 'Android');
  assert.equal(s.tipoDispositivo, 'mobile');
});

test('sem e-mail não grava nada e nunca rejeita', async () => {
  await window.rmpfRegistrarAcessoLog({}, { db });
  await window.rmpfRegistrarAcessoLog(null, { db });
  assert.equal(db.todos('rmpf_logs_paginas').length, 0);
  assert.equal(db.todos('rmpf_logs_acesso').length, 0);
});

test('conta em EMAILS_FORA_DO_LOG (desenvolvedor) não grava nada', async () => {
  const fonte = fs.readFileSync(path.join(RAIZ, 'js/acesso-log.js'), 'utf8');
  const m = fonte.match(/EMAILS_FORA_DO_LOG = \[([^\]]+)\]/);
  assert.ok(m, 'lista EMAILS_FORA_DO_LOG não deveria estar vazia');
  const emails = [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  assert.ok(emails.length >= 2, 'contas Master e Fiscal do desenvolvedor');
  for (const email of emails) {
    await window.rmpfRegistrarAcessoLog({ email: email.toUpperCase(), nome: 'Dev', grupo: 'Fiscal' }, { db, pagina: 'dashboard.html' });
  }
  assert.equal(db.todos('rmpf_logs_paginas').length, 0);
  assert.equal(db.todos('rmpf_logs_acesso').length, 0);
});

test('falha do Firestore é engolida', async () => {
  const dbRuim = { collection: () => ({ add: () => Promise.reject(new Error('permission-denied')) }) };
  await window.rmpfRegistrarAcessoLog(FISCAL, { db: dbRuim, pagina: 'x.html' });
});
