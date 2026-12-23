// tests/homologar-todos-geral.test.js — "Homologar todos os fiscais" da
// Conferência (RN-CNF-012).
//
// Extrai homologarTodosGeral de conferencia.html e a executa num contexto com
// dublês das peças que ela reaproveita do "Homologar em lote" (RN-CNF-011):
// loadConferencia, analisarLoteHomologacao, db_decidirManuais e
// _homPatchDecisao. O "banco" é um mapa em memória; db_decidirManuais imita a
// transação com estado esperado (RN-CNF-009).
//
// Cobre: percorre todos os fiscais; co-signatário já aceito num documento
// anterior não é decidido de novo; fiscal cuja carga falha não reaproveita a
// lista do anterior e vira erro; o que pede conferência individual é listado
// com o fiscal; a tela volta ao fiscal que estava aberto.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(RAIZ, 'conferencia.html'), 'utf8');

const ini = html.indexOf('async function homologarTodosGeral()');
const fim = html.indexOf("document.getElementById('btn-hom-todos-geral').addEventListener");
assert.ok(ini > 0 && fim > ini, 'homologarTodosGeral não encontrada em conferencia.html');
const fonte = html.slice(ini, fim);

// Monta um cenário novo a cada teste.
function cenario({ fiscalAberto }) {
  // Banco: lançamentos por id. doc = documento (inspeção) que agrupa fiscais.
  const banco = {
    L1: { id: 'L1', fiscal_email: 'a@x', fiscal_nome: 'Ana',   doc: 'D1', status: 'enviado', pontos: 48, data: '2026-12-02' },
    L2: { id: 'L2', fiscal_email: 'b@x', fiscal_nome: 'Bruno', doc: 'D1', status: 'enviado', pontos: 48, data: '2026-12-02' },
    L3: { id: 'L3', fiscal_email: 'a@x', fiscal_nome: 'Ana',   doc: 'D3', status: 'enviado', pontos: 12, data: '2026-12-03', individual: true },
    L4: { id: 'L4', fiscal_email: 'b@x', fiscal_nome: 'Bruno', doc: 'D4', status: 'enviado', pontos: 9,  data: '2026-12-04' },
    L5: { id: 'L5', fiscal_email: 'c@x', fiscal_nome: 'Caio',  doc: 'D5', status: 'enviado', pontos: 9,  data: '2026-12-05' },
    L6: { id: 'L6', fiscal_email: 'd@x', fiscal_nome: 'Dora',  doc: 'D6', status: 'aceito',  pontos: 9,  data: '2026-12-06' },
  };
  const decididos = [];     // ids gravados, na ordem
  const elementos = {};
  function el(id) {
    if (!elementos[id]) elementos[id] = { id, style: {}, innerHTML: '', textContent: '', disabled: false, value: '' };
    return elementos[id];
  }
  const sel = el('sel-fiscal');
  sel.options = [
    { value: '',    textContent: '— selecione —' },
    { value: 'a@x', textContent: 'Ana' },
    { value: 'b@x', textContent: 'Bruno' },
    { value: 'c@x', textContent: 'Caio' },   // carga falha
    { value: 'd@x', textContent: 'Dora' },   // nada em aberto
  ];
  sel.value = fiscalAberto;
  const selMes = el('sel-mes');
  selMes.value = '12';
  selMes.selectedOptions = [{ textContent: 'Dezembro' }];
  el('sel-ano').value = '2026';
  el('btn-hom-todos-geral').innerHTML = '✓ Homologar todos os fiscais';

  const ctx = {
    _manuais: [],
    cargas: [],
    document: { getElementById: el },
    window: { scrollY: 0, scrollTo() {} },
    requestAnimationFrame: fn => fn(),
    confirm: () => true,
    alerta: (tipo, h) => `[${tipo}]${h}`,
    escHtml: s => String(s),
    nomeCurto: s => String(s),
    fmtData: s => String(s),
    msgErro: (acao) => `Não foi possível ${acao}.`,
    renderResumo() {},
    _loteRef: m => m.id,
    _homPatchDecisao: (alvo, status, motivo, pontos) => ({ status, pontos_homologado: pontos }),
    _loteCandidatos() { return ctx._manuais.filter(m => m.status === 'enviado'); },
    async loadConferencia() {
      const email = sel.value;
      ctx.cargas.push(email);
      el('alert-area').innerHTML = '';
      if (email === 'c@x') return;                 // tempo limite: _manuais não é reatribuído
      ctx._manuais = Object.values(banco).filter(m => m.fiscal_email === email).map(m => ({ ...m }));
    },
    async analisarLoteHomologacao(email) {
      const aptos = [], fora = [];
      for (const m of ctx._manuais.filter(x => x.status === 'enviado')) {
        if (m.individual) { fora.push({ m, motivo: 'conflito de não cumulatividade' }); continue; }
        const alvos = Object.values(banco).filter(x => x.doc === m.doc && x.status === 'enviado').map(x => ({ ...x }));
        aptos.push({ doc: m, alvos, pontos: new Map(alvos.map(a => [a.id, a.pontos])), ressalvas: [] });
      }
      return { fiscalEmail: email, aptos, fora };
    },
    async db_decidirManuais(itens) {
      for (const it of itens) {
        if (banco[it.id].status !== it.esperado.status) {
          const e = new Error('alterado'); e.code = 'LANCAMENTO_ALTERADO'; throw e;
        }
      }
      for (const it of itens) { Object.assign(banco[it.id], it.patch); decididos.push(it.id); }
    },
  };
  ctx.window = Object.assign(ctx.window, ctx);
  vm.createContext(ctx);
  // `_manuais` da página é um `let` do script; aqui é propriedade do contexto.
  vm.runInContext(fonte + '\nthis.homologarTodosGeral = homologarTodosGeral;', ctx);
  return { ctx, banco, decididos, el, sel };
}

test('homologa os abertos de todos os fiscais, sem decidir o co-signatário duas vezes', async () => {
  const { ctx, banco, decididos } = cenario({ fiscalAberto: 'b@x' });
  await ctx.homologarTodosGeral();

  assert.equal(banco.L1.status, 'aceito');
  assert.equal(banco.L2.status, 'aceito');          // co-signatário, aceito pelo documento de Ana
  assert.equal(banco.L4.status, 'aceito');
  assert.equal(banco.L1.pontos_homologado, 48);
  assert.deepEqual(decididos, ['L1', 'L2', 'L4']);  // L2 gravado uma única vez
});

test('item que pede conferência individual fica de fora e é listado com o fiscal', async () => {
  const { ctx, banco, el } = cenario({ fiscalAberto: 'b@x' });
  await ctx.homologarTodosGeral();
  assert.equal(banco.L3.status, 'enviado');
  const area = el('alert-area').innerHTML;
  assert.match(area, /Ficaram para conferência individual \(1\)/);
  assert.match(area, /Ana · 2026-12-03 · <strong>L3<\/strong> — conflito de não cumulatividade/);
});

test('falha na carga de um fiscal não reaproveita a lista anterior e vira erro', async () => {
  const { ctx, banco, decididos, el } = cenario({ fiscalAberto: 'b@x' });
  await ctx.homologarTodosGeral();
  assert.equal(banco.L5.status, 'enviado');          // Caio não processado
  assert.ok(!decididos.includes('L5'));
  const area = el('alert-area').innerHTML;
  assert.match(area, /\[danger\].*Fiscais não processados \(1\)/s);
  assert.match(area, /Caio: não foi possível carregar os lançamentos/);
});

test('resumo consolidado e volta ao fiscal que estava aberto', async () => {
  const { ctx, el, sel } = cenario({ fiscalAberto: 'b@x' });
  await ctx.homologarTodosGeral();
  assert.equal(sel.value, 'b@x');
  assert.equal(sel.disabled, false);
  assert.equal(el('btn-hom-todos-geral').disabled, false);
  assert.equal(el('btn-hom-todos-geral').innerHTML, '✓ Homologar todos os fiscais');
  assert.equal(ctx.cargas.at(-1), 'b@x');            // recarregou a tela de Bruno no fim
  assert.match(el('alert-area').innerHTML,
    /\[ok\]Homologação de todos os fiscais \(Dezembro\/2026\): <strong>2<\/strong> documento\(s\) — <strong>3<\/strong> lançamento\(s\) <strong>homologado\(s\)<\/strong>, de <strong>2<\/strong> fiscal\(is\)/);
});

test('sem fiscal aberto: volta à tela inicial vazia', async () => {
  const { ctx, el, sel } = cenario({ fiscalAberto: '' });
  await ctx.homologarTodosGeral();
  assert.equal(sel.value, '');
  assert.match(el('tbody-conferencia').innerHTML, /Selecione um fiscal e competência/);
  assert.match(el('alert-area').innerHTML, /\[ok\]Homologação de todos os fiscais/);
});

test('cancelar a confirmação não grava nada', async () => {
  const { ctx, decididos } = cenario({ fiscalAberto: 'b@x' });
  ctx.confirm = () => false;
  await ctx.homologarTodosGeral();
  assert.deepEqual(decididos, []);
  assert.deepEqual(ctx.cargas, []);
});

test('fiscal, mês e ano ficam travados durante a rotina e são liberados no fim', async () => {
  const { ctx, el } = cenario({ fiscalAberto: '' });
  const campos = ['sel-fiscal', 'sel-mes', 'sel-ano', 'btn-carregar'];
  const durante = [];
  const carregar = ctx.loadConferencia;
  ctx.loadConferencia = async () => { durante.push(campos.every(id => el(id).disabled)); return carregar(); };
  await ctx.homologarTodosGeral();
  assert.ok(durante.length > 1 && durante.every(Boolean));
  assert.ok(campos.every(id => !el(id).disabled));
});
