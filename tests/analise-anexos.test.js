const test = require('node:test');
const assert = require('node:assert/strict');
const AA = require('../js/analise-anexos.js');

const KB = 1024, MB = 1024 * 1024;
const doc = (id, nome, bytes, extra = {}) => ({ id, data: {
  anexo_nome: nome, anexo_path: `anexos/${id}/${nome}`, anexo_url: 'u', anexo_bytes: bytes,
  mes: 11, ano: 2026, fiscal_nome: 'Fiscal A', tipo_codigo: 'INS', tipo_nome: 'Inspeção', ...extra } });

test('tipoArquivo pela extensão do nome ou do caminho', () => {
  assert.equal(AA.tipoArquivo('Relatorio.PDF'), 'pdf');
  assert.equal(AA.tipoArquivo('foto.jpeg'), 'foto');
  assert.equal(AA.tipoArquivo('IMG_1.HEIC'), 'foto');
  assert.equal(AA.tipoArquivo('', 'anexos/x/a_reduzida.jpg'), 'foto');
  assert.equal(AA.tipoArquivo('planilha.xlsx'), 'outro');
});

test('faixas de tamanho', () => {
  assert.equal(AA.faixaDe(50 * KB), 'ate100k');
  assert.equal(AA.faixaDe(300 * KB), 'ate500k');
  assert.equal(AA.faixaDe(2 * MB), 'ate3m');
  assert.equal(AA.faixaDe(5 * MB), 'mais3m');
});

test('normalizar ignora lançamento sem anexo e marca reduzida/competência', () => {
  const its = AA.normalizar([
    doc('a', 'x.pdf', 2 * MB),
    doc('b', 'y_reduzida.jpg', 300 * KB, { mes: 5 }),
    { id: 'c', data: { anexo_bytes: 0, mes: 11, ano: 2026 } },
  ]);
  assert.equal(its.length, 2);
  assert.equal(its[0].tipo, 'pdf');
  assert.equal(its[0].comp, '2026-11');
  assert.equal(its[1].reduzida, true);
  assert.equal(its[1].comp, '2026-05');
  assert.equal(its[0].atividade, 'INS — Inspeção');
});

test('porTipo soma, média e mediana', () => {
  const its = AA.normalizar([doc('a', 'a.pdf', 1000), doc('b', 'b.pdf', 3000), doc('c', 'c.jpg', 500)]);
  const t = AA.porTipo(its);
  assert.equal(t.pdf.count, 2);
  assert.equal(t.pdf.bytes, 4000);
  assert.equal(t.pdf.media, 2000);
  assert.equal(t.pdf.mediana, 2000);
  assert.equal(t.foto.max, 500);
  assert.equal(t.total.count, 3);
});

test('agrupar por fiscal ordena por bytes', () => {
  const its = AA.normalizar([doc('a', 'a.pdf', 1000, { fiscal_nome: 'B' }), doc('b', 'b.jpg', 5000, { fiscal_nome: 'C' })]);
  const g = AA.agrupar(its, 'fiscal');
  assert.deepEqual(g.map(x => x.chave), ['C', 'B']);
  assert.equal(g[0].foto.count, 1);
});

test('repetidos: mesmo caminho e reenvio (mesmo nome e tamanho)', () => {
  const comum = { anexo_path: 'anexos/a/f.jpg', anexo_nome: 'f.jpg', anexo_bytes: 1000, anexo_url: 'u', mes: 11, ano: 2026 };
  const r = AA.repetidos(AA.normalizar([
    { id: 'a', data: comum }, { id: 'b', data: comum },
    doc('c', 'g.pdf', 2000), doc('d', 'g.pdf', 2000), doc('e', 'g.pdf', 2001),
  ]));
  assert.equal(r.mesmoArquivo.length, 1);
  assert.equal(r.mesmoArquivo[0].vezes, 2);
  assert.equal(r.excedenteMesmo, 1000);
  assert.equal(r.reenviados.length, 1);
  assert.equal(r.reenviados[0].copias, 2);
  assert.equal(r.excedenteReenvio, 2000);
});

test('amostra: maiores primeiro e espalhados sem repetir', () => {
  const its = AA.normalizar(Array.from({ length: 20 }, (_, k) => doc('d' + k, `f${k}.jpg`, (k + 1) * 1000)));
  const a = AA.amostra(its, 4);
  assert.deepEqual(a.maiores.map(i => i.bytes), [20000, 19000, 18000, 17000]);
  assert.equal(a.espalhados.length, 4);
  const ids = new Set([...a.maiores, ...a.espalhados].map(i => i.id));
  assert.equal(ids.size, 8);
});

test('fmtBytes e rotuloComp', () => {
  assert.equal(AA.fmtBytes(312 * KB), '312 KB');
  assert.equal(AA.fmtBytes(96.9 * MB), '96,9 MB');
  assert.equal(AA.rotuloComp('2026-11'), 'nov/26');
});
