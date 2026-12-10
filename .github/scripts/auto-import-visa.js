// .github/scripts/auto-import-visa.js
// Importação automática das inspeções do VISA SEM ninguém logado.
//
// Até aqui a importação (js/visa-auto-import.js) só rodava no navegador de um
// Administrador com parametrizacao.html ou conferencia.html aberta. Se nenhum
// administrador abrisse essas páginas no dia, os lançamentos dos fiscais
// ficavam desatualizados. Este script é chamado pelo workflow agendado
// .github/workflows/auto-import-visa.yml e roda O MESMO CÓDIGO do app
// (js/utils.js, js/firestore.js, js/visa-import.js, js/visa-auto-import.js...)
// no Node, sobre o Firestore real via firebase-admin — nada da regra de
// importação é reescrito aqui.
//
// O padrão de carga (vm.runInThisContext + navegador mínimo simulado) é o mesmo
// de tests/visa-import-snapshot.test.js.
//
// Variáveis de ambiente:
//   FIREBASE_SA_JSON  JSON da conta de serviço (secret FIREBASE_SERVICE_ACCOUNT_JSON)
//   DRY_RUN           'true' → simula a importação (simulacao: true), sem gravar nada
//
// Código de saída: 0 em sucesso (inclusive "nada mudou" e "outra importação em
// andamento"); 1 em falha — o GitHub marca a execução como falha e avisa o dono.

'use strict';
process.env.TZ = 'America/Sao_Paulo';

const fs   = require('node:fs');
const path = require('node:path');
const vm   = require('node:vm');

const RAIZ = path.resolve(__dirname, '..', '..');

// Mesma ordem dos <script> em parametrizacao.html (só os que a importação usa).
const ARQUIVOS_APP = [
  'js/utils.js',
  'js/firestore.js',
  'js/plantao-escala.js',
  'js/notifications.js',
  'js/visa-import.js',
  'js/visa-auto-import.js',
];

// Usuário "de sistema" que conduz a rodada. O perfil Administrador é exigido por
// verificarEImportarVISA; `origem` vai para app_config/import_state.runs[].
const USUARIO_SISTEMA = Object.freeze({
  email: 'automacao@github-actions',
  nome: 'Importação automática (GitHub Actions)',
  perfil: 'Administrador',
  origem: 'github-actions',
});

// Texto puro de uma mensagem HTML do toast (alerta(...)).
function textoDeHtml(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ').trim();
}

// ── Navegador mínimo simulado ──
function el() {
  return {
    style: {}, dataset: {}, children: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    innerHTML: '', textContent: '', value: '', hidden: false,
    addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {},
    insertAdjacentHTML() {}, remove() {}, setAttribute() {}, getAttribute: () => null,
    focus() {}, click() {},
    querySelector: () => el(), querySelectorAll: () => [], closest: () => null,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
  };
}

/**
 * Prepara o ambiente global e carrega o código do app.
 * @param {object}   o
 * @param {object}   o.db          Firestore (admin.firestore() ou o falso dos testes)
 * @param {object}   o.firebaseNs  objeto com .firestore.FieldValue / .Timestamp
 * @param {object}   o.Papa        PapaParse
 * @param {Function} [o.log]       destino das mensagens do toast (padrão: console.log)
 * @param {Function} [o.fetch]     fetch (padrão: o nativo do Node)
 */
function carregarAmbiente({ db, firebaseNs, Papa, log, fetch: fetchImpl }) {
  const _log = log || ((m) => console.log(m));
  const fetchNativo = fetchImpl || global.fetch;

  global.window = global;
  global.firebase = firebaseNs;
  global.Papa = Papa;
  global.document = Object.assign(el(), {
    getElementById: () => el(), createElement: () => el(),
    body: el(), documentElement: el(), referrer: '',
  });
  global.matchMedia = () => ({ matches: false });
  const _ls = new Map();
  global.localStorage = {
    getItem: (k) => (_ls.has(k) ? _ls.get(k) : null),
    setItem: (k, v) => { _ls.set(k, String(v)); },
    removeItem: (k) => { _ls.delete(k); },
  };
  // utils.js busca os feriados por caminho relativo — servido do disco.
  global.fetch = async (url, opts) => {
    if (String(url).endsWith('data/feriados.csv')) {
      const txt = fs.readFileSync(path.join(RAIZ, 'data/feriados.csv'), 'utf8');
      return { ok: true, status: 200, text: async () => txt };
    }
    return fetchNativo(url, opts);
  };
  // Timers do toast (fechar em 6 s etc.) não podem segurar o processo aberto.
  const _setTimeout = global.setTimeout;
  global.setTimeout = (fn, ms, ...args) => {
    const t = _setTimeout(fn, ms, ...args);
    if (t && t.unref) t.unref();
    return t;
  };

  for (const f of ARQUIVOS_APP) {
    vm.runInThisContext(fs.readFileSync(path.join(RAIZ, f), 'utf8'), { filename: f });
  }

  window.db = db;
  // O toast da página vira linha de log.
  window.logRolavelAppend = (_el, html) => { const t = textoDeHtml(html); if (t) _log(t); };
}

/**
 * Executa UMA rodada da importação automática.
 * @returns {Promise<{status:string, ok:boolean}>}
 */
async function executar({ dryRun, log } = {}) {
  const _log = log || ((m) => console.log(m));

  if (dryRun) {
    // Simulação: chama o importador direto com simulacao:true (não grava nada,
    // nem trava, nem registra estado), para conferir o que mudaria.
    let mes, ano;
    try {
      ({ mes, ano } = await window.db_getProximaCompetencia());
    } catch (_) {
      const d = new Date(); mes = d.getMonth() + 1; ano = d.getFullYear();
    }
    _log(`Simulação (DRY_RUN) — competência ${String(mes).padStart(2, '0')}/${ano}`);
    if (!window.visaMesAberto(mes, ano)) {
      _log('Competência fechada para importação — nada a simular.');
      return { status: 'mes_fechado', ok: true };
    }
    const allFiscais = await window.db_getTodosFiscais();
    const r = await window.importarInspecoesVISA({
      fiscalEmail: null, mes, ano, allFiscais, simulacao: true,
      onProgress: (m) => _log(textoDeHtml(m)), onProgressBar: () => {},
    });
    const resumo = {};
    for (const k of ['criados', 'atualizados', 'ignorados', 'excluidos', 'migrados',
      'reabertos', 'reabertos_orfaos', 'reabertos_incompat', 'erros']) {
      resumo[k] = (r && r[k]) || 0;
    }
    _log('Resultado da simulação: ' + JSON.stringify(resumo));
    return { status: 'simulado', ok: !resumo.erros };
  }

  // Pré-checagem: o app engole erros de leitura (fail-safe na página), então
  // falha de credencial do Firestore ou token ausente apareceria só como
  // "sem_shas". Aqui o motivo sai claro no log do Actions.
  let token;
  try {
    token = await window.db_getGitHubToken();
  } catch (e) {
    throw new Error('Firestore inacessível com a conta de serviço: ' + (e && e.message));
  }
  if (!token) {
    _log('Token do GitHub ausente em app_config/github_token (Parametrização → Manutenção técnica → 🔑 Credencial de integração).');
    return { status: 'sem_token', ok: false };
  }

  const status = await window.verificarEImportarVISA(USUARIO_SISTEMA);

  // Batimento: registra que o workflow verificou, mesmo quando nada mudou —
  // a Parametrização mostra isso para o administrador saber que está rodando.
  try {
    await window.db.collection('app_config').doc('import_state').set({
      visa_verificacao: {
        ts: new Date().toISOString(),
        origem: USUARIO_SISTEMA.origem,
        status: status || null,
      },
    }, { merge: true });
  } catch (e) {
    _log('Aviso: não foi possível gravar o batimento da verificação: ' + (e && e.message));
  }

  const ok = !['falha', 'sem_shas', 'sem_permissao'].includes(status);
  return { status, ok };
}

const DESCRICAO = {
  mes_fechado: 'Competência aberta já está fechada — nada a importar.',
  sem_token: 'Token do GitHub não configurado no app.',
  sem_shas: 'Não foi possível consultar os CSVs no repositório VISA (token do GitHub ausente, expirado ou sem acesso).',
  sem_mudanca: 'CSVs sem mudança desde a última importação — nada a fazer.',
  importado: 'Importação concluída.',
  em_andamento: 'Outra importação estava em andamento (administrador com a página aberta) — esta rodada foi pulada.',
  falha: 'A importação falhou (veja as mensagens acima).',
  ocupado: 'Já havia uma rodada em execução neste processo.',
  sem_permissao: 'Código do app não carregou corretamente (importador ausente).',
  simulado: 'Simulação concluída — nada foi gravado.',
};

async function main() {
  const json = process.env.FIREBASE_SA_JSON;
  if (!json) {
    console.error('FIREBASE_SA_JSON não definido (secret FIREBASE_SERVICE_ACCOUNT_JSON).');
    process.exit(1);
  }
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getFirestore, FieldValue, Timestamp, FieldPath } = require('firebase-admin/firestore');
  const Papa = require('papaparse');

  initializeApp({ credential: cert(JSON.parse(json)) });
  const db = getFirestore();
  const firestoreNs = Object.assign(() => db, { FieldValue, Timestamp, FieldPath });

  carregarAmbiente({ db, firebaseNs: { firestore: firestoreNs }, Papa });

  const dryRun = String(process.env.DRY_RUN || '').toLowerCase() === 'true';
  const t0 = Date.now();
  let res;
  try {
    res = await executar({ dryRun });
  } catch (e) {
    console.error('Erro inesperado:', e && (e.stack || e.message || e));
    process.exit(1);
  }
  const seg = Math.round((Date.now() - t0) / 1000);
  console.log(`\nDesfecho: ${res.status} — ${DESCRICAO[res.status] || ''} (${seg} s)`);
  // firebase-admin mantém conexões abertas; encerra explicitamente.
  process.exit(res.ok ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = { carregarAmbiente, executar, USUARIO_SISTEMA, ARQUIVOS_APP, textoDeHtml };
