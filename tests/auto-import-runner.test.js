// tests/auto-import-runner.test.js
// O script do workflow agendado (.github/scripts/auto-import-visa.js) carrega o
// código REAL do app no Node e roda uma rodada da importação automática sem
// ninguém logado. Aqui ele roda sobre o Firestore falso (js/fake-firestore.js)
// e um GitHub falso (fetch simulado) — firebase-admin não é necessário.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';
process.env.TZ = 'America/Sao_Paulo';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const fake = require('../js/fake-firestore.js');
const runner = require(path.join(__dirname, '..', '.github', 'scripts', 'auto-import-visa.js'));

// Papa.parse mínimo (o workflow usa a biblioteca real): cabeçalho e delimitador.
const Papa = {
  parse(text, opts) {
    opts = opts || {};
    const linhas = String(text).replace(/\r/g, '').split('\n')
      .filter(l => !(opts.skipEmptyLines && !l.trim()));
    if (!linhas.length) return { data: [] };
    const delim = opts.delimiter || (linhas[0].includes(';') ? ';' : ',');
    const th = opts.transformHeader || (h => h);
    const cab = linhas[0].split(delim).map(h => th(h));
    return {
      data: linhas.slice(1).map(l => {
        const cols = l.split(delim);
        const o = {};
        cab.forEach((h, i) => { o[h] = cols[i] !== undefined ? cols[i] : ''; });
        return o;
      }),
    };
  },
};

const MES = 11, ANO = 2026;
const A = { email: 'a@teste', nome: 'Ana Alves' };
const B = { email: 'b@teste', nome: 'Bruno Braga' };

const CAB = 'CONTROLE;DT_VISITA;Atividade;tipo;Modalidade;OS;Oficio;Protocolo;Denuncia;NUMERO;Fiscal1;Fiscal2;Fiscal3;CODIGO;entrega';
const linha = (ctrl, data, f1, f2) =>
  [ctrl, data, '1111-1/01', 'VISTORIA', '', '', '', '', '', '1' + ctrl,
   f1 ? f1.nome : '', f2 ? f2.nome : '', '', 'R' + ctrl, ''].join(';');

let arquivos = {};      // caminho → conteúdo servido pelo "GitHub"
let chamadasGitHub = 0;
async function fetchFalso(url) {
  const u = String(url);
  const m = u.match(/^https:\/\/api\.github\.com\/repos\/garrado\/VISA\/contents\/(.+)$/);
  if (!m) throw new Error(`fetch inesperado: ${u}`);
  chamadasGitHub += 1;
  const p = decodeURIComponent(m[1]);
  if (p === 'data') {
    const lista = Object.entries(arquivos).map(([caminho, txt]) => ({
      type: 'file', path: caminho, sha: 'sha-' + txt.length + '-' + caminho,
    }));
    return { ok: true, status: 200, json: async () => lista, text: async () => JSON.stringify(lista) };
  }
  if (!(p in arquivos)) return { ok: false, status: 404, text: async () => '' };
  return { ok: true, status: 200, text: async () => arquivos[p] };
}

const mensagens = [];
runner.carregarAmbiente({
  db: new fake.FakeFirestore(),
  firebaseNs: fake.firebase,
  Papa,
  log: (m) => mensagens.push(m),
  fetch: fetchFalso,
});
// Fora do escopo do teste: escala de plantão e notificações push.
window.datasEscaladoNoMes = async () => new Set();
window.dispararNotificacaoFiscal = undefined;
window.notificarRecusaAlterada = undefined;

function novoBanco({ comToken = true } = {}) {
  const db = new fake.FakeFirestore();
  window.db = db;
  db.semear('app_config', 'competencia_aberta', { mes: MES, ano: ANO });
  if (comToken) db.semear('app_config', 'github_token', { token: 'ghp_teste' });
  for (const f of [A, B]) db.semear('usuarios', f.email, { ...f, perfil: 'Fiscal', ativo: true });
  arquivos = {
    'data/inspecoes.csv': [CAB, linha(2001, '05.11.2026', A, B), linha(2002, '06.11.2026', B)].join('\n'),
    'data/cnae.csv': 'Subclasse;Atividade;Complexidade;equipe\n1111-1/01;Atividade media;Media;XX',
    'data/inspecoes_cnae.csv': 'CONTROLE;VISITA_CTRL;SUBCLASSE',
    'data/inspecoes_fiscais.csv': 'CONTROLE;VISITA_CTRL;FISCAL',
  };
  chamadasGitHub = 0;
  mensagens.length = 0;
  return db;
}

const estado = (db) => db._col('app_config').get('import_state') || {};
const importados = (db) => [...db._col('manuais').values()].filter(m => m.origem === 'visa_csv');

test('carrega o código do app no Node', () => {
  for (const f of ['verificarEImportarVISA', 'importarInspecoesVISA', 'db_getImportState',
    'fetchGitHubCSV', 'fiscalEscaladoNoDia']) {
    assert.equal(typeof window[f], 'function', `${f} ausente`);
  }
});

test('rodada real: importa, registra origem github-actions e o batimento', async () => {
  const db = novoBanco();
  const r = await runner.executar({ log: () => {} });
  assert.equal(r.status, 'importado');
  assert.equal(r.ok, true);

  assert.equal(importados(db).length, 3, 'três lançamentos (2001: A e B; 2002: B)');
  const st = estado(db);
  assert.equal(st.runs.at(-1).origem, 'github-actions');
  assert.equal(st.visa.mes, MES);
  assert.ok(st.visa.blob_shas['data/inspecoes.csv']);
  assert.equal(st.visa_verificacao.status, 'importado');
  assert.equal(st.visa_verificacao.origem, 'github-actions');
  // O toast vira log.
  assert.ok(mensagens.some(m => /Inspeções do VISA atualizadas/.test(m)), mensagens.join('\n'));
});

test('segunda rodada sem mudança nos CSVs não reimporta', async () => {
  const db = novoBanco();
  await runner.executar({ log: () => {} });
  const runsAntes = estado(db).runs.length;
  const r = await runner.executar({ log: () => {} });
  assert.equal(r.status, 'sem_mudanca');
  assert.equal(r.ok, true);
  assert.equal(estado(db).runs.length, runsAntes, 'nenhuma rodada nova registrada');
  assert.equal(estado(db).visa_verificacao.status, 'sem_mudanca');
});

test('sem token do GitHub: falha (código de saída ≠ 0) e não importa', async () => {
  const db = novoBanco({ comToken: false });
  const r = await runner.executar({ log: () => {} });
  assert.equal(r.status, 'sem_token');
  assert.equal(r.ok, false);
  assert.equal(importados(db).length, 0);
});

test('GitHub recusa o token: falha (código de saída ≠ 0) e não importa', async () => {
  const db = novoBanco();
  const original = window.fetchGitHubDirBlobShas;
  const originalSha = window.fetchGitHubFileCommitSha;
  window.fetchGitHubDirBlobShas = async () => { throw new Error('Token do GitHub inválido ou expirado.'); };
  window.fetchGitHubFileCommitSha = async () => { throw new Error('Token do GitHub inválido ou expirado.'); };
  try {
    const r = await runner.executar({ log: () => {} });
    assert.equal(r.status, 'sem_shas');
    assert.equal(r.ok, false);
    assert.equal(importados(db).length, 0);
  } finally {
    window.fetchGitHubDirBlobShas = original;
    window.fetchGitHubFileCommitSha = originalSha;
  }
});

test('Firestore inacessível: erro claro (lança)', async () => {
  novoBanco();
  const db = window.db;
  window.db = { collection: () => ({ doc: () => ({ get: async () => { throw new Error('16 UNAUTHENTICATED'); } }) }) };
  try {
    await assert.rejects(runner.executar({ log: () => {} }), /Firestore inacessível.*UNAUTHENTICATED/);
  } finally {
    window.db = db;
  }
});

test('importação em andamento (trava de outro administrador): pula sem falhar', async () => {
  const db = novoBanco();
  await window.db_acquireVisaImportLock(MES, ANO, 'adm@teste', 'Adm');
  const r = await runner.executar({ log: () => {} });
  assert.equal(r.status, 'em_andamento');
  assert.equal(r.ok, true);
  assert.equal(importados(db).length, 0);
});

test('DRY_RUN: simula sem gravar nada', async () => {
  const db = novoBanco();
  const log = [];
  const r = await runner.executar({ dryRun: true, log: (m) => log.push(m) });
  assert.equal(r.status, 'simulado');
  assert.equal(importados(db).length, 0);
  assert.equal(db._col('app_config').get('import_state'), undefined);
  assert.ok(log.some(m => /"criados":3/.test(m)), log.join('\n'));
});
