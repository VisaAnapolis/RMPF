// tests/homologar-todos.test.js — "Homologar todos" da Conferência (RN-CNF-011)
// Cobre o filtro puro que decide quais lançamentos ficam de fora do lote
// (motivoForaDoLoteHomologacao) e a regra do Plantão Fiscal (zero ponto).
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';
process.env.TZ = 'America/Sao_Paulo';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');

global.window = global;
function el() {
  return {
    style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    innerHTML: '', textContent: '', value: '', hidden: false,
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    remove() {}, setAttribute() {}, getAttribute: () => null, focus() {}, click() {},
    querySelector: () => el(), querySelectorAll: () => [], closest: () => null,
  };
}
global.document = Object.assign(el(), {
  getElementById: () => el(), createElement: () => el(),
  body: el(), documentElement: el(), referrer: '',
});
global.matchMedia = () => ({ matches: false });
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.fetch = async () => ({ ok: false, text: async () => '' });
const _info = console.info, _warn = console.warn;
console.info = () => {}; console.warn = () => {};
vm.runInThisContext(fs.readFileSync(path.join(RAIZ, 'js/utils.js'), 'utf8'), { filename: 'js/utils.js' });
console.info = _info; console.warn = _warn;

const fora = window.motivoForaDoLoteHomologacao;
const base = { id: 'x', status: 'enviado', origem: 'visa_csv', tipo_codigo: 'VIS', pontos: 10 };

test('lançamento enviado comum entra no lote', () => {
  assert.equal(fora(base), null);
  assert.equal(fora({ ...base, origem: 'insp360', insp360_repeticao: 1 }), null);
  assert.equal(fora({ ...base, reaberto_tipo: 'cnae_reclassificado' }), null);
});

test('só "enviado" entra: pendente, aceito, recusado e fechado ficam de fora', () => {
  for (const status of ['pendente', 'aceito', 'recusado', 'fechado', 'homologado', 'rascunho']) {
    assert.match(fora({ ...base, status }), /não está aguardando/);
  }
  assert.ok(fora(null));
});

test('dia de inspeção subsequente (Duração da Inspeção) segue o 1º dia', () => {
  assert.match(fora({ ...base, origem: 'insp360', insp360_repeticao: 2 }), /dia de inspeção subsequente/);
});

test('fora do documento (órfão / fiscal removido) fica de fora', () => {
  assert.match(fora({ ...base, reaberto_tipo: 'orfao' }), /não faz mais parte/);
  assert.match(fora({ ...base, reaberto_tipo: 'fiscal_removido', reaberto_motivo: 'x' }), /não faz mais parte/);
});

test('retornado à conferência por alteração no CVS fica de fora', () => {
  assert.match(fora({ ...base, reaberto_tipo: 'alterado', reaberto_motivo: 'Data alterada' }), /retornou à conferência por alteração no CVS/);
});

test('Plantão Fiscal reconhecido com e sem acento/caixa', () => {
  assert.equal(window.ehOrigemPlantaoFiscal({ motivo_os: 'Plantão Fiscal' }), true);
  assert.equal(window.ehOrigemPlantaoFiscal({ motivo_os: ' PLANTAO FISCAL ' }), true);
  assert.equal(window.ehOrigemPlantaoFiscal({ motivo_os: 'Denúncia' }), false);
  assert.equal(window.ehOrigemPlantaoFiscal({}), false);
});

test('replicação com o valor padrão dá a cada alvo a própria base', () => {
  const doc = { pontos: 10, fiscal_email: 'a@t' };
  assert.equal(window.pontosHomologadosReplicados(doc, 10, { pontos: 6, fiscal_email: 'b@t' }, false), 6);
  assert.equal(window.pontosHomologadosReplicados(doc, 10, { pontos: 0, fiscal_email: 'b@t' }, false), 0);
});
