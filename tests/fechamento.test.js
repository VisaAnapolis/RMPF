// tests/fechamento.test.js
// Fechamento mensal (js/fechamento.js) sobre o CÓDIGO REAL de utils.js,
// calculo.js e firestore.js e o Firestore falso em memória (js/fake-firestore.js).
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).
//
// Cobertura: competência aberta por fiscal e estado na competência selecionada
// (fechada / apta / aguarda anterior / travada / nunca fechou / inativo),
// pendências e prévia; competência geral (mínimo dos ativos, virada de ano);
// guarda de ordem no fechamento; reabertura em lote respeitando mês posterior
// fechado; sincronização do cache `app_config/competencia_aberta`.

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

const ANA   = { email: 'ana@t',   nome: 'Ana Alves',    perfil: 'Fiscal' };
const BRUNO = { email: 'bruno@t', nome: 'Bruno Braga',  perfil: 'Fiscal' };
const CAIO  = { email: 'caio@t',  nome: 'Caio Costa',   perfil: 'Fiscal' };
const DORA  = { email: 'dora@t',  nome: 'Dora Dias',    perfil: 'Fiscal', ativo: false };
const ADMIN = { email: 'chefe@t', nome: 'Chefe' };

let db;
beforeEach(() => { db = new fake.FakeFirestore(); window.db = db; });

function semearFiscal(f) { db.semear('usuarios', f.email, { ...f }); }
function semearFechamento(email, mes, ano, extra = {}) {
  const id = `${ano}-${String(mes).padStart(2, '0')}-${email.replace(/[.@+]/g, '_')}`;
  db.semear('fechamentos', id, { fiscal_email: email, mes, ano, apuracao: 100, ...extra });
}
let _n = 0;
function semearManual(email, mes, ano, status, pontos) {
  _n++;
  db.semear('manuais', `m${_n}`, { fiscal_email: email, mes, ano, status, pontos, data: `${ano}-${String(mes).padStart(2, '0')}-10` });
}

// ── funções puras ─────────────────────────────────────────────────────
test('fechProxComp / fechCompLabel: virada de ano', () => {
  assert.deepEqual(fechProxComp(12, 2026), { mes: 1, ano: 2027 });
  assert.deepEqual(fechProxComp(11, 2026), { mes: 12, ano: 2026 });
  assert.equal(fechCompLabel({ mes: 11, ano: 2026 }), 'novembro/2026');
  assert.equal(fechCompLabel({ mes: 11, ano: 2026 }, true), 'nov/2026');
});

test('fechMontarVisao: estados, pendências, prévia e ordenação', () => {
  const ultimos = new Map([
    ['ana@t',   { mes: 11, ano: 2026, apuracao: 150, fiscal_email: 'ana@t' }], // fechou Nov
    ['bruno@t', { mes: 10, ano: 2026 }],                                       // aberta Nov
    ['caio@t',  { mes: 9,  ano: 2026 }],                                       // aberta Out (atrasado)
    ['dora@t',  null],                                                         // nunca fechou
  ]);
  const manuaisMes = [
    { fiscal_email: 'bruno@t', status: 'aceito',   pontos: 600 },
    { fiscal_email: 'bruno@t', status: 'enviado',  pontos: 24 },
    { fiscal_email: 'bruno@t', status: 'pendente', pontos: 12 },
    { fiscal_email: 'bruno@t', status: 'recusado', pontos: 12 },
    { fiscal_email: 'bruno@t', status: 'rascunho', pontos: 48 },
  ];
  const linhas = fechMontarVisao({
    fiscais: [DORA, CAIO, BRUNO, ANA], ultimos,
    fechamentosMes: [{ fiscal_email: 'ana@t', mes: 11, ano: 2026, apuracao: 150 }],
    manuaisMes, mes: 11, ano: 2026,
  });
  // ativos por nome, inativo no fim
  assert.deepEqual(linhas.map(l => l.chave), ['ana@t', 'bruno@t', 'caio@t', 'dora@t']);
  const [a, b, c, d] = linhas;
  assert.equal(a.estado, 'fechada');
  assert.equal(a.apuracao, 150);
  assert.deepEqual(a.compAberta, { mes: 12, ano: 2026 });
  assert.equal(b.estado, 'apta');
  assert.equal(b.pend.qtdEnviados, 1);
  assert.equal(b.pend.qtdAutorizacao, 1);
  assert.equal(b.pend.qtdRecusados, 1);
  assert.equal(b.pend.qtdRascunhos, 1);
  assert.equal(b.pend.qtdAguardando, 2);
  assert.equal(b.pend.ptsAguardando, 36);
  assert.equal(b.previa.pp, 600);
  assert.equal(c.estado, 'aguarda_anterior');
  assert.deepEqual(c.compAberta, { mes: 10, ano: 2026 });
  assert.equal(d.estado, 'apta');
  assert.equal(d.compAberta, null);
  assert.equal(d.ativo, false);

  const r = fechResumo(linhas);
  assert.equal(r.fechadas.length, 1);
  assert.deepEqual(r.aptas.map(l => l.chave), ['bruno@t', 'dora@t']);
  assert.deepEqual(r.aguardando.map(l => l.chave), ['caio@t']);
  assert.equal(r.pendLanc, 2);
  assert.deepEqual(r.reabriveis.map(l => l.chave), ['ana@t']);
});

test('fechMontarVisao: mês anterior a um fechamento posterior fica travado', () => {
  const [l] = fechMontarVisao({
    fiscais: [ANA], ultimos: new Map([['ana@t', { mes: 12, ano: 2026 }]]),
    fechamentosMes: [], manuaisMes: [], mes: 10, ano: 2026,
  });
  assert.equal(l.estado, 'posterior_fechado');
  assert.ok(fechEstaFechada(l));
});

test('fechCompetenciaGeral: mínimo dos ativos com fechamento', () => {
  const fiscais = [ANA, BRUNO, CAIO, DORA];
  const ultimos = new Map([
    ['ana@t', { mes: 12, ano: 2026 }],
    ['bruno@t', { mes: 11, ano: 2026 }],
    ['caio@t', null],                  // nunca fechou: não segura
    ['dora@t', { mes: 3, ano: 2026 }], // inativa: não segura
  ]);
  assert.deepEqual(fechCompetenciaGeral(fiscais, ultimos), { mes: 12, ano: 2026 });
  ultimos.set('bruno@t', { mes: 12, ano: 2026 });
  assert.deepEqual(fechCompetenciaGeral(fiscais, ultimos), { mes: 1, ano: 2027 });
  assert.equal(fechCompetenciaGeral([CAIO], new Map([['caio@t', null]])), null);
});

// ── com banco ─────────────────────────────────────────────────────────
test('fecharCompetenciaFiscal: guarda de ordem e fechamento', async () => {
  semearFiscal(ANA);
  semearFechamento('ana@t', 10, 2026);
  semearManual('ana@t', 12, 2026, 'aceito', 500);

  // Dezembro com Novembro aberto → bloqueado, nada gravado
  let r = await fecharCompetenciaFiscal(ANA, 12, 2026, { usuario: ADMIN });
  assert.equal(r.status, 'aguarda_anterior');
  assert.deepEqual(r.compAberta, { mes: 11, ano: 2026 });
  assert.equal(db.todos('fechamentos').length, 1);
  assert.equal(db.todos('manuais')[0].status, 'aceito');

  // Novembro (a aberta) → fecha
  semearManual('ana@t', 11, 2026, 'aceito', 400);
  semearManual('ana@t', 11, 2026, 'enviado', 24);
  r = await fecharCompetenciaFiscal(ANA, 11, 2026, { usuario: ADMIN, pnExtra: 10, obs: 'ok' });
  assert.equal(r.status, 'fechado');
  assert.equal(r.pend.qtdAguardando, 1);
  const nov = db.todos('manuais').filter(m => m.mes === 11);
  assert.equal(nov.find(m => m.pontos === 400).status, 'fechado');
  assert.equal(nov.find(m => m.pontos === 24).status, 'enviado');
  const rec = await db_getFechamento('ana@t', 11, 2026);
  assert.equal(rec.pn_extra, 10);
  assert.equal(rec.obs, 'ok');
  assert.equal(rec.fechado_por, 'chefe@t');

  // De novo → já fechado; Outubro (anterior) → posterior fechado
  assert.equal((await fecharCompetenciaFiscal(ANA, 11, 2026, { usuario: ADMIN })).status, 'ja_fechado');
  assert.equal((await fecharCompetenciaFiscal(ANA, 10, 2026, { usuario: ADMIN })).status, 'posterior_fechado');
});

test('fecharCompetenciaFiscal: fiscal sem fechamento pode fechar', async () => {
  semearFiscal(CAIO);
  const r = await fecharCompetenciaFiscal(CAIO, 11, 2026, { usuario: ADMIN });
  assert.equal(r.status, 'fechado');
  assert.ok(await db_getFechamento('caio@t', 11, 2026));
});

function semearOcorrencia(id, email, mes, ano, data_inicio, data_fim, status = 'pendente') {
  db.semear('ocorrencias', id, { fiscal_email: email, fiscal_nome: email, mes, ano, tipo: 'luto', data_inicio, data_fim, status });
}

test('fechOcorrenciasDoMes: mês do registro, período que cruza a virada e só pendentes', () => {
  const o = (id, x) => ({ id, fiscal_email: 'ana@t', status: 'pendente', ...x });
  const lista = [
    o('cruza',  { mes: 12, ano: 2026, data_inicio: '2026-12-28', data_fim: '2027-01-05' }),
    o('umdia',  { mes: 11, ano: 2026, data_inicio: '2026-11-10', data_fim: null }),
    o('aceita', { mes: 12, ano: 2026, data_inicio: '2026-12-01', data_fim: null, status: 'aceito' }),
    o('outro',  { mes: 12, ano: 2026, data_inicio: '2026-12-02', data_fim: null, fiscal_email: 'bruno@t' }),
  ];
  const ids = (m, a, f) => fechOcorrenciasDoMes(lista, m, a, f).map(x => x.id).sort();
  assert.deepEqual(ids(12, 2026), ['cruza', 'outro']);
  assert.deepEqual(ids(12, 2026, ANA), ['cruza']);
  assert.deepEqual(ids(1, 2027, ANA), ['cruza']);
  assert.deepEqual(ids(2, 2027, ANA), []);
  assert.deepEqual(ids(11, 2026, ANA), ['umdia']);
});

test('fechAvisoOcorrenciasHtml: vazio sem pendência; escapa o nome; separa outras competências', () => {
  assert.equal(fechAvisoOcorrenciasHtml([], 12, 2026), '');
  const h = fechAvisoOcorrenciasHtml([
    { id: 'a', status: 'pendente', fiscal_email: 'ana@t', fiscal_nome: '<b>Ana', tipo: 'luto', mes: 12, ano: 2026, data_inicio: '2026-12-10' },
    { id: 'b', status: 'pendente', fiscal_email: 'ana@t', fiscal_nome: 'Ana', tipo: 'luto', mes: 9, ano: 2026, data_inicio: '2026-09-10' },
  ], 12, 2026);
  assert.ok(!h.includes('<b>Ana'));
  assert.match(h, /fiscal=ana%40t&amp;mes=12&amp;ano=2026/);
  assert.match(h, /outras competências/);
});

test('pendentes de verdade: fora as já pontuadas e as de competência fechada', async () => {
  const fetchAntes = global.fetch;
  global.fetch = async () => ({ ok: true, text: async () => 'data,descricao\n' });
  try {
    [ANA, BRUNO].forEach(semearFiscal);
    semearFechamento('bruno@t', 11, 2026);
    const ocr = d => db.semear('manuais', `ocr-${d}`, { fiscal_email: 'ana@t', mes: 12, ano: 2026, data: d, origem: 'ocorrencia', status: 'homologado', pontos: 45 });
    ocr('2026-12-10'); ocr('2026-12-11'); ocr('2026-12-14');
    semearOcorrencia('paga',    'ana@t',   12, 2026, '2026-12-10', '2026-12-14');   // inclui fim de semana
    semearOcorrencia('parcial', 'ana@t',   12, 2026, '2026-12-14', '2026-12-15');
    semearOcorrencia('fechada', 'bruno@t', 11, 2026, '2026-11-10', null);
    semearOcorrencia('cruza',   'bruno@t', 11, 2026, '2026-11-30', '2026-12-01');
    const l = await fechCarregarOcorrenciasPendentes();
    assert.deepEqual(l.map(o => o.id).sort(), ['cruza', 'parcial']);
    assert.deepEqual(fechOcorrenciasDoMes(l, 11, 2026).map(o => o.id), []);
    assert.deepEqual(fechOcorrenciasDoMes(l, 12, 2026).map(o => o.id).sort(), ['cruza', 'parcial']);
    assert.deepEqual((await fechCarregarOcorrenciasPendentes(BRUNO)).map(o => o.id), ['cruza']);
  } finally { global.fetch = fetchAntes; }
});

test('ocorrência não analisada bloqueia o fechamento até a decisão (individual e lote)', async () => {
  [ANA, BRUNO].forEach(semearFiscal);
  semearManual('ana@t', 11, 2026, 'aceito', 400);
  semearOcorrencia('o1', 'ana@t', 11, 2026, '2026-11-16', '2026-11-18');

  const r = await fecharCompetenciaFiscal(ANA, 11, 2026, { usuario: ADMIN });
  assert.equal(r.status, 'ocorrencia_pendente');
  assert.equal(r.ocorrencias.length, 1);
  assert.equal(db.todos('fechamentos').length, 0);
  assert.equal(db.todos('manuais')[0].status, 'aceito');

  const base = await fechCarregarBase();
  const res = fechResumo(fechMontarVisao({ ...base, ...(await fechCarregarMes(11, 2026)), mes: 11, ano: 2026 }));
  assert.deepEqual(res.comOcorr.map(l => l.chave), ['ana@t']);
  assert.deepEqual(res.fechaveis.map(l => l.chave), ['bruno@t']);

  const lote = await fecharLote([ANA, BRUNO], 11, 2026, { usuario: ADMIN });
  assert.deepEqual(lote.feitos.map(x => x.fiscal.email), ['bruno@t']);
  assert.match(lote.ignorados[0].motivo, /não analisada/);

  await db_updateOcorrencia('o1', { status: 'recusado' });
  assert.equal((await fecharCompetenciaFiscal(ANA, 11, 2026, { usuario: ADMIN })).status, 'fechado');
});

test('fecharLote: pula atrasado e sincroniza a competência geral', async () => {
  [ANA, BRUNO, CAIO].forEach(semearFiscal);
  semearFechamento('ana@t', 10, 2026);
  semearFechamento('bruno@t', 10, 2026);
  semearFechamento('caio@t', 9, 2026);           // Caio ainda em Outubro
  await db_setCompetenciaAberta(10, 2026);

  const r = await fecharLote([ANA, BRUNO, CAIO], 11, 2026, { usuario: ADMIN });
  assert.deepEqual(r.feitos.map(x => x.fiscal.email).sort(), ['ana@t', 'bruno@t']);
  assert.equal(r.ignorados.length, 1);
  assert.equal(r.ignorados[0].status, 'aguarda_anterior');
  assert.match(r.ignorados[0].motivo, /outubro\/2026/);
  // Caio (Out) segura a competência geral
  assert.deepEqual(await db_getCompetenciaAberta(), { mes: 10, ano: 2026 });

  // Caio fecha Outubro e Novembro → geral avança para Dezembro
  await fecharCompetenciaFiscal(CAIO, 10, 2026, { usuario: ADMIN });
  await fecharCompetenciaFiscal(CAIO, 11, 2026, { usuario: ADMIN });
  const g = await fechSincronizarCompetenciaGeral();
  assert.equal(g.alterado, true);
  assert.deepEqual(await db_getCompetenciaAberta(), { mes: 12, ano: 2026 });
});

test('reabrirLote: respeita mês posterior fechado e devolve status aceito', async () => {
  [ANA, BRUNO].forEach(semearFiscal);
  semearFechamento('ana@t', 10, 2026);
  semearFechamento('ana@t', 11, 2026);
  semearFechamento('bruno@t', 11, 2026);
  semearFechamento('bruno@t', 12, 2026);        // Bruno já fechou Dezembro
  semearManual('ana@t', 11, 2026, 'fechado', 300);
  await db_setCompetenciaAberta(1, 2027);

  const r = await reabrirLote([ANA, BRUNO], 11, 2026);
  assert.deepEqual(r.feitos.map(x => x.fiscal.email), ['ana@t']);
  assert.equal(r.ignorados[0].status, 'posterior_fechado');
  assert.equal(await db_getFechamento('ana@t', 11, 2026), null);
  assert.ok(await db_getFechamento('bruno@t', 11, 2026));
  assert.equal(db.todos('manuais').find(m => m.fiscal_email === 'ana@t').status, 'aceito');
  // Ana volta para Novembro → competência geral recua
  assert.deepEqual(await db_getCompetenciaAberta(), { mes: 11, ano: 2026 });
});

test('fechCarregarBase + fechMontarVisao: competência aberta lida do banco', async () => {
  [ANA, BRUNO, DORA].forEach(semearFiscal);
  semearFechamento('ana@t', 10, 2026);
  semearFechamento('ana@t', 11, 2026);
  semearFechamento('bruno@t', 10, 2026);
  const base = await fechCarregarBase();
  const doMes = await fechCarregarMes(11, 2026);
  const linhas = fechMontarVisao({ ...base, ...doMes, mes: 11, ano: 2026 });
  const por = Object.fromEntries(linhas.map(l => [l.chave, l]));
  assert.deepEqual(por['ana@t'].compAberta, { mes: 12, ano: 2026 });
  assert.equal(por['ana@t'].estado, 'fechada');
  assert.deepEqual(por['bruno@t'].compAberta, { mes: 11, ano: 2026 });
  assert.equal(por['bruno@t'].estado, 'apta');
  assert.equal(por['dora@t'].compAberta, null);
});

// ── Competência ativa: avanço ao fechar o último fiscal e autocorreção ──
test('fechar o último fiscal ativo avança a competência ativa (inativo e novato não seguram)', async () => {
  [ANA, BRUNO, CAIO, DORA].forEach(semearFiscal);  // Caio sem fechamento; Dora inativa
  semearFechamento('ana@t', 11, 2026);
  semearFechamento('bruno@t', 10, 2026);
  semearFechamento('dora@t', 6, 2026);
  await db_setCompetenciaAberta(11, 2026);

  await fecharCompetenciaFiscal(BRUNO, 11, 2026, { usuario: ADMIN });
  const g = await fechSincronizarCompetenciaGeral();
  assert.equal(g.alterado, true);
  assert.deepEqual(g.anterior, { mes: 11, ano: 2026 });
  assert.deepEqual(await db_getCompetenciaAberta(), { mes: 12, ano: 2026 });
  const aviso = fechAvisoCompetenciaGeral(g);
  assert.equal(aviso.tipo, 'ok');
  assert.match(aviso.html, /novembro\/2026<\/strong> fechada para todos/);
  assert.match(aviso.html, /dezembro\/2026/);

  // reabrir Bruno → recua, aviso de recuo
  await reabrirCompetenciaFiscal(BRUNO, 11, 2026);
  const g2 = await fechSincronizarCompetenciaGeral();
  assert.deepEqual(await db_getCompetenciaAberta(), { mes: 11, ano: 2026 });
  assert.equal(fechAvisoCompetenciaGeral(g2).tipo, 'info');
  assert.match(fechAvisoCompetenciaGeral(g2).html, /retornou para <strong>novembro\/2026/);
});

test('autocorreção: cache atrás avança (caso 30/11); cache à frente é respeitado', async () => {
  [ANA, BRUNO].forEach(semearFiscal);
  semearFechamento('ana@t', 11, 2026);
  semearFechamento('bruno@t', 11, 2026);
  await db_setCompetenciaAberta(11, 2026);         // fechados um a um, cache parado

  const c = await fechCorrigirCompetenciaGeral();
  assert.equal(c.corrigido, true);
  assert.deepEqual(await db_getCompetenciaAberta(), { mes: 12, ano: 2026 });
  assert.match(fechAvisoCompetenciaGeral(c).html, /estava em <strong>novembro\/2026/);

  // já correto → nada muda, sem aviso
  const c2 = await fechCorrigirCompetenciaGeral();
  assert.equal(c2.corrigido, false);
  assert.equal(fechAvisoCompetenciaGeral(c2), null);

  // ajuste manual para o futuro → respeitado
  await db_setCompetenciaAberta(2, 2027);
  const c3 = await fechCorrigirCompetenciaGeral();
  assert.equal(c3.corrigido, false);
  assert.equal(c3.aFrente, true);
  assert.deepEqual(await db_getCompetenciaAberta(), { mes: 2, ano: 2027 });
});

test('autocorreção sem nenhum fechamento não grava nada', async () => {
  semearFiscal(ANA);
  assert.equal(await fechCorrigirCompetenciaGeral(), null);
  assert.equal(await db_getCompetenciaAberta(), null);
});
