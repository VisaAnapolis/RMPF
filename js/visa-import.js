// js/visa-import.js
// Módulo de importação de inspeções do VISA para o RMPF

const VISA_IMPORT_INICIO_MES = 4;
const VISA_IMPORT_INICIO_ANO = 2026;
// Teto de pontos somados dos CNAEs (informado + inspecoes_cnae.csv) por inspeção VISA.
const TETO_PONTOS_CNAE_VISA = 48;

// ── Cache de ocorrências aceitas por fiscal/mês ──────────
const _visaOcorrCache = new Map();
async function _getOcorrenciasAceitasVisa(emailFiscal, mes, ano) {
  const key = `${emailFiscal}::${mes}::${ano}`;
  if (!_visaOcorrCache.has(key)) {
    try {
      const ocorrs = await window.db_getOcorrencias(emailFiscal, mes, ano);
      _visaOcorrCache.set(key, ocorrs.filter(o => o.status === 'aceito'));
    } catch (_) {
      _visaOcorrCache.set(key, []);
    }
  }
  return _visaOcorrCache.get(key);
}

function _dataCobertaOcorrVisa(dataISO, ocorrencias) {
  return ocorrencias.some(o => {
    const fim = o.data_fim || o.data_inicio;
    return dataISO >= o.data_inicio && dataISO <= fim;
  });
}

function _manualContaNoLimiteOcorrenciaVisa(m) {
  return !!m && m.origem !== 'ocorrencia' && m.status !== 'recusado';
}

function _aplicarManualNoMapaPontosVisa(mapa, manual, delta) {
  if (!manual || !_manualContaNoLimiteOcorrenciaVisa(manual) || !manual.data) return;
  const dia = manual.data;
  const pontos = Number(manual.pontos) || 0;
  mapa.set(dia, (mapa.get(dia) || 0) + (delta * pontos));
}

// `docsPreCarregados` (opcional): lançamentos do fiscal no mês já lidos pelo
// snapshot do início da rodada. Evita reler do banco o que a rodada já tem em
// memória; ausente (snapshot indisponível), lê como sempre.
async function _getEstadoPontosVisa(cache, emailFiscal, mes, ano, nomeFiscal, docsPreCarregados) {
  const key = `${emailFiscal}::${mes}::${ano}`;
  if (!cache.has(key)) {
    const docs = Array.isArray(docsPreCarregados)
      ? docsPreCarregados
      : await window.db_getManuais(emailFiscal, mes, ano);
    const byDia = new Map();
    for (const d of docs) _aplicarManualNoMapaPontosVisa(byDia, d, 1);
    cache.set(key, {
      docsById: new Map(docs.map(d => [d.id, d])),
      byDia,
      plantaoDatas: datasComPlantaoManual(docs),
      opfDatas: datasComOpfManual(docs),
      relAltaDatas: datasComRelAltaImportada(docs),
      // Datas em que o fiscal está escalado para plantão pela gerência
      // (escala do VISA, coleção `plantao`): zeram vistorias do dia mesmo
      // sem PLT manual lançado, para forçar o cumprimento da escala. Set
      // vazio quando o mês não tem escala publicada ou em falha de leitura
      // (fail-open — js/plantao-escala.js).
      escalaDatas: (typeof window.datasEscaladoNoMes === 'function' && nomeFiscal)
        ? await window.datasEscaladoNoMes(nomeFiscal, mes, ano)
        : new Set(),
    });
  }
  return cache.get(key);
}

// ── Regra Plantão fiscal × Vistoria importada ────────────
// Um lançamento manual de Plantão Fiscal (tipo PLT) torna as vistorias
// importadas do VISA na mesma data não cumulativas → pontos zerados.

// ── Origens não digitadas no RMPF ─────────────────────────
// visa_csv (importação do WCVS), sim_csv (importação do SIM) e insp360
// (Lançamento 360 — inspeção digitada no novo transacional, docs/lancamento-360.md).
// As três representam INSPEÇÕES: entram nas regras de não cumulatividade como
// vistoria/relatório técnico, nunca como lançamento manual (PLT/OPF/SRV) —
// uma "PRORROGAÇÃO" do WCVS ou do 360 vira PLT com 0 pt e não é plantão.
const ORIGENS_INSPECAO = ['visa_csv', 'sim_csv', 'insp360'];
function ehOrigemImportada(m) {
  return !!m && ORIGENS_INSPECAO.includes(m.origem);
}

function ehPlantaoManual(m) {
  return !!m && m.tipo_codigo === 'PLT' && m.origem !== 'visa_csv' && m.origem !== 'insp360' &&
         m.status !== 'recusado';
}

// Conjunto de datas (yyyy-mm-dd) que possuem plantão manual na lista informada.
function datasComPlantaoManual(manuais) {
  const s = new Set();
  for (const m of (manuais || [])) {
    if (ehPlantaoManual(m) && m.data) s.add(m.data);
  }
  return s;
}

// Vistorias importadas (VISA ou SIM, tipo VIS) lançadas em uma data para um fiscal.
// Considera apenas as que GERAM pontos (pontos > 0): a não cumulatividade com o plantão
// fiscal só faz sentido quando há pontuação a não cumular. Vistorias zeradas — ex.: origem
// da demanda "PLANTÃO FISCAL", que entra com pontos = 0 na importação — não são impeditivas.
// `excluirId` ignora um documento específico (útil ao editar o próprio registro).
// Usa `ehVistoriaQualquer` (definida abaixo, junto da regra OPF×Vistoria) para cobrir as
// duas origens de importação — sem isso, uma vistoria do SIM não bloquearia o lançamento
// manual de um plantão no mesmo dia.
async function vistoriasImportadasNoDia(fiscalEmail, dataISO, excluirId = null) {
  if (!fiscalEmail || !dataISO) return [];
  const parts = String(dataISO).split('-');
  if (parts.length !== 3) return [];
  const ano = Number(parts[0]);
  const mes = Number(parts[1]);
  if (!ano || !mes) return [];
  const manuais = await window.db_getManuais(fiscalEmail, mes, ano);
  return manuais.filter(m =>
    m.id !== excluirId &&
    m.data === dataISO &&
    ehVistoriaQualquer(m) &&
    (Number(m.pontos) || 0) > 0          // só vistorias que geram pontos são impeditivas
  );
}

// ── Operação Fiscal (OPF) × Vistoria ─────────────────────
// Até nov/2026 (item 18 do Anexo VII), a OPF manual zerava a vistoria do dia e
// o lançamento de OPF era bloqueado em dia de vistoria. Desde dez/2026, por
// decisão da gerência (RN-NCU-010), OPF e inspeção ACUMULAM no mesmo dia, nos
// dois sentidos (CVS, SIM e Lançamento 360). `ehOpfManual`/`datasComOpfManual`
// seguem existindo para a regra 48×48 (PLT × OPF) e para corrige-opf-srv.
//
// Flag da Parametrização (app_config/opf_vistoria_acumula, padrão LIGADA):
// desligada, volta a regra do item 18 em todos os pontos — importação do CVS e
// do SIM, Lançamento 360, revalidação do mês, homologação e Lançar Atividade.
// Lida no início de cada importação/revalidação; nas telas, ao abrir.
let _opfAcumulaVistoria = true;
let _opfAcumulaLidoEm = 0;
function opfAcumulaVistoria() { return _opfAcumulaVistoria !== false; }
async function carregarRegraOpfVistoria(forcar = false) {
  if (!forcar && _opfAcumulaLidoEm && Date.now() - _opfAcumulaLidoEm < 5 * 60 * 1000) return opfAcumulaVistoria();
  try {
    if (typeof window.db_getOpfVistoriaAcumulaConfig === 'function') {
      _opfAcumulaVistoria = (await window.db_getOpfVistoriaAcumulaConfig()).ativo !== false;
      _opfAcumulaLidoEm = Date.now();
    }
  } catch (_) { /* falha de leitura: mantém a última regra conhecida (padrão: acumula) */ }
  return opfAcumulaVistoria();
}
function ehOpfManual(m) {
  return !!m && m.tipo_codigo === 'OPF' && !ehOrigemImportada(m) && m.status !== 'recusado';
}

function datasComOpfManual(manuais) {
  const s = new Set();
  for (const m of (manuais || [])) {
    if (ehOpfManual(m) && m.data) s.add(m.data);
  }
  return s;
}

// Vistoria importada (VISA ou SIM) — usada para bloquear o lançamento de OPF
// manual em data que já possui vistoria.
function ehVistoriaQualquer(m) {
  return !!m && m.tipo_codigo === 'VIS' && ehOrigemImportada(m);
}

async function vistoriasNoDia(fiscalEmail, dataISO, excluirId = null) {
  if (!fiscalEmail || !dataISO) return [];
  const parts = String(dataISO).split('-');
  if (parts.length !== 3) return [];
  const ano = Number(parts[0]);
  const mes = Number(parts[1]);
  if (!ano || !mes) return [];
  const manuais = await window.db_getManuais(fiscalEmail, mes, ano);
  return manuais.filter(m => m.id !== excluirId && m.data === dataISO && ehVistoriaQualquer(m));
}

// ── Regra Relatório técnico de inspeção (alta) × Vistoria ─
// Decreto item 13: a elaboração de relatório técnico de inspeção de alta
// complexidade não é cumulativa com a pontuação de vistoria no mesmo dia.
// REL só existe via importação do VISA (nunca lançamento manual — tipo
// somenteCsv), então, ao contrário de Plantão/OPF, não há bloqueio de
// lançamento manual a fazer aqui: a regra é só zerar a vistoria do mesmo dia.
function ehRelAltaImportada(m) {
  return !!m && (m.origem === 'visa_csv' || m.origem === 'insp360') && m.tipo_codigo === 'REL' &&
         m.item_pontuacao === 10 && m.status !== 'recusado';
}

function datasComRelAltaImportada(manuais) {
  const s = new Set();
  for (const m of (manuais || [])) {
    if (ehRelAltaImportada(m) && m.data) s.add(m.data);
  }
  return s;
}

// ── Regra 48×48 — atividades de dia inteiro (manuais) não cumulativas ────
// Plantão fiscal (PLT), Operação fiscal (OPF) e Serviços técnicos requisitados
// pela chefia (SRV) valem 48 pts e representam um DIA INTEIRO de serviço. O
// Plantão não convive com OPF nem com SRV, e nenhuma delas se repete no mesmo
// dia. EXCEÇÃO (v1.43.0): OPF e SRV PODEM ser lançados no mesmo dia, em
// qualquer ordem — o Anexo VII só veda a OPF com vistoria (item 18) e não traz
// vedação entre o item 17 (SRV) e o item 18 (OPF). A regra vale apenas para
// LANÇAMENTOS MANUAIS — atividades importadas (VISA/SIM), inclusive o
// relatório técnico de alta (REL, 48 pts, só CSV), não entram nesta
// verificação e não são afetadas por ela.
const TIPOS_DIA_INTEIRO_MANUAL = ['PLT', 'OPF', 'SRV'];

// Pares de dia inteiro que PODEM coexistir no mesmo dia (ordem indiferente).
const PARES_DIA_INTEIRO_CUMULATIVOS = [['OPF', 'SRV']];

// true se as duas atividades de dia inteiro (códigos) NÃO podem ficar no mesmo
// dia. Tipo desconhecido/ausente → conflita (comportamento conservador).
function conflitamDiaInteiro(tipoA, tipoB) {
  const a = String(tipoA || ''), b = String(tipoB || '');
  return !PARES_DIA_INTEIRO_CUMULATIVOS.some(([x, y]) =>
    (a === x && b === y) || (a === y && b === x));
}

function ehAtividadeDiaInteiroManual(m) {
  return !!m && TIPOS_DIA_INTEIRO_MANUAL.includes(m.tipo_codigo) &&
         !ehOrigemImportada(m) && m.status !== 'recusado';
}

// Atividades de dia inteiro (48 pts) já lançadas manualmente numa data para o
// fiscal que CONFLITAM com `tipoCodigo` (a atividade que se quer lançar/mover)
// — usadas para impedir a combinação no mesmo dia. Sem `tipoCodigo`, devolve
// todas. `excluirId` ignora o próprio registro (ao editar/mover).
async function atividadesDiaInteiroNoDia(fiscalEmail, dataISO, excluirId = null, tipoCodigo = null) {
  if (!fiscalEmail || !dataISO) return [];
  const parts = String(dataISO).split('-');
  if (parts.length !== 3) return [];
  const ano = Number(parts[0]);
  const mes = Number(parts[1]);
  if (!ano || !mes) return [];
  const manuais = await window.db_getManuais(fiscalEmail, mes, ano);
  return manuais.filter(m =>
    m.id !== excluirId && m.data === dataISO && ehAtividadeDiaInteiroManual(m) &&
    (!tipoCodigo || conflitamDiaInteiro(tipoCodigo, m.tipo_codigo))
  );
}

// ── Motivo de não cumulatividade de uma vistoria num dia (uso avulso) ────
// Verificação leve (1 consulta), usada fora do fluxo de importação — ex.:
// revalidar na homologação (conferencia.html) se ainda é seguro aceitar
// pontos > 0 para uma vistoria, dado que Plantão/OPF/REL-alta do mesmo
// fiscal no mesmo dia podem tê-la tornado não cumulativa nesse meio-tempo.
// Retorna a frase-motivo (citando o item do Anexo VII) ou null se não há conflito.
async function motivoNaoCumulatividadeVistoria(fiscalEmail, dataISO, excluirId = null) {
  if (!fiscalEmail || !dataISO) return null;
  const parts = String(dataISO).split('-');
  if (parts.length !== 3) return null;
  const ano = Number(parts[0]);
  const mes = Number(parts[1]);
  if (!ano || !mes) return null;
  const manuais = await window.db_getManuais(fiscalEmail, mes, ano);
  const opfAcumula = await carregarRegraOpfVistoria();
  for (const m of manuais) {
    if (m.id === excluirId || m.data !== dataISO) continue;
    if (ehPlantaoManual(m))    return 'plantão fiscal manual no mesmo dia (Anexo VII, item 9)';
    // OPF acumula com vistoria (dez/2026, RN-NCU-010) — salvo com a flag da
    // Parametrização desligada (volta o item 18).
    if (!opfAcumula && ehOpfManual(m)) return 'operação fiscal manual no mesmo dia (Anexo VII, item 18)';
    if (ehRelAltaImportada(m)) return 'relatório técnico de inspeção (alta complexidade) no mesmo dia (Anexo VII, item 13)';
  }
  // Fiscal escalado pela gerência para plantão na data (escala do VISA) também
  // torna a vistoria não cumulativa (item 9), mesmo sem PLT manual lançado.
  // Fail-open: sem escala publicada/nome não resolvido, não há conflito.
  if (typeof window.fiscalEscaladoNoDia === 'function' &&
      typeof window.nomeFiscalPorEmail === 'function') {
    const nome = await window.nomeFiscalPorEmail(fiscalEmail);
    if (nome) {
      const escala = await window.fiscalEscaladoNoDia(nome, dataISO);
      if (escala.status === 'escalado') {
        return 'fiscal escalado pela gerência para plantão fiscal no mesmo dia — escala de plantão do VISA (Anexo VII, item 9)';
      }
    }
  }
  return null;
}

// ── Reconciliação com a origem (WCVS) ────────────────────
// O inspecoes.csv é a fonte da verdade permanente do mês aberto: se uma inspeção
// muda no WCVS depois de homologada, o lançamento é sobrescrito e REABERTO (volta
// a 'enviado') para nova homologação. Para isso é preciso saber se mudou algo que
// de fato importa — daí a comparação campo a campo sobre os campos que definem
// identidade e pontuação. Campos cosméticos (razão social, descrição, dispositivo
// legal, participantes) ficam de fora: mudança neles não justifica desfazer o
// trabalho de conferência do administrador.
const VISA_CAMPOS_ORIGEM = [
  'data', 'tipo_codigo', 'item_pontuacao', 'complexidade', 'visa_cnae',
  'cnae_origem', 'pontos', 'visa_area', 'qtd_fiscais', 'documento',
  'codigo', 'motivo_os', 'os_numero',
];

// Rótulos legíveis para o modal — o nome cru do campo não diz nada ao fiscal.
// Pendência do 3º fiscal em diante (texto gravado). Precisa conter "mais de
// dois fiscais": é o que ehPendenteTerceiroFiscal (js/utils.js) reconhece.
const MOTIVO_PENDENCIA_CVS =
  'Inspeção com mais de dois fiscais sem autorização prévia registrada na OS ou no ofício de origem; aguarda autorização da gerência.';

const VISA_CAMPOS_ORIGEM_LABEL = {
  // item_pontuacao guarda o número INTERNO da tabela, não o do Anexo VII.
  data: 'Data', tipo_codigo: 'Tipo de atividade', item_pontuacao: 'Item da tabela de pontuação',
  complexidade: 'Grau de complexidade', visa_cnae: 'CNAE', cnae_origem: 'Origem do CNAE',
  pontos: 'Pontuação', visa_area: 'Área do regulado (m²)', qtd_fiscais: 'Nº de fiscais',
  documento: 'Documento lavrado', codigo: 'Código do regulado (CVS)', motivo_os: 'Origem da demanda',
  os_numero: 'Nº da OS',
};

// null, undefined e '' são o mesmo "vazio"; 48 e '48' são o mesmo valor. Sem
// isso, docs antigos (gravados quando um campo ainda não existia) apareceriam
// como alterados e seriam reabertos sem que nada tivesse mudado na origem.
function _normValorOrigem(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  const s = String(v).trim();
  if (s === '') return '';
  if (!isNaN(Number(s))) return String(Number(s));
  return s;
}

function visaCanonicoOrigem(doc) {
  const out = {};
  for (const c of VISA_CAMPOS_ORIGEM) out[c] = _normValorOrigem(doc ? doc[c] : null);
  return out;
}

// [] = nada mudou (homologação preservada). Cada entrada traz o rótulo e os
// valores de/para, que alimentam direto a tabela do modal de reabertura.
//
// Campo AUSENTE no doc gravado (chave inexistente, não null) é ignorado: são
// campos que ainda não existiam no esquema quando aquele lançamento foi salvo
// — evolução do RMPF, não alteração no WCVS. Sem isso, a primeira rodada
// reabriria em massa homologações antigas legítimas. Campo gravado como null
// continua valendo como comparação normal.
function visaDiffOrigem(existing, novo) {
  const a = visaCanonicoOrigem(existing);
  const b = visaCanonicoOrigem(novo);
  const diff = [];
  for (const c of VISA_CAMPOS_ORIGEM) {
    if (existing && !Object.prototype.hasOwnProperty.call(existing, c)) continue;
    if (a[c] !== b[c]) {
      diff.push({ campo: c, label: VISA_CAMPOS_ORIGEM_LABEL[c] || c, de: a[c], para: b[c] });
    }
  }
  return diff;
}

// ── Campos informativos (sincronizados sem reabrir) ──────
// Não afetam pontuação nem identidade, então uma diferença aqui NÃO justifica
// desfazer a homologação — mas o valor precisa refletir a origem, senão a tela
// mostra dado velho para sempre: quando um homologado não tem diferença nos
// campos canônicos, o laço nem grava (é o `continue` mais abaixo), e um campo
// que passou a existir depois daquela homologação nunca chegaria ao documento.
// `doc_nao_entregue`: marca do documento não entregue ao estabelecimento
// (coluna `Entrega` do inspecoes.csv). Só sinaliza (ícone 📭 nas telas); não
// pontua nem reabre — por isso é informativo.
const VISA_CAMPOS_INFORMATIVOS = ['fiscais_participantes', 'numero', 'doc_nao_entregue'];

// Compara só os informativos. Diferente de visaDiffOrigem em dois pontos:
// trata array (fiscais_participantes) e considera chave AUSENTE como diferença
// — é exatamente o caso a preencher nos lançamentos antigos.
function _normValorInformativo(v) {
  if (Array.isArray(v)) return v.map(x => String(x == null ? '' : x).trim()).join('|');
  return _normValorOrigem(v);
}

function visaDiffInformativo(existing, novo, campos) {
  const lista = campos || VISA_CAMPOS_INFORMATIVOS;
  const diff = [];
  for (const c of lista) {
    if (_normValorInformativo(existing ? existing[c] : null) !==
        _normValorInformativo(novo ? novo[c] : null)) {
      diff.push(c);
    }
  }
  return diff;
}

// Patch com SOMENTE os campos informativos, montado do zero. Nunca derivar de
// updateData: um spread acidental levaria status/pontos para um lançamento
// homologado, quebrando a garantia de que sincronizar não altera pontuação.
function visaPatchInformativo(novo, campos) {
  const patch = {};
  for (const c of (campos || VISA_CAMPOS_INFORMATIVOS)) {
    patch[c] = (novo && novo[c] !== undefined) ? novo[c] : null;
  }
  return patch;
}

// Reclassificação da Análise de RPA (16/12/2026: Manifestação 12 pts → tipo
// próprio RPA 48 pts) vale só para os NÃO homologados. Num homologado (ou
// devolvido), a diferença que nasce apenas dessa mudança de regra é removida
// do diff — senão a reimportação reabriria/alertaria o que a gerência já
// decidiu sem que nada tivesse mudado no WCVS.
const _CAMPOS_RECLASS_RPA = ['tipo_codigo', 'item_pontuacao', 'pontos'];
function ehSoReclassificacaoRpa(existing, novo) {
  return !!existing && !!novo && novo.tipo_codigo === 'RPA' && existing.tipo_codigo === 'MAN';
}
function visaDiffSemReclassRpa(diff, existing, novo) {
  if (!ehSoReclassificacaoRpa(existing, novo)) return diff;
  return diff.filter(d => !_CAMPOS_RECLASS_RPA.includes(d.campo));
}

// Distingue "o WCVS mudou" de "outro lançamento tornou este não cumulativo":
// quando só os pontos mudaram E o motivo de zeragem mudou junto, a inspeção em si
// continua idêntica — quem mexeu no resultado foi um lançamento do mesmo dia.
function visaClassificaDiff(diff, existing, zeradoMotivoNovo) {
  const soPontos = diff.length === 1 && diff[0].campo === 'pontos';
  const zeradoMudou =
    _normValorOrigem(existing && existing.zerado_motivo) !== _normValorOrigem(zeradoMotivoNovo);
  return (soPontos && zeradoMudou) ? 'incompatibilidade' : 'origem';
}

// Textos das reaberturas (exibidos ao fiscal e à gerência no modal).
// Redação v1.63.0: impessoal, "controle nº", "CVS", sem caixa alta.
function _motivoReaberturaOrigem(controle, diff) {
  return 'Reaberto para nova homologação: a inspeção de controle nº ' + controle + ' teve dados alterados ' +
    'no CVS após a homologação (' + diff.map(d => d.label).join(', ') + '). ' +
    'O lançamento foi atualizado conforme a base de origem.';
}

function _motivoReaberturaIncompat(controle, zeradoMotivo) {
  return 'Reaberto para nova homologação: a pontuação da inspeção de controle nº ' + controle + ' foi alterada ' +
    'por atividade não cumulativa registrada na mesma data após a homologação' +
    (zeradoMotivo ? ' (' + String(zeradoMotivo).replace(/\.$/, '') + ')' : '') + '.';
}

function _motivoReaberturaOrfao(controle) {
  return 'Reaberto com pontuação zerada: a inspeção de controle nº ' + controle + ' deixou de constar desta ' +
    'competência no CVS após a homologação (data do documento alterada para outro mês ou registro excluído). ' +
    'Corrigida a data no CVS, o lançamento é restabelecido na importação seguinte.';
}

// CNAE reclassificado ≠ data alterada na origem: o CONTROLE continua no CSV, só sob
// outro CNAE. A mensagem é ACIONÁVEL de propósito — o fiscal não precisa saber
// da mecânica interna, precisa saber que a atividade só volta a pontuar se ele
// marcá-la como inspecionada no WCVS (quando ela realmente foi).
function _motivoCnaeReclassificado(controle, cnaeAntigo, cnaesAtuais, documento, numero) {
  const lista = (cnaesAtuais || []).filter(Boolean).join(', ');
  const doc = String(documento || '').trim();
  const num = (numero == null) ? '' : String(numero).trim();
  // "o documento X" em vez de "o X": os tipos variam em gênero (o termo, a
  // certidão, a manifestação) e concordar com cada um exigiria uma tabela.
  const refDoc = doc
    ? ('o documento ' + doc + (num ? ' nº ' + num : '') + ' (inspeção ' + controle + ')')
    : ('a inspeção de controle nº ' + controle);
  return 'Lançamento sem pontuação: a atividade (CNAE) ' + (cnaeAntigo || '—') + ' não consta como ' +
    'atividade inspecionada' + (lista ? '; no CVS, a inspeção está registrada sob o(s) CNAE(s) ' + lista : '') +
    '. Se a atividade ' + (cnaeAntigo || '—') + ' também foi inspecionada nesta ocasião, abra no CVS ' +
    refDoc + ' e, em "Marque as demais atividades inspecionadas nesta visita", selecione-a e grave: ' +
    'a pontuação é restabelecida na importação seguinte. ' +
    'Se a atividade não foi inspecionada, nenhuma providência é necessária.';
}

// CNAE reclassificado com lan\u00e7amento novo j\u00e1 criado: a homologa\u00e7\u00e3o MIGRA para a
// linha do CNAE atual (que j\u00e1 nasce com a pontua\u00e7\u00e3o daquele CNAE) e a linha antiga
// sai. O administrador n\u00e3o herda uma linha zerada para despachar \u2014 herda um alerta
// na pr\u00f3pria linha que vai homologar.
function _motivoCnaeMigrado(controle, cnaeAntigo, cnaeNovo, pontosNovos, documento, numero) {
  const doc = String(documento || '').trim();
  const num = (numero == null) ? '' : String(numero).trim();
  // "o documento X" em vez de "o X": os tipos variam em gênero (o termo, a
  // certidão, a manifestação) e concordar com cada um exigiria uma tabela.
  const refDoc = doc
    ? ('o documento ' + doc + (num ? ' nº ' + num : '') + ' (inspeção ' + controle + ')')
    : ('a inspeção de controle nº ' + controle);
  const pts = (pontosNovos == null || pontosNovos === '') ? ''
    : ' (' + String(pontosNovos).replace('.', ',') + ' pontos)';
  return 'A homologação anterior, feita sob o CNAE ' + (cnaeAntigo || '—') + ', foi transferida para este ' +
    'lançamento' + (cnaeNovo ? ' (CNAE ' + cnaeNovo + ')' : '') + ', que já traz a pontuação do CNAE atual' + pts +
    ' e aguarda nova homologação. O lançamento do CNAE anterior foi excluído para evitar duplicidade. ' +
    'Se a atividade ' + (cnaeAntigo || '—') + ' também foi inspecionada nesta ocasião, abra no CVS ' +
    refDoc + ' e, em "Marque as demais atividades inspecionadas nesta visita", selecione-a e grave: ' +
    'na importação seguinte, ela entra como lançamento próprio e volta a pontuar.';
}

// Destino da migra\u00e7\u00e3o: entre os CNAEs que a inspe\u00e7\u00e3o tem hoje, o lan\u00e7amento que
// carrega a pontua\u00e7\u00e3o (maior valor; empate \u2192 o CNAE informado na pr\u00f3pria inspe\u00e7\u00e3o).
// \u00c9 ele que recebe o alerta e vai \u00e0 confer\u00eancia no lugar da vers\u00e3o antiga. Sem
// destino (CNAE novo sem compet\u00eancia, ou que n\u00e3o coube no teto de 48) n\u00e3o h\u00e1 para
// onde migrar \u2014 a\u00ed vale a preserva\u00e7\u00e3o zerada de sempre.
async function _destinoCnaeMigrado(controle, fiscalEmail, cnaesAtuais, cnaeAntigo, daRodada) {
  let melhor = null;
  for (const cnae of cnaesAtuais) {
    if (!cnae || cnae === cnaeAntigo) continue;
    let doc = (daRodada && daRodada.get(fiscalEmail + '::' + controle + '::' + cnae)) || null;
    if (!doc) {
      try { doc = await window.db_getVISAManual(controle, fiscalEmail, cnae); } catch (_) { doc = null; }
    }
    if (!doc) continue;
    if (!melhor) { melhor = doc; continue; }
    const pNovo = Number(doc.pontos || 0);
    const pAtual = Number(melhor.pontos || 0);
    if (pNovo > pAtual ||
        (pNovo === pAtual && doc.cnae_origem === 'INS' && melhor.cnae_origem !== 'INS')) {
      melhor = doc;
    }
  }
  return melhor;
}

// Fiscal retirado da inspeção no WCVS ≠ inspeção fora da competência. O
// CONTROLE continua no CSV desta rodada, só sem este fiscal entre os
// participantes — dizer a ele que "a data do documento foi alterada" seria
// mentira, e ainda esconderia a correção que resolve o caso.
function _motivoFiscalRemovido(controle, documento, numero) {
  const doc = String(documento || '').trim();
  const num = (numero == null) ? '' : String(numero).trim();
  // "o documento X" em vez de "o X": os tipos variam em gênero (o termo, a
  // certidão, a manifestação) e concordar com cada um exigiria uma tabela.
  const refDoc = doc
    ? ('o documento ' + doc + (num ? ' nº ' + num : '') + ' (inspeção ' + controle + ')')
    : ('a inspeção de controle nº ' + controle);
  return 'Reaberto com pontuação zerada: o fiscal deixou de constar da equipe da inspeção de controle nº ' +
    controle + ' no CVS. Se houve participação, abra no CVS ' + refDoc + ' e inclua o fiscal na equipe: ' +
    'a pontuação é restabelecida na importação seguinte. ' +
    'Se não houve participação, nenhuma providência é necessária.';
}

function _motivoReaberturaConflito(descricaoConflito) {
  return 'Reaberto por não cumulatividade surgida após a homologação: ' + descricaoConflito + '. ' +
    'Os lançamentos envolvidos retornaram à conferência para a gerência definir qual prevalece.';
}

// Pontuação não computada por atividade não cumulativa na mesma data (v1.63.0):
// um só modelo, com data, para a importação (regraDiaVistoriaVisa) e para a
// revalidação do mês (revalidarCruzadoMes). A citação legal NÃO entra no texto:
// fica em `dispositivo_legal`. "operação fiscal" é mantido de propósito
// (RE_ZERADO_OPF em js/corrige-opf-srv.js depende da expressão).
const _CAUSA_DIA = {
  plt:    (d) => 'plantão fiscal registrado em ' + d,
  escala: (d) => 'escala de plantão do fiscal em ' + d,
  opf:    (d) => 'operação fiscal registrada em ' + d,
  rel:    (d) => 'relatório técnico de inspeção (alta complexidade) registrado em ' + d,
};
const _ZERADO_DIA = {
  plt:    (d) => `Plantão fiscal registrado em ${d}; a inspeção não é cumulativa com o plantão na mesma data.`,
  escala: (d) => `Fiscal escalado na escala de plantão de ${d}; a inspeção não é cumulativa com o plantão na mesma data.`,
  opf:    (d) => `Operação fiscal registrada em ${d}; a inspeção não é cumulativa com a operação fiscal na mesma data.`,
  rel:    (d) => `Relatório técnico de inspeção (alta complexidade) registrado em ${d}; a inspeção não é cumulativa com o relatório na mesma data.`,
};
const ZERADO_ORIGEM_PLANTAO = 'Inspeção originada de demanda de plantão fiscal: a pontuação é computada no próprio plantão, não em separado.';
function _causaDia(tipo, dataISO) { return _CAUSA_DIA[tipo](fmtData(dataISO)); }
function _zeradoDia(tipo, dataISO) { return _ZERADO_DIA[tipo](fmtData(dataISO)); }

function visaMesAberto(mes, ano) {
  mes = Number(mes); ano = Number(ano);
  if (ano > VISA_IMPORT_INICIO_ANO) return true;
  if (ano === VISA_IMPORT_INICIO_ANO && mes >= VISA_IMPORT_INICIO_MES) return true;
  return false;
}

function normNomeVisa(v) {
  return String(v || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();
}

function complexToItem(complexidade) {
  const c = String(complexidade || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (c === 'alta')  return { item: 1, pontos: 48 };
  if (c === 'baixa') return { item: 3, pontos: 6  };
  return { item: 2, pontos: 12 };
}

// \u2500\u2500 Pontua\u00e7\u00e3o por \u00e1rea (m\u00b2) para CNAEs de alta complexidade de alimenta\u00e7\u00e3o \u2500\u2500
// Equipes "IA" ou "AG" no cnae.csv marcam a \u00e1rea de alimenta\u00e7\u00e3o. Quando o CNAE
// \u00e9 de alta complexidade dessas equipes, a pontua\u00e7\u00e3o deixa de ser 48 fixo e passa
// a depender da \u00e1rea f\u00edsica do estabelecimento (taxa.csv, via regulados.csv):
//   \u2264 100 m\u00b2 \u2192 8 | > 100 e < 400 m\u00b2 \u2192 16 | \u2265 400 m\u00b2 \u2192 48 | sem \u00e1rea \u2192 48 (m\u00e1xima)
// A aplicação da regra é controlada pelo flag app_config/visa_area_alimentacao
// (parametrizacao.html); desligado, esses CNAEs pontuam 48 fixo (alta padrão).
const EQUIPES_ALIMENTACAO_VISA = ['IA', 'AG'];

function ehAlimentacaoAlta(complexidade, equipe) {
  if (complexToItem(complexidade).pontos !== 48) return false; // s\u00f3 alta
  const eq = String(equipe || '').toUpperCase().trim();
  return EQUIPES_ALIMENTACAO_VISA.includes(eq);
}

function pontosPorAreaVisa(area) {
  if (area == null) return 48;          // sem \u00e1rea no arquivo \u2192 pontua\u00e7\u00e3o m\u00e1xima
  if (area <= 100)  return 8;
  if (area < 400)   return 16;
  return 48;                            // \u2265 400 m\u00b2 (inclusive)
}

// \u2500\u2500 Redu\u00e7\u00e3o por dupla/trio fiscal (decreto E.2) \u2500\u2500
// Em Vistorias realizadas por 2+ fiscais, a pontua\u00e7\u00e3o dos CNAEs de baixa e
// m\u00e9dia complexidade \u00e9 reduzida para cada fiscal individualmente:
//   m\u00e9dia (12) \u2192 9 (\u221225%) | baixa (6) \u2192 3 (\u221250%).
// Alta (inclusive a alta-alimenta\u00e7\u00e3o j\u00e1 ajustada por \u00e1rea) N\u00c3O \u00e9 reduzida.
function pontosReduzidosDuplaVisa(complexidade, pontos) {
  const item = complexToItem(complexidade).item;
  if (item === 2) return 9;   // m\u00e9dia 12 \u2192 9 (\u221225%)
  if (item === 3) return 3;   // baixa   6 \u2192 3 (\u221250%)
  return pontos;              // alta inalterada
}

// Normaliza inscri\u00e7\u00e3o municipal p/ casar regulados.csv (ex.: "29.601") com
// taxa.csv (ex.: "29601"): mant\u00e9m s\u00f3 d\u00edgitos e remove zeros \u00e0 esquerda.
function normMunicipalVisa(v) {
  return String(v || '').replace(/\D/g, '').replace(/^0+/, '');
}

// Extrai a \u00e1rea (m\u00b2) do taxa.csv. O arquivo \u00e9 ISO-8859-1 e cada registro ocupa
// 2 linhas f\u00edsicas (quebra dentro do campo "Observa\u00e7\u00e3o", sem aspas), o que
// inviabiliza Papa.parse direto. Retorna Map<inscricaoMunicipalNormalizada, m\u00b2>.
// S\u00f3 extra\u00edmos d\u00edgitos/pontos (ASCII), ent\u00e3o o mojibake do decode UTF-8 sobre
// bytes latin1 (acentos/\u00b2) \u00e9 irrelevante.
function parseTaxaArea(text) {
  const map = new Map();
  if (!text) return map;
  const linhasFisicas = String(text).split(/\r?\n/);
  const registros = [];
  for (const ln of linhasFisicas) {
    // Linha de continua\u00e7\u00e3o da Observa\u00e7\u00e3o (ex.: "* \u00c1rea: 150m\u00b2") \u2192 anexa \u00e0 anterior.
    if (/^\s*\*/.test(ln) && registros.length) {
      registros[registros.length - 1] += ' ' + ln;
    } else {
      registros.push(ln);
    }
  }
  for (let i = 0; i < registros.length; i++) {
    if (i === 0) continue; // cabe\u00e7alho
    const reg = registros[i];
    if (!reg.trim()) continue;
    const campos = reg.split(';');
    if (campos.length < 5) continue;
    const im = normMunicipalVisa(campos[4]);
    if (!im) continue;
    const mArea = reg.match(/rea:\s*([\d.,]+)\s*m/i);
    if (!mArea) continue;
    const area = parseFloat(mArea[1].replace(',', '.'));
    if (!isFinite(area)) continue;
    if (!map.has(im)) map.set(im, area); // primeira metragem v\u00e1lida por inscri\u00e7\u00e3o
  }
  return map;
}

// ── Data de corte (visitas a partir dela) ────────────────
// Decisão da gerência (dez/2026), só para visitas NOVAS — o que já foi lançado
// antes do corte fica como estava:
//   • vistoria com documento NÃO entregue pontua como entregue (CNAE informado
//     + extras); a falta de entrega vira só um alerta (📭) para a chefia;
//   • Análise de RPA passa a ser pontuada como Manifestação do fiscal autuante
//     (MAN, 12 pts fixos, sem complexidade nem CNAEs extras).
const DATA_CORTE_NAO_ENTREGUE = '2026-12-01';   // 1º de dezembro: novembro (fechado) fica na regra antiga
function aposCorteNaoEntregue(dataISO) {
  return !!dataISO && String(dataISO).slice(0, 10) >= DATA_CORTE_NAO_ENTREGUE;
}

// `dataISO` (opcional): data da visita — decide a regra da Análise de RPA.
function resolverTipoVisa(tipoRaw, complexidade, dataISO) {
  const norm = String(tipoRaw || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();
  const c = String(complexidade || '').trim().toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  // O WCVS grafava "ATUANTE" (erro); a tabela está sendo corrigida para
  // "AUTUANTE". Aceita as duas grafias para não cair no default (Vistoria).
  if (norm === 'MANIFESTACAO DO FISCAL AUTUANTE' || norm === 'MANIFESTACAO DO FISCAL ATUANTE') {
    return { tipo_id: 5, tipo_codigo: 'MAN', tipo_nome: 'Manifestação do fiscal autuante',
             item_pontuacao: 8, pontos: 12, descLabel: 'Manifestação do fiscal autuante' };
  }
  if (norm === 'TERMO DE COLETA DE AMOSTRA') {
    return { tipo_id: 4, tipo_codigo: 'COL', tipo_nome: 'Coleta de amostra para laboratório',
             item_pontuacao: 7, pontos: 12, descLabel: 'Termo de coleta de amostra' };
  }
  if (norm === 'PRORROGACAO') {
    return { tipo_id: 3, tipo_codigo: 'PLT', tipo_nome: 'Plantão fiscal',
             item_pontuacao: 6, pontos: 0, descLabel: 'Prorrogação' };
  }
  if (norm === 'RELATORIO TECNICO') {
    if (c === 'alta')  return { tipo_id: 7, tipo_codigo: 'REL', tipo_nome: 'Elaboração de relatório técnico de inspeção',
                                item_pontuacao: 10, pontos: 48, descLabel: 'Relatório técnico' };
    if (c === 'baixa') return { tipo_id: 7, tipo_codigo: 'REL', tipo_nome: 'Elaboração de relatório técnico de inspeção',
                                item_pontuacao: 12, pontos: 6,  descLabel: 'Relatório técnico' };
    return               { tipo_id: 7, tipo_codigo: 'REL', tipo_nome: 'Elaboração de relatório técnico de inspeção',
                           item_pontuacao: 11, pontos: 12, descLabel: 'Relatório técnico' };
  }
  if (norm === 'ANALISE DE RPA' && aposCorteNaoEntregue(dataISO)) {
    // RPA (a partir do corte) = tipo próprio "Análise de RPA": 48 pts fixos por
    // fiscal, sem complexidade nem CNAEs extras, item 17 do Anexo VII (decisão
    // da gerência, 16/12/2026 — antes era Manifestação, 12 pts). Vale na
    // importação do CSV e no Lançamento 360. Antes do corte, cai em VIS.
    // Homologados como Manifestação não reabrem (ver ehSoReclassificacaoRpa).
    return { tipo_id: 12, tipo_codigo: 'RPA', tipo_nome: 'Análise de RPA',
             item_pontuacao: 17, pontos: 48, descLabel: 'Análise de RPA' };
  }
  if (norm === 'ANALISE DE PAS') {
    if (c === 'alta')  return { tipo_id: 2, tipo_codigo: 'ARQ', tipo_nome: 'Análise de projeto arquitetônico',
                                item_pontuacao: 4, pontos: 24, descLabel: 'Análise de PAS' };
    return               { tipo_id: 2, tipo_codigo: 'ARQ', tipo_nome: 'Análise de projeto arquitetônico',
                           item_pontuacao: 5, pontos: 12, descLabel: 'Análise de PAS' };
  }
  if (norm === 'RELATORIO HARMONIZADO') {
    return { tipo_id: 8, tipo_codigo: 'RLH', tipo_nome: 'Relatório técnico harmonizado (SNVS)',
             item_pontuacao: 13, pontos: 48, descLabel: 'Relatório harmonizado' };
  }
  if (norm === 'CERTIDAO') {
    return { tipo_id: 11, tipo_codigo: 'CER', tipo_nome: 'Certidão',
             item_pontuacao: 16, pontos: 2, descLabel: 'Certidão' };
  }
  // Default: Vistoria VISA with complexidade
  const { item, pontos } = complexToItem(complexidade);
  return { tipo_id: 1, tipo_codigo: 'VIS', tipo_nome: 'Vistoria ou atendimento a denúncia',
           item_pontuacao: item, pontos, descLabel: 'Vistoria VISA' };
}

// ── Autorização de inspeção com mais de dois fiscais ─────
// Toda inspeção com mais de dois fiscais exige autorização prévia. A regra
// recai sobre o Fiscal3 e todo fiscal adicional (4º+) vindo do
// inspecoes_fiscais.csv (isTerceiro=true). Retorna true somente quando
// explicitamente autorizado:
//   - OS encontrada em requerimento.csv com prioridade=true, OU
//   - Ofício encontrado em oficio.csv com terceiro=true.
// Qualquer outro caso (chave ausente ou flag falso) → não autorizado.
function isTerceiroFiscalAutorizado(os, oficio, requerimentoMap, oficioMap) {
  if (os) {
    const req = requerimentoMap.get(os);
    if (req !== undefined && req.prioridade === true) return true;
  }

  if (oficio) {
    const ofi = oficioMap.get(oficio);
    if (ofi !== undefined && ofi.terceiro === true) return true;
  }

  // Não autorizado: OS/Ofício ausente nos mapas ou encontrado sem flag de autorização
  return false;
}

function visaDataToISO(dataStr) {
  if (!dataStr) return null;
  const s = String(dataStr).trim().replace(/"/g, '');
  const parts = s.split('.');
  if (parts.length === 3) {
    const [d, m, y] = parts;
    return `${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`;
  }
  return null;
}

// ── Helpers de prazo (portados de VISA/os.html) ───────────
// Sentinela usada na base VISA para "prazo não informado" (30.03.1900).
const PRAZO_SEM_INFORMACAO = '1900-03-30';

// Hora "5:03:56 PM" → "17:03:56" (tramitacao.csv usa AM/PM). Cópia de os.html.
function converterHora12para24(horaStr) {
  if (!horaStr || String(horaStr).trim() === '') return '00:00:00';
  let s = String(horaStr).trim().toUpperCase();
  if (s.includes('.') && !s.includes(':')) s = s.replace(/\./g, ':');
  const mPeriodo = s.match(/\b(AM|PM)\b/);
  const periodo = mPeriodo ? mPeriodo[1] : null;
  s = s.replace(/\b(AM|PM)\b/g, '').trim().replace(/\s+/g, '');
  const partes = s.split(':').map(p => p.trim()).filter(Boolean);
  if (partes.length < 2) return '00:00:00';
  let h = parseInt(partes[0], 10);
  let m = parseInt(partes[1], 10);
  let sec = partes.length >= 3 ? parseInt(partes[2], 10) : 0;
  if ([h, m, sec].some(n => Number.isNaN(n))) return '00:00:00';
  if (periodo) {
    if (periodo === 'PM' && h !== 12) h += 12;
    if (periodo === 'AM' && h === 12) h = 0;
  }
  h = Math.min(Math.max(h, 0), 23);
  m = Math.min(Math.max(m, 0), 59);
  sec = Math.min(Math.max(sec, 0), 59);
  return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
}

// Soma N dias úteis (pula sáb/dom) a uma data ISO. Cópia de os.html.
function adicionarDiasUteis(dataISO, diasUteis, feriadosSet) {
  if (!dataISO) return '';
  const data = new Date(dataISO + 'T00:00:00');
  let add = 0;
  while (add < diasUteis) {
    data.setDate(data.getDate() + 1);
    const ano = data.getFullYear();
    const mes = String(data.getMonth() + 1).padStart(2, '0');
    const dia = String(data.getDate()).padStart(2, '0');
    // Feriados (nacionais fixos, móveis e municipais) também não contam —
    // o prazo do protocolo é em DIAS ÚTEIS.
    if (window.ehDiaUtil(`${ano}-${mes}-${dia}`, feriadosSet)) add++;
  }
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
}

// Protocolo: encontra a data de encaminhamento ao fiscal cuja janela de
// responsabilidade contém a data da inspeção (DT_VISITA). Ordena as
// tramitações cronologicamente; cada tramitação com DESTINO = fiscal abre uma
// janela que vai até a tramitação seguinte (quando o fiscal repassou para um
// órgão/outro). Retorna a data ISO de início dessa janela, ou null se nenhuma
// janela contiver a data. Espelha a lógica de buscarInfoProtocolo de os.html,
// mas seleciona a janela pela data do registro, não a última tramitação.
function encontrarDataEncaminhaProtocolo(numeroProtocolo, dataVisitaISO, tramitacaoPorProtocolo, fiscalMap) {
  if (!numeroProtocolo || !dataVisitaISO) return null;
  const trams = tramitacaoPorProtocolo.get(String(numeroProtocolo).trim());
  if (!trams || trams.length === 0) return null;

  // Ordena ascendente por data + hora (com ISO já pré-calculado em _dataISO).
  const ordenadas = [...trams].sort((a, b) => {
    if (a._dataISO !== b._dataISO) return a._dataISO < b._dataISO ? -1 : 1;
    const hA = converterHora12para24(a.HORA || '00:00:00');
    const hB = converterHora12para24(b.HORA || '00:00:00');
    return hA < hB ? -1 : (hA > hB ? 1 : 0);
  });

  for (let k = 0; k < ordenadas.length; k++) {
    const destino = String(ordenadas[k].DESTINO || '').trim();
    if (!destino || !fiscalMap.has(normNomeVisa(destino))) continue; // não é fiscal
    const inicio = ordenadas[k]._dataISO;
    if (!inicio) continue;
    const fim = (k + 1 < ordenadas.length) ? ordenadas[k + 1]._dataISO : null; // aberta se última
    if (dataVisitaISO >= inicio && (fim === null || dataVisitaISO <= fim)) {
      return inicio;
    }
  }
  return null;
}

// ── Revalidação cruzada do mês ───────────────────────────
// Reconciliar linha a linha com o CSV não basta: a incompatibilidade entre dois
// lançamentos nasce da COMBINAÇÃO deles no mesmo dia, e o segundo pode ter sido
// criado (no WCVS ou manualmente) depois que o primeiro já estava homologado.
// Este passe varre o mês inteiro e reabre o que estiver em estado inconsistente.
//
// Só age sobre VIOLAÇÃO REAL visível nos dados — não sobre "houve conflito algum
// dia". Se a vistoria já está zerada pela regra, o estado é consistente e a
// homologação continua de pé; nada é reaberto à toa.
const _STATUS_REVALIDA = ['aceito', 'homologado', 'enviado', 'pendente'];

function _ehHomologado(m) {
  return m && (m.status === 'aceito' || m.status === 'homologado');
}

// Já sinalizado e aguardando decisão do administrador: não mexer de novo.
function _jaSinalizado(m) {
  return !!(m && m.reaberto_tipo && m.status === 'enviado');
}

async function revalidarCruzadoMes({ mes, ano, fiscalEmail, escrever, anota, onProgress, marcarReabertura, docsPreCarregados }) {
  let reabertos_incompat = 0, zerados_incompat = 0;
  const opfAcumula = await carregarRegraOpfVistoria(true);
  // Lançamento 360 (docs/lancamento-360.md): o fiscal não lê os lançamentos,
  // as ocorrências nem a escala dos colegas, então o lançamento do colega nasce
  // com a pontuação nominal. Esta revalidação (sessão de administrador) aplica
  // a ele as mesmas regras do dia que a importação do CSV aplica na criação.
  let excluidos_360 = 0, restaurados_360 = 0;
  const ehNaoHomologado360 = (m) => !!m && m.origem === 'insp360' && !_ehHomologado(m);

  // `docsPreCarregados`: a lista lida do banco logo antes do purge de órfãos,
  // com as gravações do próprio purge já aplicadas — o mesmo estado que uma
  // nova leitura traria, sem reler o mês inteiro. Ausente, lê como sempre.
  const docs = Array.isArray(docsPreCarregados)
    ? docsPreCarregados
    : (fiscalEmail
        ? await window.db_getManuais(fiscalEmail, mes, ano)
        : await window.db_getManuaisTodos(mes, ano));

  const porFiscal = new Map();
  for (const d of docs) {
    if (!d.fiscal_email || !d.data) continue;
    if (!_STATUS_REVALIDA.includes(d.status)) continue;   // fechado/recusado/rascunho fora
    if (!porFiscal.has(d.fiscal_email)) porFiscal.set(d.fiscal_email, []);
    porFiscal.get(d.fiscal_email).push(d);
  }

  // Reabre um lançamento (ou apenas zera, quando nunca foi homologado).
  const reabrir = async (m, motivo, patchExtra) => {
    if (_jaSinalizado(m)) return false;
    const patch = Object.assign({}, patchExtra || {});
    if (_ehHomologado(m)) {
      patch.status = 'enviado';
      patch.pontos_homologado = null;
      patch.reaberto_tipo = 'incompatibilidade';
      patch.reaberto_motivo = motivo;
      patch.reaberto_diff = null;
      patch.reaberto_em = new Date().toISOString();
      patch.reaberto_pontos_homologado_anterior =
        (m.pontos_homologado === undefined ? null : m.pontos_homologado);
      reabertos_incompat++;
      marcarReabertura(m.fiscal_email);
      anota('reabrir_incompat', {
        controle: m.visa_controle || m.controle, fiscal: m.fiscal_email,
        cnae: m.visa_cnae, data: m.data, status_atual: m.status, motivo,
      });
    } else {
      // Nunca homologado: corrige a pontuação em silêncio, sem marcar reabertura.
      if (!Object.keys(patch).length) return false;
      zerados_incompat++;
      anota('zerar', {
        controle: m.visa_controle || m.controle, fiscal: m.fiscal_email,
        cnae: m.visa_cnae, data: m.data, status_atual: m.status, motivo,
      });
    }
    await escrever.update(m.id, patch);
    Object.assign(m, patch);   // evita reavaliar o mesmo doc no laço seguinte
    return true;
  };

  const zerarVistoria = (m, itemDecreto, causa) => ({
    pontos: 0,
    zerado_motivo: causa,
    dispositivo_legal: window.dispositivoLegal
      ? window.dispositivoLegal(m.item_pontuacao, 0, false, itemDecreto)
      : (m.dispositivo_legal || null),
  });

  for (const [email, lista] of porFiscal.entries()) {
    const nome = (lista.find(d => d.fiscal_nome) || {}).fiscal_nome || null;
    let escalaDatas = new Set();
    try {
      if (typeof window.datasEscaladoNoMes === 'function' && nome) {
        escalaDatas = await window.datasEscaladoNoMes(nome, mes, ano);
      }
    } catch (_) { escalaDatas = new Set(); }

    let ocorrAceitas = [];
    try { ocorrAceitas = await _getOcorrenciasAceitasVisa(email, mes, ano); } catch (_) {}

    const porDia = new Map();
    for (const d of lista) {
      if (!porDia.has(d.data)) porDia.set(d.data, []);
      porDia.get(d.data).push(d);
    }

    for (const [dia, doDia] of porDia.entries()) {
      try {
        // ── C: dia coberto por afastamento aceito ──
        if (_dataCobertaOcorrVisa(dia, ocorrAceitas)) {
          for (const m of doDia) {
            // 360 não homologado: a importação do CSV nem criaria o lançamento
            // num dia coberto por ocorrência aceita — exclui, igual ao CSV.
            if (ehNaoHomologado360(m)) {
              await escrever.remover(m.id);
              excluidos_360++;
              anota('excluir_360_ocorrencia', {
                controle: m.controle, fiscal: m.fiscal_email, cnae: m.visa_cnae,
                data: m.data, status_atual: m.status,
                motivo: 'dia ' + fmtData(dia) + ' coberto por afastamento deferido (ocorrência)',
              });
              continue;
            }
            if (m.origem === 'ocorrencia' || !_ehHomologado(m)) continue;
            await reabrir(m, _motivoReaberturaConflito(
              'a data ' + fmtData(dia) + ' passou a ser coberta por afastamento deferido (ocorrência), ' +
              'que não admite outros lançamentos'), {});
          }
          continue;   // dia resolvido; as demais regras não se aplicam
        }

        // OPF não entra: acumula com vistoria (dez/2026, RN-NCU-010). Vistoria
        // 360 zerada antes por OPF volta a pontuar no ramo D (conflito sumiu).
        // Flag da Parametrização desligada: volta o item 18.
        const plt      = doDia.filter(ehPlantaoManual);
        const opf      = opfAcumula ? [] : doDia.filter(ehOpfManual);
        const relAlta  = doDia.filter(ehRelAltaImportada);
        const diaInt   = doDia.filter(ehAtividadeDiaInteiroManual);
        const vistorias = doDia.filter(ehVistoriaQualquer);
        const escalado = escalaDatas.has(dia);

        // ── A: vistoria pontuando num dia que deveria zerá-la ──
        let itemDecreto = null, tipoCausa = null, culpado = null;
        if (plt.length)          { itemDecreto = 9;  culpado = plt[0];  tipoCausa = 'plt'; }
        else if (escalado)       { itemDecreto = 9;  tipoCausa = 'escala'; }
        else if (opf.length)     { itemDecreto = 18; culpado = opf[0];  tipoCausa = 'opf'; }
        else if (relAlta.length) { itemDecreto = 13; culpado = relAlta[0]; tipoCausa = 'rel'; }

        if (tipoCausa) {
          const causa = _zeradoDia(tipoCausa, dia);
          const pontuando = vistorias.filter(v => (Number(v.pontos) || 0) > 0);
          for (const v of pontuando) {
            await reabrir(v, _motivoReaberturaConflito(
              'a inspeção deixou de ser cumulativa por ' + _causaDia(tipoCausa, dia)), zerarVistoria(v, itemDecreto, causa));
          }
          // Decisão do gestor: reabrir os DOIS lados, para o administrador
          // escolher qual prevalece — a vistoria do WCVS ou o lançamento manual.
          if (pontuando.length && culpado && _ehHomologado(culpado)) {
            await reabrir(culpado, _motivoReaberturaConflito(
              pontuando[0].origem === 'insp360'
                ? 'passou a constar inspeção do Lançamento 360 na mesma data (' +
                  (pontuando[0].controle || '—') + '), não cumulativa com este lançamento'
                : 'passou a constar inspeção do CVS na mesma data (controle nº ' +
                  (pontuando[0].visa_controle || '—') + '), não cumulativa com este lançamento'), {});
          }
        } else {
          // ── D: conflito que sumiu (só 360) ──
          // O CSV é recalculado a cada importação e volta a pontuar sozinho
          // quando o plantão/OPF/relatório do dia deixa de existir. O 360 não
          // é reimportado: devolve a pontuação nominal guardada na gravação.
          for (const v of vistorias) {
            if (!ehNaoHomologado360(v)) continue;
            const nominal = Number(v.pontos_nominal) || 0;
            if ((Number(v.pontos) || 0) !== 0 || !v.zerado_motivo || nominal <= 0) continue;
            const patch = {
              pontos: nominal,
              zerado_motivo: null,
              dispositivo_legal: v.dispositivo_legal_nominal || v.dispositivo_legal || null,
            };
            await escrever.update(v.id, patch);
            Object.assign(v, patch);
            restaurados_360++;
            anota('restaurar_360', {
              controle: v.controle, fiscal: v.fiscal_email, cnae: v.visa_cnae,
              data: v.data, status_atual: v.status,
              motivo: 'não há mais plantão, escala, operação fiscal ou relatório técnico de alta no dia',
            });
          }
        }

        // ── B: 48×48 — dois lançamentos manuais de dia inteiro pontuando ──
        const dInteiroPontuando = diaInt.filter(m => (Number(m.pontos) || 0) > 0);
        if (dInteiroPontuando.length > 1) {
          for (const m of dInteiroPontuando) {
            if (!_ehHomologado(m)) continue;
            // OPF + SRV no mesmo dia é permitido: só reabre se houver um par conflitante.
            const outro = dInteiroPontuando.find(x =>
              x.id !== m.id && conflitamDiaInteiro(m.tipo_codigo, x.tipo_codigo));
            if (!outro) continue;
            await reabrir(m, _motivoReaberturaConflito(
              'há outra atividade de jornada integral (48 pontos) na mesma data — ' +
              (window.rotuloTipoAtividade ? window.rotuloTipoAtividade(outro.tipo_codigo, outro.tipo_nome)
                : (outro.tipo_nome || outro.tipo_codigo || 'plantão/operação/serviços técnicos')) +
              ' —, não cumulativa com esta'), {});
          }
        }
      } catch (e) {
        onProgress('⚠️ Revalidação do dia ' + dia + ': ' + e.message, 'warn');
      }
    }
  }

  return { reabertos_incompat, zerados_incompat, excluidos_360, restaurados_360 };
}

// Mapa CNAE → { complexidade, complexidade_origem, descricao, equipe } a partir
// do texto do data/cnae.csv (fonte única). Complexidade inválida → CNAE fora
// (sem competência). Aplica o override do Decreto 49.723/2023 (item C).
// Compartilhado entre a importação e o Lançamento 360.
function montarCnaeMapVisa(cnaeText) {
  const cnaeMap = new Map();
  const cnaeParsed = Papa.parse(cnaeText, {
    header: true,
    delimiter: ';',
    skipEmptyLines: true,
    transformHeader: h => h.replace(/^\uFEFF/, '').replace(/^"|"$/g, '').trim(),
  });
  for (const r of cnaeParsed.data) {
    const sub = String(r['Subclasse'] || '').replace(/"/g, '').trim();
    if (!sub) continue;
    let compNorm = normNomeVisa(r['Complexidade'] || '').toLowerCase();
    if (compNorm !== 'alta' && compNorm !== 'media' && compNorm !== 'baixa') continue;
    // Exceção do Decreto 49.723/2023 (item C) sobrepõe a classificação da LC 377.
    let complexidadeOrigem = null;
    const ovr = window.complexidadeDecreto ? window.complexidadeDecreto(sub) : null;
    if (ovr) {
      const ovrNorm = normNomeVisa(ovr).toLowerCase();
      if (ovrNorm !== compNorm) { complexidadeOrigem = compNorm; compNorm = ovrNorm; }
    }
    const desc = String(r['Atividade'] || '').replace(/"/g, '').trim();
    const equipe = String(r['equipe'] || r['Equipe'] || r['EQUIPE'] || '').replace(/"/g, '').trim();
    cnaeMap.set(sub, { complexidade: compNorm, complexidade_origem: complexidadeOrigem, descricao: desc, equipe });
  }
  return cnaeMap;
}

// ── Motor de cálculo da inspeção (compartilhado CVS × Lançamento 360) ──
// As duas funções abaixo são o coração da pontuação de uma inspeção. São usadas
// pela importação do inspecoes.csv (importarInspecoesVISA) e pelo Lançamento 360
// (js/insp360.js), para que a mesma inspeção pontue EXATAMENTE igual nas duas
// portas de entrada. Não leem nem gravam no banco: tudo vem por parâmetro.

// CNAEs-alvo de uma inspeção, já com a pontuação nominal de cada um.
// Vistoria (VIS): o CNAE informado + os CNAEs extras de competência
// (cnae.csv), com pontuação por área para alta de alimentação (IA/AG, flag da
// Parametrização), redução por dupla/trio (média 12→9, baixa 6→3) e seleção
// gulosa sob o teto de 48 (maior pontuação primeiro; informado primeiro em
// empate). Demais tipos: 1 alvo pelo CNAE informado (pontos do tipo).
// Documento NÃO entregue (`entregaFalse`): antes da data de corte
// (DATA_CORTE_NAO_ENTREGUE) a vistoria pontuava só o CNAE informado; a partir
// dela pontua como entregue — `extrasCortadosNaoEntregue` diz qual regra vale.
// `resolverArea` (async) só é chamado se houver candidato de alta de alimentação.
// `subInfo` = cnaeMap.get(subclasse) (ou null); `cnaeInfo` = { complexidade, descricao }.
// true = regra antiga (antes do corte): documento não entregue não expande os extras.
function extrasCortadosNaoEntregue(entregaFalse, dataISO) {
  return !!entregaFalse && !aposCorteNaoEntregue(dataISO);
}

async function montarAlvosInspecaoVisa({
  tipoInfo, entregaFalse, dataISO, subclasse, subInfo, cnaeInfo, complexidadeOrigemInformado,
  cnaesExtras, cnaeMap, qtdFiscais, regraAreaAtiva, resolverArea, onCnaeSemCompetencia,
}) {
  const alvos = [];
  if (tipoInfo.tipo_codigo === 'VIS' && !extrasCortadosNaoEntregue(entregaFalse, dataISO)) {
    const candidatos = [];
    // CNAE informado na inspeção (pontos pela complexidade; default média = 12).
    if (subclasse) {
      candidatos.push({
        cnae: subclasse,
        complexidade: cnaeInfo.complexidade,
        complexidade_origem: complexidadeOrigemInformado,
        descricao: cnaeInfo.descricao,
        equipe: (subInfo || {}).equipe || '',
        pontos: complexToItem(cnaeInfo.complexidade).pontos,
        informado: true,
      });
    }
    // CNAEs extras informados pelo fiscal, exceto o já informado.
    for (const cnaeExtra of (cnaesExtras || [])) {
      if (cnaeExtra === subclasse) continue;
      const info = cnaeMap.get(cnaeExtra);
      if (!info) {                       // CNAE sem competência da vigilância → fora
        if (onCnaeSemCompetencia) onCnaeSemCompetencia(cnaeExtra);
        continue;
      }
      candidatos.push({
        cnae: cnaeExtra,
        complexidade: info.complexidade,
        complexidade_origem: info.complexidade_origem || null,
        descricao: info.descricao,
        equipe: info.equipe || '',
        pontos: complexToItem(info.complexidade).pontos,
        informado: false,
      });
    }
    // Pontuação por área (alta de alimentação IA/AG) — só com o flag ativo.
    if (regraAreaAtiva && candidatos.some(c => ehAlimentacaoAlta(c.complexidade, c.equipe))) {
      const areaRegulado = resolverArea ? await resolverArea() : null;
      for (const c of candidatos) {
        if (ehAlimentacaoAlta(c.complexidade, c.equipe)) {
          c.pontos = pontosPorAreaVisa(areaRegulado);
          c.visa_area = areaRegulado;     // pode ser null (sem área) → pontos 48
          c.eh_alimentacao_alta = true;   // dispositivo_legal cita o Item 4 quando 48
        }
      }
    }
    // Redução por dupla/trio (decreto E.2): só média/baixa; alta intacta.
    if (qtdFiscais >= 2) {
      for (const c of candidatos) {
        const item = complexToItem(c.complexidade).item;
        if (item === 2 || item === 3) {
          c.pontos = pontosReduzidosDuplaVisa(c.complexidade, c.pontos);
          c.qtd_fiscais = qtdFiscais;
        }
      }
    }
    // Pontos desc; em empate, informado primeiro (sort estável no restante).
    candidatos.sort((a, b) => (b.pontos - a.pontos) || (Number(b.informado) - Number(a.informado)));
    let somaPontos = 0;
    for (const c of candidatos) {
      if (somaPontos + c.pontos > TETO_PONTOS_CNAE_VISA) continue; // não cabe → não lança
      somaPontos += c.pontos;
      alvos.push({ cnae: c.cnae, complexidade: c.complexidade, descricao: c.descricao,
                   cnae_origem: c.informado ? 'INS' : 'CAE',
                   pontos: c.pontos, visa_area: c.visa_area ?? null,
                   qtd_fiscais: c.qtd_fiscais ?? null,
                   complexidade_origem: c.complexidade_origem || null,
                   eh_alimentacao_alta: !!c.eh_alimentacao_alta });
    }
  } else {
    // Tipos não-VIS: CNAE informado; sem redução por dupla/trio (só Vistorias).
    alvos.push({ cnae: subclasse, complexidade: cnaeInfo.complexidade, descricao: cnaeInfo.descricao,
                 cnae_origem: subclasse ? 'INS' : '', pontos: null, visa_area: null, qtd_fiscais: null,
                 complexidade_origem: complexidadeOrigemInformado || null });
  }
  return alvos;
}

// Regras do DIA para um alvo de um fiscal: vistoria não cumulativa com plantão
// manual / escala de plantão (item 9), operação fiscal (item 18) ou relatório
// técnico de alta (item 13); REL alta marca a data em `estadoPontos.relAltaDatas`
// (mutação intencional, para as vistorias seguintes da mesma rodada); item 4
// para alimentação alta com 48 pontos. `estadoPontos` vem de _getEstadoPontosVisa.
// `onZerada(sufixo)` recebe o trecho final da mensagem de log.
function regraDiaVistoriaVisa({ tipoInfoA, dataISO, pontosFinalA, pontosBaseA, plantaoFiscalOS, estadoPontos, alvo, onZerada }) {
  let pontosFiscal = pontosFinalA;
  let zeradoMotivo = null;
  // Item do Anexo VII que REJEITA a pontuação (citado em dispositivo_legal no
  // lugar do item produtivo quando pontosFiscal acaba em zero).
  let itemDecretoZerado = plantaoFiscalOS && pontosBaseA > 0
    ? 9 // vistoria já contemplada no Plantão Fiscal (item 9), não pontua em separado
    : null;
  const avisa = (sufixo) => { if (onZerada) onZerada(sufixo); };

  if (tipoInfoA.tipo_codigo === 'VIS' && dataISO && pontosFiscal > 0) {
    if (estadoPontos.plantaoDatas.has(dataISO)) {
      pontosFiscal = 0;
      itemDecretoZerado = 9;
      zeradoMotivo = _zeradoDia('plt', dataISO);
      avisa(`plantão fiscal manual em ${fmtData(dataISO)}`);
    } else if (estadoPontos.escalaDatas.has(dataISO)) {
      // Escalado pela gerência para plantão nesta data (escala do VISA), mesmo
      // sem PLT manual lançado — força o cumprimento da escala (item 9).
      pontosFiscal = 0;
      itemDecretoZerado = 9;
      zeradoMotivo = _zeradoDia('escala', dataISO);
      avisa(`fiscal escalado pela gerência para plantão fiscal em ${fmtData(dataISO)} (escala VISA)`);
    // Operação fiscal (OPF) NÃO zera mais a vistoria (dez/2026, decisão da
    // gerência — RN-NCU-010): OPF e inspeção acumulam no mesmo dia, nos dois
    // sentidos, no CVS, no SIM e no Lançamento 360. Com a flag da
    // Parametrização desligada, volta o item 18.
    } else if (!opfAcumulaVistoria() && estadoPontos.opfDatas && estadoPontos.opfDatas.has(dataISO)) {
      pontosFiscal = 0;
      itemDecretoZerado = 18;
      zeradoMotivo = _zeradoDia('opf', dataISO);
      avisa(`operação fiscal (OPF) manual em ${fmtData(dataISO)}`);
    } else if (estadoPontos.relAltaDatas.has(dataISO)) {
      pontosFiscal = 0;
      itemDecretoZerado = 13;
      zeradoMotivo = _zeradoDia('rel', dataISO);
      avisa(`relatório técnico de inspeção (alta) em ${fmtData(dataISO)}`);
    }
  } else if (tipoInfoA.tipo_codigo === 'REL' && tipoInfoA.item_pontuacao === 10 && dataISO) {
    estadoPontos.relAltaDatas.add(dataISO);
  }
  // Origem da demanda "Plantão fiscal": a vistoria já sai zerada (item 9), mas
  // até a v1.62.0 ficava sem motivo gravado — o lançamento aparecia zerado sem
  // explicação para o fiscal.
  if (!zeradoMotivo && pontosFiscal === 0 && itemDecretoZerado === 9 && plantaoFiscalOS) {
    zeradoMotivo = ZERADO_ORIGEM_PLANTAO;
  }

  // Item 4 do Anexo VII (alimentação alta, faixa ≥400m²/sem área — 48 pontos):
  // sem isto, dispositivoLegal() não distingue esse caso do Item 1 genérico.
  const itemDecretoAlimentacao =
    !itemDecretoZerado && tipoInfoA.tipo_codigo === 'VIS' && tipoInfoA.item_pontuacao === 1 &&
    alvo.eh_alimentacao_alta && pontosFiscal === 48
      ? 4
      : null;

  return { pontosFiscal, zeradoMotivo, itemDecretoZerado, itemDecretoAlimentacao };
}

async function importarInspecoesVISA({ fiscalEmail, fiscalNome, mes, ano, allFiscais, onProgress, onProgressBar, simulacao }) {
  mes = Number(mes); ano = Number(ano);
  simulacao = !!simulacao;

  if (!visaMesAberto(mes, ano)) {
    onProgress('⚠️ Mês anterior a Abril/2026 — impossível importar.', 'warn');
    return { criados: 0, atualizados: 0, ignorados: 0, erros: 0 };
  }

  // ── Modo simulação (auditoria de divergências) ───────────
  // Toda gravação passa por `escrever.*`; em simulação elas viram no-ops que só
  // registram a intenção em `relatorio`. É o que permite auditar o que a
  // reconciliação FARIA sem tocar em nada — mesma lógica, um caminho só.
  // Regra a manter: nenhuma chamada direta a db_upsertVISAManual/db_updateManual/
  // db_deleteManual dentro desta função — sempre via `escrever`.
  // O cache de ocorrências vive no módulo e a página do admin fica aberta por
  // horas (auto-import a cada 10 min): sem limpar no início de cada rodada, um
  // afastamento aceito nesse intervalo continuaria invisível pelo resto da
  // sessão — e agora essa informação decide reabertura de lançamento homologado.
  _visaOcorrCache.clear();
  // OPF × inspeção (flag da Parametrização): regra lida a cada rodada.
  await carregarRegraOpfVistoria(true);

  // Inspeção com mais de dois fiscais — liberação automática (Parametrização,
  // app_config/terceiro_fiscal_auto). Ligada, o 3º fiscal em diante sem
  // autorização no OS/Ofício entra 'enviado', já autorizado, em vez de pendente.
  let _terceiroAuto = false;
  try {
    if (typeof window.db_getTerceiroFiscalAutoConfig === 'function') {
      _terceiroAuto = (await window.db_getTerceiroFiscalAutoConfig()).ativo === true;
    }
  } catch (_) { _terceiroAuto = false; }
  const _marcaTerceiroAuto = (nomes) => ({
    terceiro_autorizado: true,
    terceiro_autorizado_em: new Date().toISOString(),
    terceiro_autorizado_por: window.TERCEIRO_AUTO_POR || 'liberação automática (Parametrização)',
    terceiro_autorizado_equipe: window.equipeChave ? window.equipeChave(nomes) : null,
    terceiro_autorizado_revogado_em: null,
    terceiro_liberacao: 'automatica',
  });

  const relatorio = [];
  const anota = (acao, dados) => relatorio.push({ acao, ...dados });
  const _escreverBase = simulacao
    ? {
        upsert: async () => {},
        update: async () => {},
        remover: async () => {},
      }
    : {
        upsert: (...a) => window.db_upsertVISAManual(...a),
        update: (...a) => window.db_updateManual(...a),
        remover: (...a) => window.db_deleteManual(...a),
      };

  // ── Snapshot do mês (economia de leituras) ───────────────
  // Os lançamentos da competência são lidos UMA vez no início da rodada. A
  // memória serve só para PULAR trabalho que hoje termina sem gravação
  // (homologado sem nenhuma diferença, competência fechada) e para montar o
  // estado de pontos de cada fiscal. Qualquer caso que possa gravar relê o
  // documento do banco na hora e segue a lógica de sempre — a decisão de
  // gravar nunca é tomada sobre dado da memória. Sem snapshot (falha na
  // leitura), tudo segue o caminho antigo.
  let snapMes = null;                 // id → lançamento (competência inteira)
  let snapPorFiscal = null;           // e-mail → [lançamentos] (imutável na rodada)
  let snapControleFiscal = null;      // Set "email::controle" presentes no mês
  let snapAtalhos = 0, snapReleituras = 0;
  // Lista lida antes do purge, espelhando as gravações dele; vira a entrada da
  // revalidação cruzada no lugar de uma segunda leitura do mês inteiro.
  let espelhoPurge = null;

  const _esquecerDoSnapshot = (id) => { if (snapMes && id) snapMes.delete(id); };
  const _idUpsert = (controle, email, existingId, cnae) => existingId ||
    (typeof window.db_visaDocId === 'function' ? window.db_visaDocId(controle, email, cnae) : null);

  const escrever = {
    upsert: async (controle, email, data, existingId, isNew, cnae) => {
      _esquecerDoSnapshot(_idUpsert(controle, email, existingId, cnae));
      return _escreverBase.upsert(controle, email, data, existingId, isNew, cnae);
    },
    update: async (id, patch) => {
      _esquecerDoSnapshot(id);
      const r = await _escreverBase.update(id, patch);
      if (espelhoPurge && espelhoPurge.has(id)) Object.assign(espelhoPurge.get(id), patch);
      return r;
    },
    remover: async (id) => {
      _esquecerDoSnapshot(id);
      const r = await _escreverBase.remover(id);
      if (espelhoPurge) espelhoPurge.delete(id);
      return r;
    },
  };

  // Simulação é 100% leitura: não disputa o lock com uma importação real.
  if (!simulacao) {
    // Acquire distributed lock — throws if another import is already running for this month
    await window.db_acquireVisaImportLock(mes, ano, fiscalEmail, fiscalNome || fiscalEmail);
  }

  try {
    // ── Flag da pontuação por área (alimentação alta) ──
    // Parametrização (app_config/visa_area_alimentacao, parametrizacao.html):
    // quando desligado, os CNAEs de alta complexidade de alimentação pontuam
    // 48 fixo (Item 1), sem consultar a metragem do taxa.csv. Ligado por padrão.
    let regraAreaAlimentacaoAtiva = true;
    try {
      regraAreaAlimentacaoAtiva = (await window.db_getVisaAreaAlimentacaoConfig()).ativo;
    } catch (err) {
      onProgress('⚠️ Não foi possível ler a configuração da pontuação por área (alimentos) — regra mantida ativa.', 'warn');
      console.error('Failed to load visa_area_alimentacao config:', err);
    }
    if (!regraAreaAlimentacaoAtiva) {
      onProgress('ℹ️ Pontuação por área (alimentos alta complexidade) desativada na Parametrização — esses CNAEs pontuam 48 fixo.', 'info');
    }

    // Feriados municipais (data/feriados.csv) — usados na contagem de dias
    // úteis do prazo do protocolo e na prorrogação de prazo vencido em dia
    // não útil. Falha no fetch degrada para fins de semana + feriados
    // nacionais (fixos e móveis), nunca para "sem feriado nenhum".
    const feriadosSet = await window.carregarFeriadosMunicipais();

    onProgress('🔄 Obtendo a base de inspeções do CVS…', 'info');

    const text = await window.fetchGitHubCSV('data/inspecoes.csv');
    if (text === null) {
      onProgress('❌ Base de inspeções do CVS indisponível (arquivo inspecoes.csv não encontrado no repositório do APP VISA).', 'danger');
      return { criados: 0, atualizados: 0, ignorados: 0, excluidos: 0, erros: 0 };
    }

    const parsed = Papa.parse(text, {
      header: true,
      delimiter: ';',
      skipEmptyLines: true,
      transformHeader: h => h.replace(/^\uFEFF/, '').replace(/^"|"$/g, '').trim(),
    });
    const rows = parsed.data;

    // ── Carregar CSVs de autorização do terceiro fiscal + prazo da OS ──
    const requerimentoMap = new Map(); // OS       → { prioridade: boolean, prazo: ISO|null }
    const oficioMap       = new Map(); // Oficio   → { terceiro: boolean, prazo: ISO|null }
    const denunciaMap     = new Map(); // Denuncia → { prazo: ISO|null }
    const tramitacaoPorProtocolo = new Map(); // PROTOCOLO → [ { DATA, HORA, DESTINO, _dataISO } ]

    try {
      const reqText = await window.fetchGitHubCSV('data/requerimento.csv');
      if (reqText !== null) {
        const reqParsed = Papa.parse(reqText, {
          header: true,
          skipEmptyLines: true,
          transformHeader: h => h.replace(/^\uFEFF/, '').replace(/^"|"$/g, '').trim(),
        });
        for (const r of reqParsed.data) {
          const osKey = String(r['OS'] || '').replace(/"/g, '').trim();
          if (!osKey) continue;
          const prioridade = String(r['prioridade'] || '').replace(/"/g, '').trim().toLowerCase();
          requerimentoMap.set(osKey, {
            prioridade: prioridade === 'true' || prioridade === '1' || prioridade === 'sim',
            prazo: visaDataToISO(String(r['Prazo'] || '').replace(/"/g, '').trim()),
          });
        }
        onProgress(`📑 ${requerimentoMap.size} requerimento(s) carregado(s).`, 'info');
      }
    } catch (err) {
      onProgress('⚠️ Não foi possível carregar requerimento.csv — autorização de terceiro fiscal e prazo não verificados.', 'warn');
      console.error('Failed to load requerimento.csv:', err);
    }

    try {
      const ofiText = await window.fetchGitHubCSV('data/oficio.csv');
      if (ofiText !== null) {
        const ofiParsed = Papa.parse(ofiText, {
          header: true,
          skipEmptyLines: true,
          transformHeader: h => h.replace(/^\uFEFF/, '').replace(/^"|"$/g, '').trim(),
        });
        for (const r of ofiParsed.data) {
          const ofiKey = String(r['Oficio'] || '').replace(/"/g, '').trim();
          if (!ofiKey) continue;
          const terceiro = String(r['Terceiro'] || r['terceiro'] || '').replace(/"/g, '').trim().toLowerCase();
          oficioMap.set(ofiKey, {
            terceiro: terceiro === 'true' || terceiro === '1' || terceiro === 'sim',
            prazo: visaDataToISO(String(r['Prazo'] || '').replace(/"/g, '').trim()),
          });
        }
        onProgress(`📑 ${oficioMap.size} ofício(s) carregado(s).`, 'info');
      }
    } catch (err) {
      onProgress('⚠️ Não foi possível carregar oficio.csv — autorização de terceiro fiscal e prazo não verificados.', 'warn');
      console.error('Failed to load oficio.csv:', err);
    }

    // ── Prazo das denúncias (data/denuncia.csv, chave Denuncia) ──
    try {
      const denText = await window.fetchGitHubCSV('data/denuncia.csv');
      if (denText !== null) {
        const denParsed = Papa.parse(denText.replace(/^﻿/, ''), {
          header: true,
          delimiter: ';',
          skipEmptyLines: true,
          transformHeader: h => h.replace(/^﻿/, '').replace(/^"|"$/g, '').trim(),
        });
        for (const r of denParsed.data) {
          const denKey = String(r['Denuncia'] || '').replace(/"/g, '').trim();
          if (!denKey) continue;
          denunciaMap.set(denKey, {
            prazo: visaDataToISO(String(r['Prazo'] || '').replace(/"/g, '').trim()),
          });
        }
        onProgress(`📑 ${denunciaMap.size} denúncia(s) carregada(s).`, 'info');
      }
    } catch (err) {
      onProgress('⚠️ Não foi possível carregar denuncia.csv — prazo de denúncias não verificado.', 'warn');
      console.error('Failed to load denuncia.csv:', err);
    }

    // ── Tramitações dos protocolos (data/tramitacao.csv) ──
    // Usadas para achar a janela do fiscal que contém a data da inspeção e daí
    // o prazo do protocolo (encaminhamento ao fiscal + 15 dias úteis).
    try {
      const tramText = await window.fetchGitHubCSV('data/tramitacao.csv');
      if (tramText !== null) {
        const tramParsed = Papa.parse(tramText.replace(/^﻿/, ''), {
          header: true,
          delimiter: ';',
          skipEmptyLines: true,
          transformHeader: h => h.replace(/^﻿/, '').replace(/^"|"$/g, '').trim(),
        });
        for (const t of tramParsed.data) {
          const proto = String(t['PROTOCOLO'] || '').replace(/"/g, '').trim();
          if (!proto) continue;
          const rec = {
            DATA:    String(t['DATA'] || '').replace(/"/g, '').trim(),
            HORA:    String(t['HORA'] || '').replace(/"/g, '').trim(),
            DESTINO: String(t['DESTINO'] || '').replace(/"/g, '').trim(),
          };
          rec._dataISO = visaDataToISO(rec.DATA) || '';
          if (!tramitacaoPorProtocolo.has(proto)) tramitacaoPorProtocolo.set(proto, []);
          tramitacaoPorProtocolo.get(proto).push(rec);
        }
        onProgress(`📑 ${tramitacaoPorProtocolo.size} protocolo(s) com tramitação carregado(s).`, 'info');
      }
    } catch (err) {
      onProgress('⚠️ Não foi possível carregar tramitacao.csv — prazo de protocolos não verificado.', 'warn');
      console.error('Failed to load tramitacao.csv:', err);
    }

    // ── Tabela de complexidade CNAE (data/cnae.csv) ──────────
    // Mapa CNAE → { complexidade, descricao }. A presença no mapa define que o
    // CNAE é de competência da vigilância (tem pontuação). Complexidades inválidas
    // (ex.: lixo "OS") são descartadas, logo o CNAE não conta como competência.
    // Salvaguarda da reconciliação: sem cnae.csv/inspecoes_cnae.csv os alvos e a
    // pontuação saem errados — TODA inspeção viraria órfã e homologações
    // legítimas seriam reabertas/zeradas em massa por uma simples falha de rede.
    // Quando qualquer dessas fontes falta, a rodada segue importando, mas não
    // reabre nem zera nada de homologado.
    let fontesIncompletas = false;

    const cnaeMap = new Map();
    try {
      const cnaeText = await window.fetchGitHubCSV('data/cnae.csv');
      if (cnaeText === null) fontesIncompletas = true;
      if (cnaeText !== null) {
        // Montagem compartilhada com o Lançamento 360 (montarCnaeMapVisa).
        for (const [sub, info] of montarCnaeMapVisa(cnaeText)) cnaeMap.set(sub, info);
        onProgress(`🧬 ${cnaeMap.size} CNAE(s) de competência carregado(s).`, 'info');
      }
    } catch (err) {
      fontesIncompletas = true;
      onProgress('⚠️ Não foi possível carregar cnae.csv — expansão por CNAEs extras desabilitada.', 'warn');
      console.error('Failed to load cnae.csv:', err);
    }

    // ── CNAEs extras por visita (data/inspecoes_cnae.csv) ────
    // Mapa VISITA_CTRL(controle da visita) → [CNAEs extras], dedup por CNAE.
    // O próprio fiscal informa no VISA os CNAEs adicionais de cada inspeção;
    // a coluna CONTROLE do arquivo é o id sequencial da linha (ignorada) e a
    // COMPLEXIDADE também é ignorada — a fonte única segue sendo o cnae.csv.
    const inspecoesCnaeMap = new Map();
    try {
      const icText = await window.fetchGitHubCSV('data/inspecoes_cnae.csv');
      if (icText === null) fontesIncompletas = true;
      if (icText !== null) {
        const icParsed = Papa.parse(icText, {
          header: true,
          delimiter: ';',
          skipEmptyLines: true,
          transformHeader: h => h.replace(/^﻿/, '').replace(/^"|"$/g, '').trim(),
        });
        for (const r of icParsed.data) {
          const visita = String(r['VISITA_CTRL'] || r['Visita_Ctrl'] || r['visita_ctrl'] || '').replace(/"/g, '').trim();
          const sub = String(r['SUBCLASSE'] || r['Subclasse'] || r['CNAE'] || r['Cnae'] || '').replace(/"/g, '').trim();
          if (!visita || !sub) continue;
          if (!inspecoesCnaeMap.has(visita)) inspecoesCnaeMap.set(visita, []);
          const list = inspecoesCnaeMap.get(visita);
          if (!list.includes(sub)) list.push(sub);
        }
        onProgress(`🏷️ ${inspecoesCnaeMap.size} visita(s) com CNAEs extras carregada(s).`, 'info');
      }
    } catch (err) {
      fontesIncompletas = true;
      onProgress('⚠️ Não foi possível carregar inspecoes_cnae.csv — usando apenas o CNAE da inspeção.', 'warn');
      console.error('Failed to load inspecoes_cnae.csv:', err);
    }

    // ── Fiscais adicionais por visita (data/inspecoes_fiscais.csv) ───
    // Mapa VISITA_CTRL (controle da visita) → [nomes de fiscais extras], dedup
    // por nome normalizado. Quando uma inspeção tem mais de 3 fiscais, o 4º em
    // diante vem neste arquivo (as três primeiras colunas Fiscal1/2/3 seguem no
    // inspecoes.csv). Cada fiscal daqui é tratado como terceiro fiscal
    // (isTerceiro=true), igual ao Fiscal3 — mesma regra de autorização. As
    // colunas CONTROLE (id sequencial da linha), ORDEM, CODIGO e auditoria são
    // ignoradas; o vínculo é por VISITA_CTRL, como no inspecoes_cnae.csv.
    //
    // A falha deste arquivo conta como fonte incompleta: sem os extras, a
    // contagem de fiscais cai (ex.: 6 → 3) e `qtd_fiscais` É campo canônico —
    // uma indisponibilidade momentânea reabriria homologados em massa. Também
    // marca `fiscaisIncompletos`, que suspende a sincronização da lista de
    // participantes para não substituir dado bom por lista truncada.
    const inspecoesFiscaisMap = new Map();
    let fiscaisIncompletos = false;
    try {
      const ifText = await window.fetchGitHubCSV('data/inspecoes_fiscais.csv');
      if (ifText === null) fiscaisIncompletos = true;
      if (ifText !== null) {
        const ifParsed = Papa.parse(ifText, {
          header: true,
          delimiter: ';',
          skipEmptyLines: true,
          transformHeader: h => h.replace(/^﻿/, '').replace(/^"|"$/g, '').trim(),
        });
        for (const r of ifParsed.data) {
          const visita = String(r['VISITA_CTRL'] || r['Visita_Ctrl'] || r['visita_ctrl'] || '').replace(/"/g, '').trim();
          const nomeFisc = String(r['FISCAL'] || r['Fiscal'] || r['fiscal'] || '').replace(/"/g, '').trim();
          if (!visita || !nomeFisc) continue;
          if (!inspecoesFiscaisMap.has(visita)) inspecoesFiscaisMap.set(visita, []);
          const list = inspecoesFiscaisMap.get(visita);
          const norm = normNomeVisa(nomeFisc);
          if (!list.some(n => normNomeVisa(n) === norm)) list.push(nomeFisc);
        }
        onProgress(`👥 ${inspecoesFiscaisMap.size} visita(s) com fiscais adicionais carregada(s).`, 'info');
      }
    } catch (err) {
      fiscaisIncompletos = true;
      onProgress('⚠️ Não foi possível carregar inspecoes_fiscais.csv — usando apenas os fiscais do inspecoes.csv.', 'warn');
      console.error('Failed to load inspecoes_fiscais.csv:', err);
    }
    if (fiscaisIncompletos) {
      fontesIncompletas = true;
      onProgress('⚠️ Sem inspecoes_fiscais.csv nesta rodada: nenhuma homologação será reaberta (a contagem de fiscais ficaria errada).', 'warn');
    }

    // ── Regulados (data/regulados.csv) ───────────────────────
    // Mapa CODIGO(regulado) → { municipal (inscrição normalizada), razao }.
    // Fornece a razão social e a inscrição municipal (ponte para o taxa.csv).
    // ⚠️ A coluna AREA do regulados.csv NÃO é a metragem (são códigos cadastrais).
    const reguladoMap = new Map();
    try {
      const regText = await window.fetchGitHubCSV('data/regulados.csv');
      if (regText !== null) {
        const regParsed = Papa.parse(regText, {
          header: true,
          delimiter: ';',
          skipEmptyLines: true,
          transformHeader: h => h.replace(/^﻿/, '').replace(/^"|"$/g, '').trim(),
        });
        for (const r of regParsed.data) {
          const cod = String(r['CODIGO'] || r['Codigo'] || '').replace(/"/g, '').trim();
          if (!cod) continue;
          const municipal = normMunicipalVisa(r['MUNICIPAL'] || r['Municipal'] || '');
          const razao = String(r['RAZAO'] || r['Razao'] || '').replace(/"/g, '').trim();
          if (!reguladoMap.has(cod)) reguladoMap.set(cod, { municipal, razao });
        }
        onProgress(`🏢 ${reguladoMap.size} regulado(s) carregado(s) (código/razão/inscrição).`, 'info');
      }
    } catch (err) {
      onProgress('⚠️ Não foi possível carregar regulados.csv — código/razão/área indisponíveis.', 'warn');
      console.error('Failed to load regulados.csv:', err);
    }

    // ── Áreas por inscrição municipal (data/taxa.csv) ────────
    // Carregado de forma preguiçosa (arquivo grande, ~6 MB): só na primeira vez
    // que surgir um candidato de alta complexidade de alimentação. Cacheado em
    // taxaAreaState para reuso. Map<inscricaoMunicipalNormalizada, áreaM²>.
    let taxaAreaMap = null; // null = ainda não carregado
    async function getTaxaAreaMap() {
      if (taxaAreaMap !== null) return taxaAreaMap;
      taxaAreaMap = new Map();
      try {
        const taxaText = await window.fetchGitHubCSV('data/taxa.csv');
        if (taxaText !== null) {
          taxaAreaMap = parseTaxaArea(taxaText);
          onProgress(`📐 ${taxaAreaMap.size} área(s) de regulados carregada(s).`, 'info');
        }
      } catch (err) {
        onProgress('⚠️ Não foi possível carregar taxa.csv — alta de alimentação usa pontuação máxima (48).', 'warn');
        console.error('Failed to load taxa.csv:', err);
      }
      return taxaAreaMap;
    }
    // Resolve a área (m²) do regulado: CODIGO → inscrição municipal → taxa.csv.
    // Retorna null quando indisponível (cai no fallback de 48 pontos).
    async function resolverAreaRegulado(codigoRegulado) {
      const reg = reguladoMap.get(codigoRegulado);
      if (!reg || !reg.municipal) return null;
      const mapa = await getTaxaAreaMap();
      const area = mapa.get(reg.municipal);
      return (area == null) ? null : area;
    }

    const fiscalMap = new Map();
    for (const f of (allFiscais || [])) {
      if (f.nome) fiscalMap.set(normNomeVisa(f.nome), f.email || f.id);
    }
    // E-mail → nome cadastrado (coleção usuarios). Usado no match contra a
    // escala de plantão da gerência, que registra os fiscais por nome completo.
    const emailNomeMap = new Map();
    for (const f of (allFiscais || [])) {
      if ((f.email || f.id) && f.nome) emailNomeMap.set(f.email || f.id, f.nome);
    }

    const mesStr = String(mes).padStart(2, '0');
    const anoStr = String(ano);
    const rowsFiltradas = rows.filter(r => {
      const rawDt = String(r['DT_VISITA'] || '').replace(/"/g, '').trim();
      const dt = visaDataToISO(rawDt);
      return dt && dt.startsWith(`${anoStr}-${mesStr}-`);
    });

    // ── Processa primeiro as linhas de Relatório Técnico (alta) ──────────
    // Decreto item 13: REL alta × Vistoria não cumulativos no mesmo dia. REL só
    // existe via importação (nunca manual), então — ao contrário de Plantão/OPF,
    // que já estão gravados no banco antes da importação começar — a única forma
    // de garantir que `relAltaDatas` esteja populado antes de uma vistoria do
    // mesmo dia ser processada é ordenar as linhas do próprio CSV desta rodada.
    // Array.prototype.sort é estável, então a ordem relativa dentro de cada
    // grupo (REL-alta vs. demais) é preservada.
    function ehLinhaRelAlta(row) {
      const tipoRawRow = String(row['tipo'] || row['TIPO'] || row['Tipo'] || '').replace(/"/g, '').trim();
      if (normNomeVisa(tipoRawRow) !== 'RELATORIO TECNICO') return false;
      const subclasseRow = String(row['Atividade'] || '').replace(/"/g, '').trim();
      const subInfoRow = subclasseRow ? cnaeMap.get(subclasseRow) : null;
      const complexidadeRow = subInfoRow ? subInfoRow.complexidade : 'média';
      return String(complexidadeRow).trim().toLowerCase() === 'alta';
    }
    rowsFiltradas.sort((a, b) => Number(ehLinhaRelAlta(b)) - Number(ehLinhaRelAlta(a)));

    onProgress(`📋 ${rowsFiltradas.length} inspeção(ões) encontrada(s) para ${mesStr}/${anoStr}.`, 'info');

    let criados = 0, atualizados = 0, ignorados = 0, erros = 0;
    let reabertos = 0, reabertos_orfaos = 0, reabertos_incompat = 0;
    // homologados que receberam só campos informativos (sem reabrir)
    let sincronizados = 0;
    // fiscal → nº de reaberturas nesta rodada (1 push agregado por fiscal ao final)
    const reabertosPorFiscal = new Map();
    const marcarReabertura = (email) => {
      if (!email) return;
      reabertosPorFiscal.set(email, (reabertosPorFiscal.get(email) || 0) + 1);
    };
    const processedKeys = new Set(); // "fiscalEmail::controleVisa::cnae"
    // "fiscalEmail::controleVisa" → Set de CNAEs processados nesta rodada. Uma
    // correção de RT no WCVS (CNAE reclassificado) faz o CONTROLE continuar
    // existindo no CSV sob outro CNAE — sem isso, o loop de órfãos trataria a
    // versão antiga como "data alterada na origem", quando na verdade já existe um
    // lançamento atualizado da MESMA inspeção sob o CNAE novo.
    const processedControleFiscal = new Map();
    // "fiscalEmail::controleVisa::cnae" → lançamento como ficou nesta rodada.
    // Serve à migração de CNAE reclassificado: o destino costuma ter sido criado
    // agora mesmo, e na simulação ele nem chega ao banco para ser lido de volta.
    const lancamentosDaRodada = new Map();
    // CONTROLE → campos informativos do DOCUMENTO nesta rodada (nº impresso e
    // lista de participantes). São do documento, não do fiscal: servem para
    // atualizar até um lançamento cujo fiscal saiu da inspeção, que de outro
    // modo ficaria exibindo para sempre o retrato do dia em que congelou.
    const dadosDocumentoDaRodada = new Map();
    // CONTROLEs presentes no CSV desta competência, com ou sem fiscal casado.
    // Distingue "o fiscal saiu da inspeção" de "a inspeção saiu da competência".
    const controlesDaRodada = new Set();
    const marcarProcessadoControleFiscal = (email, controle, cnae) => {
      const k = email + '::' + controle;
      if (!processedControleFiscal.has(k)) processedControleFiscal.set(k, new Set());
      processedControleFiscal.get(k).add(cnae || '');
    };
    const pontosEstadoCache = new Map();

    // Snapshot da competência (ver comentário junto de `escrever`).
    try {
      const docsMes = fiscalEmail
        ? await window.db_getManuais(fiscalEmail, mes, ano)
        : await window.db_getManuaisTodos(mes, ano);
      snapMes = new Map();
      snapPorFiscal = new Map();
      snapControleFiscal = new Set();
      for (const d of docsMes) {
        snapMes.set(d.id, d);
        const em = d.fiscal_email || '';
        if (!snapPorFiscal.has(em)) snapPorFiscal.set(em, []);
        snapPorFiscal.get(em).push(d);
        if (d.visa_controle) snapControleFiscal.add(em + '::' + d.visa_controle);
      }
    } catch (err) {
      snapMes = null; snapPorFiscal = null; snapControleFiscal = null;
      console.warn('[VISA import] Snapshot do mês indisponível — seguindo sem ele:', err && err.message);
    }

    // Campos informativos (nº impresso do documento e lista de participantes)
    // são do DOCUMENTO, não da decisão: mudam no WCVS sem que a pontuação mude.
    // Vários caminhos preservam o lançamento sem gravar nada — legado
    // homologado, recusado, órfão já sinalizado — e ele fica exibindo o retrato
    // do dia em que parou de ser atualizado. É isso que faz o mesmo documento
    // aparecer com 2 fiscais para um e 4 para outro. Sincronizar não desfaz
    // decisão, não reabre nada e não encosta em pontos.
    const _sincronizarInformativos = async (m, fonte) => {
      if (!m || !fonte) return false;
      // Sem o inspecoes_fiscais.csv a lista vem truncada: não substitui dado bom.
      const campos = fiscaisIncompletos
        ? VISA_CAMPOS_INFORMATIVOS.filter(c => c !== 'fiscais_participantes')
        : VISA_CAMPOS_INFORMATIVOS;
      const diffInf = visaDiffInformativo(m, fonte, campos);
      if (!diffInf.length) return false;
      await escrever.update(m.id, visaPatchInformativo(fonte, diffInf));
      sincronizados++;
      anota('sincronizar', {
        controle: m.visa_controle || m.controle, fiscal: m.fiscal_email,
        cnae: m.visa_cnae, data: m.data, status_atual: m.status,
        motivo: 'Campos informativos desatualizados: ' + diffInf.join(', ') +
                ' (decisão e pontuação preservadas)',
      });
      return true;
    };

    // Heartbeat do lock: uma importação de todos os fiscais pode passar dos 3 min
    // do timeout de "stale". Renovamos o lock a cada ~60s para evitar que outra
    // sessão o considere abandonado e dispare uma importação duplicada.
    let _ultimoHeartbeat = Date.now();

    for (let idx = 0; idx < rowsFiltradas.length; idx++) {
      const row = rowsFiltradas[idx];
      if (onProgressBar) onProgressBar(idx + 1, rowsFiltradas.length);

      if (Date.now() - _ultimoHeartbeat > 60000) {
        _ultimoHeartbeat = Date.now();
        try { await window.db_refreshVisaImportLock(mes, ano); } catch (_) {}
      }

      const controleVisa = String(row['CONTROLE'] || '').replace(/"/g, '').trim();
      if (!controleVisa) continue;

      const subclasse = String(row['Atividade'] || '').replace(/"/g, '').trim();
      // Complexidade/descrição do CNAE informado vêm do cnaeMap (data/cnae.csv),
      // já carregado em memória — fonte única de CNAE. O cnaeMap já aplica o
      // override do Decreto 49.723/2023 (item C) e expõe a complexidade original
      // em complexidade_origem (mesma fonte usada para os CNAEs do CAE abaixo).
      // Default Média quando o CNAE não consta no cnae.csv.
      const subInfo = subclasse ? cnaeMap.get(subclasse) : null;
      const cnaeInfo = subInfo
        ? { complexidade: subInfo.complexidade, descricao: subInfo.descricao }
        : { complexidade: 'média', descricao: subclasse };
      const complexidadeOrigemInformado = subInfo ? (subInfo.complexidade_origem || null) : null;

      const tipoRaw = String(row['tipo'] || row['TIPO'] || row['Tipo'] || '').replace(/"/g, '').trim();
      const dataISO = visaDataToISO(String(row['DT_VISITA'] || '').replace(/"/g, '').trim());
      const tipoInfo = resolverTipoVisa(tipoRaw, cnaeInfo.complexidade, dataISO);

      const motivoOS = String(row['Modalidade'] || row['modalidade'] || row['MODALIDADE'] || '').replace(/"/g, '').trim();
      const motivoOSNorm = normNomeVisa(motivoOS);
      const pontosFinal = motivoOSNorm === 'PLANTAO FISCAL' ? 0 : tipoInfo.pontos;

      const os = String(row['OS'] || row['NUMERO'] || '').replace(/"/g, '').trim();
      const oficio = String(row['Oficio'] || row['OFICIO'] || '').replace(/"/g, '').trim();
      const protocolo = String(row['Protocolo'] || row['PROTOCOLO'] || '').replace(/"/g, '').trim();
      const denuncia = String(row['Denuncia'] || row['DENUNCIA'] || '').replace(/"/g, '').trim();
      let osNumero = '';
      if      (motivoOSNorm === 'DE OFICIO')    osNumero = oficio;
      else if (motivoOSNorm === 'PROTOCOLO')    osNumero = protocolo;
      else if (motivoOSNorm === 'DENUNCIA')     osNumero = denuncia;
      else if (motivoOSNorm === 'REQUERIMENTO') osNumero = os;
      const documento = tipoRaw;

      // Número impresso do documento lavrado (coluna NUMERO do inspecoes.csv).
      // Reinicia por talão, então não é único e não serve como chave — é só
      // informação para o fiscal localizar o papel. '000000' e vazio querem
      // dizer "documento sem número" (dicionário de campos do WCVS).
      const numeroRaw = String(row['NUMERO'] || row['Numero'] || '').replace(/"/g, '').trim();
      const numero = (!numeroRaw || /^0+$/.test(numeroRaw)) ? null : numeroRaw;

      // ── Prazo da OS e conformidade (cumprida fora do prazo) ──
      // Compara o prazo de execução da OS com a data do registro da inspeção
      // (DT_VISITA), não com a data atual. Requerimento/Ofício/Denúncia usam o
      // campo Prazo do CSV; Protocolo = encaminhamento ao fiscal + 15 dias úteis
      // (janela de tramitação que contém a data da inspeção).
      let prazoOsISO = '';
      if      (motivoOSNorm === 'REQUERIMENTO') prazoOsISO = (requerimentoMap.get(osNumero) || {}).prazo || '';
      else if (motivoOSNorm === 'DE OFICIO')    prazoOsISO = (oficioMap.get(osNumero) || {}).prazo || '';
      else if (motivoOSNorm === 'DENUNCIA')     prazoOsISO = (denunciaMap.get(osNumero) || {}).prazo || '';
      else if (motivoOSNorm === 'PROTOCOLO') {
        const encISO = encontrarDataEncaminhaProtocolo(osNumero, dataISO, tramitacaoPorProtocolo, fiscalMap);
        prazoOsISO = encISO ? adicionarDiasUteis(encISO, 15, feriadosSet) : '';
      }
      if (prazoOsISO === PRAZO_SEM_INFORMACAO) prazoOsISO = ''; // sentinela "sem prazo"
      // Prazo vencido em fim de semana/feriado prorroga para o próximo dia
      // útil: cumprir na segunda um prazo de sábado está DENTRO do prazo.
      const foraDoPrazo = window.cumpridoForaDoPrazo(prazoOsISO, dataISO, feriadosSet);
      const prazoOsFinal = prazoOsISO || null;

      const rawFiscais = [
        { nome: row['Fiscal1'], isTerceiro: false },
        { nome: row['Fiscal2'], isTerceiro: false },
        { nome: row['Fiscal3'], isTerceiro: true  },
      ];
      const fiscaisCsv = rawFiscais
        .map(f => ({ ...f, nome: String(f.nome || '').replace(/"/g, '').trim() }))
        .filter(f => f.nome);

      // Fiscais adicionais (4º+), vindos do inspecoes_fiscais.csv vinculado por
      // VISITA_CTRL (= controle da inspeção). Cada um entra como terceiro fiscal
      // (isTerceiro=true), igual ao Fiscal3. Dedup por nome normalizado contra os
      // já presentes (Fiscal1/2/3) e entre os próprios extras.
      const fiscaisExtras = inspecoesFiscaisMap.get(controleVisa) || [];
      const nomesPresentes = new Set(fiscaisCsv.map(f => normNomeVisa(f.nome)));
      for (const nomeExtra of fiscaisExtras) {
        const norm = normNomeVisa(nomeExtra);
        if (!norm || nomesPresentes.has(norm)) continue;
        nomesPresentes.add(norm);
        fiscaisCsv.push({ nome: nomeExtra, isTerceiro: true });
      }

      // Lista de participantes gravada no lançamento (coluna "Fiscais" clicável
      // na UI). Só relevante com 2+ fiscais; single-fiscal grava null (fallback
      // legado por qtd_fiscais nas telas).
      const nomesParticipantes = fiscaisCsv.map(f => f.nome);

      controlesDaRodada.add(controleVisa);
      dadosDocumentoDaRodada.set(controleVisa, {
        numero,
        fiscais_participantes: fiscaisCsv.length >= 2 ? nomesParticipantes : null,
      });

      // ── CNAEs-alvo da inspeção ───────────────────────────
      // Vistoria (VIS): expande em 1 lançamento por CNAE de competência —
      // o CNAE informado na inspeção e os CNAEs extras que o fiscal informou
      // no VISA (inspecoes_cnae.csv, vinculado pelo controle da visita).
      // A soma dos pontos desses CNAEs não pode exceder
      // TETO_PONTOS_CNAE_VISA (48): seleciona por maior pontuação primeiro
      // (informado primeiro em empate) e NÃO lança os CNAEs que não couberem
      // no teto. Demais tipos seguem com 1 lançamento pelo CNAE da inspeção.
      const codigoRegulado = String(row['CODIGO'] || '').replace(/"/g, '').trim();
      const regInfo = reguladoMap.get(codigoRegulado) || { municipal: '', razao: '' };
      const entregaRaw = String(row['entrega'] || row['Entrega'] || row['ENTREGA'] || '').replace(/"/g, '').trim().toLowerCase();
      const entregaFalse = entregaRaw === 'false' || entregaRaw === '0' || entregaRaw === 'nao' || entregaRaw === 'não';
      // Informativo do documento (ícone 📭): acompanha também os caminhos que só
      // sincronizam (legado homologado, recusado…).
      dadosDocumentoDaRodada.get(controleVisa).doc_nao_entregue = entregaFalse ? true : null;
      const cnaesExtras = inspecoesCnaeMap.get(controleVisa) || [];
      // Motor compartilhado com o Lançamento 360 (montarAlvosInspecaoVisa).
      const alvos = await montarAlvosInspecaoVisa({
        tipoInfo, entregaFalse, dataISO, subclasse, subInfo, cnaeInfo, complexidadeOrigemInformado,
        cnaesExtras, cnaeMap, qtdFiscais: fiscaisCsv.length,
        regraAreaAtiva: regraAreaAlimentacaoAtiva,
        resolverArea: () => resolverAreaRegulado(codigoRegulado),
        onCnaeSemCompetencia: (cnaeExtra) => onProgress(
          `⚠️ Controle nº ${controleVisa}: CNAE extra ${cnaeExtra} sem competência no cnae.csv — ignorado.`, 'warn'),
      });
      if (alvos.length === 0) {
        ignorados++;
        onProgress(`⚠️ Controle nº ${controleVisa}: regulado ${codigoRegulado || '—'} sem CNAE de competência, ignorado.`, 'warn');
        continue;
      }

      for (const { nome: nomeFiscalCsv, isTerceiro } of fiscaisCsv) {
        const emailFiscal = fiscalMap.get(normNomeVisa(nomeFiscalCsv));
        if (!emailFiscal) continue;
        if (fiscalEmail && emailFiscal !== fiscalEmail) continue;

        // Preserva lançamento legado homologado (esquema antigo: 1 por controle,
        // sem CNAE no ID). Mantém o registro intacto e não expande, evitando
        // dupla contagem do mesmo CNAE.
        try {
          // Snapshot: se este fiscal já tem lançamento desta inspeção no mês
          // (esquema por CNAE) e o id legado não está entre eles, não existe
          // legado a preservar — a leitura voltaria vazia. Nos demais casos
          // (sem snapshot, legado no mês, inspeção nova) lê do banco como sempre.
          const _idLegado = typeof window.db_visaDocId === 'function'
            ? window.db_visaDocId(controleVisa, emailFiscal) : null;
          const _pulaLegado = !!(snapMes && _idLegado && !snapMes.has(_idLegado) &&
            snapControleFiscal.has(emailFiscal + '::' + controleVisa));
          const legacy = _pulaLegado ? null : await window.db_getVISAManual(controleVisa, emailFiscal);
          if (legacy && (legacy.status === 'aceito' || legacy.status === 'fechado')) {
            processedKeys.add(emailFiscal + '::' + controleVisa + '::' + (legacy.visa_cnae || ''));
            marcarProcessadoControleFiscal(emailFiscal, controleVisa, legacy.visa_cnae);
            // Competência fechada é intocável até nos informativos; o legado
            // apenas homologado acompanha o documento sem perder a homologação.
            const _sincLegado = legacy.status === 'aceito'
              ? await _sincronizarInformativos(legacy, dadosDocumentoDaRodada.get(controleVisa))
              : false;
            if (!_sincLegado) ignorados++;
            onProgress(`⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: já homologado (legado), preservado.`, 'warn');
            continue;
          }
        } catch (_) { /* sem registro legado — segue para a expansão normal */ }

        for (const alvo of alvos) {
          const tipoInfoA    = resolverTipoVisa(tipoRaw, alvo.complexidade, dataISO);
          // Usa os pontos já ajustados pela área (alta de alimentação) quando
          // presentes; senão, os pontos padrão do tipo/complexidade.
          const pontosBaseA  = (alvo.pontos != null) ? alvo.pontos : tipoInfoA.pontos;
          const pontosFinalA = motivoOSNorm === 'PLANTAO FISCAL' ? 0 : pontosBaseA;
          const descPartsA   = [];
          if (alvo.cnae) descPartsA.push('CNAE ' + alvo.cnae);
          if (alvo.descricao && alvo.descricao !== alvo.cnae) descPartsA.push(alvo.descricao);
          const descricaoA   = descPartsA.join(' — ') || tipoInfoA.descLabel;

          // Marca como presente no CSV para detecção de registros órfãos
          processedKeys.add(emailFiscal + '::' + controleVisa + '::' + alvo.cnae);
          marcarProcessadoControleFiscal(emailFiscal, controleVisa, alvo.cnae);

          try {
            // Snapshot: só homologado/fechado vem da memória — são os únicos
            // casos que podem terminar sem gravação. Os demais são relidos do
            // banco agora, como sempre. O homologado da memória ainda passa
            // pelo atalho abaixo; se houver qualquer diferença, é relido antes
            // de decidir.
            const _idAlvo = (snapMes && typeof window.db_visaDocId === 'function')
              ? window.db_visaDocId(controleVisa, emailFiscal, alvo.cnae) : null;
            const _snapDoc = _idAlvo ? snapMes.get(_idAlvo) : null;
            const _viaSnapshot = !!_snapDoc &&
              (_snapDoc.status === 'aceito' || _snapDoc.status === 'homologado' || _snapDoc.status === 'fechado');
            let existing = _viaSnapshot
              ? _snapDoc
              : await window.db_getVISAManual(controleVisa, emailFiscal, alvo.cnae);
            const estadoPontos = await _getEstadoPontosVisa(
              pontosEstadoCache, emailFiscal, mes, ano,
              emailNomeMap.get(emailFiscal) || nomeFiscalCsv,
              snapPorFiscal ? (snapPorFiscal.get(emailFiscal) || []) : undefined);
            // Motor compartilhado com o Lançamento 360 (regraDiaVistoriaVisa).
            const _regraDia = regraDiaVistoriaVisa({
              tipoInfoA, dataISO, pontosFinalA, pontosBaseA,
              plantaoFiscalOS: motivoOSNorm === 'PLANTAO FISCAL',
              estadoPontos, alvo,
              onZerada: (sufixo) => onProgress(
                `⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: vistoria zerada — ${sufixo}.`, 'warn'),
            });
            const pontosFiscal = _regraDia.pontosFiscal;
            const zeradoMotivo = _regraDia.zeradoMotivo;
            const itemDecretoZerado = _regraDia.itemDecretoZerado;
            const itemDecretoAlimentacao = _regraDia.itemDecretoAlimentacao;

            // ── Dia coberto por ocorrência aceita → importação ignorada ─
            // Alinhado com a regra de lançamento manual (lancamento.html /
            // meus-lancamentos.html): dias cobertos por ocorrência aceita não
            // admitem nenhum outro lançamento, sem exceção de pontuação.
            if (dataISO) {
              const dtParts = dataISO.split('-');
              const dtMes = Number(dtParts[1]);
              const dtAno = Number(dtParts[0]);
              const ocorrAceitas = await _getOcorrenciasAceitasVisa(emailFiscal, dtMes, dtAno);
              if (_dataCobertaOcorrVisa(dataISO, ocorrAceitas)) {
                ignorados++;
                onProgress(
                  `⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: dia ${fmtData(dataISO)} coberto por ` +
                  `ocorrência aceita. Importação ignorada.`,
                  'warn'
                );
                continue;
              }
            }

            // Dados da origem para um lançamento existente. Montado numa função para
            // o atalho do snapshot comparar exatamente o mesmo objeto que o caminho
            // normal grava.
            const _montarUpdateData = () => {
              const _duplaReducaoVis = alvo.qtd_fiscais != null;
              return {
                fiscal_nome: nomeFiscalCsv,
                mes, ano, data: dataISO,
                tipo_id: tipoInfoA.tipo_id, tipo_codigo: tipoInfoA.tipo_codigo,
                tipo_nome: tipoInfoA.tipo_nome,
                item_pontuacao: tipoInfoA.item_pontuacao,
                complexidade: alvo.complexidade,
                complexidade_decreto: !!alvo.complexidade_origem,
                complexidade_origem: alvo.complexidade_origem || null,
                pontos: pontosFiscal, descricao: descricaoA,
                zerado_motivo: zeradoMotivo,
                motivo_os: motivoOS,
                os_numero: osNumero,
                prazo_os: prazoOsFinal,
                fora_do_prazo: foraDoPrazo,
                documento,
                numero,
                doc_nao_entregue: entregaFalse ? true : null,
                origem: 'visa_csv',
                visa_controle: controleVisa,
                visa_cnae: alvo.cnae,
                cnae_origem: alvo.cnae_origem,
                codigo: codigoRegulado,
                razao: regInfo.razao || '',
                municipal: regInfo.municipal || '',
                visa_area: alvo.visa_area ?? null,
                qtd_fiscais: alvo.qtd_fiscais ?? null,
                fiscais_participantes: fiscaisCsv.length >= 2 ? nomesParticipantes : null,
                dispositivo_legal: window.dispositivoLegal
                  ? window.dispositivoLegal(tipoInfoA.item_pontuacao, pontosFiscal, _duplaReducaoVis, itemDecretoZerado || itemDecretoAlimentacao || undefined)
                  : null,
              };
            };

            // ── Atalho do snapshot ──────────────────────────────────
            // Homologado vindo da memória sem NENHUMA diferença (origem e
            // informativos): hoje esse caso termina em `ignorados++` sem
            // gravar nada — a memória só evita a leitura. Qualquer diferença
            // (inclusive a que reabre o homologado) relê o lançamento do banco
            // e decide com o dado real: uma homologação, reabertura ou recusa
            // feita na Conferência durante a rodada é respeitada como sempre.
            if (_viaSnapshot && existing.status !== 'fechado') {
              const _udAtalho = _montarUpdateData();
              const _camposInfAtalho = fiscaisIncompletos
                ? VISA_CAMPOS_INFORMATIVOS.filter(c => c !== 'fiscais_participantes')
                : VISA_CAMPOS_INFORMATIVOS;
              if (!visaDiffOrigem(existing, _udAtalho).length &&
                  !visaDiffInformativo(existing, _udAtalho, _camposInfAtalho).length) {
                ignorados++;
                snapAtalhos++;
                continue;
              }
              existing = await window.db_getVISAManual(controleVisa, emailFiscal, alvo.cnae);
              snapReleituras++;
            }

            if (existing) {
              // Mês fechado é intocável: nem comparado, nem sinalizado.
              if (existing.status === 'fechado') {
                ignorados++;
                onProgress(`⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: competência fechada, ignorado.`, 'warn');
                continue;
              }
              const updateData = _montarUpdateData();
              // ── Recusado: avaliação definitiva, nunca sobrescrita ──────
              // A importação não devolve o lançamento à conferência nem apaga o
              // motivo da recusa. Mas o que o fiscal mexeu no WCVS depois da
              // recusa não pode passar em branco: comparamos a origem e, se algo
              // mudou, gravamos SÓ a marca do alerta (nada de status/pontos),
              // que as telas exibem em vermelho na coluna Status. Reavaliação
              // continua sendo só do gestor, na Conferência (botão "Rever").
              if (existing.status === 'recusado') {
                ignorados++;
                let _recusaAlterada = false;
                // Mesma salvaguarda do homologado: com CSV de apoio falho o diff
                // é ruído, e alertar à toa mina a confiança no sinal.
                if (!fontesIncompletas) {
                  const _diffRec = visaDiffSemReclassRpa(visaDiffOrigem(existing, updateData), existing, updateData);
                  const _jaMarcado = Array.isArray(existing.recusa_alterado_diff)
                    ? existing.recusa_alterado_diff : null;
                  let _mudouMarca = true;
                  try {
                    _mudouMarca = JSON.stringify(_jaMarcado || []) !== JSON.stringify(_diffRec);
                  } catch (_) { _mudouMarca = true; }
                  if (_diffRec.length) {
                    _recusaAlterada = true;
                    if (_mudouMarca) {
                      await escrever.update(existing.id, {
                        recusa_alterado_diff: _diffRec,
                        recusa_alterado_em: new Date().toISOString(),
                      });
                      onProgress(
                        `⛔ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: alterado no CVS depois da ` +
                        `recusa (${_diffRec.map(d => d.label).join(', ')}) — recusa mantida, alerta sinalizado.`, 'warn');
                      // Só quando a marca muda: repetir o aviso a cada rodada da
                      // importação (~10 min) transformaria o alerta em ruído.
                      if (!simulacao && typeof window.notificarRecusaAlterada === 'function') {
                        window.notificarRecusaAlterada({
                          id: existing.id,
                          controle: controleVisa,
                          fiscal_email: emailFiscal,
                          fiscal_nome: nomeFiscalCsv,
                        });
                      }
                    }
                  } else if (_jaMarcado) {
                    // Fiscal desfez a alteração no WCVS: o alerta some sozinho.
                    await escrever.update(existing.id, {
                      recusa_alterado_diff: null,
                      recusa_alterado_em: null,
                    });
                    onProgress(
                      `✅ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: inspeção voltou ao que era na ` +
                      `recusa — alerta de alteração removido.`, 'info');
                  }
                }
                // A recusa é definitiva, mas o nº do documento e a lista de
                // participantes seguem a origem: são informação, não reavaliação.
                await _sincronizarInformativos(existing, updateData);
                anota('ignorar_recusado', {
                  controle: controleVisa, fiscal: emailFiscal, cnae: alvo.cnae,
                  data: dataISO, status_atual: existing.status, alterado: _recusaAlterada,
                });
                if (!_recusaAlterada) {
                  onProgress(`⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: devolvido pela gerência — preservado. Reavaliação apenas pela Conferência.`, 'warn');
                }
                continue;
              }
              // ── Homologado: só sobrescreve se a origem realmente mudou ──
              // Sem diff, a homologação do administrador fica intacta (e sem
              // gravação). Com diff, o dado do WCVS prevalece e o lançamento
              // volta à conferência — é o que fecha o furo de alterações feitas
              // no transacional depois da homologação.
              const _homologado = existing.status === 'aceito' || existing.status === 'homologado';
              // ── Correção OPF → SRV (corrige-opf-srv.html, RN-NCU-009) ──
              // Vistoria homologada (ou reaberta por esse conflito) que a OPF do
              // dia zerou; a OPF virou Serviço técnico e a vistoria volta a
              // pontuar. Decisão da gerência: grava a pontuação devida JÁ
              // homologada, sem devolver à conferência, e limpa os alertas de
              // zeragem/reabertura. Só quando a única diferença da origem é a
              // pontuação e nada mais zera a vistoria; senão a marca cai e segue
              // o fluxo normal (o administrador decide na Conferência).
              const _marcaOpfSrv = existing.restaurar_pontos_opf_srv === true;
              const _restauraOpfSrv = _marcaOpfSrv && !zeradoMotivo &&
                (Number(updateData.pontos) || 0) > 0 &&
                visaDiffOrigem(existing, updateData).every(d => d.campo === 'pontos');
              if (_marcaOpfSrv) {
                updateData.restaurar_pontos_opf_srv = null;
                updateData.restaurar_fator_opf_srv = null;
              }
              if (_restauraOpfSrv) {
                const _fatorR = Number(existing.restaurar_fator_opf_srv) || 1;
                updateData.status = 'aceito';
                updateData.pontos_homologado = Math.round(Number(updateData.pontos) * _fatorR * 100) / 100;
                updateData.reaberto_tipo = null;
                updateData.reaberto_motivo = null;
                updateData.reaberto_diff = null;
                updateData.reaberto_em = null;
                updateData.reaberto_pontos_homologado_anterior = null;
                updateData.restaurado_opf_srv_importacao_em = new Date().toISOString();
                anota('restaurar_opf_srv', {
                  controle: controleVisa, fiscal: emailFiscal, cnae: alvo.cnae, data: dataISO,
                  status_atual: existing.status,
                  motivo: 'Operação fiscal do dia convertida em Serviços técnicos: pontuação devida (' +
                          updateData.pontos + ' pontos) gravada e homologada (correção da transição 360)',
                });
                onProgress(
                  `✅ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: operação fiscal do dia virou ` +
                  `Serviços técnicos — vistoria homologada com ${updateData.pontos} pontos.`, 'info');
              } else if (_homologado) {
                const _diff = visaDiffSemReclassRpa(visaDiffOrigem(existing, updateData), existing, updateData);
                if (!_diff.length) {
                  // Nada que justifique reabrir. Ainda assim os campos
                  // informativos precisam refletir a origem: sem isso, um campo
                  // criado depois desta homologação (a lista de participantes, o
                  // número do documento) nunca chegaria ao lançamento, porque
                  // este é o único caminho que ele percorre. Grava só esses
                  // campos — status, pontos e a homologação ficam intactos.
                  const _camposInf = fiscaisIncompletos
                    ? VISA_CAMPOS_INFORMATIVOS.filter(c => c !== 'fiscais_participantes')
                    : VISA_CAMPOS_INFORMATIVOS;
                  const _diffInf = visaDiffInformativo(existing, updateData, _camposInf);
                  if (_diffInf.length) {
                    await escrever.update(existing.id, visaPatchInformativo(updateData, _diffInf));
                    sincronizados++;
                    anota('sincronizar', {
                      controle: controleVisa, fiscal: emailFiscal, cnae: alvo.cnae,
                      data: dataISO, status_atual: existing.status,
                      motivo: 'Campos informativos desatualizados: ' + _diffInf.join(', ') +
                              ' (homologação e pontuação preservadas)',
                    });
                  } else {
                    ignorados++;
                  }
                  continue;
                }
                if (fontesIncompletas) {
                  ignorados++;
                  onProgress(
                    `⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: divergência detectada, mas ` +
                    `os CSVs de apoio falharam nesta rodada. Homologação mantida por segurança.`, 'warn');
                  continue;
                }
                const _tipoReab = visaClassificaDiff(_diff, existing, zeradoMotivo);
                updateData.status = 'enviado';
                updateData.pontos_homologado = null;
                updateData.reaberto_tipo = _tipoReab;
                updateData.reaberto_diff = _diff;
                updateData.reaberto_em = new Date().toISOString();
                updateData.reaberto_pontos_homologado_anterior =
                  (existing.pontos_homologado === undefined ? null : existing.pontos_homologado);
                updateData.reaberto_motivo = _tipoReab === 'incompatibilidade'
                  ? _motivoReaberturaIncompat(controleVisa, zeradoMotivo)
                  : _motivoReaberturaOrigem(controleVisa, _diff);
                if (_tipoReab === 'incompatibilidade') reabertos_incompat++; else reabertos++;
                marcarReabertura(emailFiscal);
                anota('reabrir', {
                  controle: controleVisa, fiscal: emailFiscal, cnae: alvo.cnae, data: dataISO,
                  status_atual: existing.status, tipo: _tipoReab, diff: _diff,
                });
                onProgress(
                  `🔄 Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: alterado na origem depois de ` +
                  `homologado (${_diff.map(d => d.label).join(', ')}) — reaberto para nova conferência.`, 'warn');
              } else if (existing.reaberto_tipo) {
                // Reaparecendo no CSV / voltando a bater: some a marca de reabertura.
                updateData.reaberto_tipo = null;
                updateData.reaberto_motivo = null;
                updateData.reaberto_diff = null;
                updateData.reaberto_em = null;
                updateData.reaberto_pontos_homologado_anterior = null;
              }

              // Verificação de autorização (inspeção com mais de dois fiscais) na atualização
              if (isTerceiro) {
                // Autorizado pelo gestor na Conferência: a decisão é definitiva
                // e prevalece sobre os CSVs de OS/Ofício — reimportar não a desfaz.
                // Já homologado (e agora reaberto) também conta: homologar o
                // documento autoriza os pendentes — vale para os lançamentos
                // decididos antes de a marca existir.
                // A autorização vale para a EQUIPE autorizada: fiscal incluído,
                // trocado ou retirado no WCVS revoga a autorização (RN-CNF-008).
                // Com a lista de fiscais incompleta nesta rodada (RN-IMP-008) não
                // há como comparar — a autorização é preservada.
                const _equipeMudou = !fiscaisIncompletos &&
                  (existing.terceiro_autorizado === true || _homologado) &&
                  !window.autorizacaoTerceiroVigente(
                    { ...existing, terceiro_autorizado: true }, nomesParticipantes);
                const autorizadoGestor = !_equipeMudou &&
                  (existing.terceiro_autorizado === true || _homologado);
                const autorizadoCsv = isTerceiroFiscalAutorizado(os, oficio, requerimentoMap, oficioMap);
                // Liberação automática (Parametrização): vale também para a
                // equipe alterada — a nova equipe já entra autorizada.
                const liberadoAuto = _terceiroAuto && !autorizadoGestor && !autorizadoCsv;
                const autorizado = autorizadoGestor || autorizadoCsv || liberadoAuto;
                if (_equipeMudou && existing.terceiro_autorizado === true) {
                  updateData.terceiro_autorizado = false;
                  updateData.terceiro_autorizado_equipe = null;
                  updateData.terceiro_autorizado_revogado_em = new Date().toISOString();
                }
                if (liberadoAuto) Object.assign(updateData, _marcaTerceiroAuto(nomesParticipantes));
                if (autorizadoGestor && existing.terceiro_autorizado !== true) {
                  updateData.terceiro_autorizado = true;
                  updateData.terceiro_autorizado_em = new Date().toISOString();
                  updateData.terceiro_autorizado_por = 'homologação anterior';
                  updateData.terceiro_autorizado_equipe = window.equipeChave(nomesParticipantes);
                }
                if (!autorizado) {
                  updateData.status = 'pendente';
                  updateData.motivo_pendencia = _equipeMudou
                    ? window.MOTIVO_EQUIPE_ALTERADA
                    : MOTIVO_PENDENCIA_CVS;
                  onProgress(_equipeMudou
                    ? `⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: equipe alterada no CVS depois da autorização — volta a pendente.`
                    : `⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: inspeção com mais de dois fiscais sem autorização prévia, marcado como pendente.`, 'warn');
                } else if (existing.status === 'pendente') {
                  updateData.status = 'enviado';
                  updateData.motivo_pendencia = null;
                  onProgress(liberadoAuto
                    ? `🔓 Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: 3º fiscal liberado automaticamente (Parametrização), restaurado para enviado.`
                    : `✅ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: autorização de fiscais confirmada, restaurado para enviado.`, 'info');
                }
              } else if (existing.status === 'pendente') {
                // Fiscal1 e Fiscal2 nunca dependem de autorização. Se o
                // lançamento ficou pendente numa versão anterior do CSV (era
                // terceiro fiscal e deixou de ser, ou a ordem dos fiscais
                // mudou no WCVS), nada o tirava desse estado: o update parcial
                // do Firestore só toca os campos enviados, e sem passar por
                // aqui `status` e `motivo_pendencia` ficavam presos para
                // sempre — inclusive com o texto de uma versão antiga.
                updateData.status = 'enviado';
                updateData.motivo_pendencia = null;
                onProgress(`✅ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: não é mais terceiro fiscal, pendência removida.`, 'info');
              }
              await escrever.upsert(controleVisa, emailFiscal, updateData, existing.id, false, alvo.cnae);
              _aplicarManualNoMapaPontosVisa(estadoPontos.byDia, existing, -1);
              const manualAtualizado = { ...existing, ...updateData, id: existing.id };
              lancamentosDaRodada.set(
                emailFiscal + '::' + controleVisa + '::' + alvo.cnae, manualAtualizado);
              _aplicarManualNoMapaPontosVisa(estadoPontos.byDia, manualAtualizado, 1);
              estadoPontos.docsById.set(existing.id, manualAtualizado);
              atualizados++;
            } else {
              const fechamento = await window.db_getFechamento(emailFiscal, mes, ano);
              if (fechamento) {
                ignorados++;
                onProgress(`⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: competência fechada, ignorado.`, 'warn');
                continue;
              }
              // Determinar status inicial considerando autorização de mais de dois fiscais
              let statusInicial = 'enviado';
              let motivoPendencia = null;
              let marcaAutoNovo = {};
              if (isTerceiro && !isTerceiroFiscalAutorizado(os, oficio, requerimentoMap, oficioMap) && _terceiroAuto) {
                // Liberação automática (Parametrização): entra enviado, já autorizado.
                marcaAutoNovo = _marcaTerceiroAuto(nomesParticipantes);
                onProgress(`🔓 Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: inspeção com mais de dois fiscais, liberado automaticamente (Parametrização).`, 'info');
              } else if (isTerceiro && !isTerceiroFiscalAutorizado(os, oficio, requerimentoMap, oficioMap)) {
                statusInicial = 'pendente';
                motivoPendencia = MOTIVO_PENDENCIA_CVS;
                onProgress(`⚠️ Controle nº ${controleVisa} — ${nomeCurto(nomeFiscalCsv)}: inspeção com mais de dois fiscais sem autorização prévia, marcado como pendente.`, 'warn');
              }
              const _duplaReducaoVisCreate = alvo.qtd_fiscais != null;
              anota('criar', {
                controle: controleVisa, fiscal: emailFiscal, cnae: alvo.cnae, data: dataISO,
                status_atual: null,
              });
              const _novoDoc = {
                controle: 'VISA-' + controleVisa,
                fiscal_email: emailFiscal,
                fiscal_nome: nomeFiscalCsv,
                mes, ano, data: dataISO,
                tipo_id: tipoInfoA.tipo_id, tipo_codigo: tipoInfoA.tipo_codigo,
                tipo_nome: tipoInfoA.tipo_nome,
                item_pontuacao: tipoInfoA.item_pontuacao,
                complexidade: alvo.complexidade,
                complexidade_decreto: !!alvo.complexidade_origem,
                complexidade_origem: alvo.complexidade_origem || null,
                pontos: pontosFiscal, descricao: descricaoA,
                zerado_motivo: zeradoMotivo,
                motivo_os: motivoOS,
                os_numero: osNumero,
                prazo_os: prazoOsFinal,
                fora_do_prazo: foraDoPrazo,
                documento,
                numero,
                doc_nao_entregue: entregaFalse ? true : null,
                status: statusInicial,
                motivo_pendencia: motivoPendencia,
                origem: 'visa_csv',
                visa_controle: controleVisa,
                visa_cnae: alvo.cnae,
                cnae_origem: alvo.cnae_origem,
                codigo: codigoRegulado,
                razao: regInfo.razao || '',
                municipal: regInfo.municipal || '',
                visa_area: alvo.visa_area ?? null,
                qtd_fiscais: alvo.qtd_fiscais ?? null,
                fiscais_participantes: fiscaisCsv.length >= 2 ? nomesParticipantes : null,
                dispositivo_legal: window.dispositivoLegal
                  ? window.dispositivoLegal(tipoInfoA.item_pontuacao, pontosFiscal, _duplaReducaoVisCreate, itemDecretoZerado || itemDecretoAlimentacao || undefined)
                  : null,
                ...marcaAutoNovo,
              };
              const _novoId = await escrever.upsert(controleVisa, emailFiscal, _novoDoc, null, true, alvo.cnae);
              lancamentosDaRodada.set(
                emailFiscal + '::' + controleVisa + '::' + alvo.cnae,
                { ..._novoDoc, id: _novoId || null });
              _aplicarManualNoMapaPontosVisa(estadoPontos.byDia, {
                data: dataISO, pontos: pontosFiscal, origem: 'visa_csv', status: statusInicial,
              }, 1);
              criados++;
            }
          } catch(e) {
            erros++;
            onProgress('🚨 Erro no controle nº ' + controleVisa + ': ' + e.message, 'danger');
          }
        }
      }
    }

    // Exclui lançamentos VISA que foram removidos do CSV e ainda não foram homologados
    let excluidos = 0;
    let migrados = 0;
    let docsParaRevalidar;   // undefined → a revalidação lê do banco, como antes
    try {
      const candidatos = fiscalEmail
        ? await window.db_getManuais(fiscalEmail, mes, ano)
        : await window.db_getManuaisTodos(mes, ano);
      // A revalidação cruzada (abaixo) relia o mês inteiro logo depois deste
      // purge. Agora ela recebe esta mesma leitura, com as gravações do purge
      // espelhadas em cópias — o mesmo estado que a releitura traria. Na
      // simulação nada é gravado, então ela recebe a lista como está (é o que
      // a releitura traria também).
      if (simulacao) {
        docsParaRevalidar = candidatos.map(m => ({ ...m }));
      } else {
        espelhoPurge = new Map(candidatos.map(m => [m.id, { ...m }]));
      }
      for (const m of candidatos) {
        if (m.origem !== 'visa_csv') continue;
        if (m.status === 'fechado') continue;              // mês fechado: intocável
        // Órfão já sinalizado numa rodada anterior: preservar SEM regravar a
        // decisão. Sem este desvio ele voltaria a 'enviado' e a rodada seguinte
        // o apagaria. Os informativos, porém, continuam acompanhando o
        // documento: congelá-los é o que faz a mesma inspeção aparecer com
        // listas de participantes diferentes entre os fiscais.
        if (m.reaberto_tipo === 'orfao' || m.reaberto_tipo === 'fiscal_removido') {
          await _sincronizarInformativos(m, dadosDocumentoDaRodada.get(m.visa_controle || ''));
          continue;
        }
        const key = (m.fiscal_email || '') + '::' + (m.visa_controle || '') + '::' + (m.visa_cnae || '');
        if (processedKeys.has(key)) continue;

        // A inspeção saiu da competência, ou só trocou de CNAE? Se o mesmo
        // CONTROLE apareceu nesta rodada sob outro CNAE, o RT foi reclassificado
        // no WCVS: existe um lançamento novo e correto da mesma inspeção. Dizer
        // ao fiscal que a data foi alterada, nesse caso, seria mentira.
        const cnaesAtuais = processedControleFiscal.get((m.fiscal_email || '') + '::' + (m.visa_controle || ''));
        const reclassificado = !!(cnaesAtuais && cnaesAtuais.size);

        const homologado = m.status === 'aceito' || m.status === 'homologado';
        // Marcado como CNAE reclassificado numa rodada anterior. Sem motivo, o
        // administrador já despachou a linha antiga: a marca fica só como
        // anti-vaivém e nada mais é feito com ela.
        const jaSinalizadoReclass = m.reaberto_tipo === 'cnae_reclassificado';
        if (jaSinalizadoReclass && !m.reaberto_motivo) {
          await _sincronizarInformativos(m, dadosDocumentoDaRodada.get(m.visa_controle || ''));
          continue;
        }

        // ── CNAE reclassificado: migra a homologação para o CNAE atual ──
        // A inspeção é uma só: deixar a versão antiga zerada na fila obriga o
        // administrador a despachar duas linhas do mesmo fato. Aqui o lançamento
        // do CNAE atual — que já nasceu com a pontuação daquele CNAE — recebe o
        // alerta da homologação anterior e a linha antiga é removida. Vale também
        // para os registros marcados por versões anteriores (jaSinalizadoReclass).
        if (reclassificado && (homologado || jaSinalizadoReclass)) {
          if (fontesIncompletas) {
            onProgress(
              `⚠️ Controle nº ${m.visa_controle} — CNAE ${m.visa_cnae} ausente do CSV, mas os arquivos ` +
              `de apoio falharam nesta rodada. Homologação mantida por segurança.`, 'warn');
            continue;
          }
          const destino = await _destinoCnaeMigrado(
            m.visa_controle, m.fiscal_email, Array.from(cnaesAtuais), m.visa_cnae,
            lancamentosDaRodada);
          if (destino) {
            // Pontos da homologação anterior: no registro recém-homologado estão em
            // pontos_homologado; no que uma rodada anterior já zerou, em
            // reaberto_pontos_homologado_anterior.
            const pontosAnteriores = (m.pontos_homologado != null)
              ? m.pontos_homologado
              : (m.reaberto_pontos_homologado_anterior != null ? m.reaberto_pontos_homologado_anterior : null);
            // Destino já apreciado pelo administrador: ele conferiu o CNAE atual
            // depois da troca, então o alerta seria ruído — só a linha antiga sai.
            const destinoDecidido = destino.status === 'aceito' || destino.status === 'homologado' ||
                                    destino.status === 'fechado';
            if (!destinoDecidido) {
              // Só o alerta: status, pontos e motivo_pendencia do destino são
              // assunto da importação normal (o 3º fiscal sem autorização, por
              // exemplo, continua pendente).
              await escrever.update(destino.id, {
                cnae_migrado_de: m.visa_cnae || null,
                cnae_migrado_pontos_anterior: pontosAnteriores,
                cnae_migrado_em: new Date().toISOString(),
                cnae_migrado_motivo: _motivoCnaeMigrado(
                  m.visa_controle, m.visa_cnae, destino.visa_cnae, destino.pontos,
                  m.documento, m.numero),
              });
            }
            await escrever.remover(m.id);
            migrados++;
            anota('migrar_cnae', {
              controle: m.visa_controle, fiscal: m.fiscal_email, cnae: m.visa_cnae,
              data: m.data, status_atual: m.status,
              motivo: 'Homologação migrada para o CNAE ' + (destino.visa_cnae || '—') +
                      (destinoDecidido ? ' (destino já apreciado — sem alerta)' : ''),
            });
            onProgress(
              `🔁 Controle nº ${m.visa_controle} — CNAE ${m.visa_cnae} reclassificado no CVS: ` +
              `homologação migrada para o CNAE ${destino.visa_cnae} ` +
              `(${destino.pontos == null ? '—' : destino.pontos} pontos) e versão antiga excluída.`, 'warn');
            continue;
          }
          // Sem destino (CNAE atual sem competência ou fora do teto de 48): nada
          // para onde migrar — segue a preservação zerada de sempre.
        }
        // Reclassificado já sinalizado e sem destino: preservar SEM regravar.
        if (jaSinalizadoReclass) {
          await _sincronizarInformativos(m, dadosDocumentoDaRodada.get(m.visa_controle || ''));
          continue;
        }

        if (homologado) {
          // O CONTROLE continua no CSV desta competência, mas sem este fiscal
          // entre os participantes: quem saiu foi ele, não a inspeção. Dizer que
          // "a data do documento foi alterada" seria mentira — e esconderia a
          // correção que resolve o caso, que é reincluir o fiscal no WCVS.
          const fiscalRemovido = !reclassificado && controlesDaRodada.has(m.visa_controle || '');
          // Homologado que saiu da competência na origem NÃO é apagado em silêncio:
          // fica visível, zerado, aguardando decisão do administrador.
          if (fontesIncompletas) {
            onProgress(
              `⚠️ Controle nº ${m.visa_controle} — ausente do CSV, mas os arquivos de apoio falharam ` +
              `nesta rodada. Homologação mantida por segurança.`, 'warn');
            continue;
          }
          await escrever.update(m.id, {
            pontos: 0,
            status: 'enviado',
            pontos_homologado: null,
            reaberto_tipo: reclassificado
              ? 'cnae_reclassificado'
              : (fiscalRemovido ? 'fiscal_removido' : 'orfao'),
            reaberto_motivo: reclassificado
              ? _motivoCnaeReclassificado(m.visa_controle, m.visa_cnae, Array.from(cnaesAtuais),
                                          m.documento, m.numero)
              : (fiscalRemovido
                  ? _motivoFiscalRemovido(m.visa_controle, m.documento, m.numero)
                  : _motivoReaberturaOrfao(m.visa_controle)),
            reaberto_diff: null,
            reaberto_em: new Date().toISOString(),
            reaberto_pontos_homologado_anterior:
              (m.pontos_homologado === undefined ? null : m.pontos_homologado),
          });
          reabertos_orfaos++;
          marcarReabertura(m.fiscal_email);
          anota(reclassificado
            ? 'reabrir_cnae_reclassificado'
            : (fiscalRemovido ? 'reabrir_fiscal_removido' : 'reabrir_orfao'), {
            controle: m.visa_controle, fiscal: m.fiscal_email, cnae: m.visa_cnae,
            data: m.data, status_atual: m.status,
          });
          onProgress(
            reclassificado
              ? `🔄 Controle nº ${m.visa_controle} — CNAE ${m.visa_cnae} reclassificado no CVS: versão ` +
                `antiga zerada (o lançamento atual da inspeção segue valendo).`
              : (fiscalRemovido
                  ? `🔄 Controle nº ${m.visa_controle} — ${nomeCurto(m.fiscal_nome || m.fiscal_email || '')} ` +
                    `não consta mais entre os participantes da inspeção no CVS: pontuação zerada e ` +
                    `devolvido à conferência.`
                  : `🔄 Controle nº ${m.visa_controle} — homologado, mas alterado no CVS depois disso (data do ` +
                    `documento fora desta competência): pontuação zerada e devolvido à conferência.`), 'warn');
        } else {
          await escrever.remover(m.id);
          excluidos++;
          anota('excluir', {
            controle: m.visa_controle, fiscal: m.fiscal_email, cnae: m.visa_cnae,
            data: m.data, status_atual: m.status,
          });
          onProgress(`🗑️ Controle nº ${m.visa_controle} — não encontrado no CSV, lançamento excluído.`, 'info');
        }
      }
    } catch(e) {
      onProgress('⚠️ Erro ao verificar lançamentos órfãos: ' + e.message, 'warn');
    }
    if (espelhoPurge) {
      docsParaRevalidar = Array.from(espelhoPurge.values());
      espelhoPurge = null;   // daqui em diante a revalidação cuida dos próprios objetos
    }

    // ── Revalidação cruzada do mês ──
    // Roda depois da reconciliação porque depende do estado final do dia (uma
    // vistoria recém-criada pode tornar não cumulativo um manual homologado há
    // semanas). Falha aqui não derruba a importação já concluída.
    let zerados_incompat = 0, excluidos_360 = 0, restaurados_360 = 0;
    if (!fontesIncompletas) {
      try {
        if (!simulacao && typeof window.db_refreshVisaImportLock === 'function') {
          await window.db_refreshVisaImportLock(mes, ano);
        }
        onProgress('🔁 Revalidando incompatibilidades do mês...', 'info');
        const rev = await revalidarCruzadoMes({
          mes, ano, fiscalEmail, escrever, anota, onProgress, marcarReabertura,
          docsPreCarregados: docsParaRevalidar,
        });
        reabertos_incompat += rev.reabertos_incompat;
        zerados_incompat = rev.zerados_incompat;
        excluidos_360 = rev.excluidos_360 || 0;
        restaurados_360 = rev.restaurados_360 || 0;
      } catch (e) {
        onProgress('⚠️ Erro na revalidação cruzada: ' + e.message, 'warn');
      }
    } else {
      onProgress('⚠️ Revalidação cruzada pulada: os CSVs de apoio falharam nesta rodada.', 'warn');
    }

    const totalReabertos = reabertos + reabertos_orfaos + reabertos_incompat;

    // Um push por fiscal, agregando todas as reaberturas da rodada (a queda de
    // pontuação no painel dele é imediata; sem aviso, viraria chamado).
    if (!simulacao && reabertosPorFiscal.size &&
        typeof window.dispararNotificacaoFiscal === 'function') {
      for (const [email, qtd] of reabertosPorFiscal.entries()) {
        try {
          window.dispararNotificacaoFiscal(
            email,
            '🔄 Lançamento retornado à conferência',
            `${qtd} lançamento(s) da competência ${fmtCompetencia(mes, ano)} retornaram à conferência ` +
            `por alteração no CVS ou por atividade não cumulativa na mesma data. Os detalhes constam em Meus lançamentos.`
          );
        } catch (_) { /* notificação nunca derruba a importação */ }
      }
    }

    onProgress(
      `✅ ${simulacao ? 'Simulação concluída' : 'Importação concluída'}: ` +
      `<strong>${criados}</strong> criado(s), ` +
      `<strong>${atualizados}</strong> atualizado(s), ` +
      `<strong>${ignorados}</strong> ignorado(s), ` +
      `<strong>${excluidos}</strong> excluído(s), ` +
      `<strong>${migrados}</strong> migrado(s) de CNAE, ` +
      `<strong>${totalReabertos}</strong> reaberto(s), ` +
      `<strong>${sincronizados}</strong> sincronizado(s), ` +
      `<strong>${erros}</strong> erro(s).`,
      erros > 0 ? 'warn' : 'ok'
    );
    if (snapMes) {
      onProgress(
        `⚡ Snapshot do mês: ${snapAtalhos} lançamento(s) homologado(s) sem alteração conferido(s) ` +
        `em memória, ${snapReleituras} relido(s) do banco por terem diferença.`, 'info');
    }
    if (migrados) {
      onProgress(
        `🔁 ${migrados} lançamento(s) com CNAE reclassificado no CVS: a homologação passou para o ` +
        `lançamento do CNAE atual (com a pontuação dele) e a versão antiga foi removida — o ` +
        `administrador vê o alerta na própria linha que vai homologar.`, 'warn');
    }
    if (sincronizados) {
      onProgress(
        `🔗 ${sincronizados} homologado(s) atualizado(s) só nos dados informativos ` +
        `(fiscais participantes / nº do documento) — pontuação e homologação preservadas.`, 'info');
    }
    if (totalReabertos) {
      onProgress(
        `🔄 Reaberturas: ${reabertos} por alteração na origem, ${reabertos_orfaos} por data alterada na ` +
        `origem, ${reabertos_incompat} por incompatibilidade.`, 'warn');
    }

    return {
      criados, atualizados, ignorados, excluidos, migrados, erros,
      reabertos, reabertos_orfaos, reabertos_incompat, zerados_incompat,
      excluidos_360, restaurados_360,
      sincronizados,
      snap_atalhos: snapAtalhos, snap_releituras: snapReleituras,
      relatorio,
    };
  } finally {
    if (!simulacao) await window.db_releaseVisaImportLock(mes, ano);
  }
}

// ── Revalidação avulsa do mês (sem reimportar o CSV) ─────
// Disparada pela importação automática quando o Lançamento 360 mudou e os CSVs
// do VISA não: aplica aos lançamentos 360 as mesmas regras do dia que a
// importação aplicaria (zerar, devolver pontos, excluir em dia de ocorrência,
// reabrir homologado em conflito). Usa o mesmo lock da importação.
async function revalidarMesVISA({ mes, ano, onProgress, quemEmail, quemNome }) {
  mes = Number(mes); ano = Number(ano);
  onProgress = onProgress || (() => {});
  await window.db_acquireVisaImportLock(mes, ano, quemEmail || null, quemNome || 'Revalidação do Lançamento manual do 360');
  try {
    _visaOcorrCache.clear();
    const relatorio = [];
    const anota = (acao, dados) => relatorio.push({ acao, ...dados });
    const escrever = {
      update: (id, patch) => window.db_updateManual(id, patch),
      remover: (id) => window.db_deleteManual(id),
    };
    const reabertosPorFiscal = new Map();
    const marcarReabertura = (email) => {
      if (email) reabertosPorFiscal.set(email, (reabertosPorFiscal.get(email) || 0) + 1);
    };
    onProgress('🔁 Revalidando o mês após mudança no Lançamento manual do 360...', 'info');
    const rev = await revalidarCruzadoMes({
      mes, ano, fiscalEmail: null, escrever, anota, onProgress, marcarReabertura,
    });
    if (reabertosPorFiscal.size && typeof window.dispararNotificacaoFiscal === 'function') {
      for (const [email, qtd] of reabertosPorFiscal.entries()) {
        try {
          window.dispararNotificacaoFiscal(email, '🔄 Lançamento retornado à conferência',
            `${qtd} lançamento(s) da competência ${fmtCompetencia(mes, ano)} retornaram à conferência ` +
            `por atividade não cumulativa na mesma data. Os detalhes constam em Meus lançamentos.`);
        } catch (_) { /* notificação nunca derruba a revalidação */ }
      }
    }
    return { ...rev, relatorio };
  } finally {
    await window.db_releaseVisaImportLock(mes, ano);
  }
}

window.visaMesAberto            = visaMesAberto;
window.revalidarMesVISA         = revalidarMesVISA;
window.importarInspecoesVISA    = importarInspecoesVISA;
window.ehPlantaoManual          = ehPlantaoManual;
window.datasComPlantaoManual    = datasComPlantaoManual;
window.vistoriasImportadasNoDia = vistoriasImportadasNoDia;
window.datasComOpfManual        = datasComOpfManual;
window.vistoriasNoDia           = vistoriasNoDia;
window.opfAcumulaVistoria       = opfAcumulaVistoria;
window.carregarRegraOpfVistoria = carregarRegraOpfVistoria;
window.ehRelAltaImportada          = ehRelAltaImportada;
window.datasComRelAltaImportada    = datasComRelAltaImportada;
window.ehAtividadeDiaInteiroManual = ehAtividadeDiaInteiroManual;
window.atividadesDiaInteiroNoDia   = atividadesDiaInteiroNoDia;
window.conflitamDiaInteiro        = conflitamDiaInteiro;
window.motivoNaoCumulatividadeVistoria = motivoNaoCumulatividadeVistoria;
window.visaCanonicoOrigem          = visaCanonicoOrigem;
window.visaDiffOrigem              = visaDiffOrigem;
window.visaDiffSemReclassRpa       = visaDiffSemReclassRpa;
window.visaClassificaDiff          = visaClassificaDiff;
window.visaDiffInformativo         = visaDiffInformativo;
window.visaPatchInformativo        = visaPatchInformativo;
window.revalidarCruzadoMes         = revalidarCruzadoMes;
window.ehOrigemImportada           = ehOrigemImportada;
window.montarAlvosInspecaoVisa     = montarAlvosInspecaoVisa;
window.DATA_CORTE_NAO_ENTREGUE     = DATA_CORTE_NAO_ENTREGUE;
window.aposCorteNaoEntregue        = aposCorteNaoEntregue;
window.extrasCortadosNaoEntregue   = extrasCortadosNaoEntregue;
window.montarCnaeMapVisa           = montarCnaeMapVisa;
window.regraDiaVistoriaVisa        = regraDiaVistoriaVisa;
window.resolverTipoVisa            = resolverTipoVisa;
window.complexToItem               = complexToItem;
window.normNomeVisa                = normNomeVisa;
window.normMunicipalVisa           = normMunicipalVisa;
window.parseTaxaArea               = parseTaxaArea;
window._getEstadoPontosVisa        = _getEstadoPontosVisa;
window._getOcorrenciasAceitasVisa  = _getOcorrenciasAceitasVisa;
window._dataCobertaOcorrVisa       = _dataCobertaOcorrVisa;
