// tests/diagnostico-360.test.js — diagnóstico do Lançamento 360
// (js/diagnostico-360.js): inspeção gravada pelo próprio 360 sai limpa; cada
// corrupção proposital é acusada pela regra certa, com a correção sugerida.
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
for (const f of ['js/utils.js', 'js/firestore.js', 'js/visa-import.js', 'js/insp360.js', 'js/diagnostico-360.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(RAIZ, f), 'utf8'), { filename: f });
}
console.info = _info; console.warn = _warn;
window.datasEscaladoNoMes = async () => new Set();
window.dispararNotificacaoFiscal = undefined;
window.notificarRecusaAlterada = undefined;


const A = { email: 'a@teste', nome: 'Ana Alves' };
const B = { email: 'b@teste', nome: 'Bruno Braga' };
const C = { email: 'c@teste', nome: 'Carla Costa' };
const CNAE_CSV = [
  'Subclasse;Atividade;Complexidade;equipe',
  '1111-1/01;Atividade media;Media;XX',
  '2222-2/02;Outra media;Media;XX',
  '6666-6/06;Terceira media;Media;XX',
  '7777-7/07;Fora do cadastro;Media;XX',
].join('\n');
window.fetchGitHubCSV = async (p) => (p === 'data/cnae.csv' ? CNAE_CSV : null);
const ATIV = ['1111-1/01', '2222-2/02', '6666-6/06'].map(subclasse => ({ subclasse }));
const usuarios = new Map([A, B, C].map(u => [u.email, { ...u, transicao360: true, ativo: true }]));

// Caso real do 360-2026-00024: 3 fiscais, 1 CNAE informado + 2 extras (média) → 9 lanç. de 9 pts.
const INSP = {
  codigo: 'R1', razao: 'TRANSPORTADORA X', data: '2026-12-01', documento: 'TERMO DE NOTIFICAÇÃO',
  numeroDoc: 'TN-2026-00047', entregue: true, cnae: '1111-1/01', cnaesExtras: ['2222-2/02', '6666-6/06'],
  fiscais: [A, B, C].map(f => ({ ...f, eh360: true })),
};

async function cenario() {
  const db = new fake.FakeFirestore();
  window.db = db;
  fake.congelarRelogio(Date.UTC(2026, 11, 1, 15));
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctxCalc = { cnaeMap, regraAreaAtiva: true, resolverArea: async () => null };
  const calc = await calcularInspecao360(INSP, { ...ctxCalc, usuarioEmail: A.email });
  const r = await salvarInspecao360({ insp: INSP, calc, existente: null, usuario: A });
  const insp = await db_getInsp360(r.numero);
  const lancs = () => db.todos('manuais').filter(m => m.insp360_numero === r.numero);
  const diag = async (over = {}) => {
    const i = over.insp || insp;
    const calcN = await calcularInspecao360(diag360FormDaInspecao(i), { ...ctxCalc, usuarioEmail: null });
    return diagnosticarInsp360({
      insp: i, lancs: over.lancs || lancs(), calc: calcN, dia: over.dia || new Map(), usuarios,
      outras360: over.outras360 || [i], cvs: over.cvs || [], atividades: over.atividades || ATIV,
      cnaeMap, documentos360: DOCUMENTOS_360, dataInicio360: DATA_INICIO_360, exigeEntrega: insp360ExigeEntrega,
    });
  };
  return { db, insp, lancs, diag, numero: r.numero };
}
const regra = (d, c) => d.regras.find(r => r.codigo === c);
const achadosNivel = (d, nivel) => d.regras.flatMap(r => r.achados.filter(a => a.nivel === nivel).map(a => r.codigo + ': ' + a.texto));

test('inspeção gravada pelo 360 sai limpa: 3 fiscais × 3 CNAEs = 9 lançamentos de 9 pts', async () => {
  const { diag, lancs } = await cenario();
  assert.equal(lancs().length, 9);
  assert.ok(lancs().every(l => l.pontos === 9));
  const d = await diag();
  assert.deepEqual(achadosNivel(d, 'erro'), []);
  assert.deepEqual(achadosNivel(d, 'warn'), []);
  assert.equal(d.nivelMax, 'ok');
  assert.match(d.explicacao, /9 lançamento\(s\): 3 fiscal\(is\) do 360 × 3 CNAE\(s\) — 1 CNAE informado \+ 2 CNAE\(s\) adiciona/);
  assert.deepEqual(d.porFiscal.map(p => [p.email, p.posicao, p.pontos, p.pendentes]),
    [['a@teste', 1, 27, 0], ['b@teste', 2, 27, 0], ['c@teste', 3, 0, 27]]);   // 3º fiscal: aguardando autorização
  // LAN-05 informa (ℹ️, não alerta) quem depende do "🔔 Autorizar".
  const l05 = regra(d, 'LAN-05');
  assert.equal(l05.nivel, 'info');
  assert.match(l05.achados[0].texto, /Carla Costa \(3º fiscal\): 3 lançamento\(s\), 27\.00 pts aguardando "🔔 Autorizar"/);
  const md = relatorioDiag360Markdown([d], { gerado_em: 'x', filtro: 'x' });
  assert.match(md, /## Resumo por fiscal/);
  assert.match(md, /\| Carla Costa \| 1 \| 3 \| 0\.00 \| ⏳ 27\.00 \(3º fiscal/);
  assert.match(md, /- 3º Carla Costa: 0\.00 pts enviados · ⏳ 27\.00 aguardando/);
  assert.deepEqual(relatorioDiag360Json([d], {}).fiscais.map(f => [f.email, f.pontos, f.pendentes]),
    [['a@teste', 27, 0], ['b@teste', 27, 0], ['c@teste', 0, 27]]);
});

test('corrupções são acusadas pela regra certa, com correção sugerida', async () => {
  const { diag, lancs, insp, numero } = await cenario();
  const ls = lancs();
  const [l0, l1, l2] = ls;
  const mod = ls.slice(1).map(l => ({ ...l }));
  // LAN-01: um listado sumiu (l0 fora) + um órfão
  mod.push({ ...l1, id: 'orfao_1', visa_cnae: '9999-9/99' });
  // LAN-06/LAN-03: pontos acima do nominal; qtd_fiscais errada
  mod[0].pontos = 12;
  mod[1].qtd_fiscais = 2;
  // LAN-05: 1º fiscal pendente
  const iA = mod.findIndex(l => l.fiscal_email === A.email && l.id !== l1.id && l.id !== 'orfao_1');
  mod[iA].status = 'pendente';
  // LAN-04: visa_controle
  mod[2].visa_controle = '123';
  const d = await diag({ lancs: mod });
  const cod = (c) => regra(d, c).achados.filter(a => a.nivel === 'erro' || a.nivel === 'warn');
  assert.ok(cod('LAN-01').some(a => a.doc_id === 'orfao_1' && a.correcao === 'excluir_lancamento'));
  assert.ok(cod('LAN-01').some(a => /listado na inspeção/.test(a.texto)));
  assert.ok(cod('LAN-02').some(a => a.correcao === 'regravar_inspecao'), 'faltando pelo recálculo');
  assert.ok(cod('LAN-06').some(a => a.campo === 'pontos' && a.esperado === 9));
  assert.ok(cod('LAN-03').some(a => a.campo === 'qtd_fiscais' && a.esperado === 3 && a.correcao === 'atualizar_campo'));
  assert.ok(cod('LAN-05').some(a => a.campo === 'status' && a.esperado === 'enviado'));
  assert.ok(cod('LAN-04').some(a => a.campo === 'visa_controle'));
  assert.equal(d.nivelMax, 'erro');
});

test('INS: CNAE fora do cadastro, editores, chaves, entrega, duplicidade e participante', async () => {
  const { diag, insp } = await cenario();
  const i2 = { ...insp, cnaes_extras: ['2222-2/02', '7777-7/07'], editores: [A.email], chaves: [], entregue: false,
    documento: 'CERTIDÃO', modalidade: 'X', mes: 11 };   // Certidão não pergunta entrega
  const outra = { ...i2, numero: '360-2026-99999' };
  const u2 = new Map(usuarios); u2.set(C.email, { ...C, transicao360: false });
  const d = await diagnosticarInsp360({
    insp: i2, lancs: [], calc: null, dia: new Map(), usuarios: u2, outras360: [i2, outra], cvs: [],
    atividades: ATIV, cnaeMap: await insp360CarregarCnaeMap(), documentos360: DOCUMENTOS_360,
    dataInicio360: DATA_INICIO_360, exigeEntrega: insp360ExigeEntrega,
  });
  const tem = (c, re) => assert.ok(regra(d, c).achados.some(a => re.test(a.texto)), c + ' ' + re);
  tem('INS-07', /7777-7\/07/);
  tem('INS-10', /editores/);
  tem('INS-10', /Chave de listagem/);
  tem('INS-05', /não pergunta entrega/);
  tem('INS-11', /Modalidade/);
  tem('INS-02', /mes\/ano/);
  tem('INS-12', /duplicidade de lançamento/);
  tem('INS-09', /Carla Costa gravado como participante 360/);
});

test('LAN-07: regras do dia — ocorrência e pontos diferentes do estado real', async () => {
  const { diag, lancs } = await cenario();
  const ls = lancs();
  const calcZero = { porFiscal: [{ email: B.email, lancamentos: ls.filter(l => l.fiscal_email === B.email)
    .map(l => ({ alvo: { cnae: l.visa_cnae }, pontos: 0, zeradoMotivo: 'Plantão no dia' })) }] };
  const dia = new Map([[A.email, { diaCoberto: true }], [B.email, { calc: calcZero, diaCoberto: false }]]);
  const d = await diag({ dia });
  const ach = regra(d, 'LAN-07').achados;
  assert.equal(ach.filter(a => /ocorrência aceita/.test(a.texto)).length, 3);
  assert.equal(ach.filter(a => a.esperado === 0 && a.correcao === 'revalidar_mes').length, 3);
});

test('relatórios: Markdown e JSON com a lista plana de correções', async () => {
  const { diag, lancs } = await cenario();
  const mod = lancs().map(l => ({ ...l }));
  mod[0].pontos = 12;
  const d = await diag({ lancs: mod });
  const meta = { gerado_em: '02/12/2026 10:00', filtro: 'teste', usuario: 'adm@teste', versao_app: 'x' };
  const md = relatorioDiag360Markdown([d], meta);
  assert.match(md, /# Diagnóstico do Lançamento 360/);
  assert.match(md, /\| LAN-06 \| .* \| 1 \|/);
  assert.match(md, /→ `atualizar_campo`/);
  const js = relatorioDiag360Json([d], meta);
  assert.equal(js.totais.inspecoes, 1);
  assert.ok(js.correcoes.some(c => c.regra === 'LAN-06' && c.colecao === 'manuais' && c.campo === 'pontos'));
  assert.doesNotThrow(() => JSON.stringify(js));
});

test('Duração da Inspeção: as repetições não são acusadas como fiscal + CNAE repetido', async () => {
  const db = new fake.FakeFirestore();
  window.db = db;
  fake.congelarRelogio(Date.UTC(2026, 11, 1, 15));
  const cnaeMap = await insp360CarregarCnaeMap();
  const ctxCalc = { cnaeMap, regraAreaAtiva: true, resolverArea: async () => null };
  const form = { ...INSP, osNumero: 'OS-2026-00025', duracao: 2 };
  const calc = await calcularInspecao360(form, { ...ctxCalc, usuarioEmail: A.email });
  const r = await salvarInspecao360({ insp: form, calc, existente: null, usuario: A });
  const insp = await db_getInsp360(r.numero);
  const lancs = db.todos('manuais').filter(m => m.insp360_numero === r.numero);
  assert.equal(lancs.length, 18);
  const calcN = await calcularInspecao360(diag360FormDaInspecao(insp), { ...ctxCalc, usuarioEmail: null });
  const d = diagnosticarInsp360({
    insp, lancs, calc: calcN, dia: new Map(), usuarios, outras360: [insp], cvs: [], atividades: ATIV,
    cnaeMap, documentos360: DOCUMENTOS_360, dataInicio360: DATA_INICIO_360, exigeEntrega: insp360ExigeEntrega,
  });
  assert.deepEqual(achadosNivel(d, 'erro'), []);
  assert.deepEqual(regra(d, 'LAN-09').achados, []);
  assert.deepEqual(achadosNivel(d, 'warn'), []);
  assert.match(d.explicacao, /18 lançamento\(s\): 3 fiscal\(is\) do 360 × 3 CNAE\(s\) × 2 dias de inspeção \(execução prevista em 2 dias úteis, conforme procedimento específico; OS OS-2026-00025\)/);
  // Faltando uma repetição: acusada pelo id certo.
  const semR2 = lancs.filter(l => !l.id.endsWith('_r2') || l.fiscal_email !== A.email || l.visa_cnae !== '1111-1/01');
  const d2 = diagnosticarInsp360({
    insp, lancs: semR2, calc: calcN, dia: new Map(), usuarios, outras360: [insp], cvs: [], atividades: ATIV,
    cnaeMap, documentos360: DOCUMENTOS_360, dataInicio360: DATA_INICIO_360, exigeEntrega: insp360ExigeEntrega,
  });
  const falta = regra(d2, 'LAN-02').achados.find(a => /dia de inspeção 2/.test(a.texto));
  assert.ok(falta, 'LAN-02 aponta a repetição que falta');
  assert.equal(falta.doc_id, db_insp360DocId(r.numero, A.email, '1111-1/01', 2));
});
