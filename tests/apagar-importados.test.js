// tests/apagar-importados.test.js — o botão "Apagar Lançamentos Importados
// (VISA)" da Parametrização (js/firestore.js: deleteImportadosMes) apaga SÓ os
// lançamentos importados do VISA ("visa_…") do mês. Os do SIM ("sim_…"),
// aposentado na v1.59.0, ficam como histórico (v1.59.1), assim como os
// lançamentos feitos pelos fiscais.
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
console.info = _info; console.warn = _warn;

let db;
beforeEach(() => { db = new fake.FakeFirestore(); window.db = db; });

async function existe(id) {
  return (await db.collection('manuais').doc(id).get()).exists;
}

test('apaga só os do VISA do mês; SIM e lançamentos dos fiscais ficam', async () => {
  db.semear('manuais', 'visa_123_fiscal', { mes: 11, ano: 2026, origem: 'visa_csv' });
  db.semear('manuais', 'sim_456_fiscal',  { mes: 11, ano: 2026, origem: 'sim_csv', status: 'enviado' });
  db.semear('manuais', 'manual1',         { mes: 11, ano: 2026 });
  db.semear('manuais', 'visa_999_fiscal', { mes: 10, ano: 2026, origem: 'visa_csv' });

  const total = await db_deleteImportadosMes(11, 2026);

  assert.equal(total, 1);
  assert.equal(await existe('visa_123_fiscal'), false);
  assert.equal(await existe('sim_456_fiscal'), true);
  assert.equal(await existe('manual1'), true);
  assert.equal(await existe('visa_999_fiscal'), true, 'outro mês não é tocado');
});

test('funções de leitura do SIM não existem mais', () => {
  for (const nome of ['db_getSIMManual', 'db_upsertSIMManual', 'db_acquireSimImportLock',
    'db_releaseSimImportLock', 'db_getOrdensServicoConcluidas', 'db_getMaxUpdatedOrdemServico']) {
    assert.equal(typeof window[nome], 'undefined', nome);
  }
});
