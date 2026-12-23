// js/fechamento.js
// Fechamento mensal — lógica ÚNICA do fechamento individual e do lote
// (fechamento.html; o lote saiu de parametrizacao.html em dez/2026).
//
// Conceitos (RN-APU-002 a 006):
//   • Competência aberta DO FISCAL = mês seguinte ao último `fechamentos` dele
//     (fiscal que nunca fechou: sem competência aberta definida → pode fechar
//     qualquer mês).
//   • Guarda de ordem: só se fecha a competência aberta do fiscal. Fechar um mês
//     posterior com o anterior aberto travaria o anterior em silêncio
//     (`isMesFechado` trata como fechado todo mês anterior a um fechado).
//   • Reabertura: só se nenhum mês posterior estiver fechado (do mais recente
//     para o mais antigo) — vale também no lote.
//   • Competência geral (`app_config/competencia_aberta`, usada pelas
//     importações e como padrão das telas) = a MENOR competência aberta entre
//     os fiscais ATIVOS que já têm algum fechamento. É recalculada depois de
//     todo fechar/reabrir (individual ou lote).
//
//   • Ocorrência não analisada (`pendente`) BLOQUEIA o fechamento do fiscal em
//     toda competência que ela alcança (RN-APU-007): a gerência precisa deferir
//     ou indeferir antes, porque o deferimento gera pontos no mês.
//
// Funções puras (testáveis sem banco): fechOcorrenciasDoMes, fechAvisoOcorrenciasHtml,
// fechCompIdx, fechProxComp, fechCompLabel,
// fechMontarVisao, fechResumo, fechCompetenciaGeral.
// Com banco (window.db_*): fechCarregarBase, fechCarregarMes,
// fecharCompetenciaFiscal, reabrirCompetenciaFiscal, fecharLote, reabrirLote,
// fechSincronizarCompetenciaGeral.

(function () {
'use strict';

const _MESES = () => (window.MESES || ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro']);

function fechCompIdx(mes, ano) { return Number(ano) * 12 + (Number(mes) - 1); }

function fechProxComp(mes, ano) {
  let m = Number(mes) + 1, a = Number(ano);
  if (m > 12) { m = 1; a++; }
  return { mes: m, ano: a };
}

function fechCompLabel(comp, curto) {
  if (!comp) return '—';
  if (typeof window.fmtCompetencia === 'function') return window.fmtCompetencia(comp.mes, comp.ano, curto);
  const nome = (_MESES()[Number(comp.mes) - 1] || String(comp.mes)).toLowerCase();
  return `${curto ? nome.slice(0, 3) : nome}/${comp.ano}`;
}

function _chave(f) { return f.email || f.id; }

function _manuaisDoFiscal(f, manuaisMes) {
  return (manuaisMes || []).filter(m => m.fiscal_email === f.email || m.fiscal_email === f.id);
}

function _pendencias(manuais) {
  const ag = (typeof window.resumoPontosAguardando === 'function')
    ? window.resumoPontosAguardando(manuais)
    : { enviados: 0, qtdEnviados: 0, autorizacao: 0, qtdAutorizacao: 0 };
  return {
    ...ag,
    qtdRecusados: manuais.filter(m => m.status === 'recusado').length,
    qtdRascunhos: manuais.filter(m => m.status === 'rascunho').length,
    // Lançamentos que ficam FORA do PP se a competência for fechada agora.
    qtdAguardando: ag.qtdEnviados + ag.qtdAutorizacao,
    ptsAguardando: Math.round((ag.enviados + ag.autorizacao) * 100) / 100,
  };
}

// ── Ocorrências não analisadas (puras) ───────────────────────────────
// Pendentes que alcançam a competência: registradas nela OU com algum dia do
// período dentro dela (afastamento que cruza a virada do mês). `fiscal` opcional.
function fechOcorrenciasDoMes(ocorrencias, mes, ano, fiscal) {
  const pref = `${ano}-${String(mes).padStart(2, '0')}`;
  return (ocorrencias || []).filter(o => {
    if (o.status !== 'pendente') return false;
    if (fiscal && o.fiscal_email !== fiscal.email && o.fiscal_email !== fiscal.id) return false;
    // Competência já fechada para o fiscal: nada mais a impedir.
    if (o.ultimo_fechado_idx != null && fechCompIdx(mes, ano) <= o.ultimo_fechado_idx) return false;
    if (Number(o.mes) === Number(mes) && Number(o.ano) === Number(ano)) return true;
    const ini = String(o.data_inicio || '').slice(0, 7);
    const fim = String(o.data_fim || o.data_inicio || '').slice(0, 7);
    return !!ini && ini <= pref && pref <= fim;
  }).sort((a, b) => String(a.fiscal_nome || a.fiscal_email).localeCompare(String(b.fiscal_nome || b.fiscal_email), 'pt-BR')
    || String(a.data_inicio || '').localeCompare(String(b.data_inicio || '')));
}

// Pendentes que de fato aguardam análise. O status sozinho engana: há registro
// `pendente` de afastamento já deferido (os pontos existem — caso real de
// set/2026) e de competência já fechada. Ficam de fora:
//   • as que só alcançam competências já fechadas para o fiscal;
//   • as que já têm lançamento de ocorrência (OCR) em todos os dias úteis.
// `fiscal` opcional restringe a leitura. Erro de leitura sobe para quem chamou.
async function fechCarregarOcorrenciasPendentes(fiscal) {
  const pend = (await window.db_getOcorrenciasPendentes()).filter(o =>
    !fiscal || o.fiscal_email === fiscal.email || o.fiscal_email === fiscal.id);
  if (!pend.length) return [];
  const emails = [...new Set(pend.map(o => o.fiscal_email))];
  const ults = new Map(await Promise.all(emails.map(async e => [e, await window.db_getUltimoFechamentoFiscal(e)])));

  const abertas = pend.map(o => {
    const u = ults.get(o.fiscal_email);
    return u ? { ...o, ultimo_fechado_idx: fechCompIdx(u.mes, u.ano) } : { ...o };
  }).filter(o => {
    if (o.ultimo_fechado_idx == null) return true;
    const [a, m] = String(o.data_fim || o.data_inicio || '').split('-');
    const fim = a && m ? fechCompIdx(m, a) : -1;
    return Math.max(fechCompIdx(o.mes, o.ano), fim) > o.ultimo_fechado_idx;
  });
  if (!abertas.length) return [];

  const feriados = await window.carregarFeriadosMunicipais();
  const lidos = new Map();   // fiscal|mês|ano → lançamentos (uma leitura por mês)
  const manuaisDe = (email, mes, ano) => {
    const k = `${email}|${mes}|${ano}`;
    if (!lidos.has(k)) lidos.set(k, window.db_getManuais(email, mes, ano));
    return lidos.get(k);
  };
  const jaPontuada = await Promise.all(abertas.map(async o => {
    if (!o.data_inicio) return false;
    let uteis = 0;
    for (const { mes, ano, dias } of Object.values(window.diasDaOcorrenciaPorMes(o.data_inicio, o.data_fim))) {
      const du = dias.filter(d => window.ehDiaUtil(d, feriados));
      if (!du.length) continue;
      uteis += du.length;
      const comOcr = new Set((await manuaisDe(o.fiscal_email, mes, ano))
        .filter(m => m.origem === 'ocorrencia' && m.status !== 'recusado').map(m => m.data));
      if (du.some(d => !comOcr.has(d))) return false;
    }
    return uteis > 0;
  }));
  return abertas.filter((_, i) => !jaPontuada[i]);
}

// Lista com link para analisar cada ocorrência (a página abre na competência
// em que ela foi registrada, já filtrada pelo fiscal).
function fechListaOcorrenciasHtml(lista) {
  const e = window.escHtml;
  return '<ul style="margin:6px 0 0;padding-left:20px">' + lista.map(o => {
    const per = window.fmtData(o.data_inicio)
      + (o.data_fim && o.data_fim !== o.data_inicio ? ' a ' + window.fmtData(o.data_fim) : '');
    const href = `ocorrencias.html?fiscal=${encodeURIComponent(o.fiscal_email || '')}&mes=${Number(o.mes)}&ano=${Number(o.ano)}`;
    return `<li>${e(o.fiscal_nome || o.fiscal_email || '—')} — ${e(window.labelOcorrencia(o.tipo))}, ${e(per)} · <a href="${e(href)}">Analisar</a></li>`;
  }).join('') + '</ul>';
}

// Aviso do Painel e da Conferência ('' quando não há nenhuma). As de outras
// competências também aparecem, para não ficarem esquecidas.
function fechAvisoOcorrenciasHtml(ocorrencias, mes, ano) {
  const doMes = fechOcorrenciasDoMes(ocorrencias, mes, ano);
  const ids = new Set(doMes.map(o => o.id));
  const outras = (ocorrencias || []).filter(o => o.status === 'pendente' && !ids.has(o.id));
  const n = q => `${q} ocorrência${q > 1 ? 's' : ''} não analisada${q > 1 ? 's' : ''}`;
  let h = '';
  if (doMes.length) {
    h += window.alerta('warn', `📌 <strong>${n(doMes.length)}</strong> em ${fechCompLabel({ mes, ano })}. `
      + `A competência não pode ser fechada para o fiscal enquanto a gerência não deferir ou indeferir.`
      + fechListaOcorrenciasHtml(doMes));
  }
  if (outras.length) {
    h += window.alerta('info', `📌 <strong>${n(outras.length)}</strong> em outras competências abertas.` + fechListaOcorrenciasHtml(outras));
  }
  return h;
}

// ── Visão geral (pura) ───────────────────────────────────────────────
// fiscais:        [{ id, email, nome, ativo }]
// ultimos:        Map(chave → último fechamento do fiscal | null)
// fechamentosMes: fechamentos da competência selecionada (todos os fiscais)
// manuaisMes:     lançamentos da competência selecionada (todos os fiscais)
// ocorrenciasPend: ocorrências pendentes (todas; aqui se filtra fiscal e mês)
// Estado de cada fiscal NA COMPETÊNCIA SELECIONADA:
//   'fechada'           — há fechamento deste mês;
//   'posterior_fechado' — sem registro, mas um mês posterior já foi fechado
//                         (travada: conta como fechada);
//   'apta'              — é a competência aberta do fiscal (ou ele nunca fechou);
//   'aguarda_anterior'  — a competência aberta do fiscal é anterior a esta.
function fechMontarVisao({ fiscais, ultimos, fechamentosMes, manuaisMes, ocorrenciasPend, mes, ano }) {
  const sel = fechCompIdx(mes, ano);
  const porEmail = new Map((fechamentosMes || []).map(f => [f.fiscal_email, f]));
  const ult = ultimos instanceof Map ? ultimos : new Map(Object.entries(ultimos || {}));

  const linhas = (fiscais || []).map(f => {
    const chave = _chave(f);
    const ultimo = ult.get(chave) || (f.email && ult.get(f.email)) || null;
    const compAberta = ultimo ? fechProxComp(ultimo.mes, ultimo.ano) : null;
    const fechamento = porEmail.get(f.email) || porEmail.get(f.id)
      || (ultimo && fechCompIdx(ultimo.mes, ultimo.ano) === sel ? ultimo : null);

    let estado;
    if (fechamento) estado = 'fechada';
    else if (ultimo && fechCompIdx(ultimo.mes, ultimo.ano) > sel) estado = 'posterior_fechado';
    else if (!compAberta || fechCompIdx(compAberta.mes, compAberta.ano) === sel) estado = 'apta';
    else estado = 'aguarda_anterior';

    const manuais = _manuaisDoFiscal(f, manuaisMes);
    const previa = (typeof window.calcular === 'function')
      ? window.calcular([], manuais, 0)
      : { pp: 0, pn: 0, pv: 0, pvLim: 0, apuracao: 0 };

    return {
      fiscal: f,
      chave,
      nome: f.nome || chave,
      ativo: f.ativo !== false,
      ultimo,
      compAberta,
      estado,
      fechamento,
      manuais,
      qtdLancamentos: manuais.length,
      pend: _pendencias(manuais),
      ocorrPend: fechOcorrenciasDoMes(ocorrenciasPend, mes, ano, f),
      previa,
      apuracao: fechamento ? Number(fechamento.apuracao || 0) : previa.apuracao,
    };
  });

  // Ativos primeiro, depois inativos; dentro de cada grupo, por nome.
  linhas.sort((a, b) => (a.ativo === b.ativo ? 0 : a.ativo ? -1 : 1)
    || a.nome.localeCompare(b.nome, 'pt-BR'));
  return linhas;
}

function fechEstaFechada(l) { return l.estado === 'fechada' || l.estado === 'posterior_fechado'; }

// Totais para o banner de orientação.
function fechResumo(linhas) {
  const fechadas    = linhas.filter(fechEstaFechada);
  const aptas       = linhas.filter(l => l.estado === 'apta');
  const aguardando  = linhas.filter(l => l.estado === 'aguarda_anterior');
  const comPend     = aptas.filter(l => l.pend.qtdAguardando > 0);
  return {
    total: linhas.length,
    fechadas, aptas, aguardando, comPend,
    // Aptas travadas por ocorrência não analisada × as que podem fechar já.
    comOcorr:  aptas.filter(l => l.ocorrPend.length > 0),
    fechaveis: aptas.filter(l => !l.ocorrPend.length),
    pendLanc: comPend.reduce((s, l) => s + l.pend.qtdAguardando, 0),
    pendPts:  Math.round(comPend.reduce((s, l) => s + l.pend.ptsAguardando, 0) * 100) / 100,
    // Só reabre quem não tem mês posterior fechado (RN-APU-003).
    reabriveis: linhas.filter(l => l.estado === 'fechada'
      && !(l.ultimo && l.fechamento && fechCompIdx(l.ultimo.mes, l.ultimo.ano) > fechCompIdx(l.fechamento.mes, l.fechamento.ano))),
  };
}

// Competência geral = menor competência aberta entre os fiscais ATIVOS que já
// têm algum fechamento. Fiscal sem fechamento (novo) e inativo não seguram o
// mês. `null` se ninguém tiver fechamento.
function fechCompetenciaGeral(fiscais, ultimos) {
  const ult = ultimos instanceof Map ? ultimos : new Map(Object.entries(ultimos || {}));
  let min = null;
  for (const f of fiscais || []) {
    if (f.ativo === false) continue;
    const u = ult.get(_chave(f)) || (f.email && ult.get(f.email));
    if (!u) continue;
    const c = fechProxComp(u.mes, u.ano);
    if (!min || fechCompIdx(c.mes, c.ano) < fechCompIdx(min.mes, min.ano)) min = c;
  }
  return min;
}

// ── Leitura ──────────────────────────────────────────────────────────
// Base: fiscais + último fechamento de cada um (1 leitura por fiscal).
async function fechCarregarBase() {
  const fiscais = await window.db_getTodosFiscais();
  const ults = await Promise.all(fiscais.map(f =>
    window.db_getUltimoFechamentoFiscal(_chave(f)).catch(() => null)));
  const ultimos = new Map();
  fiscais.forEach((f, i) => ultimos.set(_chave(f), ults[i]));
  return { fiscais, ultimos };
}

async function fechCarregarMes(mes, ano) {
  const [fechamentosMes, manuaisMes, ocorrenciasPend] = await Promise.all([
    window.db_getFechamentosMes(mes, ano),
    window.db_getManuaisTodos(mes, ano),
    fechCarregarOcorrenciasPendentes(),
  ]);
  return { fechamentosMes, manuaisMes, ocorrenciasPend };
}

// ── Gravação ─────────────────────────────────────────────────────────
// Fecha UMA competência de UM fiscal. Não lança para os casos de regra —
// devolve { status } para a tela explicar:
//   'fechado' | 'ja_fechado' | 'posterior_fechado' | 'aguarda_anterior' |
//   'ocorrencia_pendente'
// opts: { pnExtra, obs, usuario: {email, nome}, manuais (já carregados) }
async function fecharCompetenciaFiscal(fiscal, mes, ano, opts = {}) {
  const email = _chave(fiscal);
  const sel = fechCompIdx(mes, ano);
  const ultimo = await window.db_getUltimoFechamentoFiscal(email);
  if (ultimo) {
    const iu = fechCompIdx(ultimo.mes, ultimo.ano);
    if (iu === sel) return { status: 'ja_fechado', fechamento: ultimo };
    if (iu > sel)   return { status: 'posterior_fechado', posterior: { mes: Number(ultimo.mes), ano: Number(ultimo.ano) } };
    const aberta = fechProxComp(ultimo.mes, ultimo.ano);
    if (fechCompIdx(aberta.mes, aberta.ano) < sel) return { status: 'aguarda_anterior', compAberta: aberta };
  }

  // Relida do banco na hora de fechar (a tela pode estar desatualizada). Se a
  // leitura falhar, o erro sobe e nada é fechado.
  const ocorrencias = fechOcorrenciasDoMes(await fechCarregarOcorrenciasPendentes(fiscal), mes, ano, fiscal);
  if (ocorrencias.length) return { status: 'ocorrencia_pendente', ocorrencias };

  const pnExtra = Number(opts.pnExtra || 0);
  const manuais = opts.manuais || await window.db_getManuais(email, mes, ano);
  const result  = window.calcular([], manuais, pnExtra);
  const pend    = _pendencias(manuais);

  await Promise.all(manuais
    .filter(m => m.status === 'aceito' || m.status === 'homologado')
    .map(m => window.db_updateManual(m.id, { status: 'fechado' })));

  const usuario = opts.usuario || {};
  await window.db_saveFechamento(email, mes, ano, {
    fiscal_nome:      fiscal.nome || email,
    pn_extra:         pnExtra,
    obs:              opts.obs || '',
    apuracao:         result.apuracao,
    pp:               result.pp,
    pn:               result.pn,
    pv:               result.pv,
    pv_lim:           result.pvLim,
    fechado_por:      usuario.email || '',
    fechado_por_nome: usuario.nome || usuario.email || '',
  });
  if (window.db_registrarAcao) window.db_registrarAcao('fechar', {
    fiscal_email: email, fiscal_nome: fiscal.nome || email, mes, ano,
    detalhe: opts.obs || '',
  });
  return { status: 'fechado', result, pend };
}

// Reabre UMA competência de UM fiscal:
//   'reaberto' | 'sem_fechamento' | 'posterior_fechado'
async function reabrirCompetenciaFiscal(fiscal, mes, ano) {
  const email = _chave(fiscal);
  const rec = await window.db_getFechamento(email, mes, ano);
  if (!rec) return { status: 'sem_fechamento' };
  const posteriores = await window.db_getFechamentosPosterioresFiscal(email, mes, ano);
  if (posteriores.length) {
    const p = posteriores[0];
    return { status: 'posterior_fechado', posterior: { mes: Number(p.mes), ano: Number(p.ano) } };
  }
  const manuais = await window.db_getManuais(email, mes, ano);
  await Promise.all(manuais
    .filter(m => m.status === 'fechado')
    .map(m => window.db_updateManual(m.id, { status: 'aceito' })));
  await window.db_deleteFechamento(email, mes, ano);
  // O fechamento é apagado na reabertura: o registro guarda quem tinha fechado.
  if (window.db_registrarAcao) window.db_registrarAcao('reabrir', {
    fiscal_email: email, fiscal_nome: rec.fiscal_nome || (fiscal && fiscal.nome) || email, mes, ano,
    detalhe: (rec.fechado_por_nome || rec.fechado_por) ? `fechada por ${rec.fechado_por_nome || rec.fechado_por}` : '',
  });
  return { status: 'reaberto' };
}

// Texto curto do motivo de um fiscal ter sido ignorado.
function fechMotivo(r) {
  switch (r && r.status) {
    case 'ja_fechado':        return 'já estava fechado';
    case 'sem_fechamento':    return 'não estava fechado';
    case 'aguarda_anterior':  return `competência aberta é ${fechCompLabel(r.compAberta)} — feche-a antes`;
    case 'posterior_fechado': return `${fechCompLabel(r.posterior)} já está fechado`;
    case 'ocorrencia_pendente': return `${r.ocorrencias.length} ocorrência(s) não analisada(s) — defira ou indefira antes`;
    default:                  return r && r.status ? String(r.status) : 'motivo desconhecido';
  }
}

async function _lote(fiscais, fn, ok, onProgresso) {
  const feitos = [], ignorados = [], erros = [];
  let i = 0;
  for (const f of fiscais) {
    i++;
    if (typeof onProgresso === 'function') onProgresso(i, fiscais.length, f);
    try {
      const r = await fn(f);
      if (r.status === ok) feitos.push({ fiscal: f, ...r });
      else ignorados.push({ fiscal: f, ...r, motivo: fechMotivo(r) });
    } catch (e) {
      erros.push({ fiscal: f, erro: e && e.message ? e.message : String(e) });
    }
  }
  return { feitos, ignorados, erros };
}

// Lote: PN 0 e sem observação (glosa/observação → fechamento individual).
async function fecharLote(fiscais, mes, ano, { usuario, onProgresso } = {}) {
  const r = await _lote(fiscais, f => fecharCompetenciaFiscal(f, mes, ano, { usuario }), 'fechado', onProgresso);
  r.competenciaGeral = await fechSincronizarCompetenciaGeral().catch(() => null);
  return r;
}

async function reabrirLote(fiscais, mes, ano, { onProgresso } = {}) {
  const r = await _lote(fiscais, f => reabrirCompetenciaFiscal(f, mes, ano), 'reaberto', onProgresso);
  r.competenciaGeral = await fechSincronizarCompetenciaGeral().catch(() => null);
  return r;
}

// Recalcula a competência geral pelos fechamentos e grava o cache
// `app_config/competencia_aberta` se mudou. Devolve { mes, ano, alterado,
// anterior } ou null (ninguém tem fechamento — cache intocado).
async function fechSincronizarCompetenciaGeral(base) {
  const { fiscais, ultimos } = base || await fechCarregarBase();
  const geral = fechCompetenciaGeral(fiscais, ultimos);
  if (!geral) return null;
  const atual = await window.db_getCompetenciaAberta().catch(() => null);
  const igual = atual && Number(atual.mes) === geral.mes && Number(atual.ano) === geral.ano;
  if (!igual) await window.db_setCompetenciaAberta(geral.mes, geral.ano);
  return { ...geral, alterado: !igual, anterior: atual };
}

// Autocorreção "só para frente": se a competência geral gravada estiver ATRÁS
// da calculada pelos fechamentos (mês que todos os fiscais ativos já fecharam),
// grava a calculada. Cache à frente (ajuste manual para o futuro) é respeitado.
// Caso real de 30/11/2026: fechamentos feitos um a um, antes do recálculo
// automático, deixaram o cache em Novembro — e as importações sem Dezembro.
// Devolve { mes, ano, anterior, corrigido, aFrente } ou null.
async function fechCorrigirCompetenciaGeral(base) {
  const { fiscais, ultimos } = base || await fechCarregarBase();
  const geral = fechCompetenciaGeral(fiscais, ultimos);
  if (!geral) return null;
  const atual = await window.db_getCompetenciaAberta().catch(() => null);
  const ig = fechCompIdx(geral.mes, geral.ano);
  const ia = atual ? fechCompIdx(atual.mes, atual.ano) : -1;
  if (ia >= ig) return { ...geral, anterior: atual, corrigido: false, aFrente: ia > ig };
  await window.db_setCompetenciaAberta(geral.mes, geral.ano);
  return { ...geral, anterior: atual, corrigido: true, aFrente: false };
}

// Texto do aviso de mudança da competência geral (fechamento/reabertura/autocorreção).
// Devolve { tipo, html } ou null quando nada mudou.
function fechAvisoCompetenciaGeral(g) {
  if (!g || !(g.alterado || g.corrigido)) return null;
  const novo = fechCompLabel(g);
  const ant  = g.anterior ? fechCompLabel(g.anterior) : null;
  const avancou = !g.anterior || fechCompIdx(g.mes, g.ano) > fechCompIdx(g.anterior.mes, g.anterior.ano);
  if (!avancou) {
    return { tipo: 'info', html: `A competência vigente retornou para <strong>${novo}</strong>, porque há fiscal ativo com essa competência em aberto.` };
  }
  const efeito = 'a importação do CVS, as férias, o Painel e a Conferência passam a utilizá-la.';
  if (g.corrigido) {
    return { tipo: 'ok', html: `A competência vigente estava em <strong>${ant || '—'}</strong>, já fechada para todos os fiscais ativos, e foi atualizada automaticamente para <strong>${novo}</strong>; ${efeito}` };
  }
  return { tipo: 'ok', html: `${ant ? `Competência <strong>${ant}</strong> fechada para todos os fiscais ativos. ` : ''}A competência vigente passou automaticamente para <strong>${novo}</strong>; ${efeito}` };
}

Object.assign(window, {
  fechCorrigirCompetenciaGeral, fechAvisoCompetenciaGeral,
  fechCompIdx, fechProxComp, fechCompLabel, fechEstaFechada,
  fechMontarVisao, fechResumo, fechCompetenciaGeral, fechMotivo,
  fechCarregarOcorrenciasPendentes, fechOcorrenciasDoMes, fechListaOcorrenciasHtml, fechAvisoOcorrenciasHtml,
  fechCarregarBase, fechCarregarMes,
  fecharCompetenciaFiscal, reabrirCompetenciaFiscal,
  fecharLote, reabrirLote, fechSincronizarCompetenciaGeral,
});
})();
