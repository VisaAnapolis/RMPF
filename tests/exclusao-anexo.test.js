// tests/exclusao-anexo.test.js — excluir lançamento manual apaga o arquivo do
// anexo no Storage SÓ se nenhum outro lançamento o usa (js/firestore.js:
// deleteManual, deleteLancamentosDia, apagarAnexosSemUso). Antes de dez/2026 a
// exclusão deixava o arquivo órfão no Storage.
//
// Rodar: node --test tests/*.test.js

'use strict';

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
for (const f of ['js/utils.js', 'js/calculo.js', 'js/firestore.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(RAIZ, f), 'utf8'), { filename: f });
}
console.info = _info;

let db, apagados, falhar;
beforeEach(() => {
  db = new fake.FakeFirestore(); window.db = db;
  apagados = []; falhar = null;
  firebase.storage = () => ({ ref: p => ({ delete: async () => {
    if (falhar) { const e = new Error('x'); e.code = falhar; throw e; }
    apagados.push(p);
  } }) });
});

test('lançamento com anexo exclusivo: documento e arquivo saem', async () => {
  db.semear('manuais', 'm1', { anexo_path: 'anexos/m1/a.pdf', anexo_bytes: 10 });
  await db_deleteManual('m1');
  assert.equal((await db.collection('manuais').doc('m1').get()).exists, false);
  assert.deepEqual(apagados, ['anexos/m1/a.pdf']);
});

test('arquivo usado por outro lançamento: fica no Storage', async () => {
  db.semear('manuais', 'm1', { anexo_path: 'anexos/m1/a.pdf' });
  db.semear('manuais', 'm2', { anexo_path: 'anexos/m1/a.pdf' });
  await db_deleteManual('m1');
  assert.deepEqual(apagados, []);
});

test('sem anexo, ou falha no Storage: a exclusão do lançamento vale assim mesmo', async () => {
  db.semear('manuais', 'm1', { status: 'rascunho' });
  await db_deleteManual('m1');
  assert.deepEqual(apagados, []);
  db.semear('manuais', 'm2', { anexo_path: 'anexos/m2/b.jpg' });
  falhar = 'storage/unauthorized';
  await db_deleteManual('m2');
  assert.equal((await db.collection('manuais').doc('m2').get()).exists, false);
});

test('exclusão dos lançamentos de um dia: apaga os anexos sem outro uso', async () => {
  const base = { fiscal_email: 'ana@t', mes: 12, ano: 2026, data: '2026-12-05' };
  db.semear('manuais', 'd1', { ...base, anexo_path: 'anexos/d1/x.pdf' });
  db.semear('manuais', 'd2', { ...base });
  db.semear('manuais', 'o1', { fiscal_email: 'bia@t', mes: 12, ano: 2026, data: '2026-12-05', anexo_path: 'anexos/o1/y.pdf' });
  const n = await deleteLancamentosDia('ana@t', '2026-12-05');
  assert.equal(n, 2);
  assert.deepEqual(apagados, ['anexos/d1/x.pdf']);
});
