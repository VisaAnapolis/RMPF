// js/firestore.js
// CRUD helpers — all return Promises; set on window.db_*

// ── Manuais ──────────────────────────────────────────────

async function getManuais(fiscalEmail, mes, ano) {
  const snap = await window.db.collection('manuais')
    .where('fiscal_email', '==', fiscalEmail)
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.data || '').localeCompare(b.data || '') || (a.created_at?.toMillis?.() || 0) - (b.created_at?.toMillis?.() || 0));
}

async function getManuaisTodos(mes, ano) {
  const snap = await window.db.collection('manuais')
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.created_at?.toMillis?.() || 0) - (b.created_at?.toMillis?.() || 0));
}

async function getManuaisRecusados(fiscalEmail, mes, ano) {
  const snap = await window.db.collection('manuais')
    .where('fiscal_email', '==', fiscalEmail)
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .where('status', '==', 'recusado')
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

async function createManual(data) {
  const ref = await window.db.collection('manuais').add({
    ...data,
    created_at: firebase.firestore.FieldValue.serverTimestamp(),
    updated_at: firebase.firestore.FieldValue.serverTimestamp(),
  });
  return ref.id;
}

async function updateManual(id, data) {
  await window.db.collection('manuais').doc(id).update({
    ...data,
    updated_at: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

// ── Registro de ações gerenciais (rmpf_logs_acoes) ─────────────────────────
// Uma linha por ação de gestão: homologar, devolver, devolver à fila,
// autorizar 3º fiscal, deferir/indeferir ocorrência, fechar e reabrir
// competência. Só INCLUSÃO (as rules negam alterar/apagar) e só o Master lê —
// a consulta fica na Administração do VISA (aba Acessos RMPF); nada é exibido
// no RMPF. Best-effort: falha aqui nunca desfaz nem trava a ação. O autor é
// sempre a sessão (window.currentUser); sem sessão (testes, robôs) não grava.
// Rules: bloco rmpf_logs_acoes em VISA/firestore.rules (deploy MANUAL).
//   dados: { fiscal_email, fiscal_nome, mes, ano, referencia, detalhe, qtd, automatica }
async function registrarAcaoGerencial(acao, dados) {
  try {
    const u = window.currentUser || {};
    const email = String(u.email || '').toLowerCase().trim();
    if (!email || !acao) return;
    const d = dados || {};
    const txt = (v, max) => String(v == null ? '' : v).trim().slice(0, max);
    await window.db.collection('rmpf_logs_acoes').add({
      email,
      nome:         txt(u.nome, 120),
      perfil:       txt(u.perfil, 40),
      acao:         txt(acao, 40),
      fiscal_email: txt(d.fiscal_email, 200).toLowerCase(),
      fiscal_nome:  txt(d.fiscal_nome, 300),
      mes:          Number(d.mes) || null,
      ano:          Number(d.ano) || null,
      referencia:   txt(d.referencia, 200),
      detalhe:      txt(d.detalhe, 500),
      qtd:          Number(d.qtd) || 1,
      automatica:   d.automatica === true,
      versao:       (typeof window.APP_VERSION === 'string' && window.APP_VERSION) || '',
      timestamp:    firebase.firestore.FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.warn('[Ações gerenciais] registro não gravado:', e && e.message);
  }
}

// Traduz uma decisão da Conferência (itens de decidirManuais + o estado lido
// na transação) em UMA linha do registro — a decisão é do documento, então os
// lançamentos de todos os fiscais/CNAEs dele entram juntos (qtd).
function _acaoDaDecisao(lista, antes) {
  const p0 = (lista[0] && lista[0].patch) || {};
  const a0 = antes[0] || {};
  const st = p0.status;
  let acao = 'decidir', detalhe = st ? `situação: ${st}` : '';
  if (st === 'aceito') {
    acao = 'homologar';
    const pts = lista.reduce((t, i) => t + (Number(i.patch && i.patch.pontos_homologado) || 0), 0);
    detalhe = `${pts} ponto(s)` + (a0.status === 'pendente' ? ' — com autorização do 3º fiscal' : '');
  } else if (st === 'recusado') {
    acao = 'devolver';
    detalhe = p0.motivo_recusa || '';
  } else if (st === 'enviado' && p0.terceiro_autorizado === true) {
    acao = 'autorizar_terceiro';
    detalhe = p0.terceiro_liberacao === 'lote' ? 'liberação em lote' : '';
  } else if (st === 'enviado') {
    acao = 'devolver_fila';
    detalhe = a0.status ? `estava: ${a0.status}` : '';
  }
  const nomes = [...new Set(antes.map(a => a && (a.fiscal_nome || a.fiscal_email)).filter(Boolean))];
  const emails = [...new Set(antes.map(a => a && a.fiscal_email).filter(Boolean))];
  return [acao, {
    fiscal_email: emails.length === 1 ? emails[0] : '',
    fiscal_nome:  nomes.join(', '),
    mes: a0.mes, ano: a0.ano,
    referencia: [a0.controle || a0.visa_controle, a0.documento].filter(Boolean).join(' · '),
    detalhe,
    qtd: lista.length,
    automatica: p0.terceiro_liberacao === 'automatica',
  }];
}

// Decisão do gestor (Conferência) gravada em TRANSAÇÃO, conferindo antes que
// cada lançamento ainda está como o gestor o viu na tela: mesmo status e mesma
// `revisao_fiscal` (o fiscal pode editar o lançamento até a decisão — manual
// em lancamento.html?editar=ID, 360 na regravação da inspeção). Se algum mudou
// entre abrir o modal e decidir, nada é gravado e o erro (code
// 'LANCAMENTO_ALTERADO') pede para recarregar — senão a homologação valeria
// para a versão antiga.
//   itens: [{ id, patch, esperado: { status, revisao_fiscal } }]
async function decidirManuais(itens) {
  const lista = Array.isArray(itens) ? itens : [];
  if (!lista.length) return;
  const ts = firebase.firestore.FieldValue.serverTimestamp();
  let antes = [];   // estado lido na transação — base do registro da ação
  await window.db.runTransaction(async tx => {
    const refs = lista.map(i => window.db.collection('manuais').doc(i.id));
    const snaps = [];
    for (const r of refs) snaps.push(await tx.get(r));
    antes = snaps.map(s => (s.exists ? s.data() : {}));
    snaps.forEach((snap, k) => {
      const esp = lista[k].esperado || {};
      const atual = snap.exists ? snap.data() : null;
      const mudou = !atual ||
        (esp.status != null && atual.status !== esp.status) ||
        (Number(atual.revisao_fiscal) || 0) !== (Number(esp.revisao_fiscal) || 0);
      if (mudou) {
        const quem = (atual && (atual.fiscal_nome || atual.fiscal_email)) || lista[k].id;
        const err = new Error(
          `O lançamento de ${quem} foi alterado (pelo fiscal ou pela importação) após o carregamento ` +
          `desta tela. Nenhuma alteração foi gravada: recarregue a Conferência e confira novamente.`);
        err.code = 'LANCAMENTO_ALTERADO';
        err.negocio = true;
        throw err;
      }
    });
    refs.forEach((r, k) => tx.update(r, { ...lista[k].patch, updated_at: ts }));
  });
  // Só depois de gravada a decisão; sem await — o registro não atrasa a tela.
  try { registrarAcaoGerencial(..._acaoDaDecisao(lista, antes)); } catch (_) {}
}

// Apaga do Storage o arquivo de anexo de lançamentos JÁ EXCLUÍDOS, se nenhum
// outro lançamento citar o mesmo caminho (a recompactação e a migração de
// e-mail podem deixar dois lançamentos no mesmo arquivo). Best effort: falha
// aqui nunca desfaz a exclusão — no máximo fica um órfão, que o workflow
// "Conciliar anexos" do VISA encontra. Até dez/2026 a exclusão deixava SEMPRE
// o arquivo (09/12/2026: ~130 MB a mais em anexos/ do que os cards somavam).
// Páginas sem o SDK de Storage (Ocorrências, Dashboard…) o carregam na hora.
let _storageSdk = null;
function garantirStorageSdk() {
  if (typeof firebase.storage === 'function') return Promise.resolve();
  if (!_storageSdk) {
    _storageSdk = new Promise((ok, falha) => {
      const s = document.createElement('script');
      s.src = 'https://www.gstatic.com/firebasejs/10.12.0/firebase-storage-compat.js';
      s.onload = () => ok();
      s.onerror = () => { _storageSdk = null; falha(new Error('SDK do Storage não carregou')); };
      document.head.appendChild(s);
    });
  }
  return _storageSdk;
}

async function apagarAnexosSemUso(paths) {
  let apagados = 0;
  const lista = [...new Set((paths || []).filter(Boolean))];
  if (!lista.length) return 0;
  try { await garantirStorageSdk(); } catch (e) { console.warn('[anexo] arquivos ficam no Storage:', e && e.message); return 0; }
  for (const p of lista) {
    try {
      const outros = await window.db.collection('manuais').where('anexo_path', '==', p).limit(1).get();
      if (!outros.empty) continue;
      await firebase.storage().ref(p).delete();
      apagados++;
    } catch (e) {
      if (!(e && e.code === 'storage/object-not-found')) console.warn('[anexo] não removido do Storage:', p, e);
    }
  }
  return apagados;
}

async function deleteManual(id) {
  const ref = window.db.collection('manuais').doc(id);
  let path = null;
  try { const s = await ref.get(); path = s.exists ? (s.data() || {}).anexo_path || null : null; } catch (_) { path = null; }
  await ref.delete();
  if (path) await apagarAnexosSemUso([path]);
}

// ── Ocorrências ──────────────────────────────────────────

// Maximum number of prior periods to look back when searching for occurrences
// that started in a previous month but extend into the queried period.
// 6 months covers the longest legal absence in the system (maternity leave: up to 180 days).
const _OCR_MAX_LOOKBACK = 6;

/**
 * Returns successive previous periods up to `count` steps back.
 * Used to find occurrences registered in a prior period that span into the
 * requested period (e.g. a medical certificate starting 15 May and ending 15 June
 * is stored with mes=5 but must also appear when querying mes=6).
 */
function _periodosMesAnterior(mes, ano, count) {
  const result = [];
  let m = Number(mes), a = Number(ano);
  for (let i = 0; i < count; i++) {
    m--; if (m === 0) { m = 12; a--; }
    result.push({ mes: m, ano: a });
  }
  return result;
}

/**
 * Merges two arrays of occurrence documents, deduplicating by id, and keeps
 * only cross-period docs (from previous periods) whose data_fim reaches into
 * the requested period (>= first day of mes/ano).
 * NOTE: data_fim is expected to be stored in ISO date string format (YYYY-MM-DD)
 * so that lexicographic string comparison works correctly for date ordering.
 */
function _mergeOcorrs(current, previous, mes, ano) {
  const firstDay = `${String(ano).padStart(4, '0')}-${String(mes).padStart(2, '0')}-01`;
  const seen = new Set(current.map(d => d.id));
  const extras = previous.filter(d => !seen.has(d.id) && d.data_fim && d.data_fim >= firstDay);
  return [...current, ...extras]
    .sort((a, b) => (a.created_at?.toMillis?.() || 0) - (b.created_at?.toMillis?.() || 0));
}

async function getOcorrencias(fiscalEmail, mes, ano) {
  // Collect queries for the requested period plus up to _OCR_MAX_LOOKBACK previous
  // periods to capture occurrences that span across competency boundaries.
  const periodos = [{ mes: Number(mes), ano: Number(ano) }, ..._periodosMesAnterior(mes, ano, _OCR_MAX_LOOKBACK)];
  const snaps = await Promise.all(
    periodos.map(p =>
      window.db.collection('ocorrencias')
        .where('fiscal_email', '==', fiscalEmail)
        .where('mes', '==', p.mes)
        .where('ano', '==', p.ano)
        .get()
    )
  );
  const current  = snaps[0].docs.map(d => ({ id: d.id, ...d.data() }));
  const previous = snaps.slice(1).flatMap(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  return _mergeOcorrs(current, previous, mes, ano);
}

async function getOcorrenciasTodas(mes, ano) {
  // Same cross-period logic without the fiscal_email constraint.
  const periodos = [{ mes: Number(mes), ano: Number(ano) }, ..._periodosMesAnterior(mes, ano, _OCR_MAX_LOOKBACK)];
  const snaps = await Promise.all(
    periodos.map(p =>
      window.db.collection('ocorrencias')
        .where('mes', '==', p.mes)
        .where('ano', '==', p.ano)
        .get()
    )
  );
  const current  = snaps[0].docs.map(d => ({ id: d.id, ...d.data() }));
  const previous = snaps.slice(1).flatMap(s => s.docs.map(d => ({ id: d.id, ...d.data() })));
  return _mergeOcorrs(current, previous, mes, ano);
}

async function createOcorrencia(data) {
  const ref = await window.db.collection('ocorrencias').add({
    ...data,
    created_at: firebase.firestore.FieldValue.serverTimestamp(),
    updated_at: firebase.firestore.FieldValue.serverTimestamp(),
  });
  return ref.id;
}

async function updateOcorrencia(id, data) {
  await window.db.collection('ocorrencias').doc(id).update({
    ...data,
    updated_at: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

async function deleteOcorrencia(id) {
  await window.db.collection('ocorrencias').doc(id).delete();
}

/**
 * Retorna a primeira ocorrência (não recusada) do fiscal que se sobrepõe ao
 * período informado, ou null se não houver conflito. Consulta todos os meses
 * abrangidos pelo período (incluindo o lookback de getOcorrencias) para capturar
 * ocorrências que cruzam meses. Compartilhada entre o lançamento manual
 * (ocorrencias.html) e a sincronização automática de férias.
 *
 * opts.ignorarOrigem: quando definido, ignora ocorrências com esse `origem`
 * (ex.: a própria sincronização passa 'ferias_visa' para não conflitar consigo).
 */
async function ocorrenciaConflitante(email, inicio, fim, ignoreId, opts) {
  opts = opts || {};
  const periodos = window.diasDaOcorrenciaPorMes(inicio, fim);
  const existentes = new Map();
  for (const { mes, ano } of Object.values(periodos)) {
    const lista = await getOcorrencias(email, mes, ano);
    lista.forEach(o => existentes.set(o.id, o));
  }
  for (const o of existentes.values()) {
    if (ignoreId && o.id === ignoreId) continue;
    if (o.status === 'recusado') continue;
    if (opts.ignorarOrigem && o.origem === opts.ignorarOrigem) continue;
    if (window.periodosSeSobrepoem(inicio, fim, o.data_inicio, o.data_fim)) return o;
  }
  return null;
}

// Todas as ocorrências com um dado `origem` (ex.: 'ferias_visa'), sem filtro de
// mês/ano — usada pela sincronização de férias para reconciliar o que já criou.
// `origem` sozinho usa o índice de campo único automático do Firestore.
async function getOcorrenciasPorOrigem(origem) {
  const snap = await window.db.collection('ocorrencias')
    .where('origem', '==', origem)
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Ocorrências ainda não analisadas pela gerência (status 'pendente'), de todos os
// fiscais e competências — são poucas; quem chama filtra por mês/fiscal
// (fechOcorrenciasDoMes). Igualdade única: índice automático do Firestore.
async function getOcorrenciasPendentes() {
  const snap = await window.db.collection('ocorrencias')
    .where('status', '==', 'pendente')
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Manuais gerados por uma ocorrência aceita (origem:'ocorrencia', ocorrencia_id).
// Usada para apagar os pontos quando a ocorrência de férias correspondente é
// removida no VISA e precisa ser desfeita no RMPF.
async function getManuaisPorOcorrencia(ocorrenciaId) {
  const snap = await window.db.collection('manuais')
    .where('ocorrencia_id', '==', ocorrenciaId)
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Todos os lançamentos de uma inspeção do VISA — de todos os fiscais participantes
// e de todos os CNAEs em que ela foi expandida. É o "documento": a homologação do
// administrador vale para o conjunto, não para o indivíduo. Filtro de igualdade
// única, servido pelo índice de campo único automático.
async function getManuaisPorVisaControle(visaControle) {
  const ctrl = String(visaControle || '').trim();
  if (!ctrl) return [];
  const snap = await window.db.collection('manuais')
    .where('visa_controle', '==', ctrl)
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Todos os lançamentos de uma inspeção do Lançamento 360 — o "documento" do
// 360, equivalente ao `visa_controle` do CVS: um lançamento por fiscal-360 e
// por CNAE. Mesma consulta de igualdade única (índice automático).
async function getManuaisPorInsp360(numero) {
  const num = String(numero || '').trim();
  if (!num) return [];
  const snap = await window.db.collection('manuais')
    .where('insp360_numero', '==', num)
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Aceita uma ocorrência: rateia MEDIA_PRODUTIVIDADE_OCORRENCIA (1000) pelos dias
// úteis do mês e gera 1 manual por dia útil (status 'homologado', origem
// 'ocorrencia', ocorrencia_id), depois marca a ocorrência como 'aceito'.
// Lógica compartilhada entre o aceite manual (ocorrencias.html) e o auto-aceite
// da sincronização de férias — mesmo rateio e mesma pré-checagem.
// A taxa vem de window.taxaDiariaOcorrencia (js/utils.js), fonte única que este
// aceite divide com o conversor de parametrizacao.html.
// Pré-checagem: recusa se algum dia coberto já tiver pontos de OUTRO lançamento
// (não-'ocorrencia', não-'recusado') ou pontos de OUTRA ocorrência — deferir um
// registro repetido lançaria tudo em dobro. Pontos desta mesma ocorrência não
// são recriados: só se completam os dias que faltarem (deferimento interrompido).
// Motivos extras: 'ja_pontuada' (dia) e 'ja_deferida'. Retorna { ok:true } ou
// { ok:false, motivo:'dia_com_lancamento', dia, pontos }.
async function aceitarOcorrencia(o, opts) {
  opts = opts || {};
  const porMes = window.diasDaOcorrenciaPorMes(o.data_inicio, o.data_fim);
  const jaPontuados = new Set();   // dias que já têm ponto DESTA ocorrência

  // 1. Nenhum dia coberto pode ter outra atividade lançada.
  for (const { mes, ano, dias } of Object.values(porMes)) {
    const manuais = await getManuais(o.fiscal_email, mes, ano);
    for (const dia of dias) {
      const totalDia = manuais.reduce((acc, m) => {
        if (!m || m.data !== dia) return acc;
        if (m.origem === 'ocorrencia') return acc;
        if (m.status === 'recusado') return acc;
        return acc + (Number(m.pontos) || 0);
      }, 0);
      if (totalDia > 0) return { ok: false, motivo: 'dia_com_lancamento', dia, pontos: totalDia };
      const ocrDia = manuais.filter(m => m && m.data === dia && m.origem === 'ocorrencia' && m.status !== 'recusado');
      if (ocrDia.some(m => m.ocorrencia_id !== o.id)) return { ok: false, motivo: 'ja_pontuada', dia };
      if (ocrDia.length) jaPontuados.add(dia);
    }
  }

  // 2. Gerar 1 manual por dia útil, rateando 1000 pts pelos dias úteis do mês.
  const feriados = await window.carregarFeriadosMunicipais();
  if (o.status === 'aceito' && jaPontuados.size && !Object.values(porMes).some(({ dias }) =>
    dias.some(d => window.ehDiaUtil(d, feriados) && !jaPontuados.has(d)))) {
    return { ok: false, motivo: 'ja_deferida' };
  }
  const label  = window.labelOcorrencia ? window.labelOcorrencia(o.tipo) : o.tipo;
  const sufixo = opts.sufixoDescricao || 'deferida pela gerência';
  const obs    = opts.obsAdmin || null;
  for (const { mes, ano, dias } of Object.values(porMes)) {
    // Regra única em window.taxaDiariaOcorrencia (js/utils.js) — o fator 30h
    // NÃO incide aqui: o valor rateado já é o teto mensal, não uma pontuação
    // por atividade (ver o comentário do helper).
    const { taxa, memoria } = window.taxaDiariaOcorrencia(mes, ano, feriados);
    for (const dia of dias) {
      if (!window.ehDiaUtil(dia, feriados) || jaPontuados.has(dia)) continue;
      await createManual({
        controle:       `OCR-${ano}-${String(mes).padStart(2,'0')}-${dia.replace(/-/g,'')}`,
        fiscal_email:   o.fiscal_email,
        fiscal_nome:    o.fiscal_nome,
        mes, ano,
        data:           dia,
        tipo_id:        99,
        tipo_codigo:    'OCR',
        tipo_nome:      'Ocorrência',
        item_pontuacao: null,
        complexidade:   '—',
        // Em OCR, `pontos` (requerido) e `pontos_homologado` são o mesmo
        // número: o lançamento nasce 'homologado' e nunca entra na fila da
        // Conferência, onde a distinção requerido/homologado teria função.
        pontos:         taxa,
        pontos_homologado: taxa,
        descricao:      `Ocorrência: ${label} — ${sufixo} (${memoria})`,
        obs:            obs,
        status:         'homologado',
        origem:         'ocorrencia',
        ocorrencia_id:  o.id,
        dispositivo_legal: window.dispositivoLegalOcorrencia
          ? window.dispositivoLegalOcorrencia(o.tipo)
          : 'Art. 11 da Lei Complementar nº 548/2023',
      });
    }
  }

  // 3. Marcar a ocorrência como aceita.
  await updateOcorrencia(o.id, { status: 'aceito', obs_admin: obs });
  return { ok: true };
}

// Indefere uma ocorrência. Se ela já tinha sido deferida, os lançamentos que
// gerou saem junto, na mesma gravação (batch): indeferida não pode pontuar.
// opts: { obsAdmin, confirmado }. Retorna { ok:true, retirados } ou { ok:false }:
//   motivo 'confirmar' (qtd, pontos)          — há pontos a retirar; chame de novo
//                                               com confirmado:true;
//   motivo 'competencia_fechada' (mes, ano)   — reabrir antes; nada é gravado.
async function indeferirOcorrencia(o, opts) {
  opts = opts || {};
  const gerados = await getManuaisPorOcorrencia(o.id);
  const meses = new Map(gerados.map(m => [`${m.ano}-${m.mes}`, { mes: Number(m.mes), ano: Number(m.ano) }]));
  for (const { mes, ano } of meses.values()) {
    if (await isMesFechado(o.fiscal_email, mes, ano)) return { ok: false, motivo: 'competencia_fechada', mes, ano };
  }
  if (gerados.length && !opts.confirmado) {
    const soma = gerados.reduce((s, m) => s + (Number(m.pontos_homologado ?? m.pontos) || 0), 0);
    return { ok: false, motivo: 'confirmar', qtd: gerados.length, pontos: Math.round(soma * 100) / 100 };
  }
  const batch = window.db.batch();
  gerados.forEach(m => batch.delete(window.db.collection('manuais').doc(m.id)));
  batch.update(window.db.collection('ocorrencias').doc(o.id), {
    status: 'recusado',
    obs_admin: opts.obsAdmin || null,
    updated_at: firebase.firestore.FieldValue.serverTimestamp(),
  });
  await batch.commit();
  return { ok: true, retirados: gerados.length };
}

// ── CVS Override ─────────────────────────────────────────

async function getCvsOverride(id) {
  const snap = await window.db.collection('cvs_override').doc(id).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

async function setCvsOverride(id, data) {
  await window.db.collection('cvs_override').doc(id).set({
    ...data,
    updated_at: firebase.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
}

// ── Usuários ─────────────────────────────────────────────

async function getUsuario(email) {
  const snap = await window.db.collection('usuarios').doc(email).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

async function getTodosFiscais() {
  const snap = await window.db.collection('usuarios')
    .where('perfil', '==', 'Fiscal')
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
}

// Administradores ativos — destinatários das notificações dirigidas à chefia.
// `ativo` ausente conta como ativo, mesma convenção dos resumos por e-mail.
async function getTodosAdministradores() {
  const snap = await window.db.collection('usuarios')
    .where('perfil', '==', 'Administrador')
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .filter(u => u.ativo !== false)
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
}

async function getTodosUsuarios() {
  const snap = await window.db.collection('usuarios').get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (a.nome || '').localeCompare(b.nome || ''));
}

async function updateUsuario(email, data) {
  await window.db.collection('usuarios').doc(email).update({
    ...data,
    updated_at: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

async function deleteUsuario(email) {
  await window.db.collection('usuarios').doc(email).delete();
}

// ── Delete all manuais for a month (Administrador) ───────

async function deleteManuaisTodosMes(mes, ano) {
  const snap = await window.db.collection('manuais')
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .get();
  const BATCH_SIZE = 499;
  let batch = window.db.batch();
  let count = 0;
  for (const doc of snap.docs) {
    batch.delete(doc.ref);
    count++;
    if (count % BATCH_SIZE === 0) {
      await batch.commit();
      batch = window.db.batch();
    }
  }
  if (count % BATCH_SIZE !== 0 && count > 0) await batch.commit();
  return count;
}

// ── Delete manuais for a specific fiscal in a month ──────
async function deleteManuaisFiscalMes(fiscalEmail, mes, ano) {
  const snap = await window.db.collection('manuais')
    .where('fiscal_email', '==', fiscalEmail)
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .get();
  const BATCH_SIZE = 499;
  let batch = window.db.batch();
  let count = 0;
  for (const doc of snap.docs) {
    batch.delete(doc.ref);
    count++;
    if (count % BATCH_SIZE === 0) {
      await batch.commit();
      batch = window.db.batch();
    }
  }
  if (count % BATCH_SIZE !== 0 && count > 0) await batch.commit();
  return count;
}

// ── Delete only VISA-imported manuais for a month ──
// Lançamentos manuais feitos pelos fiscais NÃO são apagados.
// Identificação: IDs de importação do VISA sempre começam com "visa_".
// Os lançamentos do SIM ("sim_"), aposentado na v1.59.0, NÃO são apagados:
// ficam como histórico dos meses em que foram importados.

async function deleteImportadosMes(mes, ano) {
  const snap = await window.db.collection('manuais')
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .get();
  const importados = snap.docs.filter(
    d => d.id.startsWith('visa_')
  );
  const BATCH_SIZE = 499;
  let batch = window.db.batch();
  let count = 0;
  for (const doc of importados) {
    batch.delete(doc.ref);
    count++;
    if (count % BATCH_SIZE === 0) {
      await batch.commit();
      batch = window.db.batch();
    }
  }
  if (count % BATCH_SIZE !== 0 && count > 0) await batch.commit();
  return count;
}

// ── VISA Manuais (importados do CSV) ─────────────────────

// ID do lançamento VISA. Desde a importação multi-CNAE, uma mesma inspeção
// (CONTROLE) gera N lançamentos — um por CNAE de competência do regulado —,
// portanto o CNAE entra na chave para garantir unicidade.
// `cnae` é opcional: quando omitido, reproduz o ID legado (1 lançamento por
// controle/fiscal), usado para localizar registros homologados antigos.
function _visaDocId(visaControle, fiscalEmail, cnae) {
  const emailSan = String(fiscalEmail).replace(/[.@+]/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
  const cnaePart = cnae ? String(cnae).replace(/[^a-zA-Z0-9]/g, '') + '_' : '';
  return 'visa_' + String(visaControle).trim() + '_' + cnaePart + emailSan;
}

async function getVISAManual(visaControle, fiscalEmail, cnae) {
  const id   = _visaDocId(visaControle, fiscalEmail, cnae);
  const snap = await window.db.collection('manuais').doc(id).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

async function upsertVISAManual(visaControle, fiscalEmail, data, existingId, isNew, cnae) {
  const id  = existingId || _visaDocId(visaControle, fiscalEmail, cnae);
  const ref = window.db.collection('manuais').doc(id);
  if (isNew) {
    await ref.set({
      ...data,
      fiscal_email: fiscalEmail,
      created_at: firebase.firestore.FieldValue.serverTimestamp(),
      updated_at: firebase.firestore.FieldValue.serverTimestamp(),
    });
  } else {
    await ref.update({
      ...data,
      updated_at: firebase.firestore.FieldValue.serverTimestamp(),
    });
  }
  return id;
}

// ── VISA Import Lock ─────────────────────────────────────
// Uses a Firestore transaction so the check+set is atomic.
// Lock document: visa_import_locks/{ano}-{mes}
// A stale lock (> 30 min) is automatically overridden as a safety net.

function _visaLockDocId(mes, ano) {
  return `${ano}-${String(mes).padStart(2, '0')}`;
}

async function acquireVisaImportLock(mes, ano, fiscalEmail, fiscalNome) {
  const docId = _visaLockDocId(mes, ano);
  const ref = window.db.collection('visa_import_locks').doc(docId);
  await window.db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const data = snap.data();
      const lockedAt = data.locked_at?.toMillis?.() || 0;
      const ageMs = Date.now() - lockedAt;
      const STALE_MS = 3 * 60 * 1000; // 3 min safety net
      if (ageMs < STALE_MS) {
        throw new Error(
          `Importação já em andamento por ${data.locked_by_nome || data.locked_by}. Aguarde a conclusão.`
        );
      }
    }
    tx.set(ref, {
      locked_by:      fiscalEmail,
      locked_by_nome: fiscalNome || fiscalEmail,
      locked_at:      firebase.firestore.FieldValue.serverTimestamp(),
    });
  });
}

async function releaseVisaImportLock(mes, ano) {
  const docId = _visaLockDocId(mes, ano);
  await window.db.collection('visa_import_locks').doc(docId).delete();
}

// Renova o timestamp do lock para evitar que uma importação longa (todos os
// fiscais) seja considerada "stale" (> 3 min) por outra sessão e gere
// importação duplicada. Chamada como heartbeat durante o loop de importação.
async function refreshVisaImportLock(mes, ano) {
  const docId = _visaLockDocId(mes, ano);
  await window.db.collection('visa_import_locks').doc(docId).set({
    locked_at: firebase.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
}

// ── Fechamentos ──────────────────────────────────────────
// Document ID: {ano}-{mes_padded}-{fiscal_email_sanitized}

function _fechamentoDocId(fiscalEmail, mes, ano) {
  const emailSan = String(fiscalEmail).replace(/[.@+]/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
  return `${ano}-${String(mes).padStart(2, '0')}-${emailSan}`;
}

async function getFechamento(fiscalEmail, mes, ano) {
  const id   = _fechamentoDocId(fiscalEmail, mes, ano);
  const snap = await window.db.collection('fechamentos').doc(id).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

async function saveFechamento(fiscalEmail, mes, ano, data) {
  const id  = _fechamentoDocId(fiscalEmail, mes, ano);
  const ref = window.db.collection('fechamentos').doc(id);
  await ref.set({
    ...data,
    fiscal_email: fiscalEmail,
    mes:          Number(mes),
    ano:          Number(ano),
    fechado_em:   firebase.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
  return id;
}

async function deleteFechamento(fiscalEmail, mes, ano) {
  const id = _fechamentoDocId(fiscalEmail, mes, ano);
  await window.db.collection('fechamentos').doc(id).delete();
}

// Retorna os fechamentos do fiscal que são POSTERIORES ao mês/ano indicado.
// Usado para impedir a reabertura de uma competência quando existe
// pelo menos um mês mais recente já fechado para o mesmo fiscal.
async function getFechamentosPosterioresFiscal(fiscalEmail, mes, ano) {
  // Busca todos os fechamentos do fiscal e filtra client-side para evitar
  // a necessidade de índice composto com campo de inequidade (>=).
  // O índice existente tem `ano DESCENDING`, incompatível com queries de range.
  const snap = await window.db.collection('fechamentos')
    .where('fiscal_email', '==', fiscalEmail)
    .get();
  return snap.docs
    .map(d => d.data())
    .filter(f =>
      Number(f.ano) > Number(ano) ||
      (Number(f.ano) === Number(ano) && Number(f.mes) > Number(mes))
    )
    .sort((a, b) => Number(a.ano) - Number(b.ano) || Number(a.mes) - Number(b.mes));
}

// Retorna true se o mês/ano estiver fechado para o fiscal — seja por fechamento
// direto daquele mês, seja porque um mês POSTERIOR já foi fechado (tornando
// todos os anteriores implicitamente fechados).
async function isMesFechado(fiscalEmail, mes, ano) {
  const direto = await getFechamento(fiscalEmail, mes, ano);
  if (direto) return true;
  const posteriores = await getFechamentosPosterioresFiscal(fiscalEmail, mes, ano);
  return posteriores.length > 0;
}

// ── Última competência fechada ────────────────────────────
// Retorna {mes, ano} da competência mais recente com fechamento
// registrado na coleção `fechamentos`. Filtra por fiscal quando
// `fiscalEmail` for fornecido; caso contrário consulta globalmente.
// Fallback: mês corrente se nenhum fechamento for encontrado.

// Último fechamento do fiscal (o documento inteiro) ou `null` se ele nunca
// teve competência fechada. 1 leitura: orderBy + limit(1) sobre o índice
// composto (fiscal_email ASC, ano DESC, mes DESC). Base da "competência aberta
// do fiscal" (mês seguinte a este) na visão geral do Fechamento.
async function getUltimoFechamentoFiscal(fiscalEmail) {
  if (!fiscalEmail) return null;
  const snap = await window.db.collection('fechamentos')
    .where('fiscal_email', '==', fiscalEmail)
    .orderBy('ano', 'desc')
    .orderBy('mes', 'desc')
    .limit(1)
    .get();
  if (snap.empty) return null;
  const d = snap.docs[0];
  return { id: d.id, ...d.data() };
}

async function getUltimoMesFechado(fiscalEmail) {
  const now = new Date();
  // Para fiscal individual: usa orderBy + limit(1) — retorna apenas 1 documento.
  // Para admin (sem fiscalEmail): busca todos pois precisa agrupar por fiscal.
  if (fiscalEmail) {
    const d = await getUltimoFechamentoFiscal(fiscalEmail);
    if (!d) return { mes: now.getMonth() + 1, ano: now.getFullYear() };
    return { mes: d.mes, ano: d.ano };
  }
  const snap = await window.db.collection('fechamentos').get();
  if (snap.empty) return { mes: now.getMonth() + 1, ano: now.getFullYear() };
  const docs = snap.docs.map(d => d.data());
  docs.sort((a, b) => b.ano - a.ano || b.mes - a.mes);
  return { mes: docs[0].mes, ano: docs[0].ano };
}

// Alias mantido por compatibilidade
const getUltimoMesAberto = getUltimoMesFechado;

// ── Próxima competência aberta ────────────────────────────
// Retorna {mes, ano} imediatamente após o último fechamento registrado
// na coleção `fechamentos`.
// Para fiscal: considera apenas os fechamentos desse fiscal — retorna o
//   mês seguinte ao seu último fechamento.
// Para admin (sem fiscalEmail): agrupa todos os fechamentos por fiscal,
//   determina o último fechamento de cada um e retorna o mês seguinte ao
//   MÍNIMO desses últimos fechamentos. Assim, enquanto qualquer fiscal
//   ainda estiver no mês X, o admin continua vendo X+1 como mês aberto.
// Fallback: mês corrente se nenhum fechamento for encontrado.

async function getProximaCompetencia(fiscalEmail) {
  const now = new Date();

  // Para fiscal individual: busca todos os fechamentos do fiscal e ordena
  //   client-side para evitar a necessidade de índice composto no Firestore.
  // Para admin (sem fiscalEmail): busca todos pois precisa agrupar por fiscal e
  //   determinar o fiscal mais atrasado (mínimo dos últimos fechamentos de cada um).
  if (fiscalEmail) {
    // Cada fiscal tem no máximo um fechamento por mês (≈12–24 docs por ano),
    // por isso a ordenação client-side é eficiente e dispensa índice composto.
    const snap = await window.db.collection('fechamentos')
      .where('fiscal_email', '==', fiscalEmail)
      .get();
    if (snap.empty) return { mes: now.getMonth() + 1, ano: now.getFullYear() };
    const docs = snap.docs.map(d => d.data());
    docs.sort((a, b) => Number(b.ano) - Number(a.ano) || Number(b.mes) - Number(a.mes));
    if (!docs.length) return { mes: now.getMonth() + 1, ano: now.getFullYear() };
    const refDoc = docs[0];
    let mes = Number(refDoc.mes) + 1;
    let ano = Number(refDoc.ano);
    if (mes > 12) { mes = 1; ano++; }
    return { mes, ano };
  }

  // Para admin: verificar cache antes de varrer toda a coleção `fechamentos`.
  const cached = await getCompetenciaAberta();
  if (cached) return cached;

  const [snap, fiscaisSnap] = await Promise.all([
    window.db.collection('fechamentos').get(),
    window.db.collection('usuarios').where('perfil', '==', 'Fiscal').get(),
  ]);
  if (snap.empty) return { mes: now.getMonth() + 1, ano: now.getFullYear() };

  const docs = snap.docs.map(d => d.data());
  const todosFiscaisEmails = new Set(fiscaisSnap.docs.map(d => d.data().email || d.id));

  // Para admin: agrupa por fiscal e pega o mínimo dos últimos fechamentos
  //   de cada fiscal (o fiscal mais atrasado define o mês aberto).
  // Se algum fiscal ativo não tem nenhum fechamento, retorna mês corrente.
  let refDoc;
  {
    // Agrupar por fiscal_email → pegar o mais recente de cada um
    const porFiscal = {};
    for (const d of docs) {
      const email = d.fiscal_email;
      if (!porFiscal[email]) {
        porFiscal[email] = d;
      } else {
        const cur = porFiscal[email];
        if (Number(d.ano) > Number(cur.ano) || (Number(d.ano) === Number(cur.ano) && Number(d.mes) > Number(cur.mes))) {
          porFiscal[email] = d;
        }
      }
    }

    // Se há fiscais ativos sem nenhum fechamento, o mês aberto é o mês corrente
    const fiscaisSemFechamento = [...todosFiscaisEmails].filter(e => !porFiscal[e]);
    if (fiscaisSemFechamento.length > 0) {
      return { mes: now.getMonth() + 1, ano: now.getFullYear() };
    }

    // Pegar o mínimo (fiscal mais atrasado)
    const ultimos = Object.values(porFiscal);
    ultimos.sort((a, b) => Number(a.ano) - Number(b.ano) || Number(a.mes) - Number(b.mes));
    refDoc = ultimos[0];
  }

  let mes = Number(refDoc.mes) + 1;
  let ano = Number(refDoc.ano);
  if (mes > 12) { mes = 1; ano++; }
  return { mes, ano };
}

// ── Fechamentos de um mês/ano (todos os fiscais) ──────────

async function getFechamentosMes(mes, ano) {
  const snap = await window.db.collection('fechamentos')
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ── Apaga todos os fechamentos de um mês/ano ──────────────
// Usado ao deletar lançamentos para manter consistência com a
// coleção `manuais` (se não há lançamentos, não deve haver fechamento).

async function deleteFechamentosMes(mes, ano) {
  const snap = await window.db.collection('fechamentos')
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .get();
  if (!snap.docs.length) return 0;
  const BATCH_SIZE = 499;
  let batch = window.db.batch();
  let count = 0;
  for (const doc of snap.docs) {
    batch.delete(doc.ref);
    count++;
    if (count % BATCH_SIZE === 0) {
      await batch.commit();
      batch = window.db.batch();
    }
  }
  if (count % BATCH_SIZE !== 0) await batch.commit();
  return count;
}

// ── App Config / Competência Aberta (cache admin) ─────────
// Armazena o mês/ano aberto calculado após "Fechar para Todos".
// Evita varredura de toda a coleção `fechamentos` a cada load.

async function getCompetenciaAberta() {
  const doc = await window.db.collection('app_config').doc('competencia_aberta').get();
  if (!doc.exists) return null;
  const d = doc.data();
  if (!d || !d.mes || !d.ano) return null;
  return { mes: Number(d.mes), ano: Number(d.ano) };
}

async function setCompetenciaAberta(mes, ano) {
  await window.db.collection('app_config').doc('competencia_aberta').set({
    mes: Number(mes),
    ano: Number(ano),
    last_updated: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

async function deleteCompetenciaAberta() {
  await window.db.collection('app_config').doc('competencia_aberta').delete();
}

// ── App Config / GitHub Token ─────────────────────────────

async function db_getGitHubToken() {
  const doc = await window.db.collection('app_config').doc('github_token').get();
  return doc.exists ? (doc.data().token || null) : null;
}

async function db_setGitHubToken(token) {
  await window.db.collection('app_config').doc('github_token').set({ token });
}

// ── App Config / Prazo de Lançamentos Fiscais ──────────────

async function db_getDeadlineConfig() {
  const doc = await window.db.collection('app_config').doc('fiscal_deadline').get();
  if (!doc.exists) return { dias_prazo: 7, ativo: true };
  const d = doc.data();
  return {
    // `??` e não `||`: prazo 0 (só o próprio dia) é um valor válido da
    // Parametrização e virava 7 com `||`.
    dias_prazo: Number(d.dias_prazo ?? 7),
    ativo: Boolean(d.ativo !== false),
  };
}

async function db_updateDeadlineConfig(dias_prazo, ativo) {
  await window.db.collection('app_config').doc('fiscal_deadline').set({
    dias_prazo: Number(dias_prazo),
    ativo: Boolean(ativo),
    last_updated: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

// ── App Config / Produtividade — Fiscais de 30 Horas ───────
// Liga/desliga a aplicação do fator 40/30 (FATOR_30H, js/utils.js) sobre a
// pontuação dos fiscais de 30 h. Desligado por padrão.
//
// QUEM é de 30 h vem do cadastro (usuarios.turno = mat30 | vesp30, campo
// "Turno" da Administração do VISA). Com a regra ATIVA, esta função também
// carrega esses fiscais e os entrega a window.definirFiscais30h — é por aqui
// que Conferência, corrige-opf-srv e Parametrização passam antes de calcular.
// Se a leitura do cadastro falhar, o erro SOBE (com `fiscais30hIndisponivel`):
// quem chama deve avisar na tela, nunca seguir como se ninguém fosse de 30 h.

async function db_getFiscais30h() {
  const snap = await window.db.collection('usuarios')
    .where('turno', 'in', window.TURNOS_30H)
    .get();
  return window.fiscais30hDoCadastro(snap.docs.map(d => ({ id: d.id, ...d.data() })));
}

async function db_getFiscais30hConfig() {
  const doc = await window.db.collection('app_config').doc('fiscais_30h').get();
  const ativo = doc.exists ? Boolean(doc.data().ativo) : false;
  if (ativo) {
    try {
      window.definirFiscais30h((await db_getFiscais30h()).map(f => f.email));
    } catch (e) {
      const erro = new Error('Não foi possível carregar os fiscais de 30 h do cadastro: '
        + ((e && (e.message || e.code)) || e));
      erro.fiscais30hIndisponivel = true;
      throw erro;
    }
  }
  return { ativo };
}

async function db_updateFiscais30hConfig(ativo) {
  await window.db.collection('app_config').doc('fiscais_30h').set({
    ativo: Boolean(ativo),
    last_updated: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

// ── App Config / VISA — Pontuação por Área (Alimentação Alta) ──
// Liga/desliga a regra de pontuação reduzida por metragem (8/16/48) para os
// CNAEs de alta complexidade da área de alimentação (equipes IA/AG) na
// importação do CSV de inspeções (js/visa-import.js). Ligado por padrão —
// quando desligado, a alta de alimentação pontua 48 fixo como qualquer alta.

async function db_getVisaAreaAlimentacaoConfig() {
  const doc = await window.db.collection('app_config').doc('visa_area_alimentacao').get();
  if (!doc.exists) return { ativo: true };
  const d = doc.data();
  return { ativo: d.ativo !== false };
}

async function db_updateVisaAreaAlimentacaoConfig(ativo) {
  await window.db.collection('app_config').doc('visa_area_alimentacao').set({
    ativo: Boolean(ativo),
    last_updated: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

// ── App Config / VISA — Alerta de Enquadramento Indicado (CNAE 9999-9/99) ──
// Liga/desliga a exibição do ícone azul de alerta na coluna Complexidade para
// as inspeções importadas do VISA com o CNAE 9999-9/99 (enquadramento indicado
// pelo fiscal — cnaeAltaIndicadaHtml, js/utils.js). Ligado por padrão — não
// afeta pontuação, apenas a exibição do alerta em meus-lancamentos.html e
// conferencia.html.

async function db_getCnaeAltaAlertaConfig() {
  const doc = await window.db.collection('app_config').doc('cnae_alta_alerta').get();
  if (!doc.exists) return { ativo: true };
  const d = doc.data();
  return { ativo: d.ativo !== false };
}

async function db_updateCnaeAltaAlertaConfig(ativo) {
  await window.db.collection('app_config').doc('cnae_alta_alerta').set({
    ativo: Boolean(ativo),
    last_updated: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

// ── App Config / Operação Fiscal (OPF) × Inspeção no mesmo dia ──
// Ligada (padrão — decisão da gerência, dez/2026, RN-NCU-010): OPF e inspeção
// ACUMULAM no mesmo dia. Desligada: volta a regra do item 18 do Anexo VII — a
// OPF manual zera a vistoria do dia e não se lança OPF em dia de vistoria
// (opfAcumulaVistoria, js/visa-import.js).

async function db_getOpfVistoriaAcumulaConfig() {
  const doc = await window.db.collection('app_config').doc('opf_vistoria_acumula').get();
  if (!doc.exists) return { ativo: true };
  const d = doc.data();
  return { ativo: d.ativo !== false };
}

async function db_updateOpfVistoriaAcumulaConfig(ativo, por) {
  await window.db.collection('app_config').doc('opf_vistoria_acumula').set({
    ativo: Boolean(ativo),
    alterado_por: por || null,
    last_updated: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

// ── App Config / Inspeção com mais de dois fiscais — Liberação automática ──
// Ligada, o 3º fiscal em diante deixa de aguardar o "🔔 Autorizar" da
// Conferência: a importação do CVS e o Lançamento manual do 360 já gravam
// 'enviado', e a sessão do Administrador libera o que ainda estiver pendente
// (js/terceiro-fiscal.js). Desligada por padrão (regra original: aguarda a chefia).

async function db_getTerceiroFiscalAutoConfig() {
  const doc = await window.db.collection('app_config').doc('terceiro_fiscal_auto').get();
  if (!doc.exists) return { ativo: false };
  const d = doc.data();
  return { ativo: d.ativo === true };
}

async function db_updateTerceiroFiscalAutoConfig(ativo, por) {
  await window.db.collection('app_config').doc('terceiro_fiscal_auto').set({
    ativo: Boolean(ativo),
    alterado_por: por || null,
    last_updated: firebase.firestore.FieldValue.serverTimestamp(),
  });
}

// Lançamentos 'pendente' da competência (só igualdades: dispensa índice composto).
async function getManuaisPendentes(mes, ano) {
  const snap = await window.db.collection('manuais')
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .where('status', '==', 'pendente')
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ── App Config / Notificações Push ─────────────────────────
// Configuração das notificações push, persistida em app_config/notif_config.
// Lida por initFCM (js/firebase-config.js):
//   denied_reminder_dias : frequência (dias) do lembrete para quem NEGOU.
//   promo_dias           : frequência (dias) do convite para quem ainda NÃO
//                          decidiu (permission 'default'). Padrão 7.
//   promo_campaign       : marcador (epoch ms) de campanha "re-oferecer agora";
//                          ao mudar, o convite reaparece para todos os 'default'
//                          no próximo acesso, ignorando o throttle de dias.

async function db_getNotifConfig() {
  const doc = await window.db.collection('app_config').doc('notif_config').get();
  const d = doc.exists ? (doc.data() || {}) : {};
  const rem   = Number(d.denied_reminder_dias);
  const promo = Number(d.promo_dias);
  return {
    denied_reminder_dias: (Number.isFinite(rem)   && rem   > 0) ? rem   : 15,
    promo_dias:           (Number.isFinite(promo) && promo > 0) ? promo : 7,
    promo_campaign:       Number(d.promo_campaign) || 0,
  };
}

// Atualiza apenas os campos presentes em `patch` (objeto parcial), sempre com
// { merge: true } para não sobrescrever os demais campos do documento.
async function db_updateNotifConfig(patch) {
  const out = { last_updated: firebase.firestore.FieldValue.serverTimestamp() };
  if (patch && patch.denied_reminder_dias != null) out.denied_reminder_dias = Number(patch.denied_reminder_dias);
  if (patch && patch.promo_dias           != null) out.promo_dias           = Number(patch.promo_dias);
  if (patch && patch.promo_campaign       != null) out.promo_campaign       = Number(patch.promo_campaign);
  await window.db.collection('app_config').doc('notif_config').set(out, { merge: true });
}

// Valida se a data do lançamento está dentro do prazo permitido
// Retorna { permitido: boolean, diasAtraso: number, prazoDias: number, mensagem: string }
async function db_validateDeadlineReleaseDate(dataISO) {
  const config = await db_getDeadlineConfig();
  if (!config.ativo) return { permitido: true, diasAtraso: 0, prazoDias: config.dias_prazo, mensagem: '' };

  if (!dataISO) return { permitido: true, diasAtraso: 0, prazoDias: config.dias_prazo, mensagem: '' };

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const data = new Date(dataISO + 'T00:00:00');

  const diffMs = hoje - data;
  const diasAtraso = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const permitido = diasAtraso <= config.dias_prazo;

  return {
    permitido,
    diasAtraso,
    prazoDias: config.dias_prazo,
    mensagem: !permitido
      ? `A data ${window.fmtData ? window.fmtData(dataISO) : dataISO} passou do prazo de ${config.dias_prazo} dia(s) para lançamento ` +
        'definido pela gerência. Se a atividade precisa mesmo entrar, procure a gerência.'
      : '',
  };
}

/**
 * Fetches a file from the private garrado/VISA repository using the stored
 * GitHub PAT and the GitHub Contents API with the raw media type.
 * @param {string} filePath  Path inside the repo, e.g. 'data/inspecoes.csv'
 * @returns {Promise<string>} Raw text content of the file
 */
async function fetchGitHubCSV(filePath) {
  const token = await db_getGitHubToken();
  if (!token) throw new Error('Token do GitHub não configurado. Configure-o em Parametrização → Manutenção técnica → 🔑 Credencial de integração.');
  const url = `https://api.github.com/repos/garrado/VISA/contents/${filePath}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000); // 20 s
  let resp;
  try {
    resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github.v3.raw',
      },
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tempo limite excedido ao conectar com o GitHub (20 s). Verifique a conexão e se api.github.com está acessível na rede.');
    }
    throw new Error('Falha de rede ao acessar o GitHub. Verifique a conexão com a internet e se api.github.com está acessível.');
  } finally {
    clearTimeout(timeoutId);
  }

  if (resp.status === 401) throw new Error('Token do GitHub inválido ou expirado. Atualize-o em Parametrização → Manutenção técnica → 🔑 Credencial de integração.');
  if (resp.status === 403) throw new Error('Acesso negado ao repositório VISA. Verifique as permissões do token do GitHub.');
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error('Não foi possível acessar o arquivo do repositório VISA: HTTP ' + resp.status);
  return resp.text();
}

/**
 * Retorna o SHA do último commit que tocou um arquivo no repositório VISA.
 * Usado como "token de mudança" barato para detectar quando o CSV foi
 * atualizado, sem baixar o arquivo inteiro.
 * @param {string} filePath  Caminho dentro do repo, ex.: 'data/inspecoes.csv'
 * @returns {Promise<string|null>} SHA do commit mais recente, ou null se não houver.
 */
async function fetchGitHubFileCommitSha(filePath) {
  const token = await db_getGitHubToken();
  if (!token) throw new Error('Token do GitHub não configurado. Configure-o em Parametrização → Manutenção técnica → 🔑 Credencial de integração.');
  const url = `https://api.github.com/repos/garrado/VISA/commits?path=${encodeURIComponent(filePath)}&per_page=1`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000); // 20 s
  let resp;
  try {
    resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tempo limite excedido ao consultar o GitHub (20 s).');
    }
    throw new Error('Falha de rede ao consultar o GitHub.');
  } finally {
    clearTimeout(timeoutId);
  }

  if (resp.status === 401) throw new Error('Token do GitHub inválido ou expirado.');
  if (resp.status === 403) throw new Error('Acesso negado ao repositório VISA. Verifique as permissões do token.');
  if (!resp.ok) throw new Error('Não foi possível consultar commits do repositório VISA: HTTP ' + resp.status);
  const arr = await resp.json();
  return Array.isArray(arr) && arr.length ? (arr[0].sha || null) : null;
}

/**
 * SHAs (blob) de todos os arquivos de um diretório do repositório VISA, em UMA
 * chamada. A importação consome ~10 CSVs; consultar o commit de cada um custaria
 * 10 requisições por verificação (a cada verificação, por admin logado). Aqui o
 * próprio listing do diretório já traz o sha de cada arquivo, e qualquer
 * alteração de conteúdo muda o blob sha.
 * @param {string} dirPath  ex.: 'data'
 * @returns {Promise<Object>} mapa { 'data/inspecoes.csv': '<sha>', ... }
 */
async function fetchGitHubDirBlobShas(dirPath) {
  const token = await db_getGitHubToken();
  if (!token) throw new Error('Token do GitHub não configurado. Configure-o em Parametrização → Manutenção técnica → 🔑 Credencial de integração.');
  const url = `https://api.github.com/repos/garrado/VISA/contents/${dirPath}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 20000); // 20 s
  let resp;
  try {
    resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Tempo limite excedido ao consultar o GitHub (20 s).');
    }
    throw new Error('Falha de rede ao consultar o GitHub.');
  } finally {
    clearTimeout(timeoutId);
  }

  if (resp.status === 401) throw new Error('Token do GitHub inválido ou expirado.');
  if (resp.status === 403) throw new Error('Acesso negado ao repositório VISA. Verifique as permissões do token.');
  if (!resp.ok) throw new Error('Não foi possível listar o diretório do repositório VISA: HTTP ' + resp.status);

  const arr = await resp.json();
  const out = {};
  if (Array.isArray(arr)) {
    for (const it of arr) {
      if (it && it.type === 'file' && it.path && it.sha) out[it.path] = it.sha;
    }
  }
  return out;
}

// ── App Config / Estado de Importação (detecção de mudança) ──
// Guarda o "token de mudança" da última importação automática por fonte,
// ex.: { visa: { commit_sha, mes, ano, imported_at } }. Evita reimportar
// quando o CSV não mudou desde a última execução.

async function getImportState() {
  const doc = await window.db.collection('app_config').doc('import_state').get();
  return doc.exists ? (doc.data() || {}) : {};
}

async function setImportState(patch) {
  await window.db.collection('app_config').doc('import_state').set({
    ...patch,
    last_updated: firebase.firestore.FieldValue.serverTimestamp(),
  }, { merge: true });
}

// ── Anexos de Manuais (Upload / Remoção) ─────────────────

const ANEXO_TIPOS_ACEITOS = {
  'application/pdf': true,
  'image/jpeg': true,
  'image/png': true,
  'image/webp': true,
  'image/gif': true,
};
const ANEXO_EXTENSOES_ACEITAS = {
  '.pdf':  'application/pdf',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png':  'image/png',
  '.webp': 'image/webp',
  '.gif':  'image/gif',
};

/**
 * Faz upload de um PDF ou imagem para o Firebase Storage e atualiza os campos
 * de anexo no documento da coleção `manuais`.
 *
 * O arquivo chega já preparado por js/anexo-preparo.js (foto reduzida, tipo e
 * tamanho conferidos na escolha); a conferência daqui é a última barreira e
 * repete o limite das Storage rules (`size < 10 MB`, estritamente menor).
 *
 * Substituição (opts.substituir = caminho do anexo atual): o anexo anterior só
 * é apagado DEPOIS que o novo subiu e o lançamento passou a apontar para ele —
 * uma falha no envio mantém o anexo antigo. Mesmo caminho (mesmo nome de
 * arquivo): o envio já sobrescreveu, não há o que apagar.
 *
 * @param {string}   docId      - ID do documento na coleção manuais
 * @param {File}     file       - arquivo PDF ou imagem (< 10 MB)
 * @param {function(number):void} [onProgress] - callback com % de 0–100
 * @param {{substituir?: string, bytesOriginal?: number}} [opts]
 * @returns {Promise<{url: string, path: string}>}
 */
async function uploadAnexoManual(docId, file, onProgress, opts) {
  const MAX_BYTES = 10 * 1024 * 1024;
  const o = opts || {};
  const erroAnexo = (msg) => { const e = new Error(msg); e.negocio = true; return e; };
  if (!file) throw erroAnexo('Nenhum arquivo selecionado.');
  const ext = '.' + file.name.toLowerCase().split('.').pop();
  if (!ANEXO_TIPOS_ACEITOS[file.type] && !ANEXO_EXTENSOES_ACEITAS[ext]) {
    throw erroAnexo('O anexo deve ser PDF ou imagem (JPEG, PNG, WebP ou GIF).');
  }
  if (file.size >= MAX_BYTES) {
    throw erroAnexo(`O arquivo tem ${(file.size / 1024 / 1024).toFixed(1).replace('.', ',')} MB, acima do limite de 10 MB. Selecione uma versão menor.`);
  }

  const path = `anexos/${docId}/${file.name}`;
  const storageRef = firebase.storage().ref(path);
  const contentType = ANEXO_TIPOS_ACEITOS[file.type] ? file.type : (ANEXO_EXTENSOES_ACEITAS[ext] || 'application/octet-stream');
  const metadata = { contentType };
  if (o.bytesOriginal && o.bytesOriginal !== file.size) {
    metadata.customMetadata = { original_bytes: String(o.bytesOriginal), reduzido: '1' };
  }
  const uploadTask = storageRef.put(file, metadata);

  return new Promise((resolve, reject) => {
    uploadTask.on(
      'state_changed',
      (snapshot) => {
        const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100);
        if (onProgress) onProgress(pct);
      },
      (error) => reject(error),
      async () => {
        try {
          const url = await uploadTask.snapshot.ref.getDownloadURL();
          await window.db.collection('manuais').doc(docId).update({
            anexo_url:   url,
            anexo_nome:  file.name,
            anexo_path:  path,
            anexo_bytes: file.size,
            updated_at:  firebase.firestore.FieldValue.serverTimestamp(),
          });
          if (o.substituir && o.substituir !== path) {
            // O lançamento já aponta para o novo; falhar aqui só deixa um
            // arquivo órfão no Storage — não desfaz a troca.
            try { await firebase.storage().ref(o.substituir).delete(); }
            catch (err) { if (err.code !== 'storage/object-not-found') console.warn('[anexo] anterior não apagado:', o.substituir, err); }
          }
          resolve({ url, path });
        } catch (e) {
          reject(e);
        }
      }
    );
  });
}

/**
 * Remove o anexo (PDF ou imagem) do Firebase Storage e limpa os campos de anexo no Firestore.
 *
 * @param {string} docId      - ID do documento na coleção manuais
 * @param {string} anexoPath  - caminho do arquivo no Storage (ex: anexos/{docId}/{nome})
 * @returns {Promise<void>}
 */
async function removeAnexoManual(docId, anexoPath) {
  if (anexoPath) {
    try {
      await firebase.storage().ref(anexoPath).delete();
    } catch (err) {
      if (err.code !== 'storage/object-not-found') throw err;
    }
  }
  await window.db.collection('manuais').doc(docId).update({
    anexo_url:   null,
    anexo_nome:  null,
    anexo_path:  null,
    anexo_bytes: null,
    updated_at:  firebase.firestore.FieldValue.serverTimestamp(),
  });
}

// ── Armazenamento — Anexos por competência ────────────────

async function getAnexosPorMes() {
  // Filtra server-side apenas manuais com anexo_bytes > 0, evitando full scan.
  // Usa source:'server' para garantir dados atualizados após exclusões recentes.
  const snap = await window.db.collection('manuais')
    .where('anexo_bytes', '>', 0)
    .get({ source: 'server' });
  const porMes = {};
  let totalBytes = 0;
  snap.docs.forEach(d => {
    const data = d.data();
    if (!data.anexo_bytes) return;
    const key = `${data.mes}-${data.ano}`;
    if (!porMes[key]) porMes[key] = { mes: data.mes, ano: data.ano, count: 0, bytes: 0 };
    porMes[key].count++;
    porMes[key].bytes += data.anexo_bytes;
    totalBytes += data.anexo_bytes;
  });
  const lista = Object.values(porMes).sort((a, b) => a.ano - b.ano || a.mes - b.mes);
  return { porMes: lista, totalBytes };
}

async function getFechamentosTodos() {
  const snap = await window.db.collection('fechamentos').limit(500).get();
  return snap.docs.map(d => d.data());
}

// ── Lançamentos por data específica ──────────────────────
async function getManuaisPorData(fiscalEmail, dataISO) {
  const parts = dataISO.split('-');
  const ano = Number(parts[0]);
  const mes = Number(parts[1]);
  const snap = await window.db.collection('manuais')
    .where('fiscal_email', '==', fiscalEmail)
    .where('mes', '==', mes)
    .where('ano', '==', ano)
    .get();
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() }))
    .filter(d => d.data === dataISO);
}

async function deleteLancamentosDia(fiscalEmail, dataISO) {
  const docs = await getManuaisPorData(fiscalEmail, dataISO);
  if (!docs.length) return 0;
  const BATCH_SIZE = 499;
  let batch = window.db.batch();
  let count = 0;
  for (const doc of docs) {
    batch.delete(window.db.collection('manuais').doc(doc.id));
    count++;
    if (count % BATCH_SIZE === 0) { await batch.commit(); batch = window.db.batch(); }
  }
  if (count > 0) await batch.commit();
  await apagarAnexosSemUso(docs.map(d => d.anexo_path));
  return count;
}

// Retorna TODAS as ocorrências aceitas (sem filtro de mês/ano) — usado pelo script de migração
async function getOcorrenciasAceitasTodas() {
  const snap = await window.db.collection('ocorrencias')
    .where('status', '==', 'aceito')
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// ── Férias (VISA) → sincronização ────────────────────────
// A escala de férias é mantida pela gestão no app VISA num doc único
// `ferias/escala` → { periodos: [{nome, inicio, fim, obs?}], updatedAt, updatedBy }.
// Compartilham o mesmo projeto Firestore (visam-3a30b); a regra permite leitura
// a qualquer autenticado. Uma única leitura de documento, sem índice.
async function getFeriasEscala() {
  const snap = await window.db.collection('ferias').doc('escala').get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

// ── Ferias Sync Lock ─────────────────────────────────────
// Transação atômica (check+set). Doc único ferias_sync_locks/escala (a escala é
// um doc global, então um lock basta). Lock obsoleto (> 5 min) é sobrescrito.
async function acquireFeriasSyncLock(fiscalEmail, fiscalNome) {
  const ref = window.db.collection('ferias_sync_locks').doc('escala');
  await window.db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (snap.exists) {
      const data = snap.data();
      const lockedAt = data.locked_at?.toMillis?.() || 0;
      const ageMs = Date.now() - lockedAt;
      const STALE_MS = 5 * 60 * 1000; // 5 min safety net
      if (ageMs < STALE_MS) {
        throw new Error(
          `Sincronização de férias já em andamento por ${data.locked_by_nome || data.locked_by}. Aguarde a conclusão.`
        );
      }
    }
    tx.set(ref, {
      locked_by:      fiscalEmail,
      locked_by_nome: fiscalNome || fiscalEmail,
      locked_at:      firebase.firestore.FieldValue.serverTimestamp(),
    });
  });
}

async function releaseFeriasSyncLock() {
  await window.db.collection('ferias_sync_locks').doc('escala').delete();
}

// ── Exports ──────────────────────────────────────────────


// ── Lançamento 360 (docs/lancamento-360.md) ───────────────
// `insp360/{numero}` guarda a INSPEÇÃO digitada no Lançamento 360; os
// lançamentos de produção dela vão para `manuais` (origem 'insp360'), um por
// fiscal-360 × CNAE, com id determinístico. Numeração anual por transação em
// `insp360_sequencia/{ano}` → "360-AAAA-NNNNN".

// `repeticao` (Duração da Inspeção, 1–5): a 1ª repetição mantém o id de
// sempre; da 2ª em diante ganha o sufixo "_rN".
function insp360DocId(numero, fiscalEmail, cnae, repeticao) {
  const emailSan = String(fiscalEmail).replace(/[.@+]/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
  const cnaePart = cnae ? String(cnae).replace(/[^a-zA-Z0-9]/g, '') + '_' : 'sem_cnae_';
  const rep = Number(repeticao) > 1 ? '_r' + Number(repeticao) : '';
  return 'i360_' + String(numero).replace(/[^a-zA-Z0-9]/g, '') + '_' + cnaePart + emailSan + rep;
}

// Chave de listagem "AAAA-MM|email" (campo array `chaves`): uma única
// condição array-contains, sem índice composto.
function insp360ChaveListagem(mes, ano, email) {
  return `${Number(ano)}-${String(Number(mes)).padStart(2, '0')}|${String(email || '').toLowerCase()}`;
}

async function proximoNumeroInsp360(ano) {
  const ref = window.db.collection('insp360_sequencia').doc(String(ano));
  return window.db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const ultimo = snap.exists ? (Number(snap.data().ultimo) || 0) : 0;
    const n = ultimo + 1;
    tx.set(ref, { ultimo: n, ano: Number(ano), atualizado_em: firebase.firestore.FieldValue.serverTimestamp() });
    return `360-${ano}-${String(n).padStart(5, '0')}`;
  });
}

async function getInsp360(numero) {
  const snap = await window.db.collection('insp360').doc(String(numero)).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

async function getInsp360Fiscal(email, mes, ano) {
  const snap = await window.db.collection('insp360')
    .where('chaves', 'array-contains', insp360ChaveListagem(mes, ano, email))
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }))
    .sort((a, b) => String(a.data || '').localeCompare(String(b.data || '')) ||
                    String(a.numero || '').localeCompare(String(b.numero || '')));
}

// Inspeções 360 de um regulado — base da trava de duplicidade do 360
// (insp360Duplicada, js/insp360.js). Igualdade num campo só: índice automático.
async function getInsp360PorRegulado(codigo) {
  const snap = await window.db.collection('insp360')
    .where('codigo', '==', String(codigo || ''))
    .get();
  return snap.docs.map(d => ({ id: d.id, ...d.data() }));
}

// Reparo dos lançamentos 360 gravados antes da marca `doc_nao_entregue`:
// a resposta ficava só no doc da inspeção (insp360.entregue). Idempotente —
// só mexe em lançamento SEM a chave (grava true ou null), nunca em fechado.
// Chamado pela Conferência (chefia) com os lançamentos carregados; devolve
// quantos gravou (o chamador redesenha a tabela se > 0).
async function sincronizarDocNaoEntregue360(manuais) {
  const semMarca = (manuais || []).filter(m => m && m.origem === 'insp360' && m.insp360_numero &&
    m.status !== 'fechado' && !Object.prototype.hasOwnProperty.call(m, 'doc_nao_entregue'));
  if (!semMarca.length) return 0;
  const porInsp = new Map();
  for (const m of semMarca) {
    if (!porInsp.has(m.insp360_numero)) porInsp.set(m.insp360_numero, []);
    porInsp.get(m.insp360_numero).push(m);
  }
  let gravados = 0;
  for (const [numero, lista] of porInsp) {
    const insp = await getInsp360(numero);
    if (!insp) continue;
    const valor = insp.entregue === false ? true : null;
    for (const m of lista) {
      await updateManual(m.id, { doc_nao_entregue: valor });
      m.doc_nao_entregue = valor;
      gravados++;
    }
  }
  return gravados;
}

// ── PDF do documento 360 (js/pdf360-assinaturas.js) ───────
// O fiscal anexa (opcional) o PDF baixado do 360; o app confere as
// assinaturas no navegador e guarda o arquivo COMPACTADO (gzip) em
// `pdf360/AAAA-MM/{numero}.pdf.gz` só até o fechamento do mês. Quem abre o
// PDF descompacta no próprio navegador (abrirPdf360, js/utils.js).
function pdf360Path(numero, mes, ano, compactado) {
  const comp = `${Number(ano)}-${String(Number(mes)).padStart(2, '0')}`;
  return `pdf360/${comp}/${String(numero).replace(/[^a-zA-Z0-9-]/g, '')}.pdf${compactado ? '.gz' : ''}`;
}

// Envia o arquivo (blob gzip, ou o PDF original quando o navegador não
// compacta) e grava o endereço na inspeção e nos lançamentos indicados.
//   ids: lançamentos (manuais) ainda editáveis da inspeção.
async function uploadPdf360({ numero, mes, ano, blob, compactado, bytesOriginal, ids }) {
  const path = pdf360Path(numero, mes, ano, compactado);
  const ref = firebase.storage().ref(path);
  await ref.put(blob, {
    contentType: compactado ? 'application/gzip' : 'application/pdf',
    customMetadata: { insp360: String(numero), original_bytes: String(bytesOriginal || '') },
  });
  const url = await ref.getDownloadURL();
  const campos = {
    pdf360_url: url, pdf360_path: path, pdf360_gzip: !!compactado,
    pdf360_bytes: blob.size, pdf360_apagado_em: null,
  };
  const ts = firebase.firestore.FieldValue.serverTimestamp();
  const batch = window.db.batch();
  batch.update(window.db.collection('insp360').doc(String(numero)), { ...campos, alterado_em: ts });
  for (const id of (ids || [])) batch.update(window.db.collection('manuais').doc(id), { ...campos, updated_at: ts });
  await batch.commit();
  return campos;
}

async function apagarArquivoPdf360(path) {
  if (!path) return;
  try {
    await firebase.storage().ref(path).delete();
  } catch (err) {
    if (err.code !== 'storage/object-not-found') throw err;
  }
}

// Fechamento: apaga o PDF das inspeções 360 do mês cujos lançamentos estão
// TODOS fechados (o fechamento é por fiscal; a inspeção de equipe espera o
// último). Idempotente e tolerante: uma falha não trava o fechamento e o
// próximo fechamento tenta de novo. Os ✅ (assinaturas_360) ficam gravados.
async function limparPdfs360(mes, ano) {
  const snap = await window.db.collection('insp360')
    .where('mes', '==', Number(mes))
    .where('ano', '==', Number(ano))
    .get();
  let apagados = 0, falhas = 0;
  for (const d of snap.docs) {
    const insp = d.data();
    if (!insp.pdf360_path) continue;
    try {
      const lancs = [];
      for (const id of (insp.lancamentos || [])) {
        const m = await getManualPorId(id);
        if (m) lancs.push(m);
      }
      if (lancs.some(m => m.status !== 'fechado')) continue;
      await apagarArquivoPdf360(insp.pdf360_path);
      const marca = { pdf360_url: null, pdf360_path: null, pdf360_apagado_em: new Date().toISOString() };
      await d.ref.update(marca);
      // Lançamentos fechados: marca para a tela dizer "apagado no fechamento".
      // Se a regra do banco não deixar mexer em fechado, a tela deduz pelo status.
      for (const m of lancs) {
        try { await window.db.collection('manuais').doc(m.id).update(marca); } catch (_) { /* ok */ }
      }
      apagados++;
    } catch (e) {
      falhas++;
      console.warn('[PDF 360] Não apagou o PDF de', d.id, e && e.message);
    }
  }
  return { apagados, falhas };
}

// Matrícula lida no PDF do 360 → cadastro do usuário, quando ainda não tem.
// Chamado pela Conferência (sessão de administrador). Idempotente.
//   pares: [{ email, matricula }]
async function aprenderMatriculas360(pares, usuariosPorEmail) {
  let gravados = 0;
  const feitos = new Set();
  for (const p of (pares || [])) {
    const email = String(p.email || '').toLowerCase();
    const mat = String(p.matricula || '').replace(/\D/g, '');
    if (!email || !mat || feitos.has(email)) continue;
    feitos.add(email);
    let u = usuariosPorEmail ? usuariosPorEmail.get(email) : undefined;
    if (u === undefined) u = await getUsuario(email);
    if (!u || u.matricula) continue;
    await updateUsuario(email, { matricula: mat, matricula_origem: 'pdf360' });
    u.matricula = mat;
    gravados++;
  }
  return gravados;
}

async function getManualPorId(id) {
  const snap = await window.db.collection('manuais').doc(id).get();
  return snap.exists ? { id: snap.id, ...snap.data() } : null;
}

// Grava a inspeção e seus lançamentos num único batch (tudo ou nada).
//   inspecao: dados do doc insp360 (com `numero`)
//   criar:    [{ id, data }]  lançamentos novos
//   atualizar:[{ id, data }]  lançamentos existentes ainda editáveis
//   remover:  [id]            lançamentos que deixaram de existir
async function gravarInsp360({ inspecao, novaInspecao, criar, atualizar, remover }) {
  const ts = firebase.firestore.FieldValue.serverTimestamp();
  const batch = window.db.batch();
  const refInsp = window.db.collection('insp360').doc(String(inspecao.numero));
  const dadosInsp = { ...inspecao, alterado_em: ts };
  if (novaInspecao) dadosInsp.criado_em = ts;
  if (novaInspecao) batch.set(refInsp, dadosInsp);
  else batch.update(refInsp, dadosInsp);
  for (const c of (criar || [])) {
    batch.set(window.db.collection('manuais').doc(c.id), { ...c.data, created_at: ts, updated_at: ts });
  }
  for (const u of (atualizar || [])) {
    batch.update(window.db.collection('manuais').doc(u.id), { ...u.data, updated_at: ts });
  }
  for (const id of (remover || [])) {
    batch.delete(window.db.collection('manuais').doc(id));
  }
  _marcarRevisaoInsp360(batch, inspecao.alterado_por);
  await batch.commit();
}

// Marca de "o 360 mudou" (insp360_sequencia/rev): a importação automática
// (sessão de administrador, js/visa-auto-import.js) compara com o estado salvo
// e roda a revalidação do mês, que aplica aos lançamentos 360 dos colegas as
// regras do dia que o fiscal não consegue conferir ao salvar.
function _marcarRevisaoInsp360(batch, por) {
  batch.set(window.db.collection('insp360_sequencia').doc('rev'), {
    em: firebase.firestore.FieldValue.serverTimestamp(),
    por: por || ((window.currentUser && window.currentUser.email) || null),
  });
}

async function getRevisaoInsp360() {
  const snap = await window.db.collection('insp360_sequencia').doc('rev').get();
  if (!snap.exists) return null;
  const em = snap.data().em;
  return (em && typeof em.toMillis === 'function') ? em.toMillis() : null;
}

async function excluirInsp360(numero, idsLancamentos) {
  const batch = window.db.batch();
  for (const id of (idsLancamentos || [])) batch.delete(window.db.collection('manuais').doc(id));
  batch.delete(window.db.collection('insp360').doc(String(numero)));
  _marcarRevisaoInsp360(batch);
  await batch.commit();
}

window.db_getFechamento                  = getFechamento;
window.db_saveFechamento                 = saveFechamento;
window.db_deleteFechamento               = deleteFechamento;
window.db_isMesFechado                   = isMesFechado;
window.db_getFechamentosPosterioresFiscal = getFechamentosPosterioresFiscal;
window.db_getUltimoMesFechado            = getUltimoMesFechado;
window.db_getUltimoFechamentoFiscal     = getUltimoFechamentoFiscal;
window.db_getUltimoMesAberto    = getUltimoMesAberto; // alias
window.db_getProximaCompetencia = getProximaCompetencia;
window.db_getFechamentosMes     = getFechamentosMes;
window.db_deleteFechamentosMes  = deleteFechamentosMes;
window.db_getManuais          = getManuais;
window.db_getManuaisTodos     = getManuaisTodos;
window.db_getManuaisPorData   = getManuaisPorData;
window.db_getManuaisRecusados = getManuaisRecusados;
window.db_createManual        = createManual;
window.db_updateManual        = updateManual;
window.db_decidirManuais      = decidirManuais;
window.db_registrarAcao       = registrarAcaoGerencial;
window.db_deleteManual        = deleteManual;
window.db_deleteLancamentosDia = deleteLancamentosDia;
window.db_deleteManuaisTodosMes = deleteManuaisTodosMes;
window.db_deleteManuaisFiscalMes = deleteManuaisFiscalMes;
window.db_deleteImportadosMes   = deleteImportadosMes;
window.db_getOcorrencias      = getOcorrencias;
window.db_getOcorrenciasTodas = getOcorrenciasTodas;
window.db_getOcorrenciasAceitasTodas = getOcorrenciasAceitasTodas;
window.db_getOcorrenciasPorOrigem = getOcorrenciasPorOrigem;
window.db_getOcorrenciasPendentes = getOcorrenciasPendentes;
window.db_getManuaisPorOcorrencia = getManuaisPorOcorrencia;
window.db_createOcorrencia    = createOcorrencia;
window.db_updateOcorrencia    = updateOcorrencia;
window.db_deleteOcorrencia    = deleteOcorrencia;
window.db_aceitarOcorrencia   = aceitarOcorrencia;
window.db_indeferirOcorrencia = indeferirOcorrencia;
window.ocorrenciaConflitante  = ocorrenciaConflitante;
window.db_getFeriasEscala     = getFeriasEscala;
window.db_acquireFeriasSyncLock = acquireFeriasSyncLock;
window.db_releaseFeriasSyncLock = releaseFeriasSyncLock;
window.db_getCvsOverride      = getCvsOverride;
window.db_setCvsOverride      = setCvsOverride;
window.db_getUsuario          = getUsuario;
window.db_getTodosFiscais     = getTodosFiscais;
window.db_getTodosAdministradores = getTodosAdministradores;
window.db_getTodosUsuarios    = getTodosUsuarios;
window.db_updateUsuario       = updateUsuario;
window.db_deleteUsuario        = deleteUsuario;
window.db_getVISAManual        = getVISAManual;
window.db_visaDocId           = _visaDocId;
window.db_getManuaisPorVisaControle = getManuaisPorVisaControle;
window.db_getManuaisPorInsp360    = getManuaisPorInsp360;
window.db_sincronizarDocNaoEntregue360 = sincronizarDocNaoEntregue360;
window.db_pdf360Path              = pdf360Path;
window.db_uploadPdf360            = uploadPdf360;
window.db_apagarArquivoPdf360     = apagarArquivoPdf360;
window.db_limparPdfs360           = limparPdfs360;
window.db_aprenderMatriculas360   = aprenderMatriculas360;
window.db_upsertVISAManual     = upsertVISAManual;
window.db_acquireVisaImportLock = acquireVisaImportLock;
window.db_releaseVisaImportLock = releaseVisaImportLock;
window.db_refreshVisaImportLock = refreshVisaImportLock;
window.db_getGitHubToken        = db_getGitHubToken;
window.db_setGitHubToken        = db_setGitHubToken;
window.fetchGitHubCSV           = fetchGitHubCSV;
window.fetchGitHubFileCommitSha = fetchGitHubFileCommitSha;
window.fetchGitHubDirBlobShas   = fetchGitHubDirBlobShas;
window.db_getImportState        = getImportState;
window.db_setImportState        = setImportState;
window.db_getAnexosPorMes       = getAnexosPorMes;
window.db_getFechamentosTodos   = getFechamentosTodos;
window.db_uploadAnexoManual     = uploadAnexoManual;
window.db_removeAnexoManual     = removeAnexoManual;
window.db_getCompetenciaAberta  = getCompetenciaAberta;
window.db_setCompetenciaAberta  = setCompetenciaAberta;
window.db_deleteCompetenciaAberta = deleteCompetenciaAberta;
window.db_getDeadlineConfig     = db_getDeadlineConfig;
window.db_updateDeadlineConfig  = db_updateDeadlineConfig;
window.db_getFiscais30hConfig   = db_getFiscais30hConfig;
window.db_getFiscais30h         = db_getFiscais30h;
window.db_updateFiscais30hConfig = db_updateFiscais30hConfig;
window.db_getVisaAreaAlimentacaoConfig    = db_getVisaAreaAlimentacaoConfig;
window.db_updateVisaAreaAlimentacaoConfig = db_updateVisaAreaAlimentacaoConfig;
window.db_getCnaeAltaAlertaConfig    = db_getCnaeAltaAlertaConfig;
window.db_updateCnaeAltaAlertaConfig = db_updateCnaeAltaAlertaConfig;
window.db_getOpfVistoriaAcumulaConfig    = db_getOpfVistoriaAcumulaConfig;
window.db_updateOpfVistoriaAcumulaConfig = db_updateOpfVistoriaAcumulaConfig;
window.db_getTerceiroFiscalAutoConfig    = db_getTerceiroFiscalAutoConfig;
window.db_updateTerceiroFiscalAutoConfig = db_updateTerceiroFiscalAutoConfig;
window.db_getManuaisPendentes            = getManuaisPendentes;
window.db_getNotifConfig        = db_getNotifConfig;
window.db_updateNotifConfig     = db_updateNotifConfig;
window.db_insp360DocId               = insp360DocId;
window.db_insp360ChaveListagem        = insp360ChaveListagem;
window.db_proximoNumeroInsp360        = proximoNumeroInsp360;
window.db_getInsp360                  = getInsp360;
window.db_getInsp360Fiscal            = getInsp360Fiscal;
window.db_getInsp360PorRegulado        = getInsp360PorRegulado;
window.db_getManualPorId              = getManualPorId;
window.db_gravarInsp360               = gravarInsp360;
window.db_excluirInsp360              = excluirInsp360;
window.db_getRevisaoInsp360           = getRevisaoInsp360;
window.db_validateDeadlineReleaseDate = db_validateDeadlineReleaseDate;
