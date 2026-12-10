// js/diagnostico-360.js
// Diagnóstico completo do Lançamento 360 (implantação da digitação, dez/2026).
// Página: diagnostico-360.html (só o desenvolvedor — requireDev —, acesso só
// pela URL, fora do menu). SOMENTE LEITURA — nada é gravado no Firestore.
//
// Para cada inspeção `insp360/{numero}` confere TODAS as regras do 360
// (docs/lancamento-360.md) e devolve um checklist por regra. Cada achado traz
// o necessário para um script de correção: id do documento, campo, valor
// gravado, valor esperado e o tipo de correção sugerida (`correcao`):
//   atualizar_campo   — gravar `esperado` em `campo` do doc indicado
//   excluir_lancamento — apagar o lançamento de `manuais`
//   regravar_inspecao — abrir no 360 e salvar de novo (recria lançamentos)
//   revalidar_mes     — rodar a revalidação do mês (sessão de administrador)
//   revisar           — decisão humana (gestor/fiscal); não automatizável
// O relatório sai em Markdown (leitura) e JSON (entrada de script).
(function () {
  'use strict';

  const DATA_INICIO_DIAGNOSTICO_360 = '2026-12-01';   // início da digitação em produção
  const VERSAO_DIAGNOSTICO = '2';

  const REGRAS = [
    ['INS-01', 'Regulado informado'],
    ['INS-02', 'Data da visita (formato, início do lançamento manual, mês/ano, não futura)'],
    ['INS-03', 'Documento lavrado no catálogo do 360'],
    ['INS-04', 'Nº do documento preenchido'],
    ['INS-05', 'Documento entregue coerente com o tipo'],
    ['INS-06', 'CNAEs na tabela de competência'],
    ['INS-07', 'CNAEs no cadastro de atividades do regulado'],
    ['INS-08', 'Fiscais (ao menos um, sem repetição, autor na lista)'],
    ['INS-09', 'Fiscais do lançamento manual do 360 × cadastro de usuários'],
    ['INS-10', 'Editores e chaves de listagem'],
    ['INS-11', 'Modalidade "TRANSIÇÃO 360"'],
    ['INS-12', 'Duplicidade 360 × 360 (mesmo regulado e dia)'],
    ['INS-13', 'Mesma visita vinda do CVS (par CVS×360)'],
    ['LAN-01', 'Lista da inspeção × lançamentos gravados'],
    ['LAN-02', 'Quantidade: fiscais-360 × CNAEs (recálculo)'],
    ['LAN-03', 'Campos gravados × recálculo (campo a campo)'],
    ['LAN-04', 'Sem marca de importação do CVS (visa_controle)'],
    ['LAN-05', 'Status (1º/2º enviado; 3º em diante pendente até autorizar)'],
    ['LAN-06', 'Pontuação × pontuação de referência (redução só com motivo)'],
    ['LAN-07', 'Regras do dia do fiscal (plantão, escala, relatório de alta, ocorrência; operação fiscal só com a não cumulatividade ativada na Parametrização)'],
    ['LAN-08', 'Homologação coerente com o status'],
    ['LAN-09', 'Mesmo fiscal + CNAE repetido'],
  ];
  const NOME_REGRA = new Map(REGRAS);

  // Campos do lançamento comparados com montarDocLancamento360 (recálculo
  // nominal). Os "de tabela" dependem do cnae.csv/área de HOJE: divergência
  // vira ⚠️ (pode ser a tabela que mudou); os demais, 🚨.
  const CAMPOS_TABELA = new Set(['complexidade', 'item_pontuacao', 'tipo_id', 'tipo_codigo',
    'cnae_origem', 'pontos_nominal', 'dispositivo_legal_nominal', 'visa_area']);
  const CAMPOS_LANC = ['controle', 'fiscal_email', 'mes', 'ano', 'data', 'tipo_id', 'tipo_codigo',
    'item_pontuacao', 'complexidade', 'motivo_os', 'os_numero', 'prazo_os', 'fora_do_prazo',
    'documento', 'numero', 'doc_nao_entregue', 'origem', 'insp360_numero', 'insp360_editores',
    'visa_cnae', 'cnae_origem', 'codigo', 'razao', 'visa_area', 'qtd_fiscais',
    'fiscais_participantes', 'pontos_nominal', 'dispositivo_legal_nominal'];

  const DECIDIDOS = ['aceito', 'homologado', 'fechado', 'recusado'];
  const _num = (v) => (v == null || v === '' || isNaN(Number(v))) ? null : Number(v);
  const _r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const _low = (s) => String(s || '').trim().toLowerCase();
  // Duração da Inspeção: a mesma dupla fiscal × CNAE aparece uma vez em cada
  // dia de inspeção (1..duração) — só é duplicidade no mesmo dia de inspeção.
  const _chave = (email, cnae, rep) => `${_low(email)}|${String(cnae || '')}|${Number(rep) > 1 ? Number(rep) : 1}`;
  const _travado = (l) => DECIDIDOS.includes(l && l.status);
  const _normDoc = (s) => String(s || '').replace(/\s+/g, '').toUpperCase();
  const _nomeL = (l) => l.fiscal_nome || l.fiscal_email || '—';

  function _iguais(campo, a, b) {
    const nulo = (v) => v === undefined || v === null || v === '';
    if (nulo(a) && nulo(b)) return true;
    if (campo === 'insp360_editores') {
      const x = (a || []).map(_low).sort(), y = (b || []).map(_low).sort();
      return JSON.stringify(x) === JSON.stringify(y);
    }
    if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a || null) === JSON.stringify(b || null);
    if (typeof a === 'number' || typeof b === 'number') {
      return _num(a) != null && _num(b) != null && _r2(a) === _r2(b);
    }
    if (typeof a === 'boolean' || typeof b === 'boolean') return !!a === !!b;
    return String(a) === String(b);
  }

  // Data (BRT) de um Timestamp do Firestore / Date / ISO.
  function _isoBRT(t) {
    const d = t && t.toDate ? t.toDate() : (t ? new Date(t) : null);
    if (!d || isNaN(d)) return null;
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(d);
    return p;   // AAAA-MM-DD
  }

  // Formulário do 360 a partir do doc insp360 (entrada de calcularInspecao360
  // e montarDocLancamento360).
  function formDaInspecao(insp) {
    return {
      codigo: insp.codigo, razao: insp.razao, municipal: insp.municipal || '',
      data: insp.data, osNumero: insp.os_numero || '', documento: insp.documento, numeroDoc: insp.numero_documento,
      duracao: insp.duracao || 1,
      entregue: insp.entregue !== false,
      cnae: insp.cnae, cnaesExtras: insp.cnaes_extras || [],
      fiscais: insp.fiscais || [],
    };
  }

  // ── Diagnóstico de UMA inspeção ─────────────────────────────────────────
  // ctx: {
  //   insp, lancs,                  // doc insp360 + manuais com insp360_numero
  //   calc,                         // calcularInspecao360 nominal (ou null)
  //   dia: Map(email → { calc, diaCoberto, erro }),   // regras do dia por fiscal-360
  //   outras360, cvs,               // insp360 e manuais do mesmo regulado
  //   atividades,                   // [{subclasse}] | [] (sem cadastro) | null (falhou)
  //   usuarios: Map(email → usuario) | null,
  //   cnaeMap, documentos360, dataInicio360, exigeEntrega(doc, data)
  // }
  function diagnosticarInsp360(ctx) {
    const insp = ctx.insp;
    const lancs = ctx.lancs || [];
    const numero = insp.numero || insp.id;
    const res = new Map(REGRAS.map(([c]) => [c, []]));
    const achar = (regra, nivel, texto, extra) => res.get(regra).push({ nivel, texto, ...(extra || {}) });
    const docInsp = { colecao: 'insp360', doc_id: numero };
    const docLanc = (l) => ({ colecao: 'manuais', doc_id: l.id, fiscal: _nomeL(l), cnae: l.visa_cnae || null });
    const fiscaisInsp = insp.fiscais || [];

    // INS-01 Regulado
    if (!String(insp.codigo || '').trim()) achar('INS-01', 'erro', 'Inspeção sem código de regulado.', { ...docInsp, campo: 'codigo', correcao: 'revisar' });
    else if (!String(insp.razao || '').trim()) achar('INS-01', 'warn', 'Regulado sem razão social gravada.', { ...docInsp, campo: 'razao', correcao: 'regravar_inspecao' });

    // INS-02 Data
    const data = String(insp.data || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
      achar('INS-02', 'erro', `Data da visita inválida: "${data}".`, { ...docInsp, campo: 'data', gravado: data, correcao: 'revisar' });
    } else {
      const [a, m] = data.split('-').map(Number);
      if (data < (ctx.dataInicio360 || '2026-11-03')) {
        achar('INS-02', 'erro', `Visita em ${data}, antes do início do lançamento manual do 360 (${ctx.dataInicio360}).`, { ...docInsp, campo: 'data', gravado: data, correcao: 'revisar' });
      }
      if (Number(insp.mes) !== m || Number(insp.ano) !== a) {
        achar('INS-02', 'erro', `mes/ano gravados (${insp.mes}/${insp.ano}) não batem com a data ${data}.`,
          { ...docInsp, campo: 'mes,ano', gravado: `${insp.mes}/${insp.ano}`, esperado: `${m}/${a}`, correcao: 'atualizar_campo' });
      }
      const criado = _isoBRT(insp.criado_em);
      if (criado && data > criado) {
        achar('INS-02', 'erro', `Visita (${data}) posterior ao dia da gravação (${criado}): data no futuro.`, { ...docInsp, campo: 'data', gravado: data, correcao: 'revisar' });
      }
    }

    // INS-03 Documento
    const docs360 = ctx.documentos360 || [];
    if (!insp.documento) achar('INS-03', 'erro', 'Sem documento lavrado.', { ...docInsp, campo: 'documento', correcao: 'revisar' });
    else if (docs360.length && !docs360.includes(insp.documento)) {
      achar('INS-03', 'erro', `Documento "${insp.documento}" fora do catálogo do 360 (Orientação Sanitária e Prorrogação saíram).`,
        { ...docInsp, campo: 'documento', gravado: insp.documento, correcao: 'revisar' });
    }

    // INS-04 Nº do documento
    if (!String(insp.numero_documento || '').trim()) {
      achar('INS-04', 'erro', 'Sem nº do documento lavrado (obrigatório em todo documento).', { ...docInsp, campo: 'numero_documento', correcao: 'revisar' });
    }

    // INS-05 Entregue
    const exige = ctx.exigeEntrega ? ctx.exigeEntrega(insp.documento, insp.data) : null;
    if (exige === false && insp.entregue === false) {
      achar('INS-05', 'erro', `"${insp.documento}" não pergunta entrega ("Não se aplica"), mas foi gravado como não entregue.`,
        { ...docInsp, campo: 'entregue', gravado: false, esperado: true, correcao: 'atualizar_campo' });
    }
    if (exige === true && typeof insp.entregue !== 'boolean') {
      achar('INS-05', 'erro', 'Documento entregue sem resposta (sim/não).', { ...docInsp, campo: 'entregue', gravado: insp.entregue ?? null, correcao: 'revisar' });
    }
    if (insp.entregue === false) {
      for (const l of lancs) {
        if (l.doc_nao_entregue !== true) {
          achar('INS-05', 'erro', `Inspeção não entregue, mas o lançamento não tem a marca 📭.`,
            { ...docLanc(l), campo: 'doc_nao_entregue', gravado: l.doc_nao_entregue ?? null, esperado: true, correcao: 'atualizar_campo' });
        }
      }
    }

    // INS-06 / INS-07 CNAEs
    const cnaeMap = ctx.cnaeMap || new Map();
    const cnaesGravados = [...new Set(lancs.map(l => l.visa_cnae).filter(Boolean))];
    const cnaesDigitados = [...new Set([insp.cnae, ...(insp.cnaes_extras || [])]
      .map(c => String(c || '').trim()).filter(Boolean))];
    if (!String(insp.cnae || '').trim()) achar('INS-06', 'erro', 'Sem CNAE informado.', { ...docInsp, campo: 'cnae', correcao: 'revisar' });
    const semComp = cnaesDigitados.filter(c => cnaeMap.size && !cnaeMap.has(c));
    if (semComp.length) {
      achar('INS-06', 'erro', `CNAE fora da tabela de competência da vigilância: ${semComp.join(', ')}.`,
        { ...docInsp, campo: 'cnae/cnaes_extras', gravado: semComp, correcao: 'revisar' });
    }
    const atividades = ctx.atividades;
    if (atividades === null || atividades === undefined) {
      achar('INS-07', 'warn', 'Cadastro de atividades do regulado (data/reg) não pôde ser lido: CNAEs não conferidos.', { ...docInsp, correcao: 'revisar' });
    } else if (!atividades.length) {
      achar('INS-07', 'info', 'Regulado sem atividade cadastrada no CVS: vale só a tabela de competência (como no CVS).');
    } else {
      const cad = new Set(atividades.map(a => String(a.subclasse || a || '').trim()));
      const fora = [...new Set([...cnaesDigitados, ...cnaesGravados])].filter(c => !cad.has(c));
      if (fora.length) {
        achar('INS-07', 'erro', `CNAE fora do cadastro de atividades do regulado: ${fora.join(', ')} ` +
          `(cadastro: ${[...cad].join(', ')}). O 360 não deveria aceitar — ou o cadastro mudou depois.`,
          { ...docInsp, campo: 'cnae/cnaes_extras', gravado: fora, esperado: [...cad], correcao: 'revisar' });
      }
    }

    // INS-08 Fiscais
    if (!fiscaisInsp.length) achar('INS-08', 'erro', 'Inspeção sem fiscais.', { ...docInsp, campo: 'fiscais', correcao: 'revisar' });
    const emails = fiscaisInsp.map(f => _low(f.email)).filter(Boolean);
    const nomes = fiscaisInsp.map(f => _low(f.nome)).filter(Boolean);
    if (new Set(emails).size !== emails.length || new Set(nomes).size !== nomes.length) {
      achar('INS-08', 'erro', 'Fiscal repetido na lista da inspeção.', { ...docInsp, campo: 'fiscais', gravado: fiscaisInsp.map(f => f.nome), correcao: 'revisar' });
    }
    if (insp.criado_por && !emails.includes(_low(insp.criado_por))) {
      achar('INS-08', 'warn', `Quem gravou (${insp.criado_por}) não está entre os fiscais da inspeção.`, { ...docInsp, campo: 'criado_por', correcao: 'revisar' });
    }
    if (insp.alterado_por && insp.alterado_por !== insp.criado_por && !emails.includes(_low(insp.alterado_por))) {
      achar('INS-08', 'info', `Última alteração por ${insp.alterado_por}, que não está entre os fiscais (administrador?).`);
    }

    // INS-09 Participantes 360 × usuarios
    if (ctx.usuarios) {
      for (const f of fiscaisInsp) {
        const u = f.email ? ctx.usuarios.get(_low(f.email)) : null;
        if (!f.email) {
          achar('INS-09', 'info', `${f.nome}: sem e-mail na inspeção (não localizado no cadastro) — não gera lançamento no 360.`);
          continue;
        }
        if (!u) { achar('INS-09', 'warn', `${f.nome} (${f.email}) não encontrado em usuarios.`, { ...docInsp, correcao: 'revisar' }); continue; }
        const part = u.transicao360 === true && u.ativo !== false;
        if (f.eh360 && !part) {
          achar('INS-09', 'warn', `${f.nome} gravado como participante 360, mas hoje não está marcado (ou está inativo) na Administração.`,
            { ...docInsp, campo: 'fiscais.eh360', fiscal: f.nome, gravado: true, esperado: false, correcao: 'revisar' });
        }
        if (!f.eh360 && part) {
          achar('INS-09', 'warn', `${f.nome} é participante 360 hoje, mas foi gravado como não-360 — ficou sem lançamento nesta inspeção ` +
            '(marcado depois do salvamento?). Regravar a inspeção cria os lançamentos dele.',
            { ...docInsp, campo: 'fiscais.eh360', fiscal: f.nome, gravado: false, esperado: true, correcao: 'regravar_inspecao' });
        }
      }
    }

    // INS-10 Editores e chaves
    const edEsperado = fiscaisInsp.filter(f => f.eh360 && f.email).map(f => _low(f.email)).sort();
    const edGravado = (insp.editores || []).map(_low).sort();
    if (JSON.stringify(edEsperado) !== JSON.stringify(edGravado)) {
      achar('INS-10', 'erro', `editores gravados (fiscais com permissão de edição) [${edGravado.join(', ')}] ≠ fiscais-360 da inspeção [${edEsperado.join(', ')}].`,
        { ...docInsp, campo: 'editores', gravado: insp.editores || [], esperado: edEsperado, correcao: 'atualizar_campo' });
    }
    if (/^\d{4}-\d{2}/.test(data)) {
      const pref = data.slice(0, 7);
      const chaves = new Set((insp.chaves || []).map(_low));
      const faltaChave = edEsperado.filter(e => !chaves.has(`${pref}|${e}`));
      if (faltaChave.length) {
        achar('INS-10', 'erro', `Chave de listagem ausente para ${faltaChave.join(', ')} — a inspeção não aparece em "Minhas inspeções 360" desse fiscal.`,
          { ...docInsp, campo: 'chaves', gravado: insp.chaves || [], esperado: faltaChave.map(e => `${pref}|${e}`), correcao: 'atualizar_campo' });
      }
    }

    // INS-11 Modalidade
    if (insp.modalidade !== 'TRANSIÇÃO 360') {
      achar('INS-11', 'erro', `Modalidade gravada "${insp.modalidade || '—'}".`,
        { ...docInsp, campo: 'modalidade', gravado: insp.modalidade ?? null, esperado: 'TRANSIÇÃO 360', correcao: 'atualizar_campo' });
    }

    // INS-12 Duplicidade 360×360
    for (const o of (ctx.outras360 || [])) {
      if ((o.numero || o.id) === numero || o.data !== insp.data) continue;
      const mesmoDoc = _normDoc(o.documento) === _normDoc(insp.documento) &&
        _normDoc(o.numero_documento) === _normDoc(insp.numero_documento);
      const comum = (o.fiscais || []).filter(f => f.email && emails.includes(_low(f.email))).map(f => f.nome);
      achar('INS-12', mesmoDoc ? 'erro' : 'warn',
        `Outra inspeção 360 do mesmo regulado no mesmo dia: ${o.numero || o.id} (${o.documento || '—'} nº ${o.numero_documento || '—'}` +
        (comum.length ? `; fiscais em comum: ${comum.join(', ')}` : '') + '). ' +
        (mesmoDoc ? 'Mesmo documento e nº — duplicidade de lançamento.' : 'Documentos diferentes: pode ser legítimo (dois documentos na visita).'),
        { ...docInsp, outra: o.numero || o.id, correcao: mesmoDoc ? 'revisar' : null });
    }

    // INS-13 Par CVS×360 (esperado na transição — só informa)
    const cvsDia = (ctx.cvs || []).filter(m => m.origem === 'visa_csv' && m.data === insp.data && m.status !== 'recusado');
    if (cvsDia.length) {
      const ctrls = [...new Set(cvsDia.map(m => m.visa_controle || m.controle).filter(Boolean))];
      const homolog360 = lancs.some(l => ['aceito', 'homologado', 'fechado'].includes(l.status));
      const homologCvs = cvsDia.some(m => ['aceito', 'homologado', 'fechado'].includes(m.status));
      achar('INS-13', homolog360 && homologCvs ? 'erro' : 'info',
        `A mesma visita também veio do CVS (controle ${ctrls.join(', ') || '—'}; ${cvsDia.length} lançamento(s) não recusado(s)). ` +
        (homolog360 && homologCvs ? 'CVS e 360 homologados ao mesmo tempo — pontuação em dobro; devolver um dos dois.'
          : 'Esperado na transição: a gerência homologa um e devolve o outro.'),
        { cvs_controles: ctrls, correcao: homolog360 && homologCvs ? 'revisar' : null });
    }

    // LAN-01 Lista × manuais
    const listados = new Set(insp.lancamentos || []);
    const existentes = new Set(lancs.map(l => l.id));
    for (const id of listados) {
      if (!existentes.has(id)) {
        achar('LAN-01', 'warn', `Lançamento ${id} listado na inspeção, mas não consta dos lançamentos gravados (excluído pela revalidação — dia de ocorrência — ou gravação incompleta).`,
          { ...docInsp, campo: 'lancamentos', gravado: id, correcao: 'revisar' });
      }
    }
    for (const l of lancs) {
      if (!listados.has(l.id)) {
        achar('LAN-01', 'erro', `Lançamento de ${_nomeL(l)} · CNAE ${l.visa_cnae || '—'} tem este nº 360 mas não consta da lista da inspeção (órfão).`,
          { ...docLanc(l), correcao: _travado(l) ? 'revisar' : 'excluir_lancamento' });
      }
    }

    // LAN-09 Fiscal + CNAE repetido
    const porChave = new Map();
    for (const l of lancs) {
      const k = _chave(l.fiscal_email, l.visa_cnae, l.insp360_repeticao);
      porChave.set(k, (porChave.get(k) || []).concat(l));
    }
    for (const [k, ls] of porChave) {
      if (ls.length > 1) {
        achar('LAN-09', 'erro', `Mesmo fiscal e CNAE lançados ${ls.length}× (${k}): ${ls.map(l => l.id).join(', ')}.`,
          { colecao: 'manuais', doc_ids: ls.map(l => l.id), correcao: 'revisar' });
      }
    }

    // LAN-02 / LAN-03 Recálculo nominal
    const calc = ctx.calc;
    const esperado = new Map();
    if (calc) {
      const form = formDaInspecao(insp);
      for (const f of (calc.porFiscal || [])) {
        if (!f.geraLancamento) continue;
        for (const l of f.lancamentos) {
          const dur = window.insp360Duracao ? window.insp360Duracao(form) : 1;
          for (let rep = 1; rep <= dur; rep++) {
            let doc = null;
            try { doc = window.montarDocLancamento360 ? window.montarDocLancamento360(numero, form, calc, f, l, rep) : null; } catch (_) {}
            esperado.set(_chave(f.email, l.alvo.cnae, rep), { fiscal: f, l, doc, rep });
          }
        }
      }
      for (const [k, e] of esperado) {
        if (!porChave.has(k)) {
          achar('LAN-02', 'erro', `Falta o lançamento de ${e.fiscal.nome} no CNAE ${e.l.alvo.cnae}${e.rep > 1 ? ' — dia de inspeção ' + e.rep : ''} (${_r2(e.l.pontos_nominal).toFixed(2)} pts nominais).`,
            { colecao: 'manuais', doc_id: window.db_insp360DocId ? window.db_insp360DocId(numero, e.fiscal.email, e.l.alvo.cnae, e.rep) : null,
              fiscal: e.fiscal.nome, cnae: e.l.alvo.cnae, esperado: e.doc, correcao: 'regravar_inspecao' });
        }
      }
      for (const l of lancs) {
        const e = esperado.get(_chave(l.fiscal_email, l.visa_cnae, l.insp360_repeticao));
        if (!e) {
          achar('LAN-02', 'erro', `${_nomeL(l)} · CNAE ${l.visa_cnae || '—'} está gravado, mas o recálculo não o gera ` +
            '(fora da competência, teto de 48, extra desconsiderado ou fiscal fora do 360).',
            { ...docLanc(l), correcao: _travado(l) ? 'revisar' : 'regravar_inspecao' });
          continue;
        }
        if (!e.doc) continue;
        for (const campo of CAMPOS_LANC) {
          const g = l[campo], x = e.doc[campo];
          if (_iguais(campo, g, x)) continue;
          // Lançamento antigo sem pontos_nominal: vale o `pontos` (sem regra do dia).
          if (campo === 'pontos_nominal' && (g === undefined || g === null) && _iguais(campo, l.pontos, x)) continue;
          if (campo === 'dispositivo_legal_nominal' && (g === undefined || g === null)) continue;
          const nivel = CAMPOS_TABELA.has(campo) ? 'warn' : 'erro';
          achar('LAN-03', nivel, `${_nomeL(l)} · CNAE ${l.visa_cnae}: ${campo} gravado ${JSON.stringify(g ?? null)}, recálculo ${JSON.stringify(x ?? null)}` +
            (nivel === 'warn' ? ' (depende da tabela de hoje)' : '') + '.',
            { ...docLanc(l), campo, gravado: g ?? null, esperado: x ?? null,
              correcao: _travado(l) ? 'revisar' : (nivel === 'warn' ? 'revisar' : 'atualizar_campo') });
        }
      }
    } else {
      achar('LAN-02', 'warn', 'Recálculo indisponível — quantidade e campos não conferidos.', { correcao: 'revisar' });
    }

    // LAN-04 visa_controle
    for (const l of lancs) {
      if (l.visa_controle) {
        achar('LAN-04', 'erro', `${_nomeL(l)} · CNAE ${l.visa_cnae}: tem visa_controle "${l.visa_controle}" (seria agrupado como CVS na Conferência).`,
          { ...docLanc(l), campo: 'visa_controle', gravado: l.visa_controle, esperado: null, correcao: 'atualizar_campo' });
      }
      if (l.origem !== 'insp360') {
        achar('LAN-04', 'erro', `${_nomeL(l)}: origem "${l.origem}" num lançamento do 360.`,
          { ...docLanc(l), campo: 'origem', gravado: l.origem ?? null, esperado: 'insp360', correcao: 'atualizar_campo' });
      }
    }

    // LAN-05 Status
    const nomesAtuais = fiscaisInsp.map(f => f.nome);
    for (const l of lancs) {
      if (_travado(l)) continue;           // decidido pelo gestor
      const idx = fiscaisInsp.findIndex(f => _low(f.email) === _low(l.fiscal_email));
      if (idx < 0) {
        achar('LAN-05', 'erro', `${_nomeL(l)} tem lançamento, mas não está na lista de fiscais da inspeção.`,
          { ...docLanc(l), correcao: 'excluir_lancamento' });
        continue;
      }
      // Liberação automática do 3º fiscal (Parametrização) vale como autorização.
      const autorizado = (l.terceiro_autorizado === true &&
        (window.autorizacaoTerceiroVigente ? window.autorizacaoTerceiroVigente(l, nomesAtuais) : true)) ||
        (l.terceiro_liberacao === 'automatica' && l.status === 'enviado');
      const st = idx >= 2 && !autorizado ? 'pendente' : 'enviado';
      if (l.status !== st) {
        achar('LAN-05', 'erro', `${_nomeL(l)} (${idx + 1}º fiscal) · CNAE ${l.visa_cnae}: status "${l.status}", esperado "${st}"` +
          (idx >= 2 ? (autorizado ? (l.terceiro_liberacao ? ' (3º liberado automaticamente)' : ' (3º autorizado pela gerência)') : ' (3º em diante aguarda "🔔 Autorizar")') : '') + '.',
          { ...docLanc(l), campo: 'status', gravado: l.status ?? null, esperado: st, correcao: 'atualizar_campo' });
      }
      if (st === 'pendente' && !l.motivo_pendencia) {
        achar('LAN-05', 'warn', `${_nomeL(l)}: pendente sem motivo da pendência (motivo_pendencia).`,
          { ...docLanc(l), campo: 'motivo_pendencia', gravado: null, esperado: window.MOTIVO_PENDENCIA_360 || null, correcao: 'atualizar_campo' });
      }
    }

    // LAN-05 (informativo): 3º fiscal em diante — quem depende do "🔔 Autorizar".
    // Os pontos existem, mas não somam em "Enviados" enquanto pendentes.
    for (let idx = 2; idx < fiscaisInsp.length; idx++) {
      const f = fiscaisInsp[idx];
      const dele = lancs.filter(l => _low(l.fiscal_email) === _low(f.email));
      if (!dele.length) continue;
      const pend = dele.filter(l => l.status === 'pendente');
      const soma = _r2(pend.reduce((t, l) => t + (Number(l.pontos) || 0), 0));
      if (pend.length) {
        achar('LAN-05', 'info', `${f.nome} (${idx + 1}º fiscal): ${pend.length} lançamento(s), ${soma.toFixed(2)} pts aguardando ` +
          '"🔔 Autorizar" na Conferência — os pontos estão corretos, mas não somam em "Enviados" até a autorização ' +
          '(vale para todos os pendentes desta inspeção).');
      } else if (dele.some(l => l.terceiro_liberacao)) {
        achar('LAN-05', 'info', `${f.nome} (${idx + 1}º fiscal): liberado automaticamente (Parametrização › inspeção com mais de dois fiscais).`);
      } else if (dele.some(l => l.terceiro_autorizado === true)) {
        achar('LAN-05', 'info', `${f.nome} (${idx + 1}º fiscal): já autorizado pela gerência.`);
      }
    }

    // LAN-06 Pontos × nominal
    for (const l of lancs) {
      const nom = _num(l.pontos_nominal), pts = _num(l.pontos);
      if (pts == null) {
        achar('LAN-06', 'erro', `${_nomeL(l)} · CNAE ${l.visa_cnae}: sem pontos.`, { ...docLanc(l), campo: 'pontos', correcao: 'revisar' });
        continue;
      }
      if (nom == null) {
        achar('LAN-06', 'warn', `${_nomeL(l)} · CNAE ${l.visa_cnae}: sem pontuação de referência (pontos_nominal, gravado antes de o campo existir) — a revalidação não consegue restabelecer a pontuação.`,
          { ...docLanc(l), campo: 'pontos_nominal', gravado: null, esperado: esperado.get(_chave(l.fiscal_email, l.visa_cnae, l.insp360_repeticao))?.l.pontos_nominal ?? null,
            correcao: _travado(l) ? 'revisar' : 'atualizar_campo' });
        continue;
      }
      if (pts > nom + 0.001) {
        achar('LAN-06', 'erro', `${_nomeL(l)} · CNAE ${l.visa_cnae}: pontuação ${pts.toFixed(2)} acima da referência ${nom.toFixed(2)}.`,
          { ...docLanc(l), campo: 'pontos', gravado: pts, esperado: nom, correcao: _travado(l) ? 'revisar' : 'atualizar_campo' });
      } else if (pts < nom - 0.001 && !l.zerado_motivo) {
        achar('LAN-06', 'erro', `${_nomeL(l)} · CNAE ${l.visa_cnae}: ${pts.toFixed(2)} de ${nom.toFixed(2)} pontos sem motivo gravado (zerado_motivo).`,
          { ...docLanc(l), campo: 'zerado_motivo', gravado: null, correcao: 'revalidar_mes' });
      } else if (pts < nom - 0.001) {
        achar('LAN-06', 'info', `${_nomeL(l)} · CNAE ${l.visa_cnae}: ${pts.toFixed(2)} de ${nom.toFixed(2)} pts — ${l.zerado_motivo}.`);
      }
    }

    // LAN-07 Regras do dia (estado REAL de cada fiscal-360: lançamentos, escala, ocorrências)
    const dia = ctx.dia || new Map();
    for (const l of lancs) {
      const d = dia.get(_low(l.fiscal_email));
      if (!d) continue;
      if (d.erro) {
        achar('LAN-07', 'warn', `${_nomeL(l)}: regras do dia não conferidas (${d.erro}).`, { ...docLanc(l), correcao: 'revisar' });
        continue;
      }
      if (d.diaCoberto) {
        achar('LAN-07', _travado(l) ? 'warn' : 'erro',
          `${_nomeL(l)} · CNAE ${l.visa_cnae}: o dia ${insp.data} está coberto por ocorrência aceita do fiscal (afastamento) — ` +
          (_travado(l) ? 'lançamento já decidido; a revalidação reabre o homologado.' : 'o lançamento não deveria existir (a revalidação o exclui).'),
          { ...docLanc(l), correcao: _travado(l) ? 'revisar' : 'revalidar_mes' });
        continue;
      }
      const f = (d.calc && d.calc.porFiscal || []).find(x => _low(x.email) === _low(l.fiscal_email));
      const e = f && f.lancamentos.find(x => String(x.alvo.cnae) === String(l.visa_cnae));
      if (!e) continue;
      if (_r2(e.pontos) !== _r2(l.pontos)) {
        achar('LAN-07', _travado(l) ? 'warn' : 'erro',
          `${_nomeL(l)} · CNAE ${l.visa_cnae}: gravado ${_r2(l.pontos).toFixed(2)} pts, com as regras do dia de hoje seriam ${_r2(e.pontos).toFixed(2)}` +
          (e.zeradoMotivo ? ` (${e.zeradoMotivo})` : ' (conflito do dia deixou de existir)') +
          (_travado(l) ? ' — já decidido pela gerência.' : ' — a revalidação do mês deve ajustar.'),
          { ...docLanc(l), campo: 'pontos', gravado: _num(l.pontos), esperado: _r2(e.pontos),
            esperado_zerado_motivo: e.zeradoMotivo || null, correcao: _travado(l) ? 'revisar' : 'revalidar_mes' });
      }
    }

    // LAN-08 Homologação × status
    for (const l of lancs) {
      const hom = _num(l.pontos_homologado);
      if (hom != null && !['aceito', 'homologado', 'fechado'].includes(l.status)) {
        achar('LAN-08', 'erro', `${_nomeL(l)} · CNAE ${l.visa_cnae}: pontos_homologado ${hom.toFixed(2)} com status "${l.status}".`,
          { ...docLanc(l), campo: 'pontos_homologado', gravado: hom, esperado: null, correcao: 'revisar' });
      }
      if (hom == null && ['aceito', 'homologado'].includes(l.status)) {
        achar('LAN-08', 'warn', `${_nomeL(l)} · CNAE ${l.visa_cnae}: homologado sem pontuação homologada (pontos_homologado).`,
          { ...docLanc(l), campo: 'pontos_homologado', gravado: null, correcao: 'revisar' });
      }
    }

    // ── Consolidação ──
    const regras = REGRAS.map(([codigo, nome]) => {
      const achados = res.get(codigo);
      const nivel = achados.some(a => a.nivel === 'erro') ? 'erro'
        : achados.some(a => a.nivel === 'warn') ? 'warn'
        : achados.some(a => a.nivel === 'info') ? 'info' : 'ok';
      return { codigo, nome, nivel, achados };
    });
    const nivelMax = regras.some(r => r.nivel === 'erro') ? 'erro' : regras.some(r => r.nivel === 'warn') ? 'warn' : 'ok';

    // Por que N lançamentos (linguagem simples).
    const fiscaisComLanc = [...new Set(lancs.map(l => _low(l.fiscal_email)))];
    const extras = cnaesGravados.filter(c => c !== insp.cnae);
    let explicacao = `Um único registro (nº ${numero}) gerou ${lancs.length} lançamento(s): ` +
      `${fiscaisComLanc.length} fiscal(is) do 360 × ${cnaesGravados.length} CNAE(s)` +
      (Number(insp.duracao) > 1 ? ` × ${Number(insp.duracao)} dias de inspeção (execução prevista em ${Number(insp.duracao)} dias úteis, conforme procedimento específico; OS ${insp.os_numero || '—'})` : '');
    if (cnaesGravados.length) {
      explicacao += ` — ${cnaesGravados.includes(insp.cnae) ? '1 CNAE informado' : 'o CNAE informado não gerou lançamento'}` +
        (extras.length ? ` + ${extras.length} CNAE(s) adicional(is) incluído(s) pelo fiscal em "CNAEs extras"` : '');
    }
    explicacao += '. Mesmo padrão da importação do CVS: um lançamento por fiscal × CNAE, todos com o mesmo nº de controle.';
    if (fiscaisInsp.length >= 2) {
      explicacao += ` Equipe de ${fiscaisInsp.length} fiscais: média/baixa reduzida (dupla/trio — 12→9, 6→3); alta não reduz.`;
    }
    if (calc && (calc.naoLancados || []).length) explicacao += ` Não couberam no teto de 48: ${calc.naoLancados.join(', ')}.`;
    if (calc && (calc.extrasDesconsiderados || []).length) explicacao += ` Extras desconsiderados (não é vistoria): ${calc.extrasDesconsiderados.join(', ')}.`;

    const porFiscal = new Map();
    for (const l of lancs) {
      const k = _low(l.fiscal_email);
      const posicao = fiscaisInsp.findIndex(f => _low(f.email) === k) + 1;   // 1º, 2º, 3º… (0 = fora da lista)
      const p = porFiscal.get(k) || { nome: _nomeL(l), email: k, posicao, n: 0, pontos: 0, pendentes: 0 };
      p.n++;
      if (l.status === 'pendente') p.pendentes += Number(l.pontos) || 0;
      else if (l.status !== 'recusado') p.pontos += Number(l.pontos) || 0;
      porFiscal.set(k, p);
    }
    return {
      numero, data: insp.data, codigo: insp.codigo || '', razao: insp.razao || '',
      documento: insp.documento || '', numero_documento: insp.numero_documento || '',
      criado_por: insp.criado_por || '', criado_em: _isoBRT(insp.criado_em),
      explicacao, regras, nivelMax,
      porFiscal: [...porFiscal.values()].map(p => ({ ...p, pontos: _r2(p.pontos), pendentes: _r2(p.pendentes) })),
      lancamentos: lancs.map(l => ({
        id: l.id, fiscal: _nomeL(l), fiscal_email: l.fiscal_email, cnae: l.visa_cnae, cnae_origem: l.cnae_origem,
        complexidade: l.complexidade, pontos: _num(l.pontos), pontos_nominal: _num(l.pontos_nominal),
        pontos_homologado: _num(l.pontos_homologado), status: l.status, zerado_motivo: l.zerado_motivo || null,
        revisao_fiscal: Number(l.revisao_fiscal) || 0,
      })),
    };
  }

  // ── Relatórios ──────────────────────────────────────────────────────────
  const ICONE = { erro: '🚨', warn: '⚠️', info: 'ℹ️', ok: '✅' };

  function _totais(resultados) {
    const t = { inspecoes: resultados.length, lancamentos: 0, ok: 0, warn: 0, erro: 0, porRegra: {}, porCorrecao: {} };
    for (const r of resultados) {
      t.lancamentos += r.lancamentos.length;
      t[r.nivelMax]++;
      for (const g of r.regras) {
        for (const a of g.achados) {
          if (a.nivel !== 'erro' && a.nivel !== 'warn') continue;
          t.porRegra[g.codigo] = (t.porRegra[g.codigo] || 0) + 1;
          if (a.correcao) t.porCorrecao[a.correcao] = (t.porCorrecao[a.correcao] || 0) + 1;
        }
      }
    }
    return t;
  }

  // Soma por fiscal no período (enviados × aguardando autorização).
  function _resumoFiscais(resultados) {
    const m = new Map();
    for (const r of resultados) {
      for (const p of r.porFiscal) {
        const f = m.get(p.email) || { nome: p.nome, email: p.email, insp: 0, n: 0, pontos: 0, pendentes: 0 };
        f.insp++; f.n += p.n; f.pontos = _r2(f.pontos + p.pontos); f.pendentes = _r2(f.pendentes + p.pendentes);
        m.set(p.email, f);
      }
    }
    return [...m.values()].sort((a, b) => (b.pontos + b.pendentes) - (a.pontos + a.pendentes) || a.nome.localeCompare(b.nome));
  }

  function relatorioMarkdown(resultados, meta) {
    const t = _totais(resultados);
    const L = [];
    L.push(`# Diagnóstico do Lançamento 360`);
    L.push('');
    L.push(`- Gerado em: ${meta.gerado_em} (Brasília) por ${meta.usuario || '—'} · RMPF v${meta.versao_app || '—'} · diagnóstico v${VERSAO_DIAGNOSTICO}`);
    L.push(`- Filtro: ${meta.filtro}`);
    L.push(`- Inspeções: ${t.inspecoes} · Lançamentos: ${t.lancamentos} · ✅ ${t.ok} · ⚠️ ${t.warn} · 🚨 ${t.erro}`);
    L.push('');
    const fiscais = _resumoFiscais(resultados);
    if (fiscais.length) {
      L.push('## Resumo por fiscal');
      L.push('');
      L.push('| Fiscal | Inspeções | Lançamentos | Enviados | Aguardando autorização |');
      L.push('|---|---:|---:|---:|---|');
      for (const f of fiscais) {
        L.push(`| ${f.nome} | ${f.insp} | ${f.n} | ${f.pontos.toFixed(2)} | ` +
          (f.pendentes ? `⏳ ${f.pendentes.toFixed(2)} (3º fiscal — 🔔 Autorizar na Conferência)` : '—') + ' |');
      }
      L.push('');
      L.push('"Enviados" não inclui o 3º fiscal em diante enquanto pendente: os pontos dele existem e ' +
        'passam a contar depois do "🔔 Autorizar" na Conferência.');
      L.push('');
    }
    L.push('## Achados por regra (⚠️ + 🚨)');
    L.push('');
    L.push('| Regra | Descrição | Achados |');
    L.push('|---|---|---:|');
    for (const [c, n] of REGRAS) L.push(`| ${c} | ${n} | ${t.porRegra[c] || 0} |`);
    L.push('');
    if (Object.keys(t.porCorrecao).length) {
      L.push('## Correções sugeridas');
      L.push('');
      for (const [c, n] of Object.entries(t.porCorrecao)) L.push(`- \`${c}\`: ${n}`);
      L.push('');
    }
    L.push('## Inspeções');
    for (const r of resultados) {
      L.push('');
      L.push(`### ${ICONE[r.nivelMax]} ${r.numero} — visita ${r.data}`);
      L.push('');
      L.push(`- Regulado: ${r.codigo} — ${r.razao}`);
      L.push(`- Documento: ${r.documento} nº ${r.numero_documento} · gravado em ${r.criado_em || '—'} por ${r.criado_por || '—'}`);
      L.push(`- ${r.explicacao}`);
      for (const p of r.porFiscal) {
        L.push(`- ${p.posicao ? p.posicao + 'º ' : ''}${p.nome}: ${p.pontos.toFixed(2)} pts enviados` +
          (p.pendentes ? ` · ⏳ ${p.pendentes.toFixed(2)} aguardando "🔔 Autorizar"` : '') + ` (${p.n} lanç.)`);
      }
      L.push('');
      L.push('| Fiscal | CNAE | Orig. | Compl. | Pontos | Referência | Status | Rev. | id |');
      L.push('|---|---|---|---|---:|---:|---|---:|---|');
      for (const l of r.lancamentos) {
        L.push(`| ${l.fiscal} | ${l.cnae || '—'} | ${l.cnae_origem || '—'} | ${l.complexidade || '—'} | ` +
          `${l.pontos != null ? l.pontos.toFixed(2) : '—'} | ${l.pontos_nominal != null ? l.pontos_nominal.toFixed(2) : '—'} | ` +
          `${l.status || '—'}${l.pontos_homologado != null ? ' (hom. ' + l.pontos_homologado.toFixed(2) + ')' : ''} | ${l.revisao_fiscal} | \`${l.id}\` |`);
      }
      L.push('');
      for (const g of r.regras) {
        if (g.nivel === 'ok') { L.push(`- ✅ ${g.codigo} ${g.nome}`); continue; }
        L.push(`- ${ICONE[g.nivel]} ${g.codigo} ${g.nome}`);
        for (const a of g.achados) {
          L.push(`  - ${ICONE[a.nivel]} ${a.texto}` +
            (a.doc_id ? ` [${a.colecao}/${a.doc_id}${a.campo ? ' · ' + a.campo : ''}]` : '') +
            (a.correcao ? ` → \`${a.correcao}\`` : ''));
        }
      }
    }
    return L.join('\n') + '\n';
  }

  // JSON para script de correção: totais + resultados + lista plana de
  // achados corrigíveis (⚠️/🚨 com `correcao`).
  function relatorioJson(resultados, meta) {
    const correcoes = [];
    for (const r of resultados) {
      for (const g of r.regras) {
        for (const a of g.achados) {
          if ((a.nivel === 'erro' || a.nivel === 'warn') && a.correcao) {
            correcoes.push({ inspecao: r.numero, regra: g.codigo, nivel: a.nivel, ...a });
          }
        }
      }
    }
    return { meta: { ...meta, versao_diagnostico: VERSAO_DIAGNOSTICO }, totais: _totais(resultados),
      fiscais: _resumoFiscais(resultados), correcoes, inspecoes: resultados };
  }

  const api = { diagnosticarInsp360, relatorioMarkdown, relatorioJson, formDaInspecao, REGRAS, resumoFiscais: _resumoFiscais };
  window.DATA_INICIO_DIAGNOSTICO_360 = DATA_INICIO_DIAGNOSTICO_360;
  window.REGRAS_DIAGNOSTICO_360 = REGRAS;
  window.diagnosticarInsp360 = diagnosticarInsp360;
  window.relatorioDiag360Markdown = relatorioMarkdown;
  window.relatorioDiag360Json = relatorioJson;
  window.diag360ResumoFiscais = _resumoFiscais;
  window.diag360FormDaInspecao = formDaInspecao;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
