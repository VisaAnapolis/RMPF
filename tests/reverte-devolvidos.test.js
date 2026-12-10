// tests/reverte-devolvidos.test.js — página "fora do menu" para reverter os
// lançamentos DEVOLVIDOS (status 'recusado') de uma competência, quando a
// conferência do gerente teve equívoco e a correção cabe ao Master/dev.
//
// Cobre a lógica pura de montagem do patch (montarPatch) e o predicado do
// alvo (ehDevolvido), extraídos do <script> inline de reverte-devolvidos.html.
// Não sobe DOM nem Firebase reais: só stubs mínimos, como os demais testes.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(RAIZ, 'reverte-devolvidos.html'), 'utf8');

// Extrai o <script> inline (sem atributo src) — é o único <script> puro.
const m = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(m, 'não achei o <script> inline em reverte-devolvidos.html');
const codigo = m[1];

// Ambiente mínimo: o código do topo só toca DOM/guard via stubs inertes.
function el() {
  return {
    style: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    value: '', textContent: '', innerHTML: '',
    addEventListener() {}, appendChild() {}, focus() {}, setAttribute() {},
    checked: false, scrollTop: 0, scrollHeight: 0,
  };
}
const sandbox = {
  module: { exports: {} },
  document: {
    getElementById: () => el(),
    querySelector: () => el(),
    querySelectorAll: () => [],
    createElement: () => el(),
  },
  firebase: { firestore: () => ({}), auth: () => ({ currentUser: null }) },
  requireDev() {},        // guard — no-op no teste
  visaAppSidebarLink: () => '',
  alert() {}, confirm: () => true,
  location: { pathname: '/reverte-devolvidos.html' },
  window: {},
};
sandbox.window = sandbox;
vm.runInNewContext(codigo, sandbox);

const { montarPatch, ehDevolvido } = sandbox.module.exports;

test('ehDevolvido reconhece só status recusado', () => {
  assert.equal(ehDevolvido({ status: 'recusado' }), true);
  assert.equal(ehDevolvido({ status: 'enviado' }), false);
  assert.equal(ehDevolvido({ status: 'aceito' }), false);
  assert.equal(ehDevolvido({ status: 'homologado' }), false);
  assert.equal(ehDevolvido(null), false);
});

const TS = { _serverTs: true };

test('ação "fila": volta para enviado, com rastro de reabertura e auditoria', () => {
  const lanc = {
    id: 'L1', status: 'recusado', pontos: 48, pontos_homologado: null,
    motivo_recusa: 'documento sem assinatura', fiscal_nome: 'Fulano',
  };
  const p = montarPatch(lanc, 'fila', 'Equívoco do gerente; reversão pelo Master.', TS, 'dev@rmpf');

  assert.equal(p.status, 'enviado');                 // volta à fila ⏳
  assert.equal(p.motivo_recusa, null);               // sai a marca de recusa
  assert.equal(p.recusa_notificada_em, null);
  assert.equal(p.reaberto_tipo, 'devolucao_revertida');
  assert.ok(/equívoco/i.test(p.reaberto_motivo));
  assert.ok(p.reaberto_motivo.includes('documento sem assinatura')); // motivo do gerente citado
  assert.ok(p.reaberto_motivo.includes('reversão pelo Master'));      // justificativa citada
  // Não paga nada por este caminho:
  assert.equal('pontos_homologado' in p, false);
  // Auditoria preserva o motivo do gerente e quem reverteu:
  assert.equal(p.revertido_motivo_gerente, 'documento sem assinatura');
  assert.equal(p.revertido_por, 'dev@rmpf');
  assert.equal(p.revertido_justificativa, 'Equívoco do gerente; reversão pelo Master.');
  assert.equal(p.revertido_em, TS);
  assert.equal(p.updated_at, TS);
});

test('ação "pagar": homologa (aceito) com a pontuação requerida', () => {
  const lanc = {
    id: 'L2', status: 'recusado', pontos: 64, pontos_homologado: null,
    motivo_recusa: 'fora do prazo', fiscal_nome: 'Beltrano',
  };
  const p = montarPatch(lanc, 'pagar', 'Reversão determinada pelo Master.', TS, 'dev@rmpf');

  assert.equal(p.status, 'aceito');                  // homologado ✅ (igual à Conferência)
  assert.equal(p.pontos_homologado, 64);             // paga a pontuação requerida
  assert.equal(p.motivo_recusa, null);
  assert.equal(p.reaberto_tipo, null);               // decidido direto, sem reabertura
  assert.equal(p.reaberto_motivo, null);
  assert.equal(p.revertido_motivo_gerente, 'fora do prazo'); // auditoria preservada
  assert.equal(p.revertido_por, 'dev@rmpf');
});

test('ação "pagar": pontos ausente/nulo vira 0 homologado', () => {
  const p = montarPatch({ id: 'L3', status: 'recusado', pontos: null }, 'pagar', 'just mínima ok', TS, null);
  assert.equal(p.status, 'aceito');
  assert.equal(p.pontos_homologado, 0);
});
