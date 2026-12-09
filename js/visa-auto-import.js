// js/visa-auto-import.js
// Importação automática das inspeções do VISA para TODOS os fiscais.
//
// Substitui o clique manual no botão "Importar Inspeções do CVS": roda em
// sessão de Administrador, ao carregar a página e a cada ~1 hora enquanto o
// admin estiver logado. Só dispara a importação pesada quando algum dos CSVs
// mudou de fato — comparando o SHA do último commit que tocou
// data/inspecoes.csv e data/inspecoes_cnae.csv (CNAEs extras informados pelo
// fiscal) com o estado salvo em app_config/import_state. O lock distribuído
// (visa_import_locks) evita execuções concorrentes entre vários admins.

// 1 hora (era 10 min até a v1.57.0). Sem ninguém logado, o workflow agendado
// auto-import-visa.yml cobre o dia (8h, 12h e 17h, dias úteis).
const VISA_AUTO_IMPORT_INTERVALO_MS = 60 * 60 * 1000; // 1 hora
const VISA_AUTO_IMPORT_ARQUIVO      = 'data/inspecoes.csv';
const VISA_AUTO_IMPORT_ARQUIVO_CNAE = 'data/inspecoes_cnae.csv';

// TODOS os arquivos que alteram o resultado da importação. Antes só os dois
// primeiros eram vigiados, então mudança em requerimento/oficio/taxa/cnae/
// fiscais extras não disparava reimportação nenhuma — e o Firestore ficava
// desatualizado em relação ao WCVS sem ninguém perceber.
const VISA_AUTO_IMPORT_ARQUIVOS = [
  'data/inspecoes.csv',
  'data/inspecoes_cnae.csv',
  'data/inspecoes_fiscais.csv',
  'data/requerimento.csv',
  'data/oficio.csv',
  'data/denuncia.csv',
  'data/tramitacao.csv',
  'data/cnae.csv',
  'data/regulados.csv',
  'data/taxa.csv',
];

let _visaAutoRodando = false;
let _visaAutoTimer   = null;

// Mapa { caminho: blobSha } dos arquivos vigiados. Uma única chamada lista o
// diretório inteiro; se a rota falhar, cai no SHA de commit por arquivo.
async function visaBlobShasAtuais() {
  let todos = null;
  try {
    todos = await window.fetchGitHubDirBlobShas('data');
  } catch (e) {
    console.warn('[VISA auto-import] Listagem do diretório falhou, usando SHA por arquivo:', e.message);
  }
  const out = {};
  if (todos) {
    for (const p of VISA_AUTO_IMPORT_ARQUIVOS) if (todos[p]) out[p] = todos[p];
    return out;
  }
  for (const p of VISA_AUTO_IMPORT_ARQUIVOS) {
    try {
      const s = await window.fetchGitHubFileCommitSha(p);
      if (s) out[p] = s;
    } catch (_) { /* arquivo ausente/erro pontual não bloqueia os demais */ }
  }
  return out;
}

function visaShasMudaram(anterior, atual) {
  const a = anterior || {}, b = atual || {};
  const chaves = new Set(Object.keys(a).concat(Object.keys(b)));
  for (const k of chaves) if ((a[k] || null) !== (b[k] || null)) return true;
  return false;
}

// Persiste o estado da importação (SHAs + competência) e o histórico de
// execuções. Extraído do fluxo automático para que a importação MANUAL também
// registre — sem isso o auto-import redisparava logo depois de um import manual.
async function registrarImportStateVisa(r, mes, ano, blobShas, opts) {
  opts = opts || {};
  let state = opts.state;
  if (!state) {
    try { state = await window.db_getImportState(); } catch (_) { state = {}; }
  }
  const runEntry = {
    tipo: opts.tipo || 'visa', ts: new Date().toISOString(),
    // Quem rodou: 'navegador' (admin com a página aberta) ou 'github-actions'
    // (workflow agendado auto-import-visa.yml, sem ninguém logado).
    origem: opts.origem || 'navegador',
    dur_s: opts.dur_s != null ? opts.dur_s : null,
    leituras: opts.leituras != null ? opts.leituras : null,
    criados: (r && r.criados) || 0, atualizados: (r && r.atualizados) || 0,
    ignorados: (r && r.ignorados) || 0, excluidos: (r && r.excluidos) || 0,
    migrados: (r && r.migrados) || 0,
    reabertos: (r && r.reabertos) || 0,
    reabertos_orfaos: (r && r.reabertos_orfaos) || 0,
    reabertos_incompat: (r && r.reabertos_incompat) || 0,
    sincronizados: (r && r.sincronizados) || 0,
    excluidos_360: (r && r.excluidos_360) || 0,
    restaurados_360: (r && r.restaurados_360) || 0,
    erros: (r && r.erros) || 0,
    mes: Number(mes), ano: Number(ano),
    csv_sha: String((blobShas && blobShas[VISA_AUTO_IMPORT_ARQUIVO]) || '').slice(0, 10),
  };
  const runs = (Array.isArray(state.runs) ? state.runs : []).concat(runEntry).slice(-60);
  const patch = { runs };
  // Marca do Lançamento 360 já revalidada (insp360_sequencia/rev, em ms).
  if (opts.insp360Rev != null) patch.insp360_rev = opts.insp360Rev;
  // Só carimba a competência/SHAs quando os SHAs foram de fato apurados; um
  // import manual de mês diverso não pode marcar a competência aberta como
  // "já importada".
  if (blobShas) {
    patch.visa = {
      blob_shas: blobShas,
      mes: Number(mes), ano: Number(ano),
      imported_at: new Date().toISOString(),
    };
  }
  await window.db_setImportState(patch);
}

// ── Toast discreto (canto inferior direito) ──────────────
// Painel com DUAS regiões independentes: uma barra de PROGRESSO persistente
// (atualizada de forma barata, sem reconstruir o DOM) e uma PILHA de MENSAGENS
// que acumula os últimos avisos. Antes ambas dividiam um único slot
// (wrap.innerHTML): isso (a) reconstruía todo o overlay a cada registro do CSV
// — caro, reflow síncrono — e (b) fazia o progresso e os avisos se
// sobrescreverem. Espelha o padrão do botão manual de parametrização
// (mostrarProgresso + log das últimas mensagens).
let _visaAutoMsgs    = [];   // HTML das últimas mensagens (via alerta())
let _visaAutoLastPct = -1;   // evita tocar o DOM quando o % arredondado não muda

function _visaAutoEls() {
  let wrap = document.getElementById('visa-auto-toast');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'visa-auto-toast';
    wrap.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:9999;max-width:360px;' +
      'display:flex;flex-direction:column;gap:6px';
    wrap.innerHTML =
      '<button type="button" class="auto-toast-fechar" id="visa-auto-fechar" title="Fechar os avisos da importação">✕ Fechar</button>' +
      '<div id="visa-auto-progress" class="progress-wrap" style="display:none;margin-bottom:0">' +
        '<div class="progress-header">' +
          '<span class="progress-label" id="visa-auto-progress-label">Processando…</span>' +
          '<span class="progress-pct" id="visa-auto-progress-pct">0%</span>' +
        '</div>' +
        '<div class="progress-track"><div class="progress-fill" id="visa-auto-progress-fill"></div></div>' +
      '</div>' +
      '<div id="visa-auto-msgs" class="visa-auto-msgs"></div>';
    document.body.appendChild(wrap);
    // Lendo os avisos (mouse em cima, toque ou rolagem): o painel deixa de
    // sumir sozinho; fecha pelo ✕.
    const fixar = () => { wrap.dataset.fixo = '1'; };
    ['mouseenter', 'touchstart', 'wheel'].forEach(ev => wrap.addEventListener(ev, fixar, { passive: true }));
    wrap.querySelector('#visa-auto-msgs').addEventListener('scroll', fixar, { passive: true });
    wrap.querySelector('#visa-auto-fechar').addEventListener('click', () => {
      delete wrap.dataset.fixo;
      _visaAutoToastHide(1);
    });
  }
  return {
    wrap,
    prog:  document.getElementById('visa-auto-progress'),
    label: document.getElementById('visa-auto-progress-label'),
    pct:   document.getElementById('visa-auto-progress-pct'),
    fill:  document.getElementById('visa-auto-progress-fill'),
    msgs:  document.getElementById('visa-auto-msgs'),
  };
}

// Barra de progresso (azul) — só mexe no DOM quando o % arredondado muda.
function _visaAutoProgress(atual, total) {
  if (!total) return;
  const els = _visaAutoEls();
  els.wrap.style.display = '';
  const pct = Math.round((atual / total) * 100);
  if (pct === _visaAutoLastPct) return;
  _visaAutoLastPct = pct;
  els.prog.style.display = '';
  els.fill.style.width   = pct + '%';
  els.pct.textContent    = pct + '%';
  els.label.textContent  = `Importando inspeções do VISA ${atual} de ${total}…`;
}

// Oculta apenas a barra de progresso (mantém as mensagens visíveis).
function _visaAutoProgressHide() {
  _visaAutoLastPct = -1;
  const p = document.getElementById('visa-auto-progress');
  if (p) p.style.display = 'none';
}

// Pilha de mensagens (avisos/infos) — acrescenta todas, em caixa rolável.
function _visaAutoMsg(msg, type) {
  const els = _visaAutoEls();
  els.wrap.style.display = '';
  const html = (typeof alerta === 'function')
    ? alerta(type || 'info', msg)
    : `<div class="alert">${msg}</div>`;
  // Todas as mensagens ficam (a pilha rola); antes só as 6 últimas.
  _visaAutoMsgs.push(html);
  if (typeof window.logRolavelAppend === 'function') {
    window.logRolavelAppend(els.msgs, html, 1000);
  } else {
    if (els.msgs.insertAdjacentHTML) els.msgs.insertAdjacentHTML('beforeend', html);
    else els.msgs.innerHTML = (els.msgs.innerHTML || '') + html;
    els.msgs.scrollTop = els.msgs.scrollHeight;
  }
}

// Oculta o painel inteiro e zera o estado das duas regiões.
function _visaAutoToastHide(delayMs) {
  const wrap = document.getElementById('visa-auto-toast');
  if (!wrap) return;
  setTimeout(() => {
    if (wrap.dataset.fixo === '1') return;   // usuário lendo: só fecha pelo ✕
    wrap.style.display = 'none';
    _visaAutoMsgs = [];
    _visaAutoLastPct = -1;
    const m = document.getElementById('visa-auto-msgs');     if (m) m.innerHTML = '';
    const p = document.getElementById('visa-auto-progress'); if (p) p.style.display = 'none';
  }, delayMs || 6000);
}

// Verifica se o CSV de inspeções mudou desde a última importação automática e,
// em caso afirmativo, importa para todos os fiscais na competência aberta.
// Revalidação do mês disparada por mudança no Lançamento 360 (sem reimportar
// CSV). Usada quando os CSVs não mudaram e também quando os SHAs do GitHub não
// puderam ser apurados — o 360 não depende dos CSVs.
async function _visaRevalidar360(user, mes, ano, state, rev360) {
  if (typeof window.revalidarMesVISA !== 'function') return;
  const _t0 = Date.now();
  const _r0 = (typeof window.rmReadsSession === 'function') ? window.rmReadsSession() : 0;
  if (typeof window.rmSetReadContext === 'function') window.rmSetReadContext('revalida_360');
  try {
    const r = await window.revalidarMesVISA({
      mes, ano, onProgress: () => {},
      quemEmail: user.email, quemNome: user.nome || user.email,
    });
    await registrarImportStateVisa(r, mes, ano, null, {
      tipo: 'revalida_360', dur_s: Math.round((Date.now() - _t0) / 1000),
      leituras: (typeof window.rmReadsSession === 'function') ? (window.rmReadsSession() - _r0) : null,
      state, insp360Rev: rev360, origem: user.origem || 'navegador',
    });
    const reab = (r && r.reabertos_incompat) || 0;
    if (reab) {
      _visaAutoMsg(`🔄 ${reab} lançamento(s) reaberto(s) por incompatibilidade com o Lançamento manual do 360 — confira na Conferência.`, 'warn');
      _visaAutoToastHide(12000);
    }
  } catch (e) {
    // Lock ocupado (importação em andamento) — tenta no próximo ciclo.
    if (!/andamento/i.test(String(e && e.message || ''))) {
      console.warn('[VISA auto-import] Falha na revalidação do 360:', e && e.message);
    }
  }
}

// Inspeção com mais de dois fiscais — liberação automática (Parametrização,
// app_config/terceiro_fiscal_auto). Rede de segurança da sessão do
// Administrador: libera o 3º fiscal em diante que ainda estiver pendente na
// competência aberta e no mês corrente — lançamentos do 360 gravados
// pendentes, os de antes de a flag ser ligada, equipe alterada. Só lê os
// pendentes (consulta por status), então custa poucas leituras por rodada.
async function _visaLiberarTerceiroAuto(comps) {
  if (typeof window.liberarPendentesTerceiroFiscal !== 'function' ||
      typeof window.db_getTerceiroFiscalAutoConfig !== 'function') return 0;
  let ativo = false;
  try { ativo = (await window.db_getTerceiroFiscalAutoConfig()).ativo === true; } catch (_) { ativo = false; }
  if (!ativo) return 0;
  let total = 0;
  const vistos = new Set();
  for (const c of comps) {
    const k = `${c.ano}-${c.mes}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    try {
      const r = await window.liberarPendentesTerceiroFiscal({
        mes: c.mes, ano: c.ano, modo: 'automatica', por: window.TERCEIRO_AUTO_POR,
      });
      total += r.liberados.length;
    } catch (e) {
      console.warn('[VISA auto-import] Falha na liberação automática do 3º fiscal:', e && e.message);
    }
  }
  if (total) {
    _visaAutoMsg(`🔓 ${total} lançamento(s) de 3º fiscal liberado(s) automaticamente (inspeção com mais de dois fiscais).`, 'ok');
    _visaAutoToastHide(6000);
  }
  return total;
}

// Devolve o desfecho da rodada (as páginas ignoram; o workflow agendado
// .github/scripts/auto-import-visa.js usa para o log e o código de saída):
//   'ocupado' | 'sem_permissao' | 'mes_fechado' | 'sem_shas' | 'sem_mudanca' |
//   'importado' | 'em_andamento' | 'falha'
async function verificarEImportarVISA(user) {
  if (_visaAutoRodando) return 'ocupado';
  if (!user || user.perfil !== 'Administrador') return 'sem_permissao';
  if (typeof window.importarInspecoesVISA !== 'function' ||
      typeof window.visaMesAberto !== 'function') return 'sem_permissao';

  _visaAutoRodando = true;
  const _hoje = new Date();
  const _compsLiberar = [{ mes: _hoje.getMonth() + 1, ano: _hoje.getFullYear() }];
  try {
    // 1. Competência aberta
    let mes, ano;
    try {
      ({ mes, ano } = await window.db_getProximaCompetencia());
    } catch (_) {
      const now = new Date();
      mes = now.getMonth() + 1; ano = now.getFullYear();
    }
    _compsLiberar.unshift({ mes, ano });
    if (!window.visaMesAberto(mes, ano)) return 'mes_fechado';

    // 2. Estado salvo + marca do Lançamento 360 (1 leitura cada). Lidos ANTES
    //    dos SHAs do GitHub: a revalidação do 360 não depende dos CSVs, então
    //    falha no GitHub (token ausente/expirado, rede) não pode impedi-la.
    //    Um salvamento no 360 durante a rodada fica com marca mais nova e é
    //    pego no próximo ciclo.
    let state = {};
    try { state = await window.db_getImportState(); } catch (_) {}
    const st = state && state.visa;
    let rev360 = null;
    try {
      if (typeof window.db_getRevisaoInsp360 === 'function') rev360 = await window.db_getRevisaoInsp360();
    } catch (_) { rev360 = null; }
    const mudou360 = rev360 != null && rev360 > (Number(state && state.insp360_rev) || 0);

    // 3. SHAs atuais de TODOS os CSVs que a importação consome (1 request)
    let blobShas = null;
    try {
      blobShas = await visaBlobShasAtuais();
    } catch (e) {
      // Token ausente/expirado ou falha de rede — não quebra a página.
      console.warn('[VISA auto-import] Não foi possível obter os SHAs dos CSVs:', e.message);
      blobShas = null;
    }
    if (!blobShas || !blobShas[VISA_AUTO_IMPORT_ARQUIVO]) {
      // Sem como saber se os CSVs mudaram: não reimporta, mas o 360 segue
      // sendo revalidado.
      if (mudou360) await _visaRevalidar360(user, mes, ano, state, rev360);
      return 'sem_shas';
    }

    // Estado no formato antigo (commit_sha / commit_sha_cnae) conta como
    // "mudou": dispara uma importação extra, idempotente, e já grava o novo.
    if (st && st.blob_shas && !visaShasMudaram(st.blob_shas, blobShas) &&
        Number(st.mes) === Number(mes) && Number(st.ano) === Number(ano)) {
      // CSVs sem mudança. Se o 360 mudou, só a revalidação do mês: ela aplica
      // aos lançamentos 360 dos colegas as regras do dia (plantão, escala,
      // operação fiscal, relatório técnico, ocorrência) que a importação do
      // CSV aplica na criação — sem reimportar nada.
      if (mudou360) await _visaRevalidar360(user, mes, ano, state, rev360);
      return 'sem_mudanca'; // já importado para esta versão dos CSVs
    }

    // 4. Importar todos os fiscais
    _visaAutoMsg('🔄 Atualizando inspeções do VISA (todos os fiscais)…', 'info');
    const allFiscais = await window.db_getTodosFiscais();
    const onProgress = (m, t) => _visaAutoMsg(m, t);
    const onProgressBar = (atual, total) => _visaAutoProgress(atual, total);

    // Medição da execução (painel Custo & Leituras): leituras via delta do
    // contador de sessão (js/firebase-config.js) + duração + resultados.
    const _runT0 = Date.now();
    const _runR0 = (typeof window.rmReadsSession === 'function') ? window.rmReadsSession() : 0;
    if (typeof window.rmSetReadContext === 'function') window.rmSetReadContext('import_visa');

    try {
      const r = await window.importarInspecoesVISA({
        fiscalEmail: null, mes, ano, allFiscais, onProgress, onProgressBar,
      });
      // 5. Persistir os novos SHAs só após sucesso — junto com o histórico de
      // execuções (runs, últimos 60) que alimenta o painel de monitoramento.
      await registrarImportStateVisa(r, mes, ano, blobShas, {
        tipo: 'visa', dur_s: Math.round((Date.now() - _runT0) / 1000),
        leituras: (typeof window.rmReadsSession === 'function') ? (window.rmReadsSession() - _runR0) : null,
        state,
        origem: (user && user.origem) || 'navegador',
        // A importação completa já inclui a revalidação do mês.
        insp360Rev: rev360,
      });
      const total = r ? ((r.criados || 0) + (r.atualizados || 0)) : 0;
      const reab = r ? ((r.reabertos || 0) + (r.reabertos_orfaos || 0) + (r.reabertos_incompat || 0)) : 0;
      _visaAutoProgressHide();
      _visaAutoMsg(`✅ Inspeções do VISA atualizadas (${total} lançamento(s) afetado(s)).`, 'ok');
      if (reab) {
        _visaAutoMsg(`🔄 ${reab} lançamento(s) reaberto(s) para nova homologação — confira na Conferência.`, 'warn');
      }
      const migr = (r && r.migrados) || 0;
      if (migr) {
        _visaAutoMsg(
          `🔁 ${migr} lançamento(s) com CNAE reclassificado no WCVS: a homologação passou para o ` +
          `lançamento do CNAE atual — confira a pontuação na Conferência.`, 'warn');
      }
      _visaAutoToastHide((reab || migr) ? 12000 : 6000);
      return 'importado';
    } catch (e) {
      // Outro admin já está importando (lock) — sai em silêncio.
      const msg = String(e && e.message || '');
      if (/andamento/i.test(msg)) {
        _visaAutoToastHide(2000);
        return 'em_andamento';
      }
      console.warn('[VISA auto-import] Falha na importação automática:', msg);
      _visaAutoProgressHide();
      _visaAutoMsg('⚠️ Falha ao atualizar inspeções do VISA automaticamente.', 'warn');
      _visaAutoToastHide(8000);
      return 'falha';
    }
  } finally {
    if (typeof window.rmSetReadContext === 'function') window.rmSetReadContext(null);
    // Depois da importação (que já libera o que cria/atualiza), o resto.
    try { await _visaLiberarTerceiroAuto(_compsLiberar); } catch (_) {}
    _visaAutoRodando = false;
  }
}

// Inicia o auto-import: roda 1x ao carregar e agenda o polling periódico.
// Só tem efeito para perfil Administrador.
function iniciarAutoImportVISA(user) {
  if (!user || user.perfil !== 'Administrador') return;
  if (_visaAutoTimer) return; // já iniciado nesta página
  // Primeira execução logo após o carregamento.
  verificarEImportarVISA(user);
  _visaAutoTimer = setInterval(() => verificarEImportarVISA(user), VISA_AUTO_IMPORT_INTERVALO_MS);
}

window.verificarEImportarVISA = verificarEImportarVISA;
window.visaLiberarTerceiroAuto = _visaLiberarTerceiroAuto;
window.iniciarAutoImportVISA  = iniciarAutoImportVISA;
window.visaBlobShasAtuais       = visaBlobShasAtuais;
window.registrarImportStateVisa = registrarImportStateVisa;
