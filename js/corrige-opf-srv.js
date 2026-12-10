// js/corrige-opf-srv.js
// ─────────────────────────────────────────────────────────────────────────
// Correção pontual da transição CSV → Lançamento 360 (nov/2026).
//
// Na transição, fiscais lançaram OPERAÇÃO FISCAL (OPF, item 18) no mesmo dia de
// INSPEÇÃO (vistoria do CVS, SIM ou 360). OPF não soma com vistoria, e a
// vistoria do dia ficava zerada. A gerência decidiu converter essas OPF em
// SERVIÇOS TÉCNICOS (SRV, item 17, os mesmos 48 pontos), que convivem com
// vistoria — desde que o fiscal não tenha outro SRV (nem plantão) no dia.
//
// Converte também a OPF já HOMOLOGADA (aceito/homologado): o SRV fica
// homologado com a pontuação que deveria ter (48, com o fator 30h quando a
// regra está ativa). A vistoria do dia homologada ZERADA pela OPF recebe a
// pontuação que deveria ter tido: 360 e SIM direto aqui (pontos_nominal / 48);
// CVS fica marcada (`restaurar_pontos_opf_srv`) e a importação seguinte, que é
// quem sabe calcular os pontos do CNAE, grava pontos e pontos_homologado sem
// reabrir (js/visa-import.js). Competência fechada não é mexida. As demais
// aparecem na lista com o motivo. O fiscal não é notificado (decisão da
// gerência). Nenhuma observação é gravada no lançamento (pedido da gerência):
// a trilha fica em controle_anterior / convertido_*; a observação que as
// primeiras conversões gravaram é retirada pela própria página.
// Página: corrige-opf-srv.html (só o desenvolvedor — requireDev —, acesso só pela URL).
//
// Depende de js/utils.js (TIPOS_ATIVIDADE, TABELA_PONTUACAO, dispositivoLegal)
// e js/visa-import.js (ehOpfManual, ehVistoriaQualquer,
// ehAtividadeDiaInteiroManual, conflitamDiaInteiro).
// ─────────────────────────────────────────────────────────────────────────

(function () {
  'use strict';

  const STATUS_HOMOLOGADOS = ['aceito', 'homologado'];
  // Texto que as primeiras conversões anexavam em `obs` — hoje só é RETIRADO.
  const OBS_CONVERSAO =
    'Convertido de Operação fiscal para Serviços técnicos (correção da transição 360).';
  // Vistoria do SIM: pontuação fixa de 48 (SIM_PONTOS do antigo js/sim-import.js, item 1; SIM aposentado na v1.59.0).
  const PONTOS_VISTORIA_SIM = 48;
  const RE_ZERADO_OPF = /opera[çc][ãa]o fiscal/i;

  const _chave = (email, data) => `${email || ''}|${data || ''}`;
  const _ehHomologado = (m) => !!m && (STATUS_HOMOLOGADOS.includes(m.status) || m.pontos_homologado != null);
  // Homologado que a revalidação reabriu por incompatibilidade (o conflito
  // OPF × vistoria do dia): volta a "enviado" sem pontos_homologado, guardando
  // a homologação anterior. Para esta correção conta como homologado.
  const _reabertoPeloConflito = (m) => !!m && m.status === 'enviado' &&
    m.reaberto_tipo === 'incompatibilidade' && m.reaberto_pontos_homologado_anterior != null;
  const _decidido = (m) => _ehHomologado(m) || _reabertoPeloConflito(m);
  // Campos dos alertas 🔄 (reabertura) e ⚠️ (pontuação zerada) — js/utils.js.
  const LIMPA_REABERTURA = {
    reaberto_tipo: null, reaberto_motivo: null, reaberto_diff: null,
    reaberto_em: null, reaberto_pontos_homologado_anterior: null,
  };
  const _fator30h = (email, regra30h) =>
    (regra30h && window.ehFiscal30h && window.ehFiscal30h(email)) ? window.FATOR_30H : 1;
  const _round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  // Vistoria homologada (ou reaberta pelo conflito) que ficou com 0 por causa
  // da OPF do dia.
  function vistoriaZeradaPelaOpf(v) {
    return !!v && (STATUS_HOMOLOGADOS.includes(v.status) || _reabertoPeloConflito(v)) &&
      (Number(v.pontos) || 0) === 0 &&
      RE_ZERADO_OPF.test(String(v.zerado_motivo || '')) && v.restaurar_pontos_opf_srv !== true;
  }

  // Classifica cada OPF manual que caiu em dia de inspeção do mesmo fiscal.
  //   todos:    lançamentos do mês (db_getManuaisTodos)
  //   fechados: Set de e-mails com a competência fechada
  // Retorna [{ opf, vistorias, acao: 'converter'|'manter', motivo, homologada,
  // restaurar }] em ordem de fiscal e data; `restaurar` = vistorias homologadas
  // zeradas pela OPF que recebem a pontuação devida. OPF sem inspeção no dia
  // não entra na lista.
  function classificarOpfEmDiaDeInspecao(todos, fechados) {
    const lista = Array.isArray(todos) ? todos : [];
    const fech = fechados instanceof Set ? fechados : new Set(fechados || []);

    const vistoriasPorDia = new Map();
    const diaInteiroPorDia = new Map();
    const relAltaDias = new Set();
    for (const m of lista) {
      if (!m || !m.data) continue;
      const k = _chave(m.fiscal_email, m.data);
      if (window.ehVistoriaQualquer(m) && m.status !== 'recusado') {
        if (!vistoriasPorDia.has(k)) vistoriasPorDia.set(k, []);
        vistoriasPorDia.get(k).push(m);
      }
      if (window.ehRelAltaImportada && window.ehRelAltaImportada(m) && m.status !== 'recusado') relAltaDias.add(k);
      if (window.ehAtividadeDiaInteiroManual(m)) {
        if (!diaInteiroPorDia.has(k)) diaInteiroPorDia.set(k, []);
        diaInteiroPorDia.get(k).push(m);
      }
    }

    const opfs = lista
      .filter(m => m && m.data && window.ehOpfManual(m) && vistoriasPorDia.has(_chave(m.fiscal_email, m.data)))
      .sort((a, b) =>
        String(a.fiscal_nome || a.fiscal_email || '').localeCompare(String(b.fiscal_nome || b.fiscal_email || '')) ||
        String(a.data).localeCompare(String(b.data)) ||
        String(a.controle || a.id).localeCompare(String(b.controle || b.id)));

    // Dias em que uma OPF já vai virar SRV nesta rodada: uma segunda OPF do
    // mesmo dia não pode virar outro SRV (SRV só uma vez por dia).
    const srvNaRodada = new Set();
    const out = [];
    for (const opf of opfs) {
      const k = _chave(opf.fiscal_email, opf.data);
      const vistorias = vistoriasPorDia.get(k) || [];
      const dataBR = window.fmtData ? window.fmtData(opf.data) : opf.data;
      let acao = 'converter', motivo = 'Operação fiscal → Serviços técnicos';

      const conflitos = (diaInteiroPorDia.get(k) || [])
        .filter(o => o.id !== opf.id && window.conflitamDiaInteiro('SRV', o.tipo_codigo));

      const homologada = _decidido(opf);
      if (homologada) {
        motivo = _reabertoPeloConflito(opf)
          ? 'Operação fiscal → Serviços técnicos (reaberta pelo conflito: volta a homologada)'
          : 'Operação fiscal → Serviços técnicos (homologada: SRV fica homologado)';
      }

      if (opf.status === 'fechado' || fech.has(opf.fiscal_email)) {
        acao = 'manter'; motivo = 'competência fechada';
      } else if (conflitos.some(o => o.tipo_codigo === 'SRV') || srvNaRodada.has(k)) {
        acao = 'manter'; motivo = `já existe Serviço técnico em ${dataBR}`;
      } else if (conflitos.some(o => o.tipo_codigo === 'PLT')) {
        acao = 'manter'; motivo = `há Plantão fiscal em ${dataBR}`;
      } else if (conflitos.length) {
        acao = 'manter'; motivo = `há outra atividade de dia inteiro em ${dataBR}`;
      }
      if (acao === 'converter') srvNaRodada.add(k);
      // Com relatório técnico de alta no dia a vistoria continua não cumulativa
      // (item 13): não há o que devolver.
      const restaurar = acao === 'converter' && !relAltaDias.has(k)
        ? vistorias.filter(vistoriaZeradaPelaOpf) : [];
      out.push({ opf, vistorias, acao, motivo, homologada, restaurar });
    }
    return out;
  }

  // Vistorias homologadas ainda zeradas pela OPF num dia em que a OPF JÁ virou
  // SRV (convertida numa rodada anterior desta página, antes de ela corrigir
  // as homologadas). Sem OPF ativa e sem relatório técnico de alta no dia.
  function vistoriasPendentesDeRestauro(todos, fechados) {
    const lista = Array.isArray(todos) ? todos : [];
    const fech = fechados instanceof Set ? fechados : new Set(fechados || []);
    const opfDias = new Set(), convDias = new Set(), relAltaDias = new Set();
    for (const m of lista) {
      if (!m || !m.data || m.status === 'recusado') continue;
      const k = _chave(m.fiscal_email, m.data);
      if (window.ehOpfManual(m)) opfDias.add(k);
      if (m.tipo_codigo === 'SRV' && m.convertido_de === 'OPF') convDias.add(k);
      if (window.ehRelAltaImportada && window.ehRelAltaImportada(m)) relAltaDias.add(k);
    }
    return lista.filter(v => {
      if (!v || !v.data || !window.ehVistoriaQualquer(v) || !vistoriaZeradaPelaOpf(v)) return false;
      if (fech.has(v.fiscal_email)) return false;
      const k = _chave(v.fiscal_email, v.data);
      return convDias.has(k) && !opfDias.has(k) && !relAltaDias.has(k);
    }).sort((a, b) =>
      String(a.fiscal_nome || a.fiscal_email || '').localeCompare(String(b.fiscal_nome || b.fiscal_email || '')) ||
      String(a.data).localeCompare(String(b.data)));
  }

  // Próximo controle SRV-AAAA-MM-NNN do fiscal, sem colidir com os existentes
  // (mesma forma do gerarControle de lancamento.html). `usados` é atualizado.
  function proximoControleSrv(todos, email, mes, ano, usados) {
    const mm = String(mes).padStart(2, '0');
    const prefixo = `SRV-${ano}-${mm}-`;
    const doFiscal = (todos || []).filter(m => m && m.fiscal_email === email);
    for (const m of doFiscal) if (m.controle) usados.add(`${email}|${m.controle}`);
    let seq = doFiscal.filter(m => m.tipo_codigo === 'SRV').length + 1;
    let controle;
    do {
      controle = prefixo + String(seq).padStart(3, '0');
      seq++;
    } while (usados.has(`${email}|${controle}`));
    usados.add(`${email}|${controle}`);
    return controle;
  }

  // Retira de `obs` a observação que as primeiras conversões anexavam.
  function obsSemConversao(obs) {
    const txt = String(obs || '');
    if (!txt.includes(OBS_CONVERSAO)) return txt.trim();
    return txt.split(OBS_CONVERSAO).join('')
      .replace(/\s*—\s*$/, '').replace(/^\s*—\s*/, '').trim();
  }

  // Lançamentos já convertidos que ainda trazem a observação (exceto fechados).
  function comObsConversao(todos) {
    return (todos || []).filter(m => m && m.status !== 'fechado' &&
      String(m.obs || '').includes(OBS_CONVERSAO));
  }

  // Campos gravados na conversão. A OPF homologada vira SRV homologado com a
  // pontuação do item (48 × fator 30h, quando aplicável); a reaberta pelo
  // conflito volta a homologada. Os alertas de reabertura/zeragem são limpos.
  // Status da não decidida fica como está.
  function montarPatchConversao(opf, controle, por, regra30h) {
    const tipo = (window.TIPOS_ATIVIDADE || []).find(t => t.codigo === 'SRV') || {};
    const item = (tipo.itensPontuacao && tipo.itensPontuacao[0]) || 14;
    const linha = (window.TABELA_PONTUACAO || []).find(r => r.item === item) || {};
    const pontos = opf.pontos != null && Number(opf.pontos) > 0 ? Number(opf.pontos) : (linha.pontos || 48);
    const patch = {
      tipo_id: tipo.id != null ? tipo.id : 9,
      tipo_codigo: 'SRV',
      tipo_nome: tipo.nome || 'Serviços técnicos requisitados pela chefia',
      item_pontuacao: item,
      complexidade: linha.complexidade || '—',
      dispositivo_legal: window.dispositivoLegal ? window.dispositivoLegal(item, pontos, false) : null,
      pontos,
      controle,
      controle_anterior: opf.controle || null,
      convertido_de: 'OPF',
      convertido_em: new Date().toISOString(),
      convertido_por: por || null,
    };
    if (String(opf.obs || '').includes(OBS_CONVERSAO)) patch.obs = obsSemConversao(opf.obs) || null;
    if (_decidido(opf)) {
      const reaberta = _reabertoPeloConflito(opf);
      if (reaberta) patch.status = 'aceito';
      patch.pontos_homologado = _round2(pontos * _fator30h(opf.fiscal_email, regra30h));
      patch.convertido_pontos_homologado_anterior = reaberta
        ? opf.reaberto_pontos_homologado_anterior
        : (opf.pontos_homologado === undefined ? null : opf.pontos_homologado);
    }
    if (opf.reaberto_tipo === 'incompatibilidade') Object.assign(patch, LIMPA_REABERTURA);
    if (opf.zerado_motivo) patch.zerado_motivo = null;
    return patch;
  }

  // Pontuação devida à vistoria homologada zerada pela OPF.
  //   { modo: 'direto', patch }     — 360 (pontos_nominal) e SIM (48)
  //   { modo: 'importacao', patch } — CVS: marca para a importação seguinte
  //   null                          — sem como saber a pontuação (não mexe)
  function montarPatchRestauroVistoria(v, por, regra30h) {
    const reaberta = _reabertoPeloConflito(v);
    const trilha = {
      restaurado_opf_srv_em: new Date().toISOString(),
      restaurado_opf_srv_por: por || null,
      restaurado_pontos_homologado_anterior: reaberta
        ? v.reaberto_pontos_homologado_anterior
        : (v.pontos_homologado === undefined ? null : v.pontos_homologado),
    };
    const fator = _fator30h(v.fiscal_email, regra30h);
    if (v.origem === 'insp360' || v.origem === 'sim_csv') {
      const nominal = v.origem === 'insp360' ? Number(v.pontos_nominal) || 0 : PONTOS_VISTORIA_SIM;
      if (nominal <= 0) return null;
      const item = v.item_pontuacao != null ? v.item_pontuacao : 1;
      return { modo: 'direto', pontos: nominal, patch: Object.assign({
        pontos: nominal,
        pontos_homologado: _round2(nominal * fator),
        zerado_motivo: null,
        dispositivo_legal: (v.origem === 'insp360' && v.dispositivo_legal_nominal) ||
          (window.dispositivoLegal ? window.dispositivoLegal(item, nominal, false) : (v.dispositivo_legal || null)),
      }, reaberta ? { status: 'aceito' } : {}, LIMPA_REABERTURA, trilha) };
    }
    if (v.origem === 'visa_csv') {
      // Os alertas e o status a importação acerta junto com os pontos.
      return { modo: 'importacao', pontos: null, patch: Object.assign({
        restaurar_pontos_opf_srv: true,
        restaurar_fator_opf_srv: fator,
      }, trilha) };
    }
    return null;
  }

  window.classificarOpfEmDiaDeInspecao = classificarOpfEmDiaDeInspecao;
  window.proximoControleSrv            = proximoControleSrv;
  window.montarPatchConversao          = montarPatchConversao;
  window.montarPatchRestauroVistoria   = montarPatchRestauroVistoria;
  window.vistoriaZeradaPelaOpf         = vistoriaZeradaPelaOpf;
  window.vistoriasPendentesDeRestauro  = vistoriasPendentesDeRestauro;
  window.obsSemConversao               = obsSemConversao;
  window.comObsConversao               = comObsConversao;
  window.OBS_CONVERSAO_OPF_SRV         = OBS_CONVERSAO;
})();
