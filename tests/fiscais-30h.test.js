// tests/fiscais-30h.test.js — regra dos fiscais de 30 h (RN-PTS-009).
// Etapa 1 (dez/2026): conferência da lista fixa × campo `turno` do cadastro.
// A função só compara; o cálculo do fator 40/30 segue como estava.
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

const comparar = window.compararFiscais30h;
const U = (id, nome, turno, extra) => ({ id, nome, turno, grupo: 'Fiscal', perfil: 'Fiscal', ...extra });

test('conferência: cadastro igual à lista fixa (ignora maiúsculas e espaços)', () => {
  const r = comparar(
    [U('ana', 'Ana', 'mat30'), U('bia', 'Bia', 'vesp30'), U('caio', 'Caio', 'f40')],
    new Set(['ANA ', 'bia']));
  assert.equal(r.iguais, true);
  assert.deepEqual(r.cadastro30h.map(i => i.nome), ['Ana', 'Bia']);
  assert.equal(r.totalLista, 2);
  assert.equal(r.soLista.length + r.soCadastro.length, 0);
});

test('conferência: aponta quem está só na lista e quem está só no cadastro', () => {
  const r = comparar(
    [U('ana', 'Ana', 'f40'), U('bia', 'Bia', 'vesp30', { grupo: 'Administrador' }), U('davi', 'Davi')],
    ['ana', 'zeca', 'davi']);
  assert.equal(r.iguais, false);
  assert.deepEqual(r.soLista.map(i => [i.email, i.semCadastro, i.turno]),
    [['ana', false, 'f40'], ['davi', false, ''], ['zeca', true, '']]);
  assert.deepEqual(r.soCadastro.map(i => [i.nome, i.grupo]), [['Bia', 'Administrador']]);
});

test('conferência: listas vazias não quebram', () => {
  const r = comparar([], []);
  assert.equal(r.iguais, true);
  assert.equal(r.cadastro30h.length, 0);
  assert.equal(comparar(null, null).iguais, true);
});

test('fator 40/30 continua como antes (a conferência não entra no cálculo)', () => {
  const [um] = [...window.FISCAIS_30H];
  assert.equal(window.pontosComFator30h(48, um, true), 64);
  assert.equal(window.pontosComFator30h(48, um.toUpperCase(), true), 64);
  assert.equal(window.pontosComFator30h(48, um, false), 48);
  assert.equal(window.pontosComFator30h(48, 'ninguem', true), 48);
});
