// tests/pdf360-assinaturas.test.js
// Conferência das assinaturas do PDF do 360 (js/pdf360-assinaturas.js) e o
// ícone ✍️ das telas (js/utils.js). Dados FICTÍCIOS — nenhum nome real.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const P = require('../js/pdf360-assinaturas.js');

// ── Página de assinaturas sintética (mesmo layout do jsPDF do 360) ────────
// Duas colunas de fiscais e o responsável embaixo, à esquerda. y = topo (pt).
function item(str, cx, y, w) { return { str, x: cx - w / 2, y, w, h: 7.4 }; }
const PAGINA2 = [
  item('ANA PAULA DE SOUZA — Matrícula 1111', 160, 152, 190),
  item('Fiscal — 03/12/2026, 12:59:53', 160, 161, 110),
  item('BRUNO LIMA — Matrícula 2222', 433, 152, 160),
  item('Fiscal — 03/12/2026, 13:02:33', 433, 161, 110),
  item('CÁSSIA MARIA JOSÉ DOS REIS — Matrícula 3333', 160, 237, 220),
  item('Fiscal — 03/12/2026, 13:04:24', 160, 246, 110),
  item('Maria Contribuinte Teste', 160, 322, 100),
  item('Responsável pelo Estabelecimento — 03/12/2026, 13:09:47', 160, 331, 200),
  item('Impresso em 03/12/2026, 13:12:05', 90, 800, 120),
];

test('localiza legendas, nomes, matrículas e quadros das assinaturas', () => {
  const { segmentos } = P.agruparTexto(PAGINA2);
  const ass = P.localizarAssinantes({ numero: 2, largura: 595.28, altura: 841.89, segmentos });
  assert.deepEqual(ass.map(a => [a.papel, a.nome, a.matricula, a.quando]), [
    ['fiscal', 'ANA PAULA DE SOUZA', '1111', '2026-12-03 12:59:53'],
    ['fiscal', 'BRUNO LIMA', '2222', '2026-12-03 13:02:33'],
    ['fiscal', 'CÁSSIA MARIA JOSÉ DOS REIS', '3333', '2026-12-03 13:04:24'],
    ['responsavel', 'Maria Contribuinte Teste', null, '2026-12-03 13:09:47'],
  ]);
  // Quadro acima do nome, sem invadir a linha de texto de cima nem a coluna vizinha.
  const [a, b, c] = ass;
  assert.ok(a.quadro.y1 < 152 && a.quadro.y1 > 140);
  assert.ok(c.quadro.y0 > 161, 'o quadro da 2ª linha começa abaixo da legenda da 1ª');
  assert.ok(a.quadro.x1 <= b.quadro.x0 + 1, 'colunas não se sobrepõem');
});

test('cabeçalho: nº, CNPJ e data da inspeção', () => {
  const { linhas } = P.agruparTexto([
    item('TERMO DE NOTIFICAÇÃO', 300, 120, 150),
    item('Nº TN-2026-00077', 300, 130, 90),
    { str: 'CPF/CNPJ', x: 57, y: 200, w: 40, h: 8 },
    { str: '12.345.678/0001-90', x: 240, y: 200, w: 90, h: 8 },
    { str: 'Data da inspeção', x: 57, y: 300, w: 70, h: 8 },
    { str: '03/12/2026', x: 240, y: 300, w: 50, h: 8 },
  ]);
  const cab = P.extrairCabecalho(linhas.map(l => l.texto));
  assert.deepEqual(cab, { numero: 'TN-2026-00077', cnpj: '12.345.678/0001-90', data: '2026-12-03', titulo: 'TERMO DE NOTIFICAÇÃO' });
});

// ── Medição do traço (imagens sintéticas em tons de cinza) ───────────────
function tela(w, h, fundo) { return new Uint8ClampedArray(w * h).fill(fundo == null ? 255 : fundo); }
function pincel(g, w, h, x, y, r, cor) {
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const X = Math.round(x + dx), Y = Math.round(y + dy);
    if (X >= 0 && Y >= 0 && X < w && Y < h && dx * dx + dy * dy <= r * r) g[Y * w + X] = cor;
  }
}
// Assinatura cursiva (senoides), da esquerda à direita do quadro.
function assinar(g, w, h, x0, x1, cor, r) {
  for (let x = x0; x <= x1; x += 0.5) {
    const y = h * 0.5 + Math.sin(x / 9) * h * 0.22 + Math.sin(x / 23) * h * 0.08;
    pincel(g, w, h, x, y, r || 1.5, cor);
  }
}
function borrar(g, w, h) {
  const o = new Uint8ClampedArray(g);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += g[(y + dy) * w + x + dx];
    o[y * w + x] = s / 9;
  }
  return o;
}
// Foto de papel (retângulo cinza com sombra e grão) no meio do quadro branco.
function fotoPapel(g, w, h, { base = 140, sombra = 40, grao = 6, semente = 7 } = {}) {
  let s = semente;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const x0 = Math.round(w * 0.1), x1 = Math.round(w * 0.9), y0 = Math.round(h * 0.15), y1 = Math.round(h * 0.9);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    g[y * w + x] = base + sombra * (x - x0) / (x1 - x0) + (rnd() - 0.5) * 2 * grao;
  }
  return { x0, x1, y0, y1 };
}
const W = 750, H = 195;
const regua = (g) => { for (let x = 20; x < W - 20; x++) g[(H - 3) * W + x] = 40; };

test('traço: assinatura de tablet (fundo transparente) = ok; quadro vazio = em branco', () => {
  const g = tela(W, H); assinar(g, W, H, 150, 600, 20); regua(g);
  assert.equal(P.classificarTraco(P.medirTraco(g, W, H)), 'ok');
  const vazio = tela(W, H); regua(vazio);
  const m = P.medirTraco(vazio, W, H);
  assert.equal(m.tinta, 0, 'a régua da assinatura não conta como traço');
  assert.equal(P.classificarTraco(m), 'branco');
});

test('traço: foto de papel com traço fraco e desfocado = ok; papel sem traço (com sombra e grão) = em branco', () => {
  const g = tela(W, H); regua(g);
  const r = fotoPapel(g, W, H);
  assinar(g, W, H, r.x0 + 40, r.x1 - 60, 85, 2.5);
  const m = P.medirTraco(borrar(g, W, H), W, H);
  assert.ok(m.foto, 'reconhece a foto opaca');
  assert.equal(P.classificarTraco(m), 'ok');

  const papel = tela(W, H); regua(papel);
  fotoPapel(papel, W, H, { sombra: 70, grao: 9 });
  const mp = P.medirTraco(borrar(papel, W, H), W, H);
  assert.equal(P.classificarTraco(mp), 'branco', 'o contorno da foto e a sombra não são traço');
});

test('traço: mancha de fundo mal removido não vira assinatura', () => {
  const g = tela(W, H);
  for (let y = 40; y < 150; y++) for (let x = 200; x < 380; x++) g[y * W + x] = 150;
  const m = P.medirTraco(borrar(g, W, H), W, H);
  assert.notEqual(P.classificarTraco(m), 'ok');
});

test('traço: assinatura muito clara vira "conferir" (nunca ✅ nem ❌)', () => {
  const g = tela(W, H); regua(g);
  const r = fotoPapel(g, W, H, { base: 170, sombra: 10, grao: 3 });
  assinar(g, W, H, r.x0 + 40, r.x1 - 60, 150, 2.5);
  const cinza = borrar(g, W, H);
  const forte = P.medirTraco(cinza, W, H);
  const fraco = P.medirTraco(cinza, W, H, { contraste: 14 });
  assert.equal(P.classificarTraco(forte, fraco), 'conferir');
});

// ── Comparações com o formulário ──────────────────────────────────────────
test('nº do documento: aceita as formas usuais de digitar', () => {
  for (const d of ['2026-00050', 'TN-2026-00050', '50/2026', '00050', 'TN 50 2026']) {
    assert.equal(P.numeroConfere(d, 'TN-2026-00050'), true, d);
  }
  for (const d of ['2026-00051', '51', '50/2025']) assert.equal(P.numeroConfere(d, 'TN-2026-00050'), false, d);
  assert.equal(P.numeroConfere('50', null), null);
  assert.equal(P.cnpjConfere('12345678000190', '12.345.678/0001-90'), true);
  assert.equal(P.cnpjConfere('12345678000199', '12.345.678/0001-90'), false);
  assert.equal(P.dataConfere('2026-12-03', '2026-12-03'), true);
});

test('nomes: sem acento e sem partículas; cadastro abreviado casa se o 1º nome bate', () => {
  assert.ok(P.mesmoNome('Cássia Maria José dos Reis', 'CASSIA MARIA JOSE DOS REIS'));
  assert.ok(P.mesmoNome('Cássia Reis', 'CÁSSIA MARIA JOSÉ DOS REIS'));
  assert.ok(!P.mesmoNome('Maria Reis', 'CÁSSIA MARIA JOSÉ DOS REIS'));
  assert.ok(!P.mesmoNome('Cássia', 'CÁSSIA MARIA JOSÉ DOS REIS'), 'um nome só não basta');
});

const LEITURA = {
  cabecalho: { numero: 'TN-2026-00077', cnpj: '12.345.678/0001-90', data: '2026-12-03' },
  sha256: 'abc', nome: 'tn.pdf', conferido_em: '2026-12-03T16:00:00.000Z',
  assinantes: [
    { papel: 'fiscal', nome: 'ANA PAULA DE SOUZA', matricula: '1111', quando: '2026-12-03 12:59:53', status: 'ok', tinta: 6.2 },
    { papel: 'fiscal', nome: 'BRUNO LIMA', matricula: '2222', quando: '2026-12-03 13:02:33', status: 'branco', tinta: 0 },
    { papel: 'responsavel', nome: 'Maria Contribuinte Teste', matricula: null, quando: '2026-12-03 13:09:47', status: 'ok', tinta: 5.1 },
  ],
};
const CTX = {
  fiscais: [
    { nome: 'Ana Paula Souza', email: 'ana@x', matricula: null },
    { nome: 'Bruno Lima', email: 'bruno@x', matricula: '2222' },
  ],
  numeroDoc: '2026-00077', cnpj: '12.345.678/0001-90', data: '2026-12-03',
};

test('resumo: casa por matrícula e por nome; falta de assinatura não some', () => {
  const r = P.resumoAssinaturas(LEITURA, CTX);
  assert.deepEqual(r.fiscais.map(f => [f.email, f.status, f.casado_por, f.matricula]), [
    ['ana@x', 'ok', 'nome', '1111'],
    ['bruno@x', 'branco', 'matricula', '2222'],
  ]);
  assert.equal(r.todos_fiscais_ok, false);
  assert.equal(r.regulado_ok, true);
  assert.equal(r.completo, false);
  assert.deepEqual(r.confere, { numero: true, cnpj: true, data: true });
  assert.ok(JSON.stringify(r).length < 2000, 'resumo pequeno (Firestore)');

  // Fiscal da equipe que não está no PDF = ausente.
  const r2 = P.resumoAssinaturas(LEITURA, { ...CTX, fiscais: [...CTX.fiscais, { nome: 'Carlos Novo', email: 'c@x' }] });
  assert.equal(r2.fiscais[2].status, 'ausente');
  // Equipe mudou na edição: recalcula sem o PDF.
  const r3 = P.recalcularResumo(r, { ...CTX, fiscais: [CTX.fiscais[0]] });
  assert.equal(r3.completo, true);
  assert.equal(r3.fiscais_extras.length, 1);
  // Nº de outro documento: não confere (e não fica completo).
  const r4 = P.resumoAssinaturas(LEITURA, { ...CTX, fiscais: [CTX.fiscais[0]], numeroDoc: '2026-00078' });
  assert.equal(r4.confere.numero, false);
  assert.equal(r4.completo, false);
});

// ── Ícone ✍️ (js/utils.js) ────────────────────────────────────────────────
test('ícone ✍️: verde completo, amarelo com falta, cinza sem PDF (só documento entregue)', () => {
  const sandbox = { console, window: {}, document: undefined };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js/utils.js'), 'utf8'), sandbox, { filename: 'utils.js' });
  const completo = P.recalcularResumo(P.resumoAssinaturas(LEITURA, CTX), { ...CTX, fiscais: [CTX.fiscais[0]] });
  const base = { id: 'L1', origem: 'insp360', tipo_codigo: 'VIS', documento: 'TERMO DE NOTIFICAÇÃO', numero: '2026-00077' };
  assert.equal(sandbox.assinaturas360Estado({ ...base, assinaturas_360: completo }), 'ok');
  assert.equal(sandbox.assinaturas360Estado({ ...base, assinaturas_360: P.resumoAssinaturas(LEITURA, CTX) }), 'falta');
  assert.equal(sandbox.assinaturas360Estado(base), 'sem');
  assert.equal(sandbox.assinaturas360Estado({ ...base, origem: 'visa_csv' }), null, 'só Lançamento 360');
  assert.match(sandbox.assinaturas360Html({ ...base, assinaturas_360: completo }), /class="ass360 ass360-ok"/);
  assert.match(sandbox.assinaturas360Html(base), /PDF do 360 não anexado/);
});
