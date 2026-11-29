// tests/visa-auto-import-360.test.js
// A revalidação disparada pelo Lançamento 360 (js/visa-auto-import.js) não pode
// depender dos SHAs dos CSVs no GitHub: o 360 grava direto no Firestore.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';
const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');

function el() {
  return {
    style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} },
    innerHTML: '', textContent: '', appendChild() {}, remove() {},
    setAttribute() {}, querySelector: () => el(),
  };
}

// Carrega o módulo num contexto isolado com os stubs informados.
function carregar(stubs) {
  const ctx = {
    console: { warn() {}, info() {}, log() {} },
    setTimeout: (fn) => 0, clearTimeout() {}, setInterval: () => 0,
    document: { getElementById: () => el(), createElement: () => el(), body: el() },
    ...stubs,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(RAIZ, 'js/visa-auto-import.js'), 'utf8'), ctx);
  return ctx;
}

const ADMIN = { perfil: 'Administrador', email: 'adm@x', nome: 'Adm' };
let chamadas;

function stubsBase(extra) {
  chamadas = { revalidar: 0, importar: 0, patches: [] };
  return {
    db_getProximaCompetencia: async () => ({ mes: 11, ano: 2026 }),
    visaMesAberto: () => true,
    db_getTodosFiscais: async () => [],
    importarInspecoesVISA: async () => { chamadas.importar++; return {}; },
    revalidarMesVISA: async () => { chamadas.revalidar++; return { reabertos_incompat: 0 }; },
    db_getImportState: async () => ({ insp360_rev: 100, visa: { blob_shas: { 'data/inspecoes.csv': 'a' }, mes: 11, ano: 2026 } }),
    db_setImportState: async (p) => { chamadas.patches.push(p); },
    db_getRevisaoInsp360: async () => 200,
    fetchGitHubDirBlobShas: async () => { throw new Error('401'); },
    fetchGitHubFileCommitSha: async () => { throw new Error('401'); },
    ...extra,
  };
}

beforeEach(() => { chamadas = null; });

test('GitHub indisponível + 360 mudou → revalida e grava a marca', async () => {
  const w = carregar(stubsBase());
  await w.verificarEImportarVISA(ADMIN);
  assert.equal(chamadas.revalidar, 1);
  assert.equal(chamadas.importar, 0);
  assert.equal(chamadas.patches.length, 1);
  assert.equal(chamadas.patches[0].insp360_rev, 200);
  assert.equal(chamadas.patches[0].visa, undefined, 'não carimba SHAs que não foram apurados');
  assert.equal(chamadas.patches[0].runs.at(-1).tipo, 'revalida_360');
});

test('GitHub indisponível + 360 sem mudança → não faz nada', async () => {
  const w = carregar(stubsBase({ db_getRevisaoInsp360: async () => 100 }));
  await w.verificarEImportarVISA(ADMIN);
  assert.equal(chamadas.revalidar, 0);
  assert.equal(chamadas.importar, 0);
  assert.equal(chamadas.patches.length, 0);
});

test('CSVs sem mudança + 360 mudou → só revalida (comportamento anterior mantido)', async () => {
  const w = carregar(stubsBase({ fetchGitHubDirBlobShas: async () => ({ 'data/inspecoes.csv': 'a' }) }));
  await w.verificarEImportarVISA(ADMIN);
  assert.equal(chamadas.revalidar, 1);
  assert.equal(chamadas.importar, 0);
});

test('CSVs mudaram → importação completa, com a marca do 360', async () => {
  const w = carregar(stubsBase({ fetchGitHubDirBlobShas: async () => ({ 'data/inspecoes.csv': 'b' }) }));
  await w.verificarEImportarVISA(ADMIN);
  assert.equal(chamadas.importar, 1);
  assert.equal(chamadas.revalidar, 0);
  assert.equal(chamadas.patches[0].insp360_rev, 200);
  assert.equal(chamadas.patches[0].visa.blob_shas['data/inspecoes.csv'], 'b');
});

test('não administrador → nada roda', async () => {
  const w = carregar(stubsBase());
  await w.verificarEImportarVISA({ perfil: 'Fiscal' });
  assert.equal(chamadas.revalidar, 0);
  assert.equal(chamadas.importar, 0);
});
