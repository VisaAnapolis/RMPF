// tests/ocorrencia-decisao.test.js — deferir/indeferir ocorrência (RN-OCR-007)
// sobre o código real de js/firestore.js e o Firestore falso em memória.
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
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.fetch = async () => ({ ok: true, text: async () => 'data,descricao\n' });
for (const f of ['js/utils.js', 'js/calculo.js', 'js/firestore.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(RAIZ, f), 'utf8'), { filename: f });
}

let db;
beforeEach(() => { db = new fake.FakeFirestore(); window.db = db; });

// 10/12/2026 (qui) a 14/12/2026 (seg): 3 dias úteis.
function semear(id, status = 'pendente') {
  db.semear('ocorrencias', id, { fiscal_email: 'ana@t', fiscal_nome: 'Ana', tipo: 'luto', mes: 12, ano: 2026,
    data_inicio: '2026-12-10', data_fim: '2026-12-14', status });
}
const ocr = id => ({ id, ...db.todos('ocorrencias').find(o => o.id === id) });
const manuais = () => db.todos('manuais');

test('registro repetido: o segundo deferimento é recusado e nada é gravado', async () => {
  semear('o1'); semear('o2');
  assert.deepEqual(await db_aceitarOcorrencia(ocr('o1')), { ok: true });
  assert.equal(manuais().length, 3);
  assert.deepEqual(await db_aceitarOcorrencia(ocr('o2')), { ok: false, motivo: 'ja_pontuada', dia: '2026-12-10' });
  assert.equal(manuais().length, 3);
  assert.equal(ocr('o2').status, 'pendente');
});

test('deferir de novo a mesma ocorrência não repete; deferimento interrompido é completado', async () => {
  semear('o1');
  await db_aceitarOcorrencia(ocr('o1'));
  assert.deepEqual(await db_aceitarOcorrencia(ocr('o1')), { ok: false, motivo: 'ja_deferida' });
  assert.equal(manuais().length, 3);

  await db_deleteManual(manuais()[0].id);
  await db_updateOcorrencia('o1', { status: 'pendente' });
  assert.equal((await db_aceitarOcorrencia(ocr('o1'))).ok, true);
  assert.deepEqual(manuais().map(m => m.data).sort(), ['2026-12-10', '2026-12-11', '2026-12-14']);
  assert.equal(ocr('o1').status, 'aceito');
});

test('indeferir a deferida: pede confirmação, exclui só os pontos dela e permite deferir de novo', async () => {
  semear('o1');
  db.semear('manuais', 'insp', { fiscal_email: 'ana@t', mes: 12, ano: 2026, data: '2026-12-02', status: 'aceito', pontos: 48 });
  await db_aceitarOcorrencia(ocr('o1'));
  const p = await db_indeferirOcorrencia(ocr('o1'), {});
  assert.equal(p.motivo, 'confirmar');
  assert.equal(p.qtd, 3);
  assert.ok(p.pontos > 0);
  assert.equal(manuais().length, 4);
  assert.equal(ocr('o1').status, 'aceito');

  assert.deepEqual(await db_indeferirOcorrencia(ocr('o1'), { confirmado: true, obsAdmin: 'x' }), { ok: true, retirados: 3 });
  assert.deepEqual(manuais().map(m => m.id), ['insp']);
  assert.equal(ocr('o1').status, 'recusado');
  assert.equal(ocr('o1').obs_admin, 'x');
  assert.equal((await db_aceitarOcorrencia(ocr('o1'))).ok, true);
  assert.equal(manuais().length, 4);
});

test('indeferir: pendente vai direto; com pontos em competência fechada é recusado', async () => {
  semear('o1');
  assert.deepEqual(await db_indeferirOcorrencia(ocr('o1'), {}), { ok: true, retirados: 0 });
  await db_aceitarOcorrencia(ocr('o1'));
  await db_saveFechamento('ana@t', 12, 2026, {});
  assert.deepEqual(await db_indeferirOcorrencia(ocr('o1'), { confirmado: true }),
    { ok: false, motivo: 'competencia_fechada', mes: 12, ano: 2026 });
  assert.equal(manuais().length, 3);
  assert.equal(ocr('o1').status, 'aceito');
});
