// tests/recompacta-anexos.test.js — recompactação única das imagens já
// anexadas (js/recompacta-anexos.js): agrupamento por arquivo, caminho da
// cópia e a ORDEM da troca (envia → repontar todos → só então apagar).
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const RA = require('../js/recompacta-anexos.js');

const doc = (id, path, extra) => ({ id, data: { anexo_path: path, anexo_url: 'u:' + path, anexo_nome: path.split('/').pop(), mes: 11, ano: 2026, ...extra } });

test('candidatas: só fotos pela extensão; PDF/GIF/sem extensão ficam de fora', () => {
  for (const n of ['a.jpg', 'B.JPEG', 'c.png', 'd.webp', 'IMG.HEIC', 'x.jfif']) assert.equal(RA.ehImagemCandidata(n), true, n);
  for (const n of ['a.pdf', 'b.gif', 'semext', 'c.docx']) assert.equal(RA.ehImagemCandidata(n), false, n);
  assert.equal(RA.imagemPeloTipo('image/jpeg'), true);
  assert.equal(RA.imagemPeloTipo('image/gif'), false);
  assert.equal(RA.imagemPeloTipo('application/pdf'), false);
});

test('agruparPorArquivo: um item por caminho, com todos os lançamentos que o usam', () => {
  const g = RA.agruparPorArquivo([
    doc('m1', 'anexos/m1/foto.jpg'),
    doc('m2', 'anexos/m1/foto.jpg', { mes: 12 }),   // mesmo arquivo em outro lançamento
    doc('m3', 'anexos/m3/x.png'),
    { id: 'm4', data: { anexo_path: null } },
  ]);
  assert.equal(g.length, 2);
  const foto = g.find(x => x.path === 'anexos/m1/foto.jpg');
  assert.deepEqual(foto.docIds, ['m1', 'm2']);
  assert.deepEqual(foto.competencias.sort(), ['11/2026', '12/2026']);
});

test('caminhoReduzido: mesma pasta, sufixo _reduzida.jpg, nunca igual ao original', () => {
  assert.equal(RA.caminhoReduzido('anexos/abc/IMG_4803.jpeg'), 'anexos/abc/IMG_4803_reduzida.jpg');
  assert.equal(RA.caminhoReduzido('anexos/abc/image.jpg'), 'anexos/abc/image_reduzida.jpg');
  assert.equal(RA.caminhoReduzido('anexos/abc/semext'), 'anexos/abc/semext_reduzida.jpg');
  assert.equal(RA.nomeJpg('Print.PNG'), 'Print.jpg');
});

test('vale: só com ganho ≥ 10%', () => {
  assert.equal(RA.vale(1000, 900), true);
  assert.equal(RA.vale(1000, 901), false);
  assert.equal(RA.vale(0, 10), false);
});

function opsFake(falhas = {}) {
  const chamadas = [];
  return {
    chamadas,
    enviar: async (path, blob, meta) => { chamadas.push(['enviar', path, meta.customMetadata.original_bytes]); if (falhas.enviar) throw new Error('rede'); return 'url-nova'; },
    atualizar: async (id, campos) => { chamadas.push(['atualizar', id, campos.anexo_path]); if (falhas.atualizar && falhas.atualizar.includes(id)) throw new Error('permission-denied'); },
    apagar: async path => { chamadas.push(['apagar', path]); if (falhas.apagar === path) { const e = new Error('x'); e.code = falhas.codigo || 'storage/unknown'; throw e; } },
  };
}
const grupo = docIds => ({ path: 'anexos/m1/IMG_1.jpeg', nome: 'IMG_1.jpeg', docIds, bytesOriginal: 6000000, blob: { size: 450000 } });

test('troca: envia a cópia, reponta TODOS os lançamentos e só então apaga o original', async () => {
  const ops = opsFake();
  const r = await RA.trocarArquivo(grupo(['m1', 'm2']), ops);
  assert.equal(r.status, 'ok');
  assert.deepEqual(ops.chamadas, [
    ['enviar', 'anexos/m1/IMG_1_reduzida.jpg', '6000000'],
    ['atualizar', 'm1', 'anexos/m1/IMG_1_reduzida.jpg'],
    ['atualizar', 'm2', 'anexos/m1/IMG_1_reduzida.jpg'],
    ['apagar', 'anexos/m1/IMG_1.jpeg'],
  ]);
});

test('envio falha: nada é atualizado nem apagado', async () => {
  const ops = opsFake({ enviar: true });
  const r = await RA.trocarArquivo(grupo(['m1']), ops);
  assert.equal(r.status, 'erro');
  assert.deepEqual(ops.chamadas.map(c => c[0]), ['enviar']);
});

test('1ª atualização falha: a cópia é apagada e o original fica', async () => {
  const ops = opsFake({ atualizar: ['m1'] });
  const r = await RA.trocarArquivo(grupo(['m1', 'm2']), ops);
  assert.equal(r.status, 'erro');
  assert.deepEqual(ops.chamadas.at(-1), ['apagar', 'anexos/m1/IMG_1_reduzida.jpg']);
  assert.ok(!ops.chamadas.some(c => c[0] === 'apagar' && c[1] === 'anexos/m1/IMG_1.jpeg'));
});

test('falha parcial (2º lançamento): os dois arquivos ficam, original não é apagado', async () => {
  const ops = opsFake({ atualizar: ['m2'] });
  const r = await RA.trocarArquivo(grupo(['m1', 'm2']), ops);
  assert.equal(r.status, 'parcial');
  assert.ok(!ops.chamadas.some(c => c[0] === 'apagar'));
});

test('original que não apaga: trocado, com aviso; já inexistente conta como ok', async () => {
  const r1 = await RA.trocarArquivo(grupo(['m1']), opsFake({ apagar: 'anexos/m1/IMG_1.jpeg' }));
  assert.equal(r1.status, 'ok-sem-apagar');
  const r2 = await RA.trocarArquivo(grupo(['m1']), opsFake({ apagar: 'anexos/m1/IMG_1.jpeg', codigo: 'storage/object-not-found' }));
  assert.equal(r2.status, 'ok');
});

test('PDF escaneado: candidato pela extensão, caminho _reduzido.pdf', () => {
  assert.equal(RA.ehPdfCandidato('Relatorio.PDF'), true);
  assert.equal(RA.ehPdfCandidato('foto.jpg'), false);
  assert.equal(RA.caminhoReduzido('anexos/abc/scan.pdf', 'pdf'), 'anexos/abc/scan_reduzido.pdf');
  assert.equal(RA.caminhoReduzido('anexos/abc/scan.pdf'), 'anexos/abc/scan_reduzida.jpg');   // padrão = foto
});

test('agruparPorArquivo guarda o tamanho gravado (pré-filtro dos PDFs)', () => {
  const g = RA.agruparPorArquivo([{ id: 'm1', data: { anexo_path: 'anexos/m1/a.pdf', anexo_url: 'u', anexo_bytes: 900000 } }]);
  assert.equal(g[0].bytes, 900000);
});

test('troca de PDF: application/pdf, nome original mantido', async () => {
  const metas = [], camposVistos = [];
  const ops = {
    enviar: async (path, blob, meta) => { metas.push([path, meta.contentType]); return 'url-nova'; },
    atualizar: async (id, campos) => { camposVistos.push(campos); },
    apagar: async () => {},
  };
  const r = await RA.trocarArquivo({ path: 'anexos/m1/scan.pdf', nome: 'scan.pdf', formato: 'pdf', docIds: ['m1'],
    bytesOriginal: 8600000, blob: { size: 900000 } }, ops);
  assert.equal(r.status, 'ok');
  assert.deepEqual(metas, [['anexos/m1/scan_reduzido.pdf', 'application/pdf']]);
  assert.equal(camposVistos[0].anexo_nome, 'scan.pdf');
  assert.equal(camposVistos[0].anexo_bytes, 900000);
});
