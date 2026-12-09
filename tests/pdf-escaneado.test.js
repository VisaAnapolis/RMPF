// tests/pdf-escaneado.test.js — partes puras de js/pdf-escaneado.js
// (assinatura, decisão, ganho mínimo, escala). Desenho/remontagem do PDF só
// existem no navegador (pdf.js + jsPDF).
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const PE = require('../js/pdf-escaneado.js');

const bytes = s => new Uint8Array(Buffer.from(s, 'latin1'));

test('pareceAssinado: /ByteRange ou /Type /Sig; não confunde com nomes parecidos', () => {
  assert.equal(PE.pareceAssinado(bytes('%PDF-1.7\n1 0 obj<</ByteRange [0 10 20 30]>>')), true);
  assert.equal(PE.pareceAssinado(bytes('<</Type /Sig /Filter /Adobe.PPKLite>>')), true);
  assert.equal(PE.pareceAssinado(bytes('<</Type/Sig>>')), true);
  assert.equal(PE.pareceAssinado(bytes('<</Type /SigFieldLock>>')), false);
  assert.equal(PE.pareceAssinado(bytes('%PDF-1.4 <</Type /Page /Contents 4 0 R>>')), false);
  assert.equal(PE.pareceAssinado(new ArrayBuffer(0)), false);
});

test('decidir: assinado e com texto nunca são comprimidos', () => {
  assert.deepEqual(PE.decidir({ escaneado: true, assinado: true, bytes: 8e6, paginas: 2 }), { acao: 'manter', motivo: 'assinado' });
  assert.deepEqual(PE.decidir({ escaneado: false, assinado: false, bytes: 8e6, paginas: 2 }), { acao: 'manter', motivo: 'texto' });
});

test('decidir: escaneado só é comprimido acima de 250 KB por página', () => {
  assert.equal(PE.decidir({ escaneado: true, bytes: 8.2 * 1048576, paginas: 2 }).acao, 'comprimir');
  assert.equal(PE.decidir({ escaneado: true, bytes: 260 * 1024, paginas: 1 }).acao, 'comprimir');
  assert.deepEqual(PE.decidir({ escaneado: true, bytes: 240 * 1024, paginas: 1 }), { acao: 'manter', motivo: 'leve' });
  assert.equal(PE.decidir({ escaneado: true, bytes: 2000 * 1024, paginas: 10 }).acao, 'manter');   // 200 KB/pág.
});

test('vale: cópia precisa ser ao menos 10% menor', () => {
  assert.equal(PE.vale(1000, 900), true);
  assert.equal(PE.vale(1000, 901), false);
  assert.equal(PE.vale(1000, 1200), false);
  assert.equal(PE.vale(1000, 0), false);
});

test('escalaPagina: lado maior em 1600 px, entre 0,5× e 3×', () => {
  assert.ok(Math.abs(PE.escalaPagina(595, 842) - 1600 / 842) < 1e-9);   // A4 retrato
  assert.ok(Math.abs(PE.escalaPagina(842, 595) - 1600 / 842) < 1e-9);   // A4 paisagem
  assert.equal(PE.escalaPagina(100, 100), 3);
  assert.equal(PE.escalaPagina(10000, 5000), 0.5);
});
