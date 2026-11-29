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
// Só converte OPF ainda NÃO decidida pela chefia (rascunho/enviado/pendente,
// sem pontos homologados) e de competência não fechada; as demais aparecem na
// lista com o motivo. O fiscal não é notificado (decisão da gerência).
// Página: corrige-opf-srv.html (Administrador, acesso só pela URL).
//
// Depende de js/utils.js (TIPOS_ATIVIDADE, TABELA_PONTUACAO, dispositivoLegal)
// e js/visa-import.js (ehOpfManual, ehVistoriaQualquer,
// ehAtividadeDiaInteiroManual, conflitamDiaInteiro).
// ─────────────────────────────────────────────────────────────────────────

(function () {
  'use strict';

  const STATUS_DECIDIDOS = ['aceito', 'homologado', 'fechado'];
  const OBS_CONVERSAO =
    'Convertido de Operação fiscal para Serviços técnicos (correção da transição 360).';

  const _chave = (email, data) => `${email || ''}|${data || ''}`;

  // Classifica cada OPF manual que caiu em dia de inspeção do mesmo fiscal.
  //   todos:    lançamentos do mês (db_getManuaisTodos)
  //   fechados: Set de e-mails com a competência fechada
  // Retorna [{ opf, vistorias, acao: 'converter'|'manter', motivo }], em ordem
  // de fiscal e data. OPF sem inspeção no dia não entra na lista.
  function classificarOpfEmDiaDeInspecao(todos, fechados) {
    const lista = Array.isArray(todos) ? todos : [];
    const fech = fechados instanceof Set ? fechados : new Set(fechados || []);

    const vistoriasPorDia = new Map();
    const diaInteiroPorDia = new Map();
    for (const m of lista) {
      if (!m || !m.data) continue;
      const k = _chave(m.fiscal_email, m.data);
      if (window.ehVistoriaQualquer(m) && m.status !== 'recusado') {
        if (!vistoriasPorDia.has(k)) vistoriasPorDia.set(k, []);
        vistoriasPorDia.get(k).push(m);
      }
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

      if (STATUS_DECIDIDOS.includes(opf.status) || opf.pontos_homologado != null) {
        acao = 'manter'; motivo = 'já homologada — decidir na Conferência';
      } else if (fech.has(opf.fiscal_email)) {
        acao = 'manter'; motivo = 'competência fechada';
      } else if (conflitos.some(o => o.tipo_codigo === 'SRV') || srvNaRodada.has(k)) {
        acao = 'manter'; motivo = `já existe Serviço técnico em ${dataBR}`;
      } else if (conflitos.some(o => o.tipo_codigo === 'PLT')) {
        acao = 'manter'; motivo = `há Plantão fiscal em ${dataBR}`;
      } else if (conflitos.length) {
        acao = 'manter'; motivo = `há outra atividade de dia inteiro em ${dataBR}`;
      }
      if (acao === 'converter') srvNaRodada.add(k);
      out.push({ opf, vistorias, acao, motivo });
    }
    return out;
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

  // Campos gravados na conversão. Pontos e status ficam como estão.
  function montarPatchConversao(opf, controle, por) {
    const tipo = (window.TIPOS_ATIVIDADE || []).find(t => t.codigo === 'SRV') || {};
    const item = (tipo.itensPontuacao && tipo.itensPontuacao[0]) || 14;
    const linha = (window.TABELA_PONTUACAO || []).find(r => r.item === item) || {};
    const pontos = opf.pontos != null ? Number(opf.pontos) : (linha.pontos || 48);
    const obsAnterior = String(opf.obs || '').trim();
    return {
      tipo_id: tipo.id != null ? tipo.id : 9,
      tipo_codigo: 'SRV',
      tipo_nome: tipo.nome || 'Serviços técnicos requisitados pela chefia',
      item_pontuacao: item,
      complexidade: linha.complexidade || '—',
      dispositivo_legal: window.dispositivoLegal ? window.dispositivoLegal(item, pontos, false) : null,
      controle,
      controle_anterior: opf.controle || null,
      convertido_de: 'OPF',
      convertido_em: new Date().toISOString(),
      convertido_por: por || null,
      obs: obsAnterior ? `${obsAnterior} — ${OBS_CONVERSAO}` : OBS_CONVERSAO,
    };
  }

  window.classificarOpfEmDiaDeInspecao = classificarOpfEmDiaDeInspecao;
  window.proximoControleSrv            = proximoControleSrv;
  window.montarPatchConversao          = montarPatchConversao;
  window.OBS_CONVERSAO_OPF_SRV         = OBS_CONVERSAO;
})();
