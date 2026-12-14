// tests/acao-log.test.js
// Registro de ações gerenciais (rmpf_logs_acoes) — js/firestore.js e
// js/fechamento.js sobre o Firestore falso. Rodar: `node --test tests/`.
//
// Cobertura: uma linha por decisão de documento (homologar, devolver,
// devolver à fila, autorizar 3º fiscal), fechar e reabrir competência; autor
// = sessão (window.currentUser); sem sessão nada é gravado; decisão que falha
// na transação não gera linha.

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
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.fetch = async () => { throw new Error('fetch inesperado'); };
const _info = console.info, _warn = console.warn;
console.info = () => {}; console.warn = () => {};
for (const f of ['js/utils.js', 'js/calculo.js', 'js/firestore.js', 'js/fechamento.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(RAIZ, f), 'utf8'), { filename: f });
}
console.info = _info; console.warn = _warn;

const GESTORA = { email: 'Chefe@T', nome: 'Maria Chefe', perfil: 'Administrador' };
const ANA = { email: 'ana@t', nome: 'Ana Alves', perfil: 'Fiscal' };

let db;
const tick = () => new Promise(r => setTimeout(r, 5));
const acoes = () => db.todos('rmpf_logs_acoes');
beforeEach(() => {
  db = new fake.FakeFirestore(); window.db = db;
  window.currentUser = { ...GESTORA };
  db.semear('usuarios', ANA.email, { ...ANA });
});

function semearManual(id, extra) {
  db.semear('manuais', id, {
    fiscal_email: ANA.email, fiscal_nome: ANA.nome, mes: 12, ano: 2026, data: '2026-12-03',
    controle: '000123', documento: 'TI 4521', status: 'enviado', pontos: 30, revisao_fiscal: 0, ...extra,
  });
}
const item = (id, status, patch) => ({ id, esperado: { status, revisao_fiscal: 0 }, patch });

test('homologar: uma linha por documento, com autor, fiscal, competência e pontos', async () => {
  semearManual('m1'); semearManual('m2', { fiscal_email: 'bruno@t', fiscal_nome: 'Bruno Braga' });
  await window.db_decidirManuais([
    item('m1', 'enviado', { status: 'aceito', pontos_homologado: 30 }),
    item('m2', 'enviado', { status: 'aceito', pontos_homologado: 15 }),
  ]);
  await tick();
  const l = acoes();
  assert.equal(l.length, 1);
  assert.equal(l[0].acao, 'homologar');
  assert.equal(l[0].email, 'chefe@t');           // normalizado (rules: == token.email)
  assert.equal(l[0].nome, 'Maria Chefe');
  assert.equal(l[0].perfil, 'Administrador');
  assert.equal(l[0].fiscal_nome, 'Ana Alves, Bruno Braga');
  assert.equal(l[0].fiscal_email, '');           // mais de um fiscal no documento
  assert.equal(l[0].mes, 12); assert.equal(l[0].ano, 2026);
  assert.equal(l[0].referencia, '000123 · TI 4521');
  assert.equal(l[0].detalhe, '45 ponto(s)');
  assert.equal(l[0].qtd, 2);
  assert.equal(l[0].automatica, false);
  assert.ok(l[0].timestamp && typeof l[0].timestamp.toMillis === 'function');
});

test('devolver guarda o motivo; devolver à fila guarda a situação anterior', async () => {
  semearManual('m1');
  await window.db_decidirManuais([item('m1', 'enviado', { status: 'recusado', motivo_recusa: 'Documento insuficiente' })]);
  await window.db_decidirManuais([item('m1', 'recusado', { status: 'enviado' })]);
  await tick();
  const l = acoes().sort((a, b) => a.acao.localeCompare(b.acao));
  assert.deepEqual(l.map(x => x.acao), ['devolver', 'devolver_fila']);
  assert.equal(l[0].detalhe, 'Documento insuficiente');
  assert.equal(l[0].fiscal_email, 'ana@t');
  assert.equal(l[1].detalhe, 'estava: recusado');
});

test('autorizar 3º fiscal: manual, em lote e automática', async () => {
  semearManual('m1', { status: 'pendente' }); semearManual('m2', { status: 'pendente' }); semearManual('m3', { status: 'pendente' });
  await window.db_decidirManuais([item('m1', 'pendente', { status: 'enviado', terceiro_autorizado: true })]);
  await window.db_decidirManuais([item('m2', 'pendente', { status: 'enviado', terceiro_autorizado: true, terceiro_liberacao: 'lote' })]);
  await window.db_decidirManuais([item('m3', 'pendente', { status: 'enviado', terceiro_autorizado: true, terceiro_liberacao: 'automatica' })]);
  await tick();
  const l = acoes();
  assert.equal(l.length, 3);
  assert.ok(l.every(x => x.acao === 'autorizar_terceiro'));
  assert.equal(l.filter(x => x.automatica).length, 1);
  assert.equal(l.filter(x => x.detalhe === 'liberação em lote').length, 1);
});

test('decisão barrada na transação (lançamento alterado) não gera linha', async () => {
  semearManual('m1', { revisao_fiscal: 2 });
  await assert.rejects(window.db_decidirManuais([item('m1', 'enviado', { status: 'aceito', pontos_homologado: 30 })]),
    e => e.code === 'LANCAMENTO_ALTERADO');
  await tick();
  assert.equal(acoes().length, 0);
});

test('sem sessão (robô/teste) nada é gravado, e a decisão vale do mesmo jeito', async () => {
  window.currentUser = undefined;
  semearManual('m1');
  await window.db_decidirManuais([item('m1', 'enviado', { status: 'aceito', pontos_homologado: 30 })]);
  await tick();
  assert.equal(acoes().length, 0);
  assert.equal(db.todos('manuais')[0].status, 'aceito');
});

test('fechar e reabrir competência: a reabertura guarda quem tinha fechado', async () => {
  semearManual('m1', { status: 'aceito', pontos_homologado: 30 });
  const f = await window.fecharCompetenciaFiscal({ ...ANA }, 12, 2026, { usuario: GESTORA, obs: 'ok' });
  assert.equal(f.status, 'fechado');
  window.currentUser = { email: 'outro@t', nome: 'João Outro', perfil: 'Administrador' };
  const r = await window.reabrirCompetenciaFiscal({ ...ANA }, 12, 2026);
  assert.equal(r.status, 'reaberto');
  await tick();
  const l = acoes();
  const fe = l.find(x => x.acao === 'fechar'), re = l.find(x => x.acao === 'reabrir');
  assert.equal(l.length, 2);
  assert.equal(fe.email, 'chefe@t'); assert.equal(fe.fiscal_email, 'ana@t'); assert.equal(fe.mes, 12);
  assert.equal(re.email, 'outro@t'); assert.equal(re.detalhe, 'fechada por Maria Chefe');
});
