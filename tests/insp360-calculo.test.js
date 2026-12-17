// tests/insp360-calculo.test.js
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
for (const f of ['js/utils.js', 'js/firestore.js', 'js/visa-import.js', 'js/insp360.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(RAIZ, f), 'utf8'), { filename: f });
}
console.info = _info; console.warn = _warn;
window.datasEscaladoNoMes = async () => new Set();
window.dispararNotificacaoFiscal = undefined;
window.notificarRecusaAlterada = undefined;

// ── Cenário ──
const MES = 11, ANO = 2026;
const A = { email: 'a@teste', nome: 'Ana Alves' };
const B = { email: 'b@teste', nome: 'Bruno Braga' };
const C = { email: 'c@teste', nome: 'Carla Costa' };
const FISCAIS = [A, B, C];

const CNAE_CSV = [
  'Subclasse;Atividade;Complexidade;equipe',
  '1111-1/01;Atividade media;Media;XX',
  '2222-2/02;Atividade baixa;Baixa;XX',
  '3333-3/03;Atividade alta;Alta;XX',
  '5555-5/05;Restaurante;Alta;IA',
  '6666-6/06;Outra media;Media;XX',
].join('\n');
const REGULADOS_CSV = ['CODIGO;MUNICIPAL;RAZAO', 'R1;29.601;RESTAURANTE UM', 'R2;30.000;RESTAURANTE DOIS'].join('\n');
// taxa.csv: 2 linhas físicas por registro, inscrição no 5º campo.
const TAXA_CSV = ['a;b;c;d;inscricao;obs',
  'x;x;x;x;29601;Obs', '* Área: 150m²',
  'x;x;x;x;30000;Obs', '* Área: 80m²'].join('\n');

const CAB = 'CONTROLE;DT_VISITA;Atividade;tipo;Modalidade;OS;Oficio;Protocolo;Denuncia;NUMERO;Fiscal1;Fiscal2;Fiscal3;CODIGO;entrega';
// Cada caso: linha do CSV + o equivalente no formulário do 360.
const CASOS = [
  { ctrl: 2001, data: '03.11.2026', cnae: '1111-1/01', fiscais: [A], codigo: 'R9', tipo: 'TERMO DE INTIMAÇÃO' },
  { ctrl: 2002, data: '04.11.2026', cnae: '1111-1/01', fiscais: [A, B], codigo: 'R9', tipo: 'TERMO DE NOTIFICAÇÃO',
    extras: ['2222-2/02', '6666-6/06'] },                                   // dupla + extras sob o teto
  { ctrl: 2010, data: '14.11.2026', cnae: '1111-1/01', fiscais: [B], codigo: 'R9', tipo: 'TERMO DE NOTIFICAÇÃO',
    extras: ['3333-3/03'] },                                                // alta extra ocupa o teto de 48
  { ctrl: 2003, data: '05.11.2026', cnae: '5555-5/05', fiscais: [A], codigo: 'R1', tipo: 'TERMO DE INTIMAÇÃO' }, // 150 m² → 16
  { ctrl: 2004, data: '06.11.2026', cnae: '5555-5/05', fiscais: [B], codigo: 'R2', tipo: 'TERMO DE INTIMAÇÃO',
    extras: ['1111-1/01'] },                                                // 80 m² → 8 + média
  { ctrl: 2005, data: '07.11.2026', cnae: '1111-1/01', fiscais: [A, B, C], codigo: 'R9', tipo: 'AUTO DE INFRAÇÃO' }, // trio
  { ctrl: 2006, data: '10.11.2026', cnae: '3333-3/03', fiscais: [A], codigo: 'R9', tipo: 'CERTIDÃO' },
  { ctrl: 2007, data: '11.11.2026', cnae: '3333-3/03', fiscais: [B], codigo: 'R9', tipo: 'ANÁLISE DE PAS' },
  { ctrl: 2008, data: '12.11.2026', cnae: '1111-1/01', fiscais: [C], codigo: 'R9', tipo: 'TERMO DE INTIMAÇÃO', entregue: false,
    extras: ['2222-2/02'] },                                                // não entregue: só o informado
  { ctrl: 2009, data: '13.11.2026', cnae: '9999-9/99', fiscais: [C], codigo: 'R9', tipo: 'TERMO DE INTIMAÇÃO' }, // sem competência → média
];

function linhaCsv(c) {
  const f = c.fiscais;
  return [c.ctrl, c.data, c.cnae, c.tipo, '', '', '', '', '', '1' + c.ctrl,
          f[0] ? f[0].nome : '', f[1] ? f[1].nome : '', f[2] ? f[2].nome : '', c.codigo,
          c.entregue === false ? 'False' : ''].join(';');
}

function servir(inspecoes, inspCnae) {
  const arquivos = {
    'data/inspecoes.csv': inspecoes,
    'data/cnae.csv': CNAE_CSV,
    'data/inspecoes_cnae.csv': inspCnae,
    'data/inspecoes_fiscais.csv': 'CONTROLE;VISITA_CTRL;FISCAL',
    'data/regulados.csv': REGULADOS_CSV,
    'data/taxa.csv': TAXA_CSV,
  };
  window.fetchGitHubCSV = async (p) => (p in arquivos ? arquivos[p] : null);
}

const iso = (d) => { const [dd, mm, yy] = d.split('.'); return `${yy}-${mm}-${dd}`; };
const silencioso = () => {};

function formulario(c) {
  return {
    codigo: c.codigo, razao: '', data: iso(c.data), documento: c.tipo, numeroDoc: '1' + c.ctrl,
    entregue: c.entregue !== false, cnae: c.cnae, cnaesExtras: c.extras || [],
    fiscais: c.fiscais.map(f => ({ nome: f.nome, email: f.email, eh360: true })),
  };
}

const CAMPOS_COMPARADOS = ['fiscal_email', 'data', 'tipo_codigo', 'item_pontuacao', 'complexidade',
  'pontos', 'visa_cnae', 'cnae_origem', 'visa_area', 'qtd_fiscais', 'dispositivo_legal', 'status',
  'fiscais_participantes', 'descricao', 'complexidade_decreto'];
const recorte = (d) => Object.fromEntries(CAMPOS_COMPARADOS.map(k => [k, d[k] ?? null]));

test('mesma inspeção pontua igual na importação do CVS e no Lançamento 360', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  fake.congelarRelogio(Date.UTC(2026, 10, 3, 12));
  const inspCnae = ['CONTROLE;VISITA_CTRL;SUBCLASSE']
    .concat(CASOS.flatMap((c, i) => (c.extras || []).map((x, j) => `${i}${j};${c.ctrl};${x}`))).join('\n');
  servir([CAB, ...CASOS.map(linhaCsv)].join('\n'), inspCnae);
  await importarInspecoesVISA({
    fiscalEmail: null, mes: MES, ano: ANO, allFiscais: FISCAIS,
    onProgress: silencioso, onProgressBar: silencioso,
  });
  const importados = db.todos('manuais');
  const cnaeMap = await insp360CarregarCnaeMap();

  for (const c of CASOS) {
    const insp = formulario(c);
    const calc = await calcularInspecao360(insp, {
      cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado,
    });
    const doCvs = importados.filter(d => d.visa_controle === String(c.ctrl))
      .map(recorte).sort((x, y) => (x.fiscal_email + x.visa_cnae).localeCompare(y.fiscal_email + y.visa_cnae));
    const do360 = calc.porFiscal.flatMap(f => f.lancamentos.map(l =>
      recorte(montarDocLancamento360('360-2026-00001', insp, calc, f, l))))
      .sort((x, y) => (x.fiscal_email + x.visa_cnae).localeCompare(y.fiscal_email + y.visa_cnae));
    assert.deepEqual(do360, doCvs, `CONTROLE ${c.ctrl}`);
  }
  // Sanidade do cenário: os casos exercitam de fato as regras.
  const p = (ctrl, f, cnae) => importados.find(d => d.visa_controle === String(ctrl) &&
    d.fiscal_email === f.email && d.visa_cnae === cnae);
  assert.equal(p(2003, A, '5555-5/05').pontos, 16);          // área 150 m²
  assert.equal(p(2004, B, '5555-5/05').pontos, 8);           // área 80 m²
  assert.equal(p(2002, A, '1111-1/01').pontos, 9);           // dupla: média 12 → 9
  assert.equal(p(2002, A, '2222-2/02').pontos, 3);           // dupla: baixa 6 → 3
  assert.equal(p(2010, B, '1111-1/01'), undefined);          // não coube no teto
  assert.equal(p(2010, B, '3333-3/03').pontos, 48);
  assert.equal(p(2005, C, '1111-1/01').status, 'pendente');  // 3º fiscal
  // Não entregue: o CVS não expande os CNAEs extras — pontua só o informado.
  assert.deepEqual(importados.filter(d => d.visa_controle === '2008').map(d => [d.visa_cnae, d.pontos]),
    [['1111-1/01', 12]]);
});

test('nº da OS informado pelo fiscal vai para os_numero do lançamento (modalidade segue fixa)', async () => {
  window.db = new fake.FakeFirestore();
  const cnaeMap = await insp360CarregarCnaeMap();
  const insp = { ...formulario(CASOS[0]), osNumero: '  OS-2026-00123 ' };
  const calc = await calcularInspecao360(insp, {
    cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado,
  });
  const f = calc.porFiscal.find(x => x.lancamentos.length);
  const doc = montarDocLancamento360('360-2026-00001', insp, calc, f, f.lancamentos[0]);
  assert.equal(doc.os_numero, 'OS-2026-00123');
  assert.equal(doc.motivo_os, 'TRANSIÇÃO 360');
  assert.equal(doc.prazo_os, null);
  assert.equal(doc.fora_do_prazo, false);
  // Sem OS informada: vazio, como antes.
  const semOs = montarDocLancamento360('360-2026-00001', formulario(CASOS[0]), calc, f, f.lancamentos[0]);
  assert.equal(semOs.os_numero, '');
});

test('regras do dia do fiscal logado: REL alta e plantão manual zeram a vistoria', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  db.semear('manuais', 'rel', { fiscal_email: A.email, mes: MES, ano: ANO, data: '2026-11-16',
    origem: 'insp360', tipo_codigo: 'REL', item_pontuacao: 10, status: 'enviado', pontos: 48 });
  db.semear('manuais', 'plt', { fiscal_email: A.email, mes: MES, ano: ANO, data: '2026-11-17',
    origem: 'manual', tipo_codigo: 'PLT', status: 'enviado', pontos: 48 });
  const cnaeMap = await insp360CarregarCnaeMap();
  const docs = await db_getManuais(A.email, MES, ANO);
  for (const [data, item] of [['2026-11-16', 13], ['2026-11-17', 9]]) {
    const estado = await _getEstadoPontosVisa(new Map(), A.email, MES, ANO, A.nome, docs);
    const insp = { ...formulario(CASOS[0]), data, fiscais: [{ ...A, eh360: true }, { ...B, eh360: true }] };
    const calc = await calcularInspecao360(insp, {
      cnaeMap, usuarioEmail: A.email, estadoPontosUsuario: estado,
    });
    const [fa, fb] = calc.porFiscal;
    assert.equal(fa.lancamentos[0].pontos, 0, `zerado em ${data}`);
    assert.match(fa.lancamentos[0].dispositivo_legal, new RegExp(`Item ${item} do Anexo VII`));
    assert.doesNotMatch(fa.lancamentos[0].zeradoMotivo, /Anexo VII/, "citação só em dispositivo_legal");
    assert.equal(fb.lancamentos[0].pontos, 9, 'colega: nominal (dupla)');
    assert.equal(fb.regrasDoDia, false);
  }
});

test('salvar: inspeção + lançamentos só para participantes 360; edição respeita travas', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctx = { cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado, usuarioEmail: A.email };
  const insp = {
    ...formulario(CASOS[1]),                                     // dupla com 3 extras
    fiscais: [{ ...A, eh360: true }, { ...B, eh360: false }, { ...C, eh360: true }],
  };
  const calc = await calcularInspecao360(insp, ctx);
  const r = await salvarInspecao360({ insp, calc, existente: null, usuario: A });
  assert.equal(r.numero, '360-2026-00001');
  const manuais = db.todos('manuais');
  assert.ok(manuais.every(m => m.origem === 'insp360' && m.motivo_os === 'TRANSIÇÃO 360' && m.prazo_os === null));
  assert.deepEqual([...new Set(manuais.map(m => m.fiscal_email))].sort(), [A.email, C.email]);  // B fica com o CVS
  assert.ok(manuais.filter(m => m.fiscal_email === C.email).every(m => m.status === 'pendente')); // 3º fiscal
  assert.ok(manuais.every(m => m.qtd_fiscais === 3 || m.complexidade === 'alta'));
  const insp360 = await db_getInsp360(r.numero);
  assert.deepEqual(insp360.editores, [A.email, C.email]);
  assert.equal((await db_getInsp360Fiscal(C.email, MES, ANO)).length, 1);
  assert.equal((await db_getInsp360Fiscal(B.email, MES, ANO)).length, 0);
  // Conferência: o "documento" do 360 reúne todos os lançamentos da inspeção
  // (todos os fiscais-360 e CNAEs) — "Autorizar"/homologar vale para o grupo.
  const grupo = await db_getManuaisPorInsp360(r.numero);
  assert.equal(grupo.length, manuais.length);
  assert.ok(grupo.some(m => m.status === 'pendente') && grupo.some(m => m.status === 'enviado'));

  // Antes da decisão do gestor: Ana tira um CNAE extra e corrige o nº.
  const insp2 = { ...insp, numeroDoc: '999', cnaesExtras: ['2222-2/02'] };
  const calc2 = await calcularInspecao360(insp2, ctx);
  const r2 = await salvarInspecao360({ insp: insp2, calc: calc2, existente: insp360, usuario: A });
  assert.equal(r2.numero, r.numero);
  const depois = db.todos('manuais');
  assert.ok(!depois.some(m => m.visa_cnae === '6666-6/06'), 'CNAE retirado: lançamentos removidos');
  assert.ok(depois.every(m => m.numero === '999'));

  // Gestor homologa: a inspeção fica só leitura, como o lançamento manual —
  // nada muda, nem nasce lançamento novo (p.ex. CNAE incluído).
  const homologado = depois.find(m => m.fiscal_email === A.email && m.visa_cnae === '1111-1/01');
  db._col('manuais').set(homologado.id, { ...db._col('manuais').get(homologado.id), status: 'aceito' });
  const insp3 = { ...insp2, numeroDoc: '777', cnaesExtras: ['2222-2/02', '6666-6/06'] };
  const calc3 = await calcularInspecao360(insp3, ctx);
  await assert.rejects(
    salvarInspecao360({ insp: insp3, calc: calc3, existente: await db_getInsp360(r.numero), usuario: A }),
    /já foi homologada/);
  assert.equal(db.todos('manuais').length, depois.length, 'nenhum lançamento novo');
  assert.ok(db.todos('manuais').every(m => m.numero === '999'), 'nada alterado');
  assert.equal(db._col('manuais').get(homologado.id).status, 'aceito');

  // Recusa também trava; devolvido à fila ("↩ Pendente"), volta a editar.
  db._col('manuais').set(homologado.id, { ...db._col('manuais').get(homologado.id), status: 'recusado' });
  await assert.rejects(
    salvarInspecao360({ insp: insp3, calc: calc3, existente: await db_getInsp360(r.numero), usuario: A }),
    /já foi devolvida/);
  db._col('manuais').set(homologado.id, { ...db._col('manuais').get(homologado.id), status: 'enviado' });
  await salvarInspecao360({ insp: insp2, calc: calc2, existente: await db_getInsp360(r.numero), usuario: A });
  db._col('manuais').set(homologado.id, { ...db._col('manuais').get(homologado.id), status: 'aceito' });

  // Exclusão bloqueada enquanto houver lançamento travado.
  await assert.rejects(excluirInspecao360(await db_getInsp360(r.numero)), /conferido pela gerência \(homologado\)/);
  db._col('manuais').set(homologado.id, { ...db._col('manuais').get(homologado.id), status: 'enviado' });
  const n = await excluirInspecao360(await db_getInsp360(r.numero));
  assert.equal(n, depois.length);
  assert.equal(db.todos('manuais').length, 0);
  assert.equal(await db_getInsp360(r.numero), null);
});

test('360: autorização do 3º fiscal vale para a equipe; edição grava a revisão do fiscal', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctx = { cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado, usuarioEmail: A.email };
  const D = { email: 'd@teste', nome: 'Davi Dias' };
  const insp = { ...formulario(CASOS[0]), fiscais: [A, B, C].map(f => ({ ...f, eh360: true })) };
  const r = await salvarInspecao360({ insp, calc: await calcularInspecao360(insp, ctx), existente: null, usuario: A });
  const idC = db.todos('manuais').find(m => m.fiscal_email === C.email).id;
  assert.equal(db._col('manuais').get(idC).status, 'pendente');
  assert.equal(db._col('manuais').get(idC).revisao_fiscal, undefined, 'criação não é revisão');

  // Gestor autoriza (como a Conferência grava).
  const autorizado = {
    ...db._col('manuais').get(idC), status: 'enviado', motivo_pendencia: null,
    terceiro_autorizado: true, terceiro_autorizado_equipe: equipeChave([A.nome, B.nome, C.nome]),
  };
  db._col('manuais').set(idC, autorizado);

  // Fiscal corrige o nº do documento: mesma equipe → continua autorizado.
  const insp2 = { ...insp, numeroDoc: '555' };
  await salvarInspecao360({ insp: insp2, calc: await calcularInspecao360(insp2, ctx), existente: await db_getInsp360(r.numero), usuario: A });
  let dC = db._col('manuais').get(idC);
  assert.equal(dC.status, 'enviado');
  assert.equal(dC.terceiro_autorizado, true);
  assert.equal(dC.revisao_fiscal, 1, 'cada regravação é uma revisão');
  assert.ok(dC.alterado_fiscal_em);

  // Davi entra como 4º fiscal: equipe mudou → C volta a pendente.
  const insp3 = { ...insp2, fiscais: [A, B, C, D].map(f => ({ ...f, eh360: true })) };
  await salvarInspecao360({ insp: insp3, calc: await calcularInspecao360(insp3, ctx), existente: await db_getInsp360(r.numero), usuario: A });
  dC = db._col('manuais').get(idC);
  assert.equal(dC.status, 'pendente');
  assert.equal(dC.terceiro_autorizado, false);
  assert.equal(dC.motivo_pendencia, MOTIVO_EQUIPE_ALTERADA);
  assert.equal(db.todos('manuais').find(m => m.fiscal_email === D.email).status, 'pendente');
});

test('operação fiscal manual no mesmo dia NÃO zera a vistoria 360 (acumulam desde dez/2026)', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  db.semear('manuais', 'opf', { fiscal_email: A.email, mes: MES, ano: ANO, data: '2026-11-16',
    tipo_codigo: 'OPF', item_pontuacao: 15, status: 'enviado', pontos: 48 });
  db.semear('manuais', 'srv', { fiscal_email: A.email, mes: MES, ano: ANO, data: '2026-11-16',
    tipo_codigo: 'SRV', item_pontuacao: 14, status: 'enviado', pontos: 48 });
  const cnaeMap = await insp360CarregarCnaeMap();
  const docs = await db_getManuais(A.email, MES, ANO);
  const estado = await _getEstadoPontosVisa(new Map(), A.email, MES, ANO, A.nome, docs);
  const insp = { ...formulario(CASOS[1]), data: '2026-11-16',
    fiscais: [{ ...A, eh360: true }, { ...B, eh360: true }] };
  const calc = await calcularInspecao360(insp, { cnaeMap, usuarioEmail: A.email, estadoPontosUsuario: estado });
  const [fa, fb] = calc.porFiscal;
  assert.ok(fa.ehUsuario && fa.lancamentos.length);
  // OPF (e SRV) no dia não zeram: o fiscal pontua igual ao colega, sem motivo de zeragem.
  assert.ok(fa.lancamentos.every(l => l.pontos > 0 && !l.zeradoMotivo),
    JSON.stringify(fa.lancamentos.map(l => [l.pontos, l.zeradoMotivo])));
  assert.deepEqual(fa.lancamentos.map(l => l.pontos), fb.lancamentos.map(l => l.pontos));
  // A regra avulsa da homologação também não vê conflito com a OPF.
  assert.equal(await motivoNaoCumulatividadeVistoria(A.email, '2026-11-16'), null);
});

test('origem insp360 nas regras de não cumulatividade', () => {
  const plt360 = { origem: 'insp360', tipo_codigo: 'PLT', status: 'enviado' };
  const vis360 = { origem: 'insp360', tipo_codigo: 'VIS', status: 'enviado' };
  const rel360 = { origem: 'insp360', tipo_codigo: 'REL', item_pontuacao: 10, status: 'enviado' };
  assert.equal(ehPlantaoManual(plt360), false, 'PRORROGAÇÃO do 360 não é plantão manual');
  assert.equal(ehAtividadeDiaInteiroManual(plt360), false);
  assert.equal(ehOpfManual({ ...plt360, tipo_codigo: 'OPF' }), false);
  assert.equal(ehVistoriaQualquer(vis360), true);
  assert.equal(ehRelAltaImportada(rel360), true);
  assert.equal(ehPlantaoManual({ origem: 'manual', tipo_codigo: 'PLT', status: 'enviado' }), true);
});

test('dia inteiro: OPF e SRV acumulam no mesmo dia (nos dois sentidos); plantão não', async () => {
  // Pares
  assert.equal(conflitamDiaInteiro('OPF', 'SRV'), false);
  assert.equal(conflitamDiaInteiro('SRV', 'OPF'), false);
  assert.equal(conflitamDiaInteiro('PLT', 'OPF'), true);
  assert.equal(conflitamDiaInteiro('SRV', 'PLT'), true);
  assert.equal(conflitamDiaInteiro('OPF', 'OPF'), true);
  assert.equal(conflitamDiaInteiro('SRV', 'SRV'), true);

  const db = new fake.FakeFirestore();
  window.db = db;
  const man = (id, data, tipo, extra) => db.semear('manuais', id, { fiscal_email: C.email,
    mes: MES, ano: ANO, data, origem: 'manual', tipo_codigo: tipo, tipo_nome: tipo,
    status: 'enviado', pontos: 48, ...(extra || {}) });
  man('opf20', '2026-11-20', 'OPF');
  man('srv21', '2026-11-21', 'SRV');
  man('plt23', '2026-11-23', 'PLT');
  const ids = (l) => l.map(m => m.id);
  // OPF já lançada → SRV liberado; SRV já lançado → OPF liberada
  assert.deepEqual(ids(await atividadesDiaInteiroNoDia(C.email, '2026-11-20', null, 'SRV')), []);
  assert.deepEqual(ids(await atividadesDiaInteiroNoDia(C.email, '2026-11-21', null, 'OPF')), []);
  // Continuam bloqueados: plantão × OPF/SRV e a mesma atividade repetida
  assert.deepEqual(ids(await atividadesDiaInteiroNoDia(C.email, '2026-11-20', null, 'PLT')), ['opf20']);
  assert.deepEqual(ids(await atividadesDiaInteiroNoDia(C.email, '2026-11-23', null, 'SRV')), ['plt23']);
  assert.deepEqual(ids(await atividadesDiaInteiroNoDia(C.email, '2026-11-21', null, 'SRV')), ['srv21']);

  // Revalidação: OPF + SRV homologados no mesmo dia NÃO são reabertos; PLT + SRV são.
  db.semear('manuais', 'hOpf', { fiscal_email: C.email, mes: MES, ano: ANO, data: '2026-11-24',
    origem: 'manual', tipo_codigo: 'OPF', status: 'aceito', pontos: 48, pontos_homologado: 48 });
  db.semear('manuais', 'hSrv', { fiscal_email: C.email, mes: MES, ano: ANO, data: '2026-11-24',
    origem: 'manual', tipo_codigo: 'SRV', status: 'aceito', pontos: 48, pontos_homologado: 48 });
  db.semear('manuais', 'hPlt', { fiscal_email: C.email, mes: MES, ano: ANO, data: '2026-11-25',
    origem: 'manual', tipo_codigo: 'PLT', status: 'aceito', pontos: 48, pontos_homologado: 48 });
  db.semear('manuais', 'hSrv2', { fiscal_email: C.email, mes: MES, ano: ANO, data: '2026-11-25',
    origem: 'manual', tipo_codigo: 'SRV', status: 'aceito', pontos: 48, pontos_homologado: 48 });
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  await revalidarMesVISA({ mes: MES, ano: ANO });
  const doc = (id) => db._col('manuais').get(id);
  assert.equal(doc('hOpf').status, 'aceito');
  assert.equal(doc('hSrv').status, 'aceito');
  assert.equal(doc('hPlt').status, 'enviado', 'plantão + serviço técnico: reaberto');
  assert.equal(doc('hSrv2').status, 'enviado');
});

test('Conferência: duplicidade CVS × 360 pela mesma inspeção', () => {
  const base = { fiscal_email: A.email, data: '2026-11-05', codigo: 'R1', visa_cnae: '1111-1/01', status: 'enviado' };
  const lista = [
    { ...base, id: 'cvs', origem: 'visa_csv' },
    { ...base, id: 'i360', origem: 'insp360' },
    { ...base, id: 'outro_cnae', origem: 'insp360', visa_cnae: '2222-2/02' },
    { ...base, id: 'outro_fiscal', origem: 'visa_csv', fiscal_email: B.email },
  ];
  assert.deepEqual([...idsDuplicidade360(lista)].sort(), ['cvs', 'i360']);
  // Resolvida pelo gestor (um recusado): sem alerta.
  lista[0].status = 'recusado';
  assert.equal(idsDuplicidade360(lista).size, 0);
});

// Visitas a partir da data de corte (DATA_CORTE_NAO_ENTREGUE): documento não
// entregue pontua como entregue (com extras) e Análise de RPA vira o tipo próprio RPA (48 pts).
const CASOS_DEZ = [
  { ctrl: 3001, data: '03.12.2026', cnae: '1111-1/01', fiscais: [A], codigo: 'R9', tipo: 'TERMO DE INTIMAÇÃO',
    entregue: false, extras: ['2222-2/02'] },
  { ctrl: 3002, data: '04.12.2026', cnae: '1111-1/01', fiscais: [B], codigo: 'R9', tipo: 'ANÁLISE DE RPA' },
  { ctrl: 3003, data: '07.12.2026', cnae: '1111-1/01', fiscais: [C], codigo: 'R9', tipo: 'TERMO DE COLETA DE AMOSTRA',
    entregue: false },
];

test('a partir do corte: não entregue pontua com extras, marca 📭 e RPA = Análise de RPA 48 pts (CVS = 360)', async () => {
  assert.equal(window.DATA_CORTE_NAO_ENTREGUE <= '2026-12-03', true, 'casos do teste depois do corte');
  const db = new fake.FakeFirestore();
  window.db = db;
  fake.congelarRelogio(Date.UTC(2026, 11, 10, 12));
  const inspCnae = ['CONTROLE;VISITA_CTRL;SUBCLASSE']
    .concat(CASOS_DEZ.flatMap((c, i) => (c.extras || []).map((x, j) => `9${i}${j};${c.ctrl};${x}`))).join('\n');
  servir([CAB, ...CASOS_DEZ.map(linhaCsv)].join('\n'), inspCnae);
  await importarInspecoesVISA({
    fiscalEmail: null, mes: 12, ano: ANO, allFiscais: FISCAIS,
    onProgress: silencioso, onProgressBar: silencioso,
  });
  const importados = db.todos('manuais');
  const cnaeMap = await insp360CarregarCnaeMap();
  const campos = [...CAMPOS_COMPARADOS, 'doc_nao_entregue'];
  const rec = (d) => Object.fromEntries(campos.map(k => [k, d[k] ?? null]));
  const ord = (x, y) => (x.fiscal_email + x.visa_cnae).localeCompare(y.fiscal_email + y.visa_cnae);
  for (const c of CASOS_DEZ) {
    const insp = formulario(c);
    const calc = await calcularInspecao360(insp, {
      cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado,
    });
    const doCvs = importados.filter(d => d.visa_controle === String(c.ctrl)).map(rec).sort(ord);
    const do360 = calc.porFiscal.flatMap(f => f.lancamentos.map(l =>
      rec(montarDocLancamento360('360-2026-00009', insp, calc, f, l)))).sort(ord);
    assert.deepEqual(do360, doCvs, `CONTROLE ${c.ctrl}`);
  }
  // Não entregue depois do corte: o extra também pontua; os dois levam a marca.
  assert.deepEqual(importados.filter(d => d.visa_controle === '3001')
    .map(d => [d.visa_cnae, d.pontos, d.doc_nao_entregue]).sort(),
    [['1111-1/01', 12, true], ['2222-2/02', 6, true]]);
  // RPA a partir do corte = tipo próprio (48 pts fixos, item 17), sem marca de entrega.
  const rpa = importados.find(d => d.visa_controle === '3002');
  assert.equal(rpa.tipo_codigo, 'RPA');
  assert.equal(rpa.tipo_nome, 'Análise de RPA');
  assert.equal(rpa.pontos, 48);
  assert.match(rpa.dispositivo_legal, /^Item 17 do Anexo VII/);
  assert.equal(rpa.doc_nao_entregue ?? null, null);
  // Auditoria de Divergências (Parametrização = mesma importação em simulação):
  // um RPA gravado pela v1.48.0 como PAS (ARQ) aparece como alterado na origem.
  db._col('manuais').set(rpa.id, { ...rpa, tipo_id: 2, tipo_codigo: 'ARQ', item_pontuacao: 5,
    tipo_nome: 'Análise de projeto arquitetônico', status: 'aceito', pontos_homologado: 12 });
  const aud = await importarInspecoesVISA({
    fiscalEmail: null, mes: 12, ano: ANO, allFiscais: FISCAIS, simulacao: true,
    onProgress: silencioso, onProgressBar: silencioso,
  });
  const audRpa = aud.relatorio.find(it => String(it.controle) === '3002');
  assert.ok(audRpa, 'auditoria aponta o RPA gravado como PAS');
  assert.match(audRpa.acao, /^reabrir/);
  assert.deepEqual(audRpa.diff.filter(d => d.campo === 'tipo_codigo').map(d => [d.de, d.para]), [['ARQ', 'RPA']]);
  assert.equal(db._col('manuais').get(rpa.id).tipo_codigo, 'ARQ', 'simulação não grava');
  // Gravado pela regra anterior como Manifestação (MAN, 12 pts):
  //   • homologado → a reimportação preserva (não reabre nem muda o tipo);
  //   • não homologado → a reimportação troca para RPA com 48 pts.
  const comoMan = { tipo_id: 5, tipo_codigo: 'MAN', item_pontuacao: 8, pontos: 12,
    tipo_nome: 'Manifestação do fiscal autuante' };
  db._col('manuais').set(rpa.id, { ...rpa, ...comoMan, status: 'aceito', pontos_homologado: 12 });
  await importarInspecoesVISA({
    fiscalEmail: null, mes: 12, ano: ANO, allFiscais: FISCAIS,
    onProgress: silencioso, onProgressBar: silencioso,
  });
  const homol = db._col('manuais').get(rpa.id);
  assert.deepEqual([homol.status, homol.tipo_codigo, homol.pontos, homol.pontos_homologado, homol.reaberto_tipo ?? null],
    ['aceito', 'MAN', 12, 12, null], 'homologado como Manifestação fica como está');
  db._col('manuais').set(rpa.id, { ...rpa, ...comoMan, status: 'enviado' });
  await importarInspecoesVISA({
    fiscalEmail: null, mes: 12, ano: ANO, allFiscais: FISCAIS,
    onProgress: silencioso, onProgressBar: silencioso,
  });
  const naoHomol = db._col('manuais').get(rpa.id);
  assert.deepEqual([naoHomol.status, naoHomol.tipo_codigo, naoHomol.tipo_nome, naoHomol.item_pontuacao, naoHomol.pontos],
    ['enviado', 'RPA', 'Análise de RPA', 17, 48], 'não homologado passa a Análise de RPA');
  // Coleta não entregue: marca 📭, pontuação da coleta inalterada.
  const col = importados.find(d => d.visa_controle === '3003');
  assert.equal(col.tipo_codigo, 'COL');
  assert.equal(col.doc_nao_entregue, true);
});

test('RPA antes do corte segue como vistoria; depois, tipo próprio RPA (48 pts sempre)', () => {
  assert.equal(resolverTipoVisa('ANÁLISE DE RPA', 'média', '2026-11-20').tipo_codigo, 'VIS');
  assert.equal(resolverTipoVisa('ANÁLISE DE RPA', 'média', window.DATA_CORTE_NAO_ENTREGUE).tipo_codigo, 'RPA');
  for (const c of ['alta', 'média', 'baixa', '']) {
    const t = resolverTipoVisa('ANÁLISE DE RPA', c, '2027-01-05');
    assert.deepEqual([t.tipo_codigo, t.item_pontuacao, t.pontos], ['RPA', 17, 48], `complexidade ${c || '(vazia)'}`);
  }
  assert.equal(resolverTipoVisa('ANÁLISE DE PAS', 'alta', '2027-01-05').pontos, 24);
  assert.equal(resolverTipoVisa('ANÁLISE DE PAS', 'média', '2026-11-20').tipo_codigo, 'ARQ');
});

test('corte em 01/12/2026: novembro (competência fechada) na regra antiga, mesmo lançado depois', () => {
  assert.equal(window.DATA_CORTE_NAO_ENTREGUE, '2026-12-01');
  // Documento não entregue: 30/11 corta os extras; 01/12 já pontua como entregue.
  assert.equal(extrasCortadosNaoEntregue(true, '2026-11-30'), true);
  assert.equal(extrasCortadosNaoEntregue(true, '2026-12-01'), false);
  assert.equal(extrasCortadosNaoEntregue(false, '2026-11-30'), false);
  // Análise de RPA: 30/11 = vistoria; 01/12 = tipo próprio RPA.
  assert.equal(resolverTipoVisa('ANÁLISE DE RPA', 'média', '2026-11-30').tipo_codigo, 'VIS');
  assert.equal(resolverTipoVisa('ANÁLISE DE RPA', 'média', '2026-12-01').tipo_codigo, 'RPA');
});

test('ícone 📭: só documento com entrega (vistoria/coleta) marcado como não entregue', () => {
  const base = { doc_nao_entregue: true, tipo_codigo: 'VIS', origem: 'visa_csv', visa_controle: '133',
    data: '2026-12-03', documento: 'TERMO DE INTIMAÇÃO', numero: '000123', fiscal_nome: 'Ana Alves' };
  assert.match(docNaoEntregueHtml(base), /doc-nao-entregue/);
  assert.match(docNaoEntregueHtml({ ...base, tipo_codigo: 'COL' }), /📭/);
  assert.equal(docNaoEntregueHtml({ ...base, tipo_codigo: 'CER' }), '');
  assert.equal(docNaoEntregueHtml({ ...base, tipo_codigo: 'ARQ' }), '');
  assert.equal(docNaoEntregueHtml({ ...base, doc_nao_entregue: null }), '');
  assert.equal(docNaoEntregueHtml({ ...base, doc_nao_entregue: undefined }), '');
  assert.match(docNaoEntregueHtml(base, true), /data-gerencia="1"/);
  assert.match(docNaoEntregueHtml({ ...base, origem: 'insp360', insp360_numero: '360-2026-00007' }),
    /data-ref="360-2026-00007"[^>]*data-origem="360"/);
});

test('validação para salvar: tudo o que a chefia confere precisa estar informado', async () => {
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctx = { cnaeMap, hoje: '2026-11-30', usuarioEmail: A.email };
  const ok = {
    codigo: 'R1', data: '2026-11-04', documento: 'TERMO DE INTIMAÇÃO', numeroDoc: '127236',
    entregue: true, cnae: '1111-1/01', cnaesExtras: ['2222-2/02'],
    fiscais: [{ ...A, eh360: true }, { ...B, eh360: false }],
  };
  const campos = (insp) => validarInspecao360(insp, ctx).map(e => e.campo);
  assert.deepEqual(campos(ok), []);

  // Nº obrigatório em TODO documento lavrado…
  assert.deepEqual(campos({ ...ok, numeroDoc: '' }), ['f-numero-doc']);
  assert.deepEqual(campos({ ...ok, numeroDoc: '   ' }), ['f-numero-doc']);
  assert.deepEqual(campos({ ...ok, documento: 'CERTIDÃO', numeroDoc: '' }), ['f-numero-doc']);
  // …em qualquer formato (a numeração do 360 não é a do talão do CVS).
  assert.deepEqual(campos({ ...ok, numeroDoc: '360/2026-15' }), []);
  assert.deepEqual(campos({ ...ok, numeroDoc: '7' }), []);
  // Demais campos.
  assert.deepEqual(campos({ ...ok, codigo: '' }), ['f-regulado-busca']);
  assert.deepEqual(campos({ ...ok, data: '' }), ['f-data']);
  assert.deepEqual(campos({ ...ok, data: '2026-12-01' }), ['f-data']);           // futura
  assert.deepEqual(campos({ ...ok, data: '2026-03-31' }), ['f-data']);           // antes de abr/2026
  assert.deepEqual(campos({ ...ok, data: '2026-10-31' }), ['f-data']);           // outubro (fechado)
  assert.deepEqual(campos({ ...ok, data: '2026-11-02' }), ['f-data']);           // véspera do início
  assert.deepEqual(campos({ ...ok, data: '2026-11-03' }), []);                   // início da Transição 360
  assert.deepEqual(campos({ ...ok, documento: '' }), ['f-documento']);
  // "Documento entregue?" saiu do formulário: a entrega vem da assinatura do
  // contribuinte no PDF do 360 (opcional) — sem resposta não bloqueia.
  assert.deepEqual(campos({ ...ok, entregue: null }), []);
  // Link do portal 360: opcional, mas só do domínio oficial.
  const LINK = 'https://360.anapolis.go.gov.br/dashboard/vigilancia-sanitaria/VISA-FISCALIZACAO/inspecoes/detalhar/6b119d88920c9d8c1eb628b5';
  assert.deepEqual(campos({ ...ok, link360: '' }), []);
  assert.deepEqual(campos({ ...ok, link360: LINK }), []);
  assert.deepEqual(campos({ ...ok, link360: 'http://360.anapolis.go.gov.br/x' }), ['f-link360']);
  assert.deepEqual(campos({ ...ok, link360: 'https://360.anapolis.go.gov.br.exemplo.com/x' }), ['f-link360']);
  assert.deepEqual(campos({ ...ok, link360: '360.anapolis.go.gov.br/x' }), ['f-link360']);
  assert.ok(insp360LinkHtml(LINK).includes('target="_blank"'));
  assert.equal(insp360LinkHtml('javascript:alert(1)'), '');
  // Conferência / Meus Lançamentos: o link do portal 360 não é mais exibido;
  // com o PDF anexado (até o fechamento), o documento/nº abre o PDF.
  const lanc = { origem: 'insp360', status: 'enviado', documento: 'TERMO DE INTIMAÇÃO', numero: '2026-00050', link_360: LINK };
  assert.equal(documentoComLink360Html(lanc), documentoComNumeroHtml(lanc));
  const URL_PDF = 'https://firebasestorage.googleapis.com/v0/b/x/o/pdf360%2F2026-12%2F360-2026-00028.pdf.gz?alt=media&token=t';
  const comPdf = { ...lanc, pdf360_url: URL_PDF, pdf360_gzip: true };
  const html = documentoComLink360Html(comPdf);
  assert.ok(html.includes('data-pdf360-url="' + URL_PDF.replace(/&/g, '&amp;') + '"'));
  assert.ok(html.includes('data-pdf360-gzip="1"'));
  assert.ok(!html.includes('360.anapolis'));
  assert.equal(documentoComLink360Html({ ...comPdf, status: 'fechado' }), documentoComNumeroHtml(lanc));
  assert.equal(documentoComLink360Html({ ...comPdf, pdf360_apagado_em: '2027-01-05T10:00:00Z' }), documentoComNumeroHtml(lanc));
  assert.equal(documentoComLink360Html({ ...comPdf, origem: 'visa_csv' }), documentoComNumeroHtml(lanc));
  assert.deepEqual(campos({ ...ok, documento: 'TERMO DE COLETA DE AMOSTRA', entregue: null }), []);
  assert.deepEqual(campos({ ...ok, documento: 'CERTIDÃO', entregue: null }), []);
  assert.deepEqual(campos({ ...ok, documento: 'ANÁLISE DE PAS', entregue: null }), []);
  assert.deepEqual(campos({ ...ok, documento: 'RELATÓRIO TÉCNICO', entregue: null }), []);
  assert.deepEqual(campos({ ...ok, cnae: '' }), ['f-cnae']);
  assert.deepEqual(campos({ ...ok, cnae: '1234-5/67' }), ['f-cnae']);           // fora da tabela
  assert.deepEqual(campos({ ...ok, cnaesExtras: ['8888-8/88'] }), ['f-cnae-extra']);
  assert.deepEqual(campos({ ...ok, fiscais: [] }), ['fiscais-linhas']);
  assert.deepEqual(campos({ ...ok, fiscais: [{ ...B, eh360: false }] }), ['fiscais-linhas']); // sem o logado
  assert.deepEqual(campos({ ...ok, fiscais: [{ ...A, eh360: true }, { ...A, eh360: true }] }), ['fiscais-linhas']);

  // Fora do catálogo do 360 (nov/2026): Prorrogação e Orientação Sanitária.
  assert.deepEqual(campos({ ...ok, documento: 'PRORROGAÇÃO' }), ['f-documento']);
  assert.deepEqual(campos({ ...ok, documento: 'ORIENTAÇÃO SANITÁRIA' }), ['f-documento']);

  // CNAE só das atividades cadastradas do regulado (como o combo do CVS).
  const comAtiv = (atividadesRegulado, insp) =>
    validarInspecao360(insp || ok, { ...ctx, atividadesRegulado }).map(e => e.campo);
  assert.deepEqual(comAtiv(['1111-1/01', '2222-2/02']), []);                     // ambos cadastrados
  assert.deepEqual(comAtiv(['2222-2/02']), ['f-cnae']);                           // informado fora
  assert.deepEqual(comAtiv(['1111-1/01']), ['f-cnae-extra']);                     // extra fora
  assert.deepEqual(comAtiv([]), []);                                              // sem cadastro (regulado especial)
  assert.deepEqual(comAtiv(null), ['f-cnae']);                                    // leitura falhou: não salva
  assert.deepEqual(comAtiv(undefined), []);                                       // regra não aplicada
  assert.deepEqual(comAtiv(null, { ...ok, codigo: '' }), ['f-regulado-busca']);   // sem regulado: só cobra o regulado
  // CNAE fora da competência continua com a mensagem de competência (uma só).
  assert.deepEqual(comAtiv(['1111-1/01'], { ...ok, cnae: '1234-5/67', cnaesExtras: [] }), ['f-cnae']);
});

test('duplicidade no 360: mesmo regulado + data + documento + nº', () => {
  const base = { codigo: 'R1', data: '2026-11-04', documento: 'TERMO DE INTIMAÇÃO', numeroDoc: '127236' };
  const gravada = { numero: '360-2026-00007', codigo: 'R1', data: '2026-11-04',
    documento: 'TERMO DE INTIMAÇÃO', numero_documento: '127236', criado_por: A.email };
  assert.equal(insp360Duplicada(base, [gravada]), gravada);
  assert.equal(insp360Duplicada({ ...base, numeroDoc: ' 127 236 ' }, [gravada]), gravada); // espaços
  assert.equal(insp360Duplicada({ ...base, numeroDoc: 'ab-1' }, [{ ...gravada, numero_documento: 'AB-1' }]).numero,
    gravada.numero);                                                                        // caixa
  assert.equal(insp360Duplicada({ ...base, data: '2026-11-05' }, [gravada]), null);
  assert.equal(insp360Duplicada({ ...base, documento: 'TERMO DE NOTIFICAÇÃO' }, [gravada]), null);
  assert.equal(insp360Duplicada({ ...base, numeroDoc: '127237' }, [gravada]), null);
  assert.equal(insp360Duplicada({ ...base, codigo: 'R2' }, [gravada]), null);
  assert.equal(insp360Duplicada(base, [gravada], gravada.numero), null);                   // a própria, em edição
  assert.equal(insp360Duplicada(base, []), null);
});

test('salvar recusa a mesma inspeção lançada de novo (também por um colega 360)', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  const insp = { ...formulario(CASOS[1]), fiscais: [{ ...A, eh360: true }, { ...B, eh360: true }] };
  const calc = await calcularInspecao360(insp, { cnaeMap });
  const r = await salvarInspecao360({ insp, calc, existente: null, usuario: A });
  const qtd = db.todos('manuais').length;

  for (const usuario of [A, B]) {
    await assert.rejects(salvarInspecao360({ insp, calc, existente: null, usuario }),
      (e) => e.campo === 'f-numero-doc' && e.message.includes(r.numero));
  }
  assert.equal(db.todos('insp360').length, 1);
  assert.equal(db.todos('manuais').length, qtd, 'nenhum lançamento a mais');

  // Editar a própria inspeção continua permitido; outro nº do documento é outra inspeção.
  await salvarInspecao360({ insp, calc, existente: await db_getInsp360(r.numero), usuario: A });
  const outra = { ...insp, numeroDoc: insp.numeroDoc + '9' };
  const r2 = await salvarInspecao360({ insp: outra, calc: await calcularInspecao360(outra, { cnaeMap }), existente: null, usuario: A });
  assert.notEqual(r2.numero, r.numero);
});

// ── Revalidação do mês com lançamentos 360 (regras do dia dos colegas) ──
test('revalidação: regras do dia aplicadas aos lançamentos 360 igual ao CSV', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const vis360 = (id, data, extra) => db.semear('manuais', id, {
    fiscal_email: B.email, fiscal_nome: B.nome, mes: MES, ano: ANO, data,
    origem: 'insp360', controle: '360-2026-00009', tipo_codigo: 'VIS', item_pontuacao: 2,
    status: 'enviado', pontos: 9, pontos_nominal: 9, qtd_fiscais: 2,
    dispositivo_legal_nominal: 'Item 2 + E.2', dispositivo_legal: 'Item 2 + E.2', ...(extra || {}),
  });
  vis360('v_plt', '2026-11-05');                         // colega com plantão manual no dia
  vis360('v_esc', '2026-11-06');                         // colega escalado pela gerência
  vis360('v_ocr', '2026-11-07');                         // dia coberto por ocorrência aceita
  vis360('v_ok1', '2026-11-10'); vis360('v_ok2', '2026-11-10');   // duas vistorias: acumulam
  vis360('v_hom', '2026-11-11', { status: 'aceito', pontos_homologado: 9 }); // homologado em conflito
  db.semear('manuais', 'plt5', { fiscal_email: B.email, mes: MES, ano: ANO, data: '2026-11-05',
    origem: 'manual', tipo_codigo: 'PLT', status: 'enviado', pontos: 48 });
  db.semear('manuais', 'plt11', { fiscal_email: B.email, mes: MES, ano: ANO, data: '2026-11-11',
    origem: 'manual', tipo_codigo: 'PLT', status: 'enviado', pontos: 48 });
  // OPF acumula com vistoria (dez/2026): não zera, e a zerada antes volta a pontuar.
  vis360('v_opf', '2026-11-12');
  vis360('v_opf0', '2026-11-13', { pontos: 0, dispositivo_legal: 'Item 18 (rejeita)',
    zerado_motivo: 'Operação fiscal manual em 13/11/2026 — não cumulativo com vistoria (Anexo VII, item 18).' });
  for (const d of ['12', '13']) {
    db.semear('manuais', 'opf' + d, { fiscal_email: B.email, mes: MES, ano: ANO, data: '2026-11-' + d,
      origem: 'manual', tipo_codigo: 'OPF', status: 'enviado', pontos: 48 });
  }
  db.semear('ocorrencias', 'o1', { fiscal_email: B.email, mes: MES, ano: ANO, status: 'aceito',
    data_inicio: '2026-11-07', data_fim: '2026-11-07', tipo: 'ferias' });
  const escalaOrig = window.datasEscaladoNoMes;
  window.datasEscaladoNoMes = async (nome) => new Set(nome === B.nome ? ['2026-11-06'] : []);
  const doc = (id) => db._col('manuais').get(id);
  try {
    const r = await revalidarMesVISA({ mes: MES, ano: ANO });
    assert.equal(doc('v_plt').pontos, 0);
    assert.match(doc('v_plt').zerado_motivo, /^Plantão fiscal registrado em \d{2}\/11\/2026; a inspeção não é cumulativa/);
    assert.equal(doc('v_esc').pontos, 0);
    assert.match(doc('v_esc').zerado_motivo, /escalado/);
    assert.equal(doc('v_ocr'), undefined, 'dia de ocorrência: o CSV nem criaria — excluído');
    assert.equal(doc('v_ok1').pontos, 9); assert.equal(doc('v_ok2').pontos, 9);
    assert.equal(doc('v_hom').status, 'enviado', 'homologado em conflito é reaberto');
    assert.equal(doc('v_hom').pontos, 0);
    assert.equal(doc('v_opf').pontos, 9, 'OPF no dia não zera a vistoria');
    assert.equal(doc('v_opf').status, 'enviado');
    assert.equal(doc('v_opf0').pontos, 9, 'zerada antes pela OPF: volta a pontuar');
    assert.equal(doc('v_opf0').zerado_motivo, null);
    assert.equal(doc('v_opf0').dispositivo_legal, 'Item 2 + E.2');
    assert.equal(r.restaurados_360, 1);
    assert.equal(doc('opf12').status, 'enviado', 'a OPF também não é reaberta');
    assert.equal(r.excluidos_360, 1);
    assert.equal(db.todos('visa_import_locks').length, 0, 'lock liberado');

    // Gerente decide homologar com pontos mesmo assim (discricionário): fica.
    db._col('manuais').set('v_hom', { ...doc('v_hom'), status: 'aceito', pontos_homologado: 9 });
    // O colega apaga o plantão: a vistoria volta a pontuar (o CSV recalcularia).
    db._col('manuais').delete('plt5');
    window.datasEscaladoNoMes = async () => new Set();
    const r2 = await revalidarMesVISA({ mes: MES, ano: ANO });
    assert.equal(doc('v_plt').pontos, 9);
    assert.equal(doc('v_plt').zerado_motivo, null);
    assert.equal(doc('v_plt').dispositivo_legal, 'Item 2 + E.2');
    assert.equal(doc('v_esc').pontos, 9, 'saiu da escala: volta a pontuar');
    assert.equal(doc('v_hom').status, 'aceito', 'decisão do gerente preservada');
    assert.equal(doc('v_hom').pontos_homologado, 9);
    assert.equal(r2.restaurados_360, 2);
    assert.equal(r2.reabertos_incompat, 0);
  } finally {
    window.datasEscaladoNoMes = escalaOrig;
  }
});

test('lançamento 360 grava a pontuação nominal (base para devolver os pontos)', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  db.semear('manuais', 'plt', { fiscal_email: A.email, mes: MES, ano: ANO, data: '2026-11-17',
    origem: 'manual', tipo_codigo: 'PLT', status: 'enviado', pontos: 48 });
  const cnaeMap = await insp360CarregarCnaeMap();
  const estado = await _getEstadoPontosVisa(new Map(), A.email, MES, ANO, A.nome, await db_getManuais(A.email, MES, ANO));
  const insp = { ...formulario(CASOS[0]), data: '2026-11-17', fiscais: [{ ...A, eh360: true }] };
  const calc = await calcularInspecao360(insp, { cnaeMap, usuarioEmail: A.email, estadoPontosUsuario: estado });
  const d = montarDocLancamento360('360-2026-00001', insp, calc, calc.porFiscal[0], calc.porFiscal[0].lancamentos[0]);
  assert.equal(d.pontos, 0);
  assert.equal(d.pontos_nominal, 12);
  assert.match(d.dispositivo_legal_nominal, /Item 2/);
});

test('salvar e excluir no 360 marcam insp360_sequencia/rev (dispara a revalidação)', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  assert.equal(await db_getRevisaoInsp360(), null);
  fake.congelarRelogio(Date.UTC(2026, 10, 5, 12));
  const insp = { ...formulario(CASOS[0]), data: '2026-11-05', fiscais: [{ ...A, eh360: true }] };
  const calc = await calcularInspecao360(insp, { cnaeMap });
  const r = await salvarInspecao360({ insp, calc, existente: null, usuario: A });
  const rev1 = await db_getRevisaoInsp360();
  assert.ok(rev1 > 0);
  assert.equal(db._col('insp360_sequencia').get('rev').por, A.email);
  fake.congelarRelogio(Date.UTC(2026, 10, 5, 13));
  await excluirInspecao360(await db_getInsp360(r.numero));
  assert.ok((await db_getRevisaoInsp360()) > rev1);
});

test('importação automática: 360 mudou e CSVs não → só a revalidação do mês', async () => {
  vm.runInThisContext(fs.readFileSync(path.join(RAIZ, 'js/visa-auto-import.js'), 'utf8'),
    { filename: 'js/visa-auto-import.js' });
  const db = new fake.FakeFirestore();
  window.db = db;
  const shas = { 'data/inspecoes.csv': 'aaa', 'data/cnae.csv': 'bbb' };
  window.fetchGitHubDirBlobShas = async () => shas;
  const compOrig = window.db_getProximaCompetencia;
  window.db_getProximaCompetencia = async () => ({ mes: MES, ano: ANO });
  const importOrig = window.importarInspecoesVISA;
  let importou = 0;
  window.importarInspecoesVISA = async () => { importou++; return {}; };
  try {
    db.semear('app_config', 'import_state', { visa: { blob_shas: shas, mes: MES, ano: ANO }, insp360_rev: 1000 });
    db.semear('manuais', 'v360', { fiscal_email: B.email, fiscal_nome: B.nome, mes: MES, ano: ANO,
      data: '2026-11-05', origem: 'insp360', controle: '360-2026-00001', tipo_codigo: 'VIS',
      item_pontuacao: 2, status: 'enviado', pontos: 9, pontos_nominal: 9 });
    db.semear('manuais', 'plt', { fiscal_email: B.email, mes: MES, ano: ANO, data: '2026-11-05',
      origem: 'manual', tipo_codigo: 'PLT', status: 'enviado', pontos: 48 });
    const admin = { perfil: 'Administrador', email: 'gestor@teste', nome: 'Gestor' };

    // Marca do 360 igual à já revalidada: nada a fazer.
    fake.congelarRelogio(1000);
    db.semear('insp360_sequencia', 'rev', { em: firebase.firestore.FieldValue.serverTimestamp(), por: A.email });
    await verificarEImportarVISA(admin);
    assert.equal(db._col('manuais').get('v360').pontos, 9);

    // Fiscal salvou no 360 depois: revalida o mês, sem reimportar o CSV.
    fake.congelarRelogio(5000);
    db.semear('insp360_sequencia', 'rev', { em: firebase.firestore.FieldValue.serverTimestamp(), por: A.email });
    await verificarEImportarVISA(admin);
    assert.equal(importou, 0, 'não reimporta o CSV');
    assert.equal(db._col('manuais').get('v360').pontos, 0, 'regra do dia aplicada ao colega');
    const st = db._col('app_config').get('import_state');
    assert.equal(st.insp360_rev, 5000);
    assert.equal(st.runs.at(-1).tipo, 'revalida_360');

    // Próximo ciclo sem novidade: não roda de novo.
    db._col('manuais').set('v360', { ...db._col('manuais').get('v360'), pontos: 7 });
    await verificarEImportarVISA(admin);
    assert.equal(db._col('manuais').get('v360').pontos, 7);
  } finally {
    window.db_getProximaCompetencia = compOrig;
    window.importarInspecoesVISA = importOrig;
  }
});

test('Duração da Inspeção: com OS válida, cada lançamento se repete de 1 a 5 vezes', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctx = { cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado, usuarioEmail: A.email };

  // Formato da OS: OS-AAAA-00000 (5 dígitos no fim).
  assert.equal(insp360OsValida('OS-2026-00025'), true);
  assert.equal(insp360OsValida(' os-2026-00025 '), true);
  for (const v of ['', 'OS-2026-25', '2026-00025', 'OS-26-00025', 'OS-2026-000250', 'OS 2026 00025']) {
    assert.equal(insp360OsValida(v), false, v);
  }
  const TN = 'TERMO DE NOTIFICAÇÃO';
  assert.equal(insp360Duracao({ documento: TN, osNumero: 'OS-2026-00025', duracao: 3 }), 3);
  assert.equal(insp360Duracao({ documento: 'Termo de Notificacao', osNumero: 'OS-2026-00025', duracao: 3 }), 3,
    'acento e caixa não importam');
  assert.equal(insp360Duracao({ documento: TN, osNumero: 'OS-2026-00025', duracao: 9 }), 1);
  assert.equal(insp360Duracao({ documento: TN, osNumero: '123', duracao: 3 }), 1, 'sem OS válida: sempre 1');
  // Só o Termo de Notificação tem Duração; os demais documentos: sempre 1.
  for (const doc of DOCUMENTOS_360.filter(d => d !== TN)) {
    assert.equal(insp360Duracao({ documento: doc, osNumero: 'OS-2026-00025', duracao: 3 }), 1, doc);
    assert.equal(insp360DuracaoPermitida(doc), false, doc);
  }
  assert.equal(insp360DuracaoPermitida(TN), true);

  // Dupla (A e B) com CNAE informado + 2 extras = 6 lançamentos; duração 3 → 18.
  const insp = { ...formulario(CASOS[1]), osNumero: 'OS-2026-00025', duracao: 3 };
  const calc = await calcularInspecao360(insp, ctx);
  const base = calc.porFiscal.reduce((s, f) => s + f.lancamentos.length, 0);
  assert.equal(base, 6);
  const r = await salvarInspecao360({ insp, calc, existente: null, usuario: A });
  let manuais = db.todos('manuais');
  assert.equal(manuais.length, base * 3);
  assert.equal(r.criados, base * 3);
  const idBase = db_insp360DocId(r.numero, A.email, '1111-1/01');
  assert.ok(manuais.some(m => m.id === idBase), '1ª repetição mantém o id de sempre');
  assert.ok(manuais.some(m => m.id === idBase + '_r2') && manuais.some(m => m.id === idBase + '_r3'));
  assert.deepEqual(manuais.filter(m => m.fiscal_email === A.email && m.visa_cnae === '1111-1/01')
    .map(m => [m.insp360_repeticao, m.insp360_duracao]).sort(), [[1, 3], [2, 3], [3, 3]]);
  assert.ok(manuais.every(m => / \(dia de inspeção [123] de 3\)$/.test(m.descricao)));
  // Uma repetição por dia útil a partir da data do documento (qua 04/11).
  assert.deepEqual(manuais.filter(m => m.fiscal_email === A.email && m.visa_cnae === '1111-1/01')
    .sort((a, b) => a.insp360_repeticao - b.insp360_repeticao).map(m => [m.data, m.mes, m.insp360_data_documento]),
    [['2026-11-04', 11, '2026-11-04'], ['2026-11-05', 11, '2026-11-04'], ['2026-11-06', 11, '2026-11-04']]);
  const gravada = await db_getInsp360(r.numero);
  assert.equal(gravada.duracao, 3);
  assert.equal(gravada.lancamentos.length, base * 3);

  // Edição: duração 1 apaga as repetições que sobram.
  const insp1 = { ...insp, duracao: 1 };
  const r1 = await salvarInspecao360({ insp: insp1, calc: await calcularInspecao360(insp1, ctx), existente: gravada, usuario: A });
  assert.equal(r1.removidos, base * 2);
  manuais = db.todos('manuais');
  assert.equal(manuais.length, base);
  assert.ok(manuais.every(m => m.insp360_repeticao === 1 && m.insp360_duracao === 1 && !/dia de inspeção/.test(m.descricao)));
  assert.equal((await db_getInsp360(r.numero)).duracao, 1);

  // Sem OS válida a duração escolhida não vale: grava uma vez só.
  const db2 = new fake.FakeFirestore();
  window.db = db2;
  const semOs = { ...formulario(CASOS[1]), osNumero: '12345', duracao: 4 };
  await salvarInspecao360({ insp: semOs, calc: await calcularInspecao360(semOs, ctx), existente: null, usuario: A });
  assert.equal(db2.todos('manuais').length, base);

  // Outro documento (Análise de RPA) com OS válida e duração 3: um lançamento só.
  const db3 = new fake.FakeFirestore();
  window.db = db3;
  const rpa = { ...formulario(CASOS[1]), data: '2026-12-16', documento: 'ANÁLISE DE RPA', osNumero: 'OS-2026-00025', duracao: 3 };
  const rRpa = await salvarInspecao360({ insp: rpa, calc: await calcularInspecao360(rpa, ctx), existente: null, usuario: A });
  assert.equal(db3.todos('manuais').length, 2, 'dupla, só o CNAE informado, 1 dia');
  assert.ok(db3.todos('manuais').every(m => m.tipo_codigo === 'RPA' && m.pontos === 48 && m.insp360_duracao === 1));
  assert.equal((await db_getInsp360(rRpa.numero)).duracao, 1);
});

test('validação: duração acima de 1 exige OS no formato OS-AAAA-00000', async () => {
  const cnaeMap = await insp360CarregarCnaeMap();
  const base = { ...formulario(CASOS[0]), documento: 'TERMO DE NOTIFICAÇÃO', data: '2026-12-02', fiscais: [{ ...A, eh360: true }] };
  const ctx = { cnaeMap, hoje: '2026-12-08', usuarioEmail: A.email };
  const campos = (i) => validarInspecao360(i, ctx).filter(e => e.campo === 'f-duracao').map(e => e.msg);
  assert.deepEqual(campos({ ...base, osNumero: 'OS-2026-00025', duracao: 5 }), []);
  assert.deepEqual(campos({ ...base, osNumero: '', duracao: 1 }), []);
  assert.match(campos({ ...base, osNumero: 'OS-2026-25', duracao: 2 })[0], /OS-AAAA-00000/);
  assert.match(campos({ ...base, osNumero: 'OS-2026-00025', duracao: 6 })[0], /entre 1 e 5/);
  // Fora do Termo de Notificação, duração > 1 é recusada.
  assert.match(campos({ ...base, documento: 'TERMO DE INTIMAÇÃO', osNumero: 'OS-2026-00025', duracao: 2 })[0],
    /só para o Termo de Notificação/);
  assert.deepEqual(campos({ ...base, documento: 'ANÁLISE DE RPA', osNumero: 'OS-2026-00025', duracao: 1 }), []);
});

test('Duração da Inspeção: repetições em dias úteis seguidos (pula fim de semana e feriado; vira o mês)', async () => {
  await carregarFeriadosMunicipais();
  const datas = (data, duracao) => insp360DatasRepeticoes({ data, documento: 'TERMO DE NOTIFICAÇÃO', osNumero: 'OS-2026-00025', duracao });
  // Sexta 04/12: segue na segunda.
  assert.deepEqual(datas('2026-12-04', 5), ['2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10']);
  // 24/12 (ponto facultativo, feriados.csv) e 25/12 (Natal) pulados.
  assert.deepEqual(datas('2026-12-23', 4), ['2026-12-23', '2026-12-28', '2026-12-29', '2026-12-30']);
  // Sem OS válida: só a data do documento.
  assert.deepEqual(insp360DatasRepeticoes({ data: '2026-12-04', osNumero: '', duracao: 3 }), ['2026-12-04']);

  // Virada do mês: a repetição de 01/12 vai para dezembro e a inspeção é listada nos dois meses.
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctx = { cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado, usuarioEmail: A.email };
  const insp = { ...formulario(CASOS[0]), documento: 'TERMO DE NOTIFICAÇÃO', data: '2026-11-30', osNumero: 'OS-2026-00025', duracao: 2 };
  const r = await salvarInspecao360({ insp, calc: await calcularInspecao360(insp, ctx), existente: null, usuario: A });
  const ms = db.todos('manuais').sort((a, b) => a.insp360_repeticao - b.insp360_repeticao);
  assert.deepEqual(ms.map(m => [m.data, m.mes, m.ano]), [['2026-11-30', 11, 2026], ['2026-12-01', 12, 2026]]);
  const g = await db_getInsp360(r.numero);
  assert.equal(g.data, '2026-11-30');
  assert.ok(g.chaves.includes(db_insp360ChaveListagem(11, 2026, A.email)));
  assert.ok(g.chaves.includes(db_insp360ChaveListagem(12, 2026, A.email)));
});

test('Duração da Inspeção: repetição segue o original (só ele é editado/decidido)', () => {
  const orig = { id: 'i360_360-2026-00032_4644-3-01_a', origem: 'insp360', insp360_repeticao: 1, insp360_duracao: 5 };
  const rep = { ...orig, id: orig.id + '_r3', insp360_repeticao: 3, insp360_data_documento: '2026-12-04' };
  assert.equal(ehRepeticao360(orig), false);
  assert.equal(ehRepeticao360(rep), true);
  assert.equal(ehRepeticao360({ origem: 'visa_csv', insp360_repeticao: 2 }), false);
  assert.equal(idOriginal360(rep), orig.id);
  assert.equal(idOriginal360(orig), orig.id);
  assert.match(repeticaoSegueHtml(rep), /Segue o 1º dia \(04\/12\/2026\)/);
  assert.match(repeticaoSegueHtml(rep), /Dia de inspeção 3 de 5 da inspeção/);
  assert.doesNotMatch(repeticaoSegueHtml(rep), /[Rr]epetição|original/);
  assert.equal(repeticaoSegueHtml(orig), '');
});

test('balão da Duração da Inspeção (Conferência e Meus Lançamentos)', () => {
  const m = { origem: 'insp360', insp360_numero: '360-2026-00031', os_numero: 'OS-2026-00025',
    insp360_duracao: 3, insp360_repeticao: 2 };
  const html = duracao360Html(m);
  assert.match(html, /class="badge duracao360"/);
  assert.match(html, />🔁 2\/3</);
  assert.match(html, /execução prevista em 3 dias úteis, conforme procedimento específico/);
  assert.match(html, /dia de inspeção 2 de 3/);
  assert.match(html, /não se trata de lançamento em duplicidade/);
  assert.doesNotMatch(html, /[Rr]epetição|durou/);
  assert.equal(duracao360Html({ ...m, insp360_duracao: 1, insp360_repeticao: 1 }), '');
  assert.equal(duracao360Html({ ...m, insp360_duracao: undefined }), '', 'lançamento antigo, sem duração');
  assert.equal(duracao360Html({ ...m, origem: 'visa_csv' }), '');
});

test('descrição gravada antes da v1.59.2: "(repetição N/X)" é exibida como dia de inspeção', () => {
  const d = 'CNAE 4644-3/01 — Comercio atacadista de medicamentos e drogas de uso humano';
  assert.equal(descricaoLancamentoTxt({ descricao: d + ' (repetição 4/5)' }), d + ' (dia de inspeção 4 de 5)');
  assert.equal(descricaoLancamentoTxt({ descricao: d + ' (dia de inspeção 4 de 5)' }), d + ' (dia de inspeção 4 de 5)');
  assert.equal(descricaoLancamentoTxt({ descricao: d }), d);
  assert.equal(descricaoLancamentoTxt({}), '');
  assert.equal(duracaoDiasTxt(1), '1 dia útil');
  assert.equal(duracaoDiasTxt(5), '5 dias úteis');
});

test('pontuação exibida no padrão brasileiro (vírgula decimal, ponto de milhar)', () => {
  assert.equal(formatPontos(45.45), '45,45');
  assert.equal(formatPontos(1000), '1.000');
  assert.equal(formatPontos(12.5), '12,5');
  assert.equal(formatPontos(16), '16');
  assert.equal(formatPontos(0.1 + 0.2), '0,3');
  assert.equal(formatPontos(-0), '0');
  assert.equal(formatPontos(undefined), '0');
});

test('mensagens (v1.62.0): janelas negativas sem base legal, com orientação e variante da gerência', () => {
  // Modal estável: o document falso devolve um elemento novo a cada consulta.
  const corpo = el(), titulo = el();
  const modal = Object.assign(el(), {
    querySelector: (sel) => (sel === '#rb-title' ? titulo : corpo),
  });
  const original = document.getElementById;
  document.getElementById = () => modal;
  try {
    const motivo = 'Plantão fiscal manual em 05/11/2026 — não cumulativo com vistoria (Anexo VII, item 9).';
    window.abrirZeradoMotivo({ motivo });
    assert.doesNotMatch(corpo.innerHTML, /base legal|Anexo VII|Decreto/);
    assert.match(corpo.innerHTML, /Em caso de dúvida, procure a gerência\./);
    assert.match(corpo.innerHTML, /não indica irregularidade/);

    window.abrirZeradoMotivo({ motivo, gestao: '1' });
    assert.doesNotMatch(corpo.innerHTML, /procure a gerência|irregularidade|base legal/);

    window.abrirReaberto({ tipo: 'origem', motivo: 'A inspeção CONTROLE 9 foi alterada no WCVS (Anexo VII, item 9).', anterior: '12' });
    assert.doesNotMatch(corpo.innerHTML, /base legal|Nada foi perdido|você/);
    assert.match(corpo.innerHTML, /procure a gerência/);
    assert.match(corpo.innerHTML, /12 pontos/);

    window.abrirReaberto({ tipo: 'fiscal_removido', motivo: 'x', gestao: '1' });
    assert.doesNotMatch(corpo.innerHTML, /procure a gerência/);
    assert.equal(titulo.textContent, '🔄 Fiscal excluído da equipe da inspeção (CVS)');
  } finally {
    document.getElementById = original;
  }
  assert.match(window.zeradoWarningHtml({ zerado_motivo: 'x' }, true), /data-gestao="1"/);
  assert.doesNotMatch(window.zeradoWarningHtml({ zerado_motivo: 'x' }), /data-gestao/);
  assert.match(window.reabertoWarningHtml({ reaberto_tipo: 'origem', reaberto_motivo: 'x' }, true), /data-gestao="1"/);
  // Rótulos e valores gravados na tabela do que mudou seguem o glossário.
  assert.equal(window.rotuloCampoOrigem('Item do Anexo VII'), 'Item da tabela de pontuação');
  assert.equal(window.valorCampoOrigem('data', '2026-11-05'), '05/11/2026');
  assert.equal(window.valorCampoOrigem('cnae_origem', 'CAE'), 'adicional');
  assert.equal(window.valorCampoOrigem('qualquer', ''), '—');
});

test('mensagens (v1.62.0): msgErro esconde o detalhe técnico, mas não a recusa de negócio', () => {
  const orig = console.error; console.error = () => {};
  try {
    const tec = window.msgErro('salvar o lançamento', new Error('FirebaseError: [code=unavailable]'));
    assert.equal(tec, 'Não foi possível salvar o lançamento. Verifique a conexão e tente novamente. ' +
      'Se o problema persistir, procure a gerência.');
    const neg = Object.assign(new Error('Para salvar, o fiscal logado deve constar da equipe da inspeção.'), { negocio: true });
    assert.equal(window.msgErro('salvar a inspeção', neg), neg.message);
    assert.match(window.msgErroTecnico('importar', new Error('HTTP 403')), /^Não foi possível importar\. Detalhe técnico: HTTP 403$/);
  } finally {
    console.error = orig;
  }
});

test('textos gravados (v1.63.0): pendência reconhecida, letra E.2 e conversão dos textos antigos', () => {
  // A pendência reescrita continua reconhecida (regex de ehPendenteTerceiroFiscal).
  for (const t of [MOTIVO_PENDENCIA_360, MOTIVO_EQUIPE_ALTERADA,
    'Inspeção com mais de dois fiscais sem autorização prévia registrada na OS ou no ofício de origem; aguarda autorização da gerência.']) {
    assert.ok(window.ehPendenteTerceiroFiscal({ status: 'pendente', motivo_pendencia: t }), t);
    assert.doesNotMatch(t, /chefia|administrador/);
  }
  // E.2 é letra do Anexo VII; a citação continua fora do texto exibido.
  const disp = window.dispositivoLegal(2, 9, true);
  assert.match(disp, /combinado com a letra E\.2 do Anexo VII do Decreto 49\.723\/2023$/);
  assert.equal(window.semCitacaoLegal('Pontuação reduzida (letra E.2 do Anexo VII).').texto, 'Pontuação reduzida.');
  // Registros antigos exibidos no padrão novo.
  const s = window.suavizarCaixaAlta;
  assert.equal(s('A inspeção CONTROLE 123 foi alterada no WCVS'), 'A inspeção de controle nº 123 foi alterada no CVS');
  assert.equal(s('Ocorrência: Férias — aceita pelo administrador (x)'), 'Ocorrência: Férias — deferida pela gerência (x)');
  assert.equal(s('Férias — sincronizado automaticamente do VISA'), 'Férias — registro automático a partir da escala de férias');
  assert.equal(s('o dia 2026-11-05 passou a ser coberto'), 'a data 05/11/2026 passou a ser coberto');
  assert.equal(s('A equipe da inspeção mudou depois da autorização — aguardando nova autorização da chefia'),
    'A equipe da inspeção mudou depois da autorização; aguarda nova autorização da gerência.');
});

test('glossário (v1.61.0): situação, tipo de atividade e competência por extenso', () => {
  assert.equal(rotuloSituacao('enviado'), 'Aguardando homologação');
  assert.equal(rotuloSituacao('pendente'), 'Aguardando autorização');
  assert.equal(rotuloSituacao('aceito'), 'Homologado');
  assert.equal(rotuloSituacao('homologado'), 'Homologado');
  assert.equal(rotuloSituacao('recusado'), 'Devolvido');
  assert.equal(rotuloSituacao('fechado'), 'Competência fechada');
  assert.equal(rotuloSituacao('reaberto'), 'Em nova conferência');
  assert.equal(rotuloSituacao('manual'), 'Lançado no RMPF');
  assert.equal(rotuloSituacao('xyz'), '—', 'valor desconhecido nunca aparece cru');
  assert.match(badge('recusado'), /badge-recusado">Devolvido</);
  assert.match(badge('xyz'), />—</);
  assert.doesNotMatch(badge('aceito') + badge('recusado') + badge('enviado'), /Aceito|Recusado|Enviado/);

  assert.equal(rotuloSituacaoOcorrencia('pendente'), 'Em análise');
  assert.equal(rotuloSituacaoOcorrencia('aceito'), 'Deferida');
  assert.equal(rotuloSituacaoOcorrencia('recusado'), 'Indeferida');

  assert.equal(rotuloTipoAtividade('OPF'), 'Operações fiscais não previstas / extraordinárias');
  assert.equal(rotuloTipoAtividade('MAN', 'Manifestação do servidor autuante'), 'Manifestação do fiscal autuante');
  assert.equal(rotuloTipoAtividade('ZZZ', 'Nome gravado'), 'Nome gravado');
  assert.equal(rotuloTipoAtividade(3), 'Plantão fiscal');

  assert.equal(fmtCompetencia(12, 2026), 'dezembro/2026');
  assert.equal(fmtCompetencia(3, 2027, true), 'mar/2027');
  assert.equal(mesAnoLabel(11, 2026), 'novembro/2026');
});

test('Duração da Inspeção: repetições do 3º fiscal herdam a autorização da 1ª', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctx = { cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado, usuarioEmail: A.email };
  const D = { email: 'd@teste', nome: 'Davi Dias' };
  const insp = { ...formulario(CASOS[0]), documento: 'TERMO DE NOTIFICAÇÃO', osNumero: 'OS-2026-00025', duracao: 1,
    fiscais: [A, B, C].map(f => ({ ...f, eh360: true })) };
  const r = await salvarInspecao360({ insp, calc: await calcularInspecao360(insp, ctx), existente: null, usuario: A });
  const idC1 = db_insp360DocId(r.numero, C.email, '1111-1/01');
  assert.equal(db._col('manuais').get(idC1).status, 'pendente');

  // Gestor autoriza a repetição 1 (como a Conferência grava).
  db._col('manuais').set(idC1, {
    ...db._col('manuais').get(idC1), status: 'enviado', motivo_pendencia: null,
    terceiro_autorizado: true, terceiro_autorizado_por: 'gestor', terceiro_autorizado_em: '2026-12-05T10:00:00Z',
    terceiro_autorizado_equipe: equipeChave([A.nome, B.nome, C.nome]),
  });

  // Fiscal passa a duração para 5: as repetições novas de C nascem autorizadas.
  const insp5 = { ...insp, duracao: 5 };
  await salvarInspecao360({ insp: insp5, calc: await calcularInspecao360(insp5, ctx), existente: await db_getInsp360(r.numero), usuario: A });
  const dC = () => db.todos('manuais').filter(m => m.fiscal_email === C.email).sort((a, b) => a.insp360_repeticao - b.insp360_repeticao);
  assert.equal(dC().length, 5);
  assert.ok(dC().every(m => m.status === 'enviado' && m.terceiro_autorizado === true && !m.motivo_pendencia),
    JSON.stringify(dC().map(m => [m.insp360_repeticao, m.status])));
  assert.deepEqual(dC().slice(1).map(m => [m.terceiro_autorizado_herdado_de, m.terceiro_autorizado_por]),
    Array(4).fill([idC1, 'gestor']));

  // Sem herança (rules do Firestore sem lanc360AutorizacaoHerdada): repetições
  // novas do 3º fiscal nascem pendentes, aguardando a chefia.
  for (const m of dC().slice(1)) db._col('manuais').delete(m.id);
  const rSem = await salvarInspecao360({ insp: insp5, calc: await calcularInspecao360(insp5, ctx),
    existente: await db_getInsp360(r.numero), usuario: A, herdarAutorizacao: false });
  assert.equal(rSem.herdados, 0);
  assert.ok(dC().slice(1).every(m => m.status === 'pendente' && m.terceiro_autorizado !== true));
  assert.equal(dC()[0].terceiro_autorizado, true, 'a 1ª continua autorizada');

  // Repetições já gravadas como pendentes (antes desta regra) herdam ao regravar.
  for (const m of dC().slice(1)) {
    db._col('manuais').set(m.id, { ...m, status: 'pendente', motivo_pendencia: MOTIVO_PENDENCIA_360,
      terceiro_autorizado: undefined, terceiro_autorizado_equipe: undefined, terceiro_autorizado_herdado_de: undefined });
  }
  await salvarInspecao360({ insp: insp5, calc: await calcularInspecao360(insp5, ctx), existente: await db_getInsp360(r.numero), usuario: A });
  assert.ok(dC().every(m => m.status === 'enviado' && m.terceiro_autorizado === true));

  // Equipe mudou (entra o 4º fiscal): a autorização cai em todas as repetições.
  const insp6 = { ...insp5, fiscais: [A, B, C, D].map(f => ({ ...f, eh360: true })) };
  await salvarInspecao360({ insp: insp6, calc: await calcularInspecao360(insp6, ctx), existente: await db_getInsp360(r.numero), usuario: A });
  assert.ok(dC().every(m => m.status === 'pendente' && m.terceiro_autorizado === false),
    JSON.stringify(dC().map(m => [m.insp360_repeticao, m.status, m.terceiro_autorizado])));
});

// ── Inspeção com mais de dois fiscais — liberação automática (Parametrização) ──
test('liberação automática ligada: a importação do CVS grava o 3º fiscal enviado e autorizado', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  db.semear('app_config', 'terceiro_fiscal_auto', { ativo: true });
  const trio = CASOS.find(c => c.ctrl === 2005);
  servir([CAB, linhaCsv(trio)].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  await importarInspecoesVISA({ fiscalEmail: null, mes: MES, ano: ANO, allFiscais: FISCAIS,
    onProgress: silencioso, onProgressBar: silencioso });
  const c = db.todos('manuais').find(d => d.fiscal_email === C.email);
  assert.equal(c.status, 'enviado');
  assert.equal(c.motivo_pendencia, null);
  assert.equal(c.terceiro_autorizado, true);
  assert.equal(c.terceiro_liberacao, 'automatica');
  assert.equal(c.terceiro_autorizado_por, TERCEIRO_AUTO_POR);
  assert.equal(c.terceiro_autorizado_equipe, equipeChave(c.fiscais_participantes));

  // Desligada: o pendente gravado antes continua liberado (autorização persistente).
  db.semear('app_config', 'terceiro_fiscal_auto', { ativo: false });
  await importarInspecoesVISA({ fiscalEmail: null, mes: MES, ano: ANO, allFiscais: FISCAIS,
    onProgress: silencioso, onProgressBar: silencioso });
  assert.equal(db.todos('manuais').find(d => d.fiscal_email === C.email).status, 'enviado');
});

test('liberação automática ligada: pendente antigo do CVS é liberado na reimportação', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  const trio = CASOS.find(c => c.ctrl === 2005);
  servir([CAB, linhaCsv(trio)].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const imp = () => importarInspecoesVISA({ fiscalEmail: null, mes: MES, ano: ANO, allFiscais: FISCAIS,
    onProgress: silencioso, onProgressBar: silencioso });
  await imp();
  assert.equal(db.todos('manuais').find(d => d.fiscal_email === C.email).status, 'pendente');
  db.semear('app_config', 'terceiro_fiscal_auto', { ativo: true });
  await imp();
  const c = db.todos('manuais').find(d => d.fiscal_email === C.email);
  assert.equal(c.status, 'enviado');
  assert.equal(c.terceiro_liberacao, 'automatica');
  assert.equal(c.terceiro_autorizado, true);
});

test('liberação automática no Lançamento 360: o 3º fiscal é gravado enviado (sem terceiro_autorizado)', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctx = { cnaeMap, regraAreaAtiva: true, resolverArea: insp360ResolverAreaRegulado, usuarioEmail: A.email };
  const insp = { ...formulario(CASOS.find(c => c.ctrl === 2005)), documento: 'TERMO DE NOTIFICAÇÃO', osNumero: 'OS-2026-00025', duracao: 2 };
  const calc = await calcularInspecao360(insp, ctx);
  const r = await salvarInspecao360({ insp, calc, existente: null, usuario: A, liberarTerceiro: true });
  const dC = () => db.todos('manuais').filter(m => m.fiscal_email === C.email);
  assert.equal(dC().length, 2);                                    // 2 repetições
  assert.ok(dC().every(m => m.status === 'enviado' && m.motivo_pendencia === null &&
    m.terceiro_liberacao === 'automatica' && m.terceiro_autorizado !== true));
  // Flag desligada depois: regravar devolve a pendente e limpa a marca.
  const existente = await db_getInsp360(r.numero);
  await salvarInspecao360({ insp, calc, existente, usuario: A, liberarTerceiro: false });
  assert.ok(dC().every(m => m.status === 'pendente' && m.terceiro_liberacao === null));
});

test('liberarPendentesTerceiroFiscal: libera só pendência de 3º fiscal, fora de competência fechada', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  const base = { mes: MES, ano: ANO, data: '2026-11-07', fiscais_participantes: [A.nome, B.nome, C.nome] };
  db.semear('manuais', 'csv', { ...base, fiscal_email: C.email, status: 'pendente', origem: 'visa_csv',
    motivo_pendencia: 'Inspeção com mais de dois fiscais sem autorização prévia (OS/Ofício não consta como autorizado)' });
  db.semear('manuais', 'i360', { ...base, fiscal_email: C.email, status: 'pendente', origem: 'insp360',
    motivo_pendencia: MOTIVO_PENDENCIA_360, revisao_fiscal: 2 });
  db.semear('manuais', 'equipe', { ...base, fiscal_email: C.email, status: 'pendente', motivo_pendencia: MOTIVO_EQUIPE_ALTERADA });
  db.semear('manuais', 'outro', { ...base, fiscal_email: C.email, status: 'pendente', motivo_pendencia: 'outra coisa' });
  db.semear('manuais', 'env', { ...base, fiscal_email: C.email, status: 'enviado' });
  db.semear('manuais', 'dez', { ...base, mes: 12, data: '2026-12-01', fiscal_email: C.email, status: 'pendente',
    motivo_pendencia: MOTIVO_PENDENCIA_360 });
  db.semear('manuais', 'fech', { ...base, fiscal_email: 'd@teste', status: 'pendente', motivo_pendencia: MOTIVO_PENDENCIA_360 });
  await db_saveFechamento('d@teste', MES, ANO, { total: 0 });

  const sim = await liberarPendentesTerceiroFiscal({ mes: MES, ano: ANO, simulacao: true, por: 'adm@teste' });
  assert.deepEqual(sim.liberados.map(m => m.id).sort(), ['csv', 'equipe', 'i360']);
  assert.equal(db._col('manuais').get('csv').status, 'pendente', 'simulação não grava');

  const r = await liberarPendentesTerceiroFiscal({ mes: MES, ano: ANO, por: 'adm@teste', modo: 'lote' });
  assert.deepEqual(r.liberados.map(m => m.id).sort(), ['csv', 'equipe', 'i360']);
  assert.deepEqual(r.ignorados.map(x => x.m.id).sort(), ['fech', 'outro']);
  assert.equal(r.erros.length, 0);
  const g = (id) => db._col('manuais').get(id);
  for (const id of ['csv', 'equipe', 'i360']) {
    assert.equal(g(id).status, 'enviado');
    assert.equal(g(id).motivo_pendencia, null);
    assert.equal(g(id).terceiro_autorizado, true);
    assert.equal(g(id).terceiro_autorizado_por, 'adm@teste');
    assert.equal(g(id).terceiro_liberacao, 'lote');
    assert.equal(g(id).terceiro_autorizado_equipe, equipeChave(base.fiscais_participantes));
  }
  assert.equal(g('i360').revisao_fiscal, 2, 'revisão do fiscal preservada');
  assert.equal(g('outro').status, 'pendente');
  assert.equal(g('fech').status, 'pendente');
  assert.equal(g('dez').status, 'pendente', 'outro mês não é tocado');
});

test('flag "OPF e inspeção acumulam" desligada: volta o item 18 (OPF zera a vistoria do dia)', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  servir([CAB].join('\n'), 'CONTROLE;VISITA_CTRL;SUBCLASSE');
  db.semear('app_config', 'opf_vistoria_acumula', { ativo: false });
  db.semear('manuais', 'opf', { fiscal_email: A.email, mes: MES, ano: ANO, data: '2026-11-16',
    tipo_codigo: 'OPF', item_pontuacao: 15, status: 'enviado', pontos: 48 });
  try {
    assert.equal(await carregarRegraOpfVistoria(true), false);
    const cnaeMap = await insp360CarregarCnaeMap();
    const docs = await db_getManuais(A.email, MES, ANO);
    const estado = await _getEstadoPontosVisa(new Map(), A.email, MES, ANO, A.nome, docs);
    const insp = { ...formulario(CASOS[1]), data: '2026-11-16',
      fiscais: [{ ...A, eh360: true }, { ...B, eh360: true }] };
    const calc = await calcularInspecao360(insp, { cnaeMap, usuarioEmail: A.email, estadoPontosUsuario: estado });
    const [fa, fb] = calc.porFiscal;
    assert.ok(fa.lancamentos.every(l => l.pontos === 0 && /Operação fiscal registrada em 16\/11\/2026/.test(l.zeradoMotivo)));
    assert.ok(fb.lancamentos.some(l => l.pontos > 0), 'colega pontua normalmente');
    assert.match(await motivoNaoCumulatividadeVistoria(A.email, '2026-11-16'), /item 18/);
    // Ligada de novo: acumulam.
    db.semear('app_config', 'opf_vistoria_acumula', { ativo: true });
    assert.equal(await carregarRegraOpfVistoria(true), true);
    assert.equal(await motivoNaoCumulatividadeVistoria(A.email, '2026-11-16'), null);
  } finally {
    db.semear('app_config', 'opf_vistoria_acumula', { ativo: true });
    await carregarRegraOpfVistoria(true);
  }
});

test('flag OPF × inspeção sem configuração gravada: padrão é acumular', async () => {
  window.db = new fake.FakeFirestore();
  assert.equal(await carregarRegraOpfVistoria(true), true);
  assert.equal(opfAcumulaVistoria(), true);
});
