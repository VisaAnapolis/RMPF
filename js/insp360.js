// js/insp360.js
// Lançamento 360 — inspeção digitada no RMPF durante a fase de transição do
// CVS (WCVS/Paradox) para o novo sistema transacional "360".
// Regras e modelo de dados: docs/lancamento-360.md.
//
// O CÁLCULO é o mesmo da importação do inspecoes.csv: montarAlvosInspecaoVisa
// e regraDiaVistoriaVisa (js/visa-import.js). Este módulo só monta as entradas
// a partir do formulário, aplica o que é próprio do 360 (modalidade fixa, nº
// da OS informado pelo fiscal, sem prazo) e grava inspeção + lançamentos.
//
// Depende de: js/utils.js, js/firestore.js, js/visa-import.js (e, no navegador,
// js/plantao-escala.js para a escala de plantão do fiscal logado).

(function () {
  'use strict';

  // Modalidade única do 360 (motivo_os/modalidade gravados; nas telas é o balão
  // "360"). O nº da OS é informado pelo fiscal (opcional, dez/2026) e vai em
  // os_numero; sem prazo e sem "fora do prazo".
  const MODALIDADE_360 = 'TRANSIÇÃO 360';

  // Primeira data de visita aceita: início da Transição 360. Antes disso a
  // produção veio só do CVS (e outubro/2026 já está fechado).
  const DATA_INICIO_360 = '2026-11-03';

  // Documentos lavrados (campo TIPO do inspecoes.csv), na grafia do WCVS.
  // Fora do 360 (nov/2026): ORIENTAÇÃO SANITÁRIA (saiu do catálogo do CVS em
  // 19/10/2026) e PRORROGAÇÃO (só existe no Plantão Fiscal do CVS, onde o nº é
  // o do TI prorrogado, e vale 0 ponto). O motor (resolverTipoVisa) continua
  // reconhecendo os dois para a importação do CSV.
  const DOCUMENTOS_360 = [
    'TERMO DE INTIMAÇÃO',
    'TERMO DE NOTIFICAÇÃO',
    'AUTO DE INFRAÇÃO',
    'AUTO DE IMPOSIÇÃO DE PENALIDADE',
    'ANÁLISE DE RPA',
    'CERTIDÃO',
    'ANÁLISE DE PAS',
    'MANIFESTAÇÃO DO FISCAL AUTUANTE',
    'RELATÓRIO TÉCNICO',
    'RELATÓRIO HARMONIZADO',
    'TERMO DE COLETA DE AMOSTRA',
  ];

  // Sem OS não há autorização prévia a conferir: o 3º fiscal em diante entra
  // pendente e o administrador autoriza na Conferência, como no CVS.
  const MOTIVO_PENDENCIA_360 =
    'Inspeção com mais de dois fiscais registrada no Lançamento 360, sem OS para verificação da autorização prévia; aguarda autorização da gerência.';

  // Link do portal 360 (opcional): validação e exibição em js/utils.js
  // (insp360LinkValido / insp360LinkHtml), que a Conferência também carrega.
  const LINK_360_PREFIXO = 'https://360.anapolis.go.gov.br/';
  const link360Valido = (v) => window.insp360LinkValido(v);

  // Duração da Inspeção (dez/2026): com nº de OS válido ("OS-AAAA-00000"), o
  // fiscal escolhe de 1 a 5 e cada lançamento da inspeção (fiscal × CNAE) se
  // repete esse número de vezes. Sem OS válida, a duração é sempre 1. Só para
  // Termo de Notificação (ver duracaoPermitida360).
  const DURACAO_MAX_360 = 5;
  const OS_360_REGEX = /^OS-\d{4}-\d{5}$/;
  function osValida360(v) {
    return OS_360_REGEX.test(String(v == null ? '' : v).trim().toUpperCase());
  }
  // Só o TERMO DE NOTIFICAÇÃO admite duração > 1 (decisão da gerência,
  // 17/12/2026): os demais documentos — inclusive Termo de Intimação, autos,
  // análises de RPA/PAS, relatórios, manifestação, coleta e certidão — geram
  // um único lançamento, como no CSV. Na tela o campo nem aparece para eles.
  const DOCUMENTO_COM_DURACAO_360 = 'TERMO DE NOTIFICACAO';
  function _normDoc360(v) {
    return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toUpperCase().replace(/\s+/g, ' ').trim();
  }
  function duracaoPermitida360(documento) {
    return _normDoc360(documento) === DOCUMENTO_COM_DURACAO_360;
  }
  function duracaoInspecao360(insp) {
    if (!insp || !osValida360(insp.osNumero) || !duracaoPermitida360(insp.documento)) return 1;
    const n = Math.trunc(Number(insp.duracao));
    return n >= 1 && n <= DURACAO_MAX_360 ? n : 1;
  }

  // Data de cada repetição: a 1ª é a data do documento; cada uma das seguintes
  // cai no PRÓXIMO DIA ÚTIL (pula sábado, domingo, feriados nacionais fixos e
  // móveis e os municipais de data/feriados.csv — `window.ehDiaUtil`). Uma por
  // dia: duração 3 num documento de sexta 04/12 → 04/12, 07/12 e 08/12.
  // Síncrona: usa o Set de feriados municipais já carregado (quem grava chama
  // `carregarFeriadosMunicipais()` antes — ver salvarInspecao360).
  function _diaSeguinteISO(iso) {
    const d = new Date(iso + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
  }
  function _ehDiaUtil360(iso) {
    if (typeof window.ehDiaUtil === 'function') {
      return window.ehDiaUtil(iso, typeof window.feriadosEmCache === 'function' ? window.feriadosEmCache() : null);
    }
    const dw = new Date(iso + 'T12:00:00Z').getUTCDay();
    return dw !== 0 && dw !== 6;
  }
  function dataRepeticao360(dataISO, repeticao) {
    let iso = String(dataISO || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    const rep = Math.trunc(Number(repeticao)) || 1;
    for (let k = 1; k < rep; k++) {
      // O limite só evita laço infinito com dado inválido (nunca há 30 dias seguidos sem expediente).
      let n = 0;
      do { iso = _diaSeguinteISO(iso); } while (!_ehDiaUtil360(iso) && ++n < 30);
    }
    return iso;
  }
  function datasRepeticoes360(insp) {
    const dur = duracaoInspecao360(insp);
    return Array.from({ length: dur }, (_, i) => dataRepeticao360(insp && insp.data, i + 1));
  }

  // Status que travam o lançamento: o 360 nunca os altera nem apaga.
  const STATUS_TRAVADOS = ['aceito', 'homologado', 'fechado', 'recusado'];
  const ehTravado = (m) => !!m && STATUS_TRAVADOS.includes(m.status);

  function ehParticipante360(usuario) {
    return !!usuario && usuario.transicao360 === true && usuario.ativo !== false;
  }

  // ── Dados de referência (repositório VISA, via fetchGitHubCSV) ─────────
  const _cache = { cnaeMap: null, regIndex: null, municipal: null, taxa: null, regAtiv: new Map() };

  async function carregarCnaeMap() {
    if (_cache.cnaeMap) return _cache.cnaeMap;
    const txt = await window.fetchGitHubCSV('data/cnae.csv');
    if (txt === null) throw new Error('data/cnae.csv não encontrado no repositório VISA.');
    _cache.cnaeMap = window.montarCnaeMapVisa(txt);
    return _cache.cnaeMap;
  }

  async function carregarIndiceRegulados() {
    if (_cache.regIndex) return _cache.regIndex;
    const txt = await window.fetchGitHubCSV('data/index_regulados.json');
    if (txt === null) throw new Error('data/index_regulados.json não encontrado no repositório VISA.');
    const json = JSON.parse(String(txt).replace(/^﻿/, ''));
    _cache.regIndex = (json.dados || []).map(r => ({
      codigo: String(r.codigo),
      razao: r.razao || '',
      fantasia: r.fantasia || '',
      documento: r.documento || '',
      _busca: window.normNomeVisa([r.codigo, r.razao, r.fantasia, r.documento,
        String(r.documento || '').replace(/\D/g, '')].join(' ')),
    }));
    return _cache.regIndex;
  }

  // Atividades cadastradas do regulado (data/reg/XX/XXXXX.json) — só sugestão
  // de CNAE no formulário; a pontuação vem sempre do cnae.csv.
  // Retorna [] quando o regulado não tem atividade cadastrada (regulado
  // especial / sem ficha CAE) e null quando a leitura FALHOU — a validação
  // distingue os dois (falha não libera CNAE fora do cadastro). Falha não vai
  // para o cache, para a próxima tentativa buscar de novo.
  async function carregarAtividadesRegulado(codigo) {
    const cod = String(codigo || '').trim();
    if (!cod) return [];
    if (_cache.regAtiv.has(cod)) return _cache.regAtiv.get(cod);
    let lista = [];
    try {
      const p = cod.padStart(5, '0');
      const txt = await window.fetchGitHubCSV(`data/reg/${p.slice(0, 2)}/${p}.json`);
      if (txt) {
        const j = JSON.parse(String(txt).replace(/^\uFEFF/, ''));
        lista = (j.atividades || []).map(a => ({
          subclasse: a.subclasse, tipo: a.tipo || '', atividade: a.atividade || '',
        })).filter(a => a.subclasse);
      }
    } catch (e) {
      console.warn('[360] Atividades do regulado indisponíveis:', e && e.message);
      return null;
    }
    _cache.regAtiv.set(cod, lista);
    return lista;
  }

  // Área (m²) do regulado: CODIGO → inscrição municipal (regulados.csv) →
  // metragem (taxa.csv). Mesma cadeia da importação; os dois arquivos são
  // grandes e só são baixados quando há CNAE de alta complexidade de alimentação.
  async function resolverAreaRegulado(codigo) {
    const cod = String(codigo || '').trim();
    if (!cod) return null;
    try {
      if (!_cache.municipal) {
        const txt = await window.fetchGitHubCSV('data/regulados.csv');
        const mapa = new Map();
        if (txt !== null) {
          const parsed = Papa.parse(txt, {
            header: true, delimiter: ';', skipEmptyLines: true,
            transformHeader: h => h.replace(/^﻿/, '').replace(/^"|"$/g, '').trim(),
          });
          for (const r of parsed.data) {
            const c = String(r['CODIGO'] || r['Codigo'] || '').replace(/"/g, '').trim();
            if (!c || mapa.has(c)) continue;
            mapa.set(c, window.normMunicipalVisa(r['MUNICIPAL'] || r['Municipal'] || ''));
          }
        }
        _cache.municipal = mapa;
      }
      const municipal = _cache.municipal.get(cod) || '';
      if (!municipal) return null;
      if (!_cache.taxa) {
        const txt = await window.fetchGitHubCSV('data/taxa.csv');
        _cache.taxa = txt !== null ? window.parseTaxaArea(txt) : new Map();
      }
      const area = _cache.taxa.get(municipal);
      return area == null ? null : area;
    } catch (e) {
      console.warn('[360] Área do regulado indisponível — pontuação máxima (48):', e && e.message);
      return null;
    }
  }

  function municipalDoRegulado(codigo) {
    return (_cache.municipal && _cache.municipal.get(String(codigo || '').trim())) || '';
  }

  // Estado do dia sem nenhum conflito (colegas e pontuação nominal).
  function _estadoVazio() {
    return { plantaoDatas: new Set(), escalaDatas: new Set(), opfDatas: new Set(), relAltaDatas: new Set() };
  }

  // ── Cálculo ────────────────────────────────────────────────────────────
  // `insp` (formulário):
  //   { numero?, codigo, razao, data (ISO), osNumero, documento, numeroDoc, entregue (bool),
  //     cnae, cnaesExtras: [], fiscais: [{ nome, email, eh360 }] }
  // `ctx`:
  //   { cnaeMap, regraAreaAtiva, resolverArea(codigo),
  //     usuarioEmail,                    // fiscal logado (regras do dia só para ele)
  //     estadoPontosUsuario,             // _getEstadoPontosVisa do logado (ou null)
  //     diaCobertoUsuario }              // true = dia coberto por ocorrência aceita
  // Retorna { tipoInfo, alvos, naoLancados, extrasDesconsiderados, semCompetencia, porFiscal: [...] }.
  async function calcularInspecao360(insp, ctx) {
    const cnaeMap = ctx.cnaeMap;
    const subclasse = String(insp.cnae || '').trim();
    const subInfo = subclasse ? cnaeMap.get(subclasse) : null;
    const cnaeInfo = subInfo
      ? { complexidade: subInfo.complexidade, descricao: subInfo.descricao }
      : { complexidade: 'média', descricao: subclasse };
    const complexidadeOrigemInformado = subInfo ? (subInfo.complexidade_origem || null) : null;
    const tipoRaw = String(insp.documento || '').trim();
    const tipoInfo = window.resolverTipoVisa(tipoRaw, cnaeInfo.complexidade, insp.data);

    // Fiscais: dedup por nome normalizado, na ordem informada (1º, 2º, 3º…).
    const vistos = new Set();
    const fiscais = [];
    for (const f of (insp.fiscais || [])) {
      const nome = String(f && f.nome || '').trim();
      const norm = window.normNomeVisa(nome);
      if (!norm || vistos.has(norm)) continue;
      vistos.add(norm);
      fiscais.push({ nome, email: f.email || null, eh360: !!f.eh360 });
    }
    const nomesParticipantes = fiscais.map(f => f.nome);

    const cnaesExtras = [];
    for (const c of (insp.cnaesExtras || [])) {
      const v = String(c || '').trim();
      if (v && v !== subclasse && !cnaesExtras.includes(v)) cnaesExtras.push(v);
    }
    const semCompetencia = [];
    const alvos = await window.montarAlvosInspecaoVisa({
      tipoInfo,
      entregaFalse: insp.entregue === false,
      dataISO: insp.data,
      subclasse, subInfo, cnaeInfo, complexidadeOrigemInformado,
      cnaesExtras, cnaeMap,
      qtdFiscais: fiscais.length,
      regraAreaAtiva: ctx.regraAreaAtiva !== false,
      resolverArea: () => (ctx.resolverArea ? ctx.resolverArea(insp.codigo) : null),
      onCnaeSemCompetencia: (c) => semCompetencia.push(c),
    });
    const lancados = new Set(alvos.map(a => a.cnae));
    const ehVis = tipoInfo.tipo_codigo === 'VIS';
    // Vistoria com documento NÃO entregue antes da data de corte: como no CVS,
    // os extras não eram considerados (regra antiga). A partir do corte pontua
    // como entregue. Demais tipos nunca usam extras.
    const cortaExtras = window.extrasCortadosNaoEntregue(insp.entregue === false, insp.data);
    const extrasDesconsiderados = (!ehVis || cortaExtras) ? cnaesExtras.slice() : [];
    const naoLancados = (ehVis && !cortaExtras)
      ? [subclasse, ...cnaesExtras].filter(c => c && !lancados.has(c) && !semCompetencia.includes(c))
      : [];

    const dataISO = insp.data || null;
    const porFiscal = fiscais.map((f, idx) => {
      const isTerceiro = idx >= 2;
      const ehUsuario = !!(ctx.usuarioEmail && f.email === ctx.usuarioEmail);
      const res = {
        ...f, isTerceiro, ehUsuario, regrasDoDia: ehUsuario && !!ctx.estadoPontosUsuario,
        geraLancamento: !!(f.eh360 && f.email), ignoradoMotivo: null, lancamentos: [],
      };
      if (ehUsuario && ctx.diaCobertoUsuario) {
        res.geraLancamento = false;
        res.ignoradoMotivo = 'a data está compreendida em afastamento (ocorrência) já registrado para o fiscal, que não admite outros lançamentos';
      }
      // Estado do dia: o do logado (lido do banco) ou vazio para colegas — os
      // lançamentos deles não podem ser lidos pelo fiscal; a revalidação
      // automática da importação confere as regras do dia depois.
      const estado = res.regrasDoDia ? ctx.estadoPontosUsuario : _estadoVazio();
      for (const alvo of alvos) {
        const tipoInfoA = window.resolverTipoVisa(tipoRaw, alvo.complexidade, insp.data);
        const pontosBaseA = (alvo.pontos != null) ? alvo.pontos : tipoInfoA.pontos;
        const r = window.regraDiaVistoriaVisa({
          tipoInfoA, dataISO, pontosFinalA: pontosBaseA, pontosBaseA,
          plantaoFiscalOS: false, estadoPontos: estado, alvo,
        });
        // Pontuação nominal (sem regras do dia): guardada no lançamento para a
        // revalidação devolver os pontos quando o conflito do dia deixar de
        // existir — o 360 não é reimportado como o CSV.
        const r0 = window.regraDiaVistoriaVisa({
          tipoInfoA, dataISO, pontosFinalA: pontosBaseA, pontosBaseA,
          plantaoFiscalOS: false, estadoPontos: _estadoVazio(), alvo,
        });
        const descParts = [];
        if (alvo.cnae) descParts.push('CNAE ' + alvo.cnae);
        if (alvo.descricao && alvo.descricao !== alvo.cnae) descParts.push(alvo.descricao);
        const status = isTerceiro ? 'pendente' : 'enviado';
        res.lancamentos.push({
          alvo, tipoInfoA, pontos: r.pontosFiscal, zeradoMotivo: r.zeradoMotivo,
          status,
          dispositivo_legal: window.dispositivoLegal
            ? window.dispositivoLegal(tipoInfoA.item_pontuacao, r.pontosFiscal, alvo.qtd_fiscais != null,
                r.itemDecretoZerado || r.itemDecretoAlimentacao || undefined)
            : null,
          pontos_nominal: r0.pontosFiscal,
          dispositivo_legal_nominal: window.dispositivoLegal
            ? window.dispositivoLegal(tipoInfoA.item_pontuacao, r0.pontosFiscal, alvo.qtd_fiscais != null,
                r0.itemDecretoZerado || r0.itemDecretoAlimentacao || undefined)
            : null,
          descricao: descParts.join(' — ') || tipoInfoA.descLabel,
        });
      }
      res.totalPontos = window.round2
        ? window.round2(res.lancamentos.reduce((s, l) => s + (Number(l.pontos) || 0), 0))
        : res.lancamentos.reduce((s, l) => s + (Number(l.pontos) || 0), 0);
      return res;
    });

    return { tipoInfo, alvos, naoLancados, extrasDesconsiderados, semCompetencia, porFiscal, nomesParticipantes };
  }

  // Documento `manuais` de um lançamento — mesmos campos que a importação do
  // CVS grava, com a origem e a modalidade do 360. `repeticao` (1..duração):
  // qual das repetições da Duração da Inspeção este documento é.
  function montarDocLancamento360(numero, insp, calc, fiscal, lanc, repeticao) {
    const fiscais = calc.porFiscal;
    const duracao = duracaoInspecao360(insp);
    const rep = Math.min(Math.max(Math.trunc(Number(repeticao)) || 1, 1), duracao);
    // Repetição N: N-ésimo dia útil a partir da data do documento (mês/ano
    // seguem a data da repetição — pode cair no mês seguinte).
    const dataRep = dataRepeticao360(insp.data, rep);
    const [ano, mes] = String(dataRep).split('-').map(Number);
    return {
      controle: numero,
      fiscal_email: fiscal.email,
      fiscal_nome: fiscal.nome,
      mes, ano, data: dataRep,
      insp360_data_documento: duracao > 1 ? insp.data : null,
      tipo_id: lanc.tipoInfoA.tipo_id, tipo_codigo: lanc.tipoInfoA.tipo_codigo,
      tipo_nome: lanc.tipoInfoA.tipo_nome,
      item_pontuacao: lanc.tipoInfoA.item_pontuacao,
      complexidade: lanc.alvo.complexidade,
      complexidade_decreto: !!lanc.alvo.complexidade_origem,
      complexidade_origem: lanc.alvo.complexidade_origem || null,
      pontos: lanc.pontos,
      descricao: duracao > 1 ? `${lanc.descricao} (dia de inspeção ${rep} de ${duracao})` : lanc.descricao,
      zerado_motivo: lanc.zeradoMotivo,
      motivo_os: MODALIDADE_360,
      os_numero: String(insp.osNumero || '').trim(),
      prazo_os: null,
      fora_do_prazo: false,
      documento: String(insp.documento || '').trim(),
      numero: insp.numeroDoc ? String(insp.numeroDoc).trim() : null,
      // Documento não entregue ao estabelecimento: alerta 📭 nas telas.
      doc_nao_entregue: insp.entregue === false ? true : null,
      link_360: link360Valido(insp.link360) ? String(insp.link360).trim() : null,
      status: lanc.status,
      motivo_pendencia: lanc.status === 'pendente' ? MOTIVO_PENDENCIA_360 : null,
      origem: 'insp360',
      insp360_numero: numero,
      insp360_duracao: duracao,
      insp360_repeticao: rep,
      insp360_editores: fiscais.filter(f => f.eh360 && f.email).map(f => f.email),
      visa_cnae: lanc.alvo.cnae,
      cnae_origem: lanc.alvo.cnae_origem,
      codigo: String(insp.codigo || ''),
      razao: insp.razao || '',
      municipal: insp.municipal || '',
      visa_area: lanc.alvo.visa_area ?? null,
      qtd_fiscais: lanc.alvo.qtd_fiscais ?? null,
      fiscais_participantes: fiscais.length >= 2 ? calc.nomesParticipantes : null,
      dispositivo_legal: lanc.dispositivo_legal,
      pontos_nominal: lanc.pontos_nominal,
      dispositivo_legal_nominal: lanc.dispositivo_legal_nominal,
      ...camposPdf360(insp),
    };
  }

  // Conferência das assinaturas pelo PDF do 360 (js/pdf360-assinaturas.js):
  // `insp.assinaturas360` = resumo (undefined = não mexe no que já está
  // gravado; null = sem PDF). `insp.pdf360` = arquivo já enviado (edição).
  function camposPdf360(insp) {
    const out = {};
    if (insp.assinaturas360 !== undefined) out.assinaturas_360 = insp.assinaturas360 || null;
    if (insp.pdf360 !== undefined) {
      const p = insp.pdf360 || {};
      out.pdf360_url = p.url || null;
      out.pdf360_path = p.path || null;
      out.pdf360_gzip = !!p.gzip;
      out.pdf360_bytes = p.bytes || null;
    }
    return out;
  }

  // ── Validação para salvar ──────────────────────────────────────────────
  // Tudo o que a chefia precisa para conferir o lançamento tem de estar
  // informado. Retorna [{ campo, msg }] — `campo` é o id do controle na página
  // (para destacar), vazio quando não há o que destacar.
  //   ctx: { cnaeMap, hoje (ISO), usuarioEmail }
  function validarInspecao360(insp, ctx) {
    const erros = [];
    const add = (campo, msg) => erros.push({ campo, msg });
    if (!insp.codigo) add('f-regulado-busca', 'Falta escolher o regulado na lista.');
    if (insp.link360 && !link360Valido(insp.link360)) {
      add('f-link360', 'O link do portal 360 precisa começar com ' + LINK_360_PREFIXO +
        ' — copie da barra de endereço do navegador com a inspeção aberta no 360 (ou deixe em branco).');
    }

    if (!insp.data) add('f-data', 'Falta a data da visita.');
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(insp.data)) add('f-data', 'Confira a data da visita — o formato não foi reconhecido.');
    else {
      const [a, m] = insp.data.split('-').map(Number);
      if (!window.visaMesAberto(m, a) || insp.data < DATA_INICIO_360) {
        add('f-data', 'O Lançamento manual do 360 vale para visitas a partir de 03/11/2026 e na competência aberta.');
      }
      if (ctx.hoje && insp.data > ctx.hoje) add('f-data', 'A data da visita ficou no futuro — confira, por favor.');
    }

    // Duração da Inspeção: 1 a 5, e acima de 1 só com OS no formato OS-AAAA-00000.
    if (insp.duracao != null && insp.duracao !== '') {
      const dur = Number(insp.duracao);
      if (!Number.isInteger(dur) || dur < 1 || dur > DURACAO_MAX_360) {
        add('f-duracao', `Informe a execução prevista da inspeção entre 1 e ${DURACAO_MAX_360} dias úteis.`);
      } else if (dur > 1 && !osValida360(insp.osNumero)) {
        add('f-duracao', 'Execução prevista acima de 1 dia útil exige o nº da OS no formato OS-AAAA-00000 (ex.: OS-2026-00025).');
      } else if (dur > 1 && !duracaoPermitida360(insp.documento)) {
        add('f-duracao', 'Execução prevista acima de 1 dia útil vale só para o Termo de Notificação.');
      }
    }

    if (!insp.documento) add('f-documento', 'Falta escolher o documento lavrado.');
    else if (!DOCUMENTOS_360.includes(insp.documento)) add('f-documento', 'Escolha o documento lavrado pela lista.');

    // Nº do documento: obrigatório em TODO documento lavrado. O formato não é
    // conferido — a numeração do 360 não é a do talão do CVS; basta haver um nº.
    if (!String(insp.numeroDoc || '').trim()) add('f-numero-doc', 'Falta o nº do documento lavrado.');

    // "Documento entregue?" saiu do formulário (dez/2026): a entrega é
    // comprovada pela assinatura do contribuinte no PDF do 360 anexado
    // (opcional). Sem PDF a entrega fica sem comprovação, sem 📭.

    const cnaeMap = ctx.cnaeMap || new Map();
    if (!insp.cnae) add('f-cnae', 'Falta o CNAE da atividade vistoriada.');
    else if (!cnaeMap.has(insp.cnae)) add('f-cnae', `O CNAE ${insp.cnae} não está na tabela de competência da vigilância — escolha um da lista.`);
    const extrasInvalidos = (insp.cnaesExtras || []).filter(c => !cnaeMap.has(c));
    if (extrasInvalidos.length) {
      add('f-cnae-extra', `Estes CNAEs extras não estão na tabela de competência: ${extrasInvalidos.join(', ')}. Corrija ou exclua os códigos indicados.`);
    }

    // CNAE só das atividades cadastradas do regulado, como no CVS (o combo
    // Atividade lista o CAE/RT do regulado — RN do WCVS, V4 e §1.35).
    // ctx.atividadesRegulado: array de subclasses; [] = regulado sem atividade
    // cadastrada (regulado especial: no CVS vale a tabela inteira) → não
    // bloqueia; null = a leitura falhou → bloqueia (sem conferência, não
    // salva); undefined = regra não aplicada.
    const ativ = ctx.atividadesRegulado;
    if (insp.codigo && ativ === null) {
      add('f-cnae', 'Não foi possível conferir as atividades cadastradas do regulado — tente de novo em instantes.');
    } else if (insp.codigo && Array.isArray(ativ) && ativ.length) {
      const cadastradas = new Set(ativ);
      if (insp.cnae && cnaeMap.has(insp.cnae) && !cadastradas.has(insp.cnae)) {
        add('f-cnae', `O CNAE ${insp.cnae} não consta nas atividades cadastradas deste regulado no CVS — escolha uma do cadastro.`);
      }
      const extrasFora = (insp.cnaesExtras || []).filter(c => cnaeMap.has(c) && !cadastradas.has(c));
      if (extrasFora.length) {
        add('f-cnae-extra', `Estes CNAEs extras não constam nas atividades cadastradas deste regulado no CVS: ${extrasFora.join(', ')}. Corrija ou exclua os códigos indicados.`);
      }
    }

    const fiscais = insp.fiscais || [];
    if (!fiscais.length) add('fiscais-linhas', 'Faltam os fiscais.');
    else if (ctx.usuarioEmail && !fiscais.some(f => f.email === ctx.usuarioEmail)) {
      add('fiscais-linhas', 'Inclua o fiscal logado na equipe da inspeção.');
    }
    const emails = fiscais.map(f => f.email).filter(Boolean);
    if (new Set(emails).size !== emails.length) add('fiscais-linhas', 'Um fiscal aparece duas vezes na lista.');
    return erros;
  }

  // ── Gravação ───────────────────────────────────────────────────────────
  // `existente`: doc insp360 quando é edição (null para nova inspeção).
  // Só cria/atualiza/apaga lançamentos editáveis (enviado/pendente); os
  // travados (homologado, fechado, recusado) ficam intocados e continuam
  // ligados à inspeção. Retorna { numero, criados, atualizados, removidos, preservados }.
  // Inspeção já DECIDIDA pelo gestor: algum lançamento dela foi homologado,
  // recusado ou fechado. Como no lançamento manual, depois da decisão o
  // fiscal não altera mais nada — nem os lançamentos decididos (rules) nem a
  // inspeção (que geraria lançamentos novos, p.ex. ao incluir CNAE ou fiscal,
  // num documento já homologado). Para corrigir, o gestor devolve o documento
  // à fila ("↩ Pendente" na Conferência) e a edição volta a ser possível.
  // Retorna o primeiro lançamento travado, ou null.
  async function lancamentoDecidido360(existente) {
    for (const id of ((existente && existente.lancamentos) || [])) {
      const atual = await window.db_getManualPorId(id);
      if (ehTravado(atual)) return atual;
    }
    return null;
  }
  function msgDecidida360(lanc) {
    const st = lanc.status === 'aceito' || lanc.status === 'homologado' ? 'homologada'
      : lanc.status === 'recusado' ? 'devolvida (recusada)' : 'fechada';
    return `Esta inspeção já foi ${st} pela gerência, então ela fica como está. ` +
      `Se precisar de algum ajuste, solicite à gerência para devolvê-la à conferência — aí ela volta a ficar editável.`;
  }

  // ── Duplicidade ─────────────────────────────────────────────────────────
  // Mesma inspeção = mesmo regulado + data + documento + nº do documento (nº
  // comparado sem espaços e sem diferença de caixa). Sem esta trava a mesma
  // visita podia ser salva duas vezes (dois nºs 360) e pontuar em dobro.
  // `numeroAtual`: a própria inspeção em edição não conta. Retorna a inspeção
  // já gravada que coincide, ou null.
  const _chaveNumDoc = (v) => String(v == null ? '' : v).replace(/\s+/g, '').toUpperCase();
  function insp360Duplicada(insp, lista, numeroAtual) {
    const num = _chaveNumDoc(insp.numeroDoc);
    for (const o of (lista || [])) {
      if (!o || (numeroAtual && o.numero === numeroAtual)) continue;
      if (String(o.codigo || '') === String(insp.codigo || '') &&
          String(o.data || '') === String(insp.data || '') &&
          String(o.documento || '').trim() === String(insp.documento || '').trim() &&
          _chaveNumDoc(o.numero_documento) === num) return o;
    }
    return null;
  }
  function msgDuplicada360(o) {
    // Só o nº da inspeção: o autor gravado é o e-mail, que não deve aparecer na tela.
    return `Esta inspeção já consta no 360 (nº ${o.numero}): mesmo regulado, data, documento e nº do documento. ` +
      'Para corrigi-la, use "Editar" na inspeção já registrada, em vez de lançá-la novamente.';
  }

  // `herdarAutorizacao` (padrão true): as repetições 2..N do 3º fiscal herdam a
  // autorização da 1ª. As rules do Firestore só aceitam lançamento NOVO com a
  // marca se elas tiverem a regra de herança (VISA/firestore.rules,
  // lanc360AutorizacaoHerdada); sem ela, a tela regrava com false e essas
  // repetições aguardam a chefia (a decisão do documento as autoriza juntas).
  // `liberarTerceiro` (flag da Parametrização, app_config/terceiro_fiscal_auto):
  // o 3º fiscal em diante é gravado 'enviado' com `terceiro_liberacao:
  // 'automatica'` em vez de aguardar o "🔔 Autorizar". Sem `terceiro_autorizado`
  // — as rules não deixam o fiscal gravá-lo; a sessão do Administrador completa
  // a marca só dos que ficarem pendentes (liberarPendentesTerceiroFiscal).
  // Recusa de negócio: o texto é dirigido ao usuário e vai para a tela como
  // está (msgErro em js/utils.js só esconde erros técnicos).
  function erroNegocio360(msg) {
    const err = new Error(msg);
    err.negocio = true;
    return err;
  }

  async function salvarInspecao360({ insp, calc, existente, usuario, herdarAutorizacao = true, liberarTerceiro = false }) {
    if (existente) {
      const decidido = await lancamentoDecidido360(existente);
      if (decidido) throw erroNegocio360(msgDecidida360(decidido));
    }
    const jaLancadas = await window.db_getInsp360PorRegulado(String(insp.codigo || ''));
    const duplicada = insp360Duplicada(insp, jaLancadas, existente && existente.numero);
    if (duplicada) {
      const err = new Error(msgDuplicada360(duplicada));
      err.campo = 'f-numero-doc';
      throw err;
    }
    const [ano, mes] = String(insp.data).split('-').map(Number);
    const numero = existente ? existente.numero : await window.db_proximoNumeroInsp360(ano);
    const editores = calc.porFiscal.filter(f => f.eh360 && f.email).map(f => f.email);
    if (!editores.includes(usuario.email)) {
      throw erroNegocio360('Para salvar, o fiscal logado deve constar da equipe da inspeção.');
    }

    // Feriados municipais prontos antes de calcular a data de cada repetição.
    if (typeof window.carregarFeriadosMunicipais === 'function') await window.carregarFeriadosMunicipais();
    const criar = [], atualizar = [], remover = [], preservados = [];
    const alvosIds = new Set();
    // Meses em que há lançamento (repetições podem cair no mês seguinte).
    const mesesLanc = new Map([[`${ano}-${mes}`, { mes, ano }]]);
    // Duração da Inspeção: cada lançamento se repete `duracao` vezes (ids com
    // sufixo _r2.._r5). Reduzir a duração apaga as repetições que sobram.
    const duracao = duracaoInspecao360(insp);
    const liberacaoAuto = (data, atual) => {
      if (liberarTerceiro && data.status === 'pendente') {
        data.status = 'enviado';
        data.motivo_pendencia = null;
        data.terceiro_liberacao = 'automatica';
      } else if (data.status === 'pendente' && atual && atual.terceiro_liberacao === 'automatica') {
        data.terceiro_liberacao = null;          // flag desligada: volta a aguardar
      }
    };
    for (const f of calc.porFiscal) {
      if (!f.geraLancamento) continue;
      for (const l of f.lancamentos) {
        // Autorização do 3º fiscal na 1ª repetição (vigente para a equipe
        // atual): as repetições 2..5 são o MESMO documento de origem, com a
        // mesma equipe, e herdam a autorização em vez de voltar a aguardar.
        let autorizacaoRep1 = null;
        for (let rep = 1; rep <= duracao; rep++) {
          const id = window.db_insp360DocId(numero, f.email, l.alvo.cnae, rep);
          alvosIds.add(id);
          const data = montarDocLancamento360(numero, insp, calc, f, l, rep);
          mesesLanc.set(`${data.ano}-${data.mes}`, { mes: data.mes, ano: data.ano });
          const atual = existente ? await window.db_getManualPorId(id) : null;
          if (rep === 1) {
            if (atual && atual.terceiro_autorizado === true &&
                window.autorizacaoTerceiroVigente(atual, data.fiscais_participantes)) {
              autorizacaoRep1 = { id, doc: atual };
            }
          } else if (herdarAutorizacao && autorizacaoRep1 && data.status === 'pendente' &&
                     !(atual && atual.terceiro_autorizado === true)) {
            const src = autorizacaoRep1.doc;
            data.status = 'enviado';
            data.motivo_pendencia = null;
            data.terceiro_autorizado = true;
            data.terceiro_autorizado_em = src.terceiro_autorizado_em || new Date().toISOString();
            data.terceiro_autorizado_por = src.terceiro_autorizado_por || null;
            data.terceiro_autorizado_equipe = src.terceiro_autorizado_equipe ||
              (window.equipeChave ? window.equipeChave(data.fiscais_participantes) : null);
            data.terceiro_autorizado_revogado_em = null;
            data.terceiro_autorizado_herdado_de = autorizacaoRep1.id;
          }
          if (!atual) { liberacaoAuto(data, null); criar.push({ id, data }); }
          else if (ehTravado(atual)) preservados.push(atual);
          else {
            // 3º fiscal em diante já autorizado pelo gestor: regravar a inspeção
            // não o devolve para 'pendente' — desde que a EQUIPE seja a mesma que
            // o gestor autorizou. Fiscal incluído, trocado ou retirado revoga a
            // autorização e o lançamento volta a aguardar o gestor (RN-CNF-008).
            if (atual.terceiro_autorizado === true) {
              if (window.autorizacaoTerceiroVigente(atual, data.fiscais_participantes)) {
                if (data.status === 'pendente') {
                  data.status = 'enviado';
                  data.motivo_pendencia = null;
                }
              } else {
                data.terceiro_autorizado = false;
                data.terceiro_autorizado_equipe = null;
                data.terceiro_autorizado_revogado_em = new Date().toISOString();
                if (data.status === 'pendente') data.motivo_pendencia = window.MOTIVO_EQUIPE_ALTERADA;
              }
            }
            // Edição depois do envio: a Conferência confere esta revisão ao
            // decidir, para não homologar a versão que o gestor tinha na tela
            // antes da alteração do fiscal.
            liberacaoAuto(data, atual);
            data.revisao_fiscal = (Number(atual.revisao_fiscal) || 0) + 1;
            data.alterado_fiscal_em = new Date().toISOString();
            data.alterado_fiscal_por = usuario.email;
            atualizar.push({ id, data });
          }
        }
      }
    }
    for (const id of ((existente && existente.lancamentos) || [])) {
      if (alvosIds.has(id)) continue;
      const atual = await window.db_getManualPorId(id);
      if (!atual) continue;                       // já não existe (ex.: apagado por ocorrência)
      if (ehTravado(atual)) preservados.push(atual);
      else remover.push(id);
    }

    const lancamentos = [...alvosIds].filter(id => !preservados.some(p => p.id === id))
      .concat(preservados.map(p => p.id));
    const chaves = [...new Set([
      ...[...mesesLanc.values()].flatMap(m => editores.map(e => window.db_insp360ChaveListagem(m.mes, m.ano, e))),
      // Preserva a listagem para quem tinha lançamento travado nesta inspeção.
      ...preservados.map(p => window.db_insp360ChaveListagem(p.mes, p.ano, p.fiscal_email)),
    ])];
    const inspecao = {
      numero,
      codigo: String(insp.codigo || ''),
      razao: insp.razao || '',
      municipal: insp.municipal || '',
      data: insp.data, mes, ano,
      documento: String(insp.documento || '').trim(),
      numero_documento: insp.numeroDoc ? String(insp.numeroDoc).trim() : null,
      entregue: insp.entregue !== false,
      modalidade: MODALIDADE_360,
      os_numero: String(insp.osNumero || '').trim() || null,
      duracao,
      cnae: String(insp.cnae || '').trim(),
      cnaes_extras: (insp.cnaesExtras || []).filter(Boolean),
      link_360: link360Valido(insp.link360) ? String(insp.link360).trim() : null,
      fiscais: calc.porFiscal.map(f => ({ nome: f.nome, email: f.email || null, eh360: !!f.eh360 })),
      editores, chaves, lancamentos: [...new Set(lancamentos)],
      alterado_por: usuario.email,
      ...camposPdf360(insp),
    };
    if (!existente) inspecao.criado_por = usuario.email;

    await window.db_gravarInsp360({ inspecao, novaInspecao: !existente, criar, atualizar, remover });
    return {
      numero, mes, ano, criados: criar.length, atualizados: atualizar.length, removidos: remover.length, preservados,
      // Repetições que herdaram a autorização do 3º fiscal (ver herdarAutorizacao).
      herdados: criar.concat(atualizar).filter(x => x.data.terceiro_autorizado_herdado_de).length,
      // Lançamentos gravados agora (recebem o endereço do PDF depois do envio).
      idsEditaveis: criar.map(c => c.id).concat(atualizar.map(u => u.id)),
    };
  }

  // Documento lavrado que é entregue ao estabelecimento (pergunta "Documento
  // entregue?" ativa). Mesma regra do ícone 📭 (documentoExigeEntrega, utils.js).
  function insp360ExigeEntrega(documento, dataISO) {
    if (!documento) return false;
    const t = window.resolverTipoVisa(documento, 'média', dataISO);
    return window.documentoExigeEntrega(t.tipo_codigo);
  }

  // Exclusão: só quando nenhum lançamento da inspeção está travado.
  async function excluirInspecao360(existente) {
    const ids = [];
    for (const id of (existente.lancamentos || [])) {
      const atual = await window.db_getManualPorId(id);
      if (!atual) continue;
      if (ehTravado(atual)) {
        const sit = window.rotuloSituacao ? window.rotuloSituacao(atual.status).toLowerCase() : 'conferido';
        throw erroNegocio360(`O lançamento de ${atual.fiscal_nome || 'um dos fiscais da equipe'} já foi conferido pela gerência (${sit}); por isso, a inspeção não pode ser excluída. Em caso de dúvida, procure a gerência.`);
      }
      ids.push(id);
    }
    await window.db_excluirInsp360(existente.numero, ids);
    return ids.length;
  }

  window.MODALIDADE_360        = MODALIDADE_360;
  window.DOCUMENTOS_360        = DOCUMENTOS_360;
  window.MOTIVO_PENDENCIA_360  = MOTIVO_PENDENCIA_360;
  window.DATA_INICIO_360       = DATA_INICIO_360;
  window.DURACAO_MAX_360       = DURACAO_MAX_360;
  window.insp360OsValida       = osValida360;
  window.insp360Duracao        = duracaoInspecao360;
  window.insp360DuracaoPermitida = duracaoPermitida360;
  window.insp360DataRepeticao  = dataRepeticao360;
  window.insp360DatasRepeticoes = datasRepeticoes360;
  window.validarInspecao360        = validarInspecao360;
  window.insp360Duplicada          = insp360Duplicada;
  window.insp360EhTravado      = ehTravado;
  window.insp360LancamentoDecidido = lancamentoDecidido360;
  window.insp360MsgDecidida        = msgDecidida360;
  window.ehParticipante360     = ehParticipante360;
  window.insp360CarregarCnaeMap          = carregarCnaeMap;
  window.insp360CarregarIndiceRegulados  = carregarIndiceRegulados;
  window.insp360CarregarAtividadesRegulado = carregarAtividadesRegulado;
  window.insp360ResolverAreaRegulado     = resolverAreaRegulado;
  window.insp360MunicipalDoRegulado      = municipalDoRegulado;
  window.calcularInspecao360   = calcularInspecao360;
  window.insp360ExigeEntrega   = insp360ExigeEntrega;
  window.montarDocLancamento360 = montarDocLancamento360;
  window.salvarInspecao360     = salvarInspecao360;
  window.excluirInspecao360    = excluirInspecao360;
})();
