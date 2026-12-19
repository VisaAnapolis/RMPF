// tests/fiscais-30h.test.js — regra dos fiscais de 30 h (RN-PTS-009).
// Desde dez/2026, QUEM é de 30 h vem do cadastro (usuarios.turno = mat30 |
// vesp30); não há mais lista de e-mails no código (o repositório é público).
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';
process.env.TZ = 'America/Sao_Paulo';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

const RAIZ = path.resolve(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');

global.window = global;
function el() {
  return {
    style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    innerHTML: '', textContent: '', value: '', hidden: false,
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    remove() {}, setAttribute() {}, getAttribute: () => null, focus() {}, click() {},
    querySelector: () => el(), querySelectorAll: () => [], closest: () => null,
  };
}
global.document = Object.assign(el(), {
  getElementById: () => el(), createElement: () => el(),
  body: el(), documentElement: el(), referrer: '',
});
global.matchMedia = () => ({ matches: false });
global.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
global.fetch = async () => ({ ok: false, text: async () => '' });
const _info = console.info, _warn = console.warn;
console.info = () => {}; console.warn = () => {};
vm.runInThisContext(ler('js/utils.js'), { filename: 'js/utils.js' });
global.firebase = { firestore: { FieldValue: { serverTimestamp: () => 0, delete: () => 0 } } };
vm.runInThisContext(ler('js/firestore.js'), { filename: 'js/firestore.js' });
console.info = _info; console.warn = _warn;

const U = (id, nome, turno, extra) => ({ id, nome, turno, grupo: 'Fiscal', perfil: 'Fiscal', ...extra });

// Firestore de mentira: app_config/fiscais_30h + consulta de usuarios por turno.
function simularBanco({ ativo, usuarios, falhaUsuarios }) {
  const consultas = [];
  window.db = {
    collection(nome) {
      if (nome === 'app_config') {
        return { doc: () => ({ get: async () => ({ exists: ativo !== undefined, data: () => ({ ativo }) }) }) };
      }
      return {
        where(campo, op, valor) {
          consultas.push([nome, campo, op, [...valor]]);
          return { get: async () => {
            if (falhaUsuarios) throw new Error('permission-denied');
            return { docs: usuarios.filter(u => valor.includes(u.turno))
              .map(u => ({ id: u.id, data: () => { const { id, ...d } = u; return d; } })) };
          } };
        },
      };
    },
  };
  return consultas;
}

test('sem carregar o cadastro, ninguém é de 30 h (conjunto nasce vazio)', () => {
  window.definirFiscais30h([]);
  assert.equal(window.FISCAIS_30H.size, 0);
  assert.equal(window.ehFiscal30h('ana'), false);
  assert.equal(window.pontosComFator30h(48, 'ana', true), 48);
});

test('definirFiscais30h: normaliza, substitui o conjunto e ignora vazios', () => {
  assert.equal(window.definirFiscais30h([' ANA ', 'bia', '', null]), 2);
  assert.equal(window.ehFiscal30h('ana'), true);
  assert.equal(window.ehFiscal30h(' Bia'), true);
  window.definirFiscais30h(['caio']);
  assert.equal(window.ehFiscal30h('ana'), false);
  assert.equal(window.ehFiscal30h('CAIO'), true);
});

test('fator 40/30: só para fiscal de 30 h e só com a regra ativa', () => {
  window.definirFiscais30h(['ana']);
  assert.equal(window.pontosComFator30h(48, 'ana', true), 64);
  assert.equal(window.pontosComFator30h(48, 'ANA ', true), 64);
  assert.equal(window.pontosComFator30h(48, 'ana', false), 48);
  assert.equal(window.pontosComFator30h(48, 'bia', true), 48);
  assert.equal(window.pontosComFator30h(10, 'ana', true), 13.33);
});

test('fiscais30hDoCadastro: só turnos de 30 h, por nome, e-mail pelo id do documento', () => {
  const r = window.fiscais30hDoCadastro([
    U('Bia', 'Bia', 'vesp30', { grupo: 'Administrador' }), U('ana', 'Ana', 'mat30'),
    U('caio', 'Caio', 'f40'), U('davi', 'Davi'), U('', 'Sem id', 'mat30'), null,
  ]);
  assert.deepEqual(r.map(i => [i.email, i.nome, i.turno, i.grupo]),
    [['ana', 'Ana', 'mat30', 'Fiscal'], ['bia', 'Bia', 'vesp30', 'Administrador']]);
  assert.deepEqual(window.fiscais30hDoCadastro(null), []);
});

test('db_getFiscais30hConfig: regra ativa carrega os fiscais de 30 h do cadastro', async () => {
  window.definirFiscais30h([]);
  const consultas = simularBanco({ ativo: true,
    usuarios: [U('ana', 'Ana', 'mat30'), U('bia', 'Bia', 'vesp30'), U('caio', 'Caio', 'f40')] });
  assert.deepEqual(await window.db_getFiscais30hConfig(), { ativo: true });
  assert.deepEqual(consultas, [['usuarios', 'turno', 'in', ['mat30', 'vesp30']]]);
  assert.deepEqual([...window.FISCAIS_30H].sort(), ['ana', 'bia']);
  assert.equal(window.pontosComFator30h(48, 'bia', true), 64);
  assert.equal(window.pontosComFator30h(48, 'caio', true), 48);
});

test('db_getFiscais30hConfig: regra desligada (ou sem documento) não consulta o cadastro', async () => {
  let consultas = simularBanco({ ativo: false, usuarios: [U('ana', 'Ana', 'mat30')] });
  assert.deepEqual(await window.db_getFiscais30hConfig(), { ativo: false });
  assert.equal(consultas.length, 0);
  consultas = simularBanco({ usuarios: [] });
  assert.deepEqual(await window.db_getFiscais30hConfig(), { ativo: false });
  assert.equal(consultas.length, 0);
});

test('db_getFiscais30hConfig: falha ao ler o cadastro com a regra ativa sobe como erro', async () => {
  simularBanco({ ativo: true, usuarios: [], falhaUsuarios: true });
  await assert.rejects(window.db_getFiscais30hConfig(),
    (e) => e.fiscais30hIndisponivel === true && /fiscais de 30 h/.test(e.message));
});

test('páginas que aplicam o fator avisam quando a regra não carrega', () => {
  const conf = ler('conferencia.html');
  assert.ok(conf.includes('id="alert-fiscais30h"'));
  assert.ok(conf.includes('Recarregue a página antes de homologar'));
  assert.ok(ler('corrige-opf-srv.html').includes('e.fiscais30hIndisponivel'));
});

test('js/utils.js não traz e-mail de fiscal (só o do desenvolvedor)', () => {
  const linhas = ler('js/utils.js').split('\n')
    .filter(l => /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/.test(l));
  assert.equal(linhas.length, 1, 'e-mail literal voltou ao js/utils.js');
  assert.match(linhas[0], /RMPF_EMAIL_DESENVOLVEDOR/);
});
