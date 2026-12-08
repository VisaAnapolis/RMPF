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

test('classificação: só OPF em dia de inspeção; SRV/plantão no dia e fechada ficam; homologada converte', () => {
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
  assert.equal(por.o4.acao, 'converter'); assert.equal(por.o4.homologada, true);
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
  assert.equal(d.obs, 'nota', 'nenhuma observação nova é gravada');
  assert.equal(d.pontos_homologado, undefined, 'não decidida continua sem homologação');
  // Depois de convertida, nada mais a converter.
  assert.equal(window.classificarOpfEmDiaDeInspecao(db.todos('manuais'), new Set()).length, 0);
});

// ── Já homologadas: SRV homologado + inspeção do dia com a pontuação devida ──
const visH = (id, email, data, origem, extra) => vis(id, email, data, {
  origem, status: 'aceito', pontos: 0, pontos_homologado: 0,
  zerado_motivo: 'Operação fiscal manual em 16/11/2026 — não cumulativo com vistoria (Anexo VII, item 18).',
  ...extra });

test('OPF homologada: SRV homologado com 48 e inspeções 360/SIM/CVS pontuadas', () => {
  const todos = [
    opf('o1', A, '2026-11-16', { status: 'aceito', pontos_homologado: 48 }),
    visH('v1', A, '2026-11-16', 'insp360', { pontos_nominal: 24, dispositivo_legal_nominal: 'Item 2 …' }),
    visH('v2', A, '2026-11-16', 'sim_csv', { item_pontuacao: 1 }),
    visH('v3', A, '2026-11-16', 'visa_csv'),
    vis('v4', A, '2026-11-16', { status: 'aceito', pontos: 12, pontos_homologado: 12, zerado_motivo: null }), // pontuando
  ];
  const [i] = window.classificarOpfEmDiaDeInspecao(todos, new Set());
  assert.equal(i.acao, 'converter');
  assert.deepEqual(i.restaurar.map(v => v.id).sort(), ['v1', 'v2', 'v3']);

  const p = window.montarPatchConversao(todos[0], 'SRV-2026-11-001', 'g@t', false);
  assert.equal(p.tipo_codigo, 'SRV');
  assert.equal(p.pontos_homologado, 48);
  assert.equal(p.status, undefined, 'status homologado fica');
  assert.equal(p.obs, undefined);

  const r1 = window.montarPatchRestauroVistoria(todos[1], 'g@t', false);
  assert.equal(r1.modo, 'direto');
  assert.equal(r1.patch.pontos, 24); assert.equal(r1.patch.pontos_homologado, 24);
  assert.equal(r1.patch.zerado_motivo, null); assert.equal(r1.patch.dispositivo_legal, 'Item 2 …');
  const r2 = window.montarPatchRestauroVistoria(todos[2], 'g@t', false);
  assert.equal(r2.patch.pontos, 48); assert.equal(r2.patch.pontos_homologado, 48);
  const r3 = window.montarPatchRestauroVistoria(todos[3], 'g@t', false);
  assert.equal(r3.modo, 'importacao');
  assert.equal(r3.patch.restaurar_pontos_opf_srv, true);
  assert.equal(r3.patch.restaurar_fator_opf_srv, 1);
});

test('fator 30h e relatório técnico de alta no dia', () => {
  const ehAntes = window.ehFiscal30h;
  window.ehFiscal30h = (e) => e === A;
  try {
    const p = window.montarPatchConversao(opf('o1', A, '2026-11-16', { status: 'aceito', pontos_homologado: 48 }),
      'SRV-2026-11-001', 'g@t', true);
    assert.equal(p.pontos_homologado, 64);
  } finally { window.ehFiscal30h = ehAntes; }
  const todos = [opf('o1', A, '2026-11-16', { status: 'aceito', pontos_homologado: 48 }),
    visH('v1', A, '2026-11-16', 'insp360', { pontos_nominal: 24 }),
    { id: 'r1', fiscal_email: A, data: '2026-11-16', origem: 'visa_csv', tipo_codigo: 'REL', item_pontuacao: 10, status: 'aceito' }];
  const [i] = window.classificarOpfEmDiaDeInspecao(todos, new Set());
  assert.equal(i.acao, 'converter');
  assert.equal(i.restaurar.length, 0, 'REL alta no dia continua zerando a vistoria');
});

test('reaberta pelo conflito volta a homologada e os alertas somem', () => {
  const reab = { status: 'enviado', pontos_homologado: null, reaberto_tipo: 'incompatibilidade',
    reaberto_motivo: 'passou a existir vistoria…', reaberto_em: 'x', reaberto_pontos_homologado_anterior: 48 };
  const o = opf('o1', A, '2026-11-16', reab);
  const v = visH('v1', A, '2026-11-16', 'insp360', { pontos_nominal: 24, ...reab, reaberto_pontos_homologado_anterior: 24 });
  const [i] = window.classificarOpfEmDiaDeInspecao([o, v], new Set());
  assert.equal(i.homologada, true);
  assert.equal(i.restaurar.length, 1);
  const p = window.montarPatchConversao(o, 'SRV-2026-11-001', 'g@t', false);
  assert.equal(p.status, 'aceito'); assert.equal(p.pontos_homologado, 48);
  assert.equal(p.reaberto_tipo, null); assert.equal(p.reaberto_motivo, null);
  assert.equal(p.reaberto_pontos_homologado_anterior, null);
  const r = window.montarPatchRestauroVistoria(v, 'g@t', false);
  assert.equal(r.patch.status, 'aceito'); assert.equal(r.patch.pontos_homologado, 24);
  assert.equal(r.patch.reaberto_tipo, null); assert.equal(r.patch.zerado_motivo, null);
  assert.equal(r.patch.restaurado_pontos_homologado_anterior, 24);
});

test('OPF convertida antes: inspeção homologada com 0 vira pendente de restauro; observação é retirada', () => {
  const srv = { id: 'o1', fiscal_email: A, data: '2026-11-16', tipo_codigo: 'SRV', convertido_de: 'OPF', status: 'enviado',
    obs: 'nota — ' + window.OBS_CONVERSAO_OPF_SRV };
  const srv2 = { id: 'o2', fiscal_email: B, data: '2026-11-16', tipo_codigo: 'SRV', convertido_de: 'OPF', status: 'enviado',
    obs: window.OBS_CONVERSAO_OPF_SRV };
  const todos = [srv, srv2, visH('v1', A, '2026-11-16', 'insp360', { pontos_nominal: 24 }),
    visH('v2', A, '2026-11-17', 'insp360', { pontos_nominal: 24 }),          // dia sem conversão: fora
    visH('v3', C, '2026-11-16', 'insp360', { pontos_nominal: 24 })];         // C fechado: fora
  assert.deepEqual(window.vistoriasPendentesDeRestauro(todos, new Set([C])).map(v => v.id), ['v1']);
  assert.deepEqual(window.comObsConversao(todos).map(m => m.id), ['o1', 'o2']);
  assert.equal(window.obsSemConversao(srv.obs), 'nota');
  assert.equal(window.obsSemConversao(srv2.obs), '');
});

// ── Importação do CVS: vistoria marcada recebe os pontos do CNAE homologados ──
test('importação: CVS marcada pela correção fica homologada com os pontos, sem reabrir', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  fake.congelarRelogio(Date.UTC(2026, 10, 20, 12));
  const F = { email: 'f@teste', nome: 'Fabio Faria' };
  const arquivos = {
    'data/inspecoes.csv': ['CONTROLE;DT_VISITA;Atividade;tipo;Modalidade;OS;Oficio;Protocolo;Denuncia;NUMERO;Fiscal1;Fiscal2;Fiscal3;CODIGO;entrega',
      '2001;16.11.2026;1111-1/01;VISTORIA;;;;;;12001;Fabio Faria;;;R2001;',
      '2002;17.11.2026;1111-1/01;VISTORIA;;;;;;12002;Fabio Faria;;;R2002;'].join('\n'),
    'data/cnae.csv': 'Subclasse;Atividade;Complexidade;equipe\n1111-1/01;Atividade media;Media;XX',
    'data/inspecoes_cnae.csv': 'CONTROLE;VISITA_CTRL;SUBCLASSE',
    'data/inspecoes_fiscais.csv': 'CONTROLE;VISITA_CTRL;FISCAL',
  };
  window.fetchGitHubCSV = async (p) => (p in arquivos ? arquivos[p] : null);
  const rodar = () => window.importarInspecoesVISA({ fiscalEmail: null, mes: MES, ano: ANO, allFiscais: [F],
    onProgress() {}, onProgressBar() {} });
  // OPF nos dois dias. Até nov/2026 a OPF zerava a vistoria do dia (hoje elas
  // acumulam — RN-NCU-010): reproduz o estado HISTÓRICO, vistorias homologadas com 0.
  for (const [id, data] of [['opf1', '2026-11-16'], ['opf2', '2026-11-17']]) {
    db.semear('manuais', id, { fiscal_email: F.email, fiscal_nome: F.nome, mes: MES, ano: ANO, data,
      origem: 'manual', tipo_codigo: 'OPF', status: 'aceito', pontos: 48, pontos_homologado: 48 });
  }
  await rodar();
  const idV = (c) => window.db_visaDocId(c, F.email, '1111-1/01');
  for (const c of [2001, 2002]) {
    const d = db._col('manuais').get(idV(c));
    assert.ok(d.pontos > 0, 'regra nova: OPF não zera a vistoria na importação');
    db._col('manuais').set(idV(c), { ...d, status: 'aceito', pontos: 0, pontos_homologado: 0,
      zerado_motivo: `Operação fiscal manual em ${d.data.split('-').reverse().join('/')} — não cumulativo com vistoria (Anexo VII, item 18).` });
  }
  // Correção: as duas OPF viram SRV; só a vistoria 2001 recebe a marca.
  for (const id of ['opf1', 'opf2']) {
    const o = db._col('manuais').get(id);
    db._col('manuais').set(id, { ...o, ...window.montarPatchConversao({ ...o, id }, 'SRV-2026-11-00' + id.slice(-1), 'g@t', false) });
  }
  const v1 = db._col('manuais').get(idV(2001));
  assert.ok(window.vistoriaZeradaPelaOpf(v1));
  const r = window.montarPatchRestauroVistoria({ ...v1, id: idV(2001) }, 'g@t', false);
  db._col('manuais').set(idV(2001), { ...v1, ...r.patch });

  await rodar();
  const d1 = db._col('manuais').get(idV(2001));
  assert.ok(d1.pontos > 0);
  assert.equal(d1.status, 'aceito');
  assert.equal(d1.pontos_homologado, d1.pontos);
  assert.equal(d1.zerado_motivo, null);
  assert.ok(!d1.reaberto_tipo, 'sem alerta de reabertura');
  assert.equal(d1.restaurar_pontos_opf_srv, null);
  // Sem a marca, o fluxo de sempre: reabre para a Conferência.
  const d2 = db._col('manuais').get(idV(2002));
  assert.equal(d2.status, 'enviado');
  assert.equal(d2.reaberto_tipo, 'incompatibilidade');
});
