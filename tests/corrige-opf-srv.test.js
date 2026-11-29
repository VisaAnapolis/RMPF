// tests/corrige-opf-srv.test.js — correção pontual OPF em dia de inspeção → SRV
// Lançamento 360 (js/insp360.js): a mesma inspeção tem de pontuar EXATAMENTE
// igual pela importação do inspecoes.csv (importarInspecoesVISA) e pelo
// cálculo do 360 — os dois usam o mesmo motor (montarAlvosInspecaoVisa /
// regraDiaVistoriaVisa). Também cobre a gravação (inspeção + lançamentos só
// para participantes 360, edição, travas) e as regras de origem 'insp360'.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';
process.env.TZ = 'America/Sao_Paulo';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

const fake = require('../js/fake-firestore.js');
const RAIZ = path.resolve(__dirname, '..');

// ── Ambiente de navegador mínimo (mesmo do visa-import-snapshot.test.js) ──
global.window = global;
global.firebase = fake.firebase;
function el() {
  return {
    style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    innerHTML: '', textContent: '', value: '', hidden: false,
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    remove() {}, setAttribute() {}, getAttribute: () => null, focus() {}, click() {},
    querySelector: () => el(), querySelectorAll: () => [], closest: () => null,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
  };
}
global.document = Object.assign(el(), {
  getElementById: () => el(), createElement: () => el(),
  body: el(), documentElement: el(), referrer: '',
});
global.matchMedia = () => ({ matches: false });
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.fetch = async (url) => {
  if (String(url).endsWith('data/feriados.csv')) {
    return { ok: true, text: async () => fs.readFileSync(path.join(RAIZ, 'data/feriados.csv'), 'utf8') };
  }
  throw new Error(`fetch inesperado: ${url}`);
};
const _setTimeout = global.setTimeout;
global.setTimeout = (fn, ms, ...args) => { const t = _setTimeout(fn, ms, ...args); if (t && t.unref) t.unref(); return t; };
global.Papa = {
  parse(text, opts) {
    opts = opts || {};
    const linhas = String(text).replace(/\r/g, '').split('\n')
      .filter(l => !(opts.skipEmptyLines && !l.trim()));
    if (!linhas.length) return { data: [] };
    const delim = opts.delimiter || (linhas[0].includes(';') ? ';' : ',');
    const th = opts.transformHeader || (h => h);
    const cab = linhas[0].split(delim).map(h => th(h));
    const data = linhas.slice(1).map(l => {
      const cols = l.split(delim);
      const o = {};
      cab.forEach((h, i) => { o[h] = cols[i] !== undefined ? cols[i] : ''; });
      return o;
    });
    return { data };
  },
};
const _info = console.info, _warn = console.warn;
console.info = () => {}; console.warn = () => {};
for (const f of ['js/utils.js', 'js/firestore.js', 'js/visa-import.js', 'js/corrige-opf-srv.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(RAIZ, f), 'utf8'), { filename: f });
}
console.info = _info; console.warn = _warn;
window.datasEscaladoNoMes = async () => new Set();
window.dispararNotificacaoFiscal = undefined;
window.notificarRecusaAlterada = undefined;


const MES = 11, ANO = 2026;
const A = 'a@teste', B = 'b@teste', C = 'c@teste';
const opf = (id, email, data, extra) => ({ id, fiscal_email: email, fiscal_nome: email, mes: MES, ano: ANO, data,
  tipo_codigo: 'OPF', tipo_id: 10, item_pontuacao: 15, status: 'enviado', pontos: 48, controle: 'OPF-2026-11-00' + id.slice(-1), ...extra });
const vis = (id, email, data, extra) => ({ id, fiscal_email: email, mes: MES, ano: ANO, data, tipo_codigo: 'VIS',
  origem: 'insp360', status: 'enviado', pontos: 0, zerado_motivo: 'Operação fiscal manual…', ...extra });

test('classificação: só OPF em dia de inspeção; SRV/plantão no dia, homologada e fechada ficam', () => {
  const todos = [
    opf('o1', A, '2026-11-16'), vis('v1', A, '2026-11-16'),                         // converte
    opf('o2', A, '2026-11-17'), vis('v2', A, '2026-11-17'),
    { id: 's2', fiscal_email: A, data: '2026-11-17', tipo_codigo: 'SRV', status: 'enviado' },   // já há SRV
    opf('o3', A, '2026-11-18'),                                                      // sem inspeção: fora
    opf('o4', B, '2026-11-16', { status: 'aceito', pontos_homologado: 48 }), vis('v4', B, '2026-11-16', { origem: 'visa_csv' }),
    opf('o5', C, '2026-11-16'), vis('v5', C, '2026-11-16', { origem: 'sim_csv' }),   // C com competência fechada
    opf('o6', B, '2026-11-19'), vis('v6', B, '2026-11-19', { status: 'recusado' }),  // vistoria recusada não conta
    opf('o7', B, '2026-11-20', { status: 'recusado' }), vis('v7', B, '2026-11-20'),  // OPF recusada: fora
  ];
  const r = window.classificarOpfEmDiaDeInspecao(todos, new Set([C]));
  const por = Object.fromEntries(r.map(i => [i.opf.id, i]));
  assert.deepEqual(Object.keys(por).sort(), ['o1', 'o2', 'o4', 'o5']);
  assert.equal(por.o1.acao, 'converter');
  assert.equal(por.o1.vistorias.length, 1);
  assert.equal(por.o2.acao, 'manter'); assert.match(por.o2.motivo, /Serviço técnico/);
  assert.equal(por.o4.acao, 'manter'); assert.match(por.o4.motivo, /homologada/);
  assert.equal(por.o5.acao, 'manter'); assert.match(por.o5.motivo, /fechada/);
});

test('duas OPF no mesmo dia: só uma vira SRV', () => {
  const todos = [opf('o1', A, '2026-11-16'), opf('o2', A, '2026-11-16'), vis('v1', A, '2026-11-16')];
  const r = window.classificarOpfEmDiaDeInspecao(todos, new Set());
  assert.deepEqual(r.map(i => i.acao), ['converter', 'manter']);
});

test('conversão grava SRV com o mesmo ponto, controle novo sem colisão e trilha', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  const todos = [opf('o1', A, '2026-11-16', { obs: 'nota' }), vis('v1', A, '2026-11-16'),
    { id: 's1', fiscal_email: A, data: '2026-11-03', tipo_codigo: 'SRV', status: 'aceito', controle: 'SRV-2026-11-002' }];
  for (const d of todos) db.semear('manuais', d.id, d);
  const usados = new Set();
  const c1 = window.proximoControleSrv(todos, A, MES, ANO, usados);
  assert.equal(c1, 'SRV-2026-11-003', 'pula o 002 já usado');
  assert.equal(window.proximoControleSrv(todos, A, MES, ANO, usados), 'SRV-2026-11-004');
  const patch = window.montarPatchConversao(todos[0], c1, 'gestor@teste');
  await window.db_updateManual('o1', patch);
  const d = db._col('manuais').get('o1');
  assert.equal(d.tipo_codigo, 'SRV');
  assert.equal(d.item_pontuacao, 14);
  assert.equal(d.tipo_id, 9);
  assert.equal(d.pontos, 48);
  assert.equal(d.status, 'enviado');
  assert.equal(d.controle, 'SRV-2026-11-003');
  assert.equal(d.controle_anterior, 'OPF-2026-11-001');
  assert.equal(d.convertido_de, 'OPF');
  assert.match(d.dispositivo_legal, /Item 17 do Anexo VII/);
  assert.match(d.obs, /^nota — Convertido de Operação fiscal/);
  // Depois de convertida, nada mais a converter.
  assert.equal(window.classificarOpfEmDiaDeInspecao(db.todos('manuais'), new Set()).length, 0);
});
