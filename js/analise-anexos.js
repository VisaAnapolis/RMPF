// js/analise-anexos.js — análise dos anexos dos lançamentos (coleção
// `manuais`, campos anexo_*): PDF × foto, faixas de tamanho, por competência,
// fiscal e tipo de atividade, maiores arquivos e prováveis repetidos.
// Página: analise-anexos.html (só o desenvolvedor — requireDev —, acesso só
// pela URL). Só lê o Firestore; nada é gravado nem baixado aqui (as
// miniaturas da página carregam direto do Storage, só as da amostra).
//
// Funciona no navegador (window.AnaliseAnexos) e no Node (testes:
// tests/analise-anexos.test.js).

(function (raiz) {
  'use strict';

  const EXT_IMAGEM = ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'heic', 'heif', 'gif'];
  const KB = 1024, MB = 1024 * 1024;
  // Faixas de tamanho (limite superior exclusivo).
  const FAIXAS = [
    { id: 'ate100k', rotulo: 'até 100 KB', max: 100 * KB },
    { id: 'ate300k', rotulo: '100–300 KB', max: 300 * KB },
    { id: 'ate500k', rotulo: '300–500 KB', max: 500 * KB },
    { id: 'ate1m', rotulo: '500 KB–1 MB', max: 1 * MB },
    { id: 'ate3m', rotulo: '1–3 MB', max: 3 * MB },
    { id: 'mais3m', rotulo: 'acima de 3 MB', max: Infinity },
  ];

  function extensao(nome) {
    const n = String(nome || '').toLowerCase().split('?')[0];
    const i = n.lastIndexOf('.');
    return i >= 0 ? n.slice(i + 1) : '';
  }

  // 'pdf' | 'foto' | 'outro', pela extensão do nome (ou do caminho).
  function tipoArquivo(nome, path) {
    const e = extensao(nome) || extensao(path);
    if (e === 'pdf') return 'pdf';
    if (EXT_IMAGEM.includes(e)) return 'foto';
    return 'outro';
  }

  function faixaDe(bytes) {
    return FAIXAS.find(f => bytes < f.max).id;
  }

  function competencia(m) {
    return m.mes && m.ano ? `${m.ano}-${String(m.mes).padStart(2, '0')}` : 's/comp';
  }

  // docs: [{ id, data }] da coleção `manuais` → um item por LANÇAMENTO com
  // anexo (é assim que o card da Parametrização conta).
  function normalizar(docs) {
    const itens = [];
    for (const d of docs || []) {
      const m = d.data || {};
      const bytes = Number(m.anexo_bytes) || 0;
      if (!bytes || !m.anexo_path) continue;
      const nome = m.anexo_nome || m.anexo_path.split('/').pop();
      itens.push({
        id: d.id, nome, path: m.anexo_path, url: m.anexo_url || '', bytes,
        tipo: tipoArquivo(nome, m.anexo_path),
        reduzida: /_reduzid[ao]\.(jpg|pdf)$/i.test(m.anexo_path),   // recompactada (foto) / recompactado (PDF)
        comp: competencia(m),
        fiscal: m.fiscal_nome || m.fiscal_email || '(sem fiscal)',
        atividade: m.tipo_codigo ? `${m.tipo_codigo} — ${m.tipo_nome || ''}`.trim() : (m.tipo_nome || '(sem tipo)'),
        data: m.data || '',
      });
    }
    return itens;
  }

  function mediana(nums) {
    if (!nums.length) return 0;
    const s = [...nums].sort((a, b) => a - b);
    const k = Math.floor(s.length / 2);
    return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2;
  }

  function estat(itens) {
    const b = itens.map(i => i.bytes);
    const total = b.reduce((s, x) => s + x, 0);
    return { count: itens.length, bytes: total, media: itens.length ? total / itens.length : 0,
      mediana: mediana(b), max: b.length ? Math.max(...b) : 0 };
  }

  function porTipo(itens) {
    const r = {};
    for (const t of ['pdf', 'foto', 'outro']) r[t] = estat(itens.filter(i => i.tipo === t));
    r.total = estat(itens);
    return r;
  }

  // { chave → { pdf: estat, foto: estat, outro: estat, total: estat } },
  // ordenado por bytes decrescente (ou pela chave, se ordenarPorChave).
  function agrupar(itens, campo, ordenarPorChave) {
    const g = new Map();
    for (const i of itens) {
      const k = i[campo];
      if (!g.has(k)) g.set(k, []);
      g.get(k).push(i);
    }
    const lista = [...g.entries()].map(([chave, its]) => ({ chave, ...porTipo(its) }));
    return ordenarPorChave
      ? lista.sort((a, b) => a.chave.localeCompare(b.chave))
      : lista.sort((a, b) => b.total.bytes - a.total.bytes);
  }

  function porFaixa(itens) {
    return FAIXAS.map(f => {
      const its = itens.filter(i => faixaDe(i.bytes) === f.id);
      return { ...f, pdf: estat(its.filter(i => i.tipo === 'pdf')), foto: estat(its.filter(i => i.tipo === 'foto')),
        total: estat(its) };
    });
  }

  function maiores(itens, n, tipo) {
    return itens.filter(i => !tipo || i.tipo === tipo).sort((a, b) => b.bytes - a.bytes).slice(0, n);
  }

  // Repetidos: (a) mesmo caminho em mais de um lançamento — o card conta o
  // arquivo uma vez para cada; (b) caminhos diferentes com o mesmo nome e o
  // mesmo tamanho — provável mesmo arquivo enviado de novo.
  function repetidos(itens) {
    const porPath = new Map(), porAssin = new Map();
    for (const i of itens) {
      (porPath.get(i.path) || porPath.set(i.path, []).get(i.path)).push(i);
      const a = `${i.nome.toLowerCase()}|${i.bytes}`;
      (porAssin.get(a) || porAssin.set(a, []).get(a)).push(i);
    }
    const mesmoArquivo = [...porPath.values()].filter(l => l.length > 1)
      .map(l => ({ path: l[0].path, nome: l[0].nome, bytes: l[0].bytes, vezes: l.length,
        excedente: l[0].bytes * (l.length - 1), comps: [...new Set(l.map(x => x.comp))] }))
      .sort((a, b) => b.excedente - a.excedente);
    const reenviados = [...porAssin.values()]
      .map(l => ({ l, paths: new Set(l.map(x => x.path)) }))
      .filter(x => x.paths.size > 1)
      .map(({ l, paths }) => ({ nome: l[0].nome, bytes: l[0].bytes, copias: paths.size,
        excedente: l[0].bytes * (paths.size - 1), comps: [...new Set(l.map(x => x.comp))] }))
      .sort((a, b) => b.excedente - a.excedente);
    const soma = l => l.reduce((s, x) => s + x.excedente, 0);
    return { mesmoArquivo, reenviados, excedenteMesmo: soma(mesmoArquivo), excedenteReenvio: soma(reenviados) };
  }

  // Amostra estável (sem Math.random): os n maiores + n espalhados pela
  // lista ordenada por tamanho (do menor ao maior), sem repetir.
  function amostra(itens, n) {
    const ord = [...itens].sort((a, b) => a.bytes - b.bytes);
    const top = ord.slice(-n).reverse();
    const resto = ord.slice(0, Math.max(0, ord.length - n));
    const espalhados = [];
    if (resto.length) {
      const passo = resto.length / Math.min(n, resto.length);
      for (let k = 0; k < Math.min(n, resto.length); k++) espalhados.push(resto[Math.floor(k * passo)]);
    }
    return { maiores: top, espalhados };
  }

  function fmtBytes(b) {
    b = Number(b) || 0;
    if (b < KB) return b + ' B';
    if (b < MB) return (b / KB).toFixed(0) + ' KB';
    if (b < 1024 * MB) return (b / MB).toFixed(1).replace('.', ',') + ' MB';
    return (b / (1024 * MB)).toFixed(2).replace('.', ',') + ' GB';
  }

  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  function rotuloComp(c) {
    const m = /^(\d{4})-(\d{2})$/.exec(c || '');
    return m ? `${MESES[Number(m[2]) - 1]}/${m[1].slice(2)}` : 'sem comp.';
  }

  // PDFs classificados no navegador (PdfEscaneado.analisar), por tipo de
  // atividade. `classes`: { [path]: {classe:'escaneado'|'texto'|'assinado'|'erro', paginas} }
  // — chave pelo caminho (arquivo usado por dois lançamentos é lido uma vez).
  // "comprimivel" = escaneado com ≥ minKbPag KB por página (o que a
  // recompactação e o envio comprimem).
  function porClassePdf(itens, classes, minKbPag) {
    const CLASSES = ['escaneado', 'texto', 'assinado', 'erro'];
    const nova = chave => {
      const l = { chave, comprimivel: { count: 0, bytes: 0 }, total: { count: 0, bytes: 0 } };
      CLASSES.forEach(c => { l[c] = { count: 0, bytes: 0 }; });
      return l;
    };
    const mapa = new Map();
    const geral = nova('Total');
    for (const i of itens || []) {
      if (i.tipo !== 'pdf') continue;
      const c = (classes || {})[i.path];
      if (!c || !CLASSES.includes(c.classe)) continue;
      if (!mapa.has(i.atividade)) mapa.set(i.atividade, nova(i.atividade));
      for (const l of [mapa.get(i.atividade), geral]) {
        l[c.classe].count++; l[c.classe].bytes += i.bytes;
        l.total.count++; l.total.bytes += i.bytes;
        if (c.classe === 'escaneado' && c.paginas > 0 && i.bytes / 1024 / c.paginas >= (minKbPag || 250)) {
          l.comprimivel.count++; l.comprimivel.bytes += i.bytes;
        }
      }
    }
    return { linhas: [...mapa.values()].sort((a, b) => b.total.bytes - a.total.bytes), total: geral };
  }

  const api = { FAIXAS, extensao, tipoArquivo, faixaDe, normalizar, mediana, estat, porTipo, agrupar,
    porFaixa, maiores, repetidos, amostra, fmtBytes, rotuloComp, porClassePdf };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.AnaliseAnexos = api;
})(typeof window !== 'undefined' ? window : globalThis);
