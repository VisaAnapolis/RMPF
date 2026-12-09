// js/pdf-escaneado.js — reconhece PDF escaneado (páginas só com imagem, sem
// texto) e gera uma cópia mais leve dele no navegador.
//
// Por quê: a análise de 09/12/2026 (analise-anexos.html, nov/2026) mostrou os
// PDFs com 79–94% do volume dos anexos do RMPF, e os maiores eram digitalizações
// (8,2 MB em 2 páginas — 4,1 MB por página). Um PDF "de verdade" (gerado pelo
// sistema, Word, navegador) tem dezenas de KB por página.
//
// Regras:
//   - escaneado = nenhuma das 3 primeiras páginas tem texto extraível;
//   - PDF ASSINADO DIGITALMENTE (/ByteRange, /Type /Sig ou campo de
//     assinatura) NUNCA é alterado — regravar invalida a assinatura;
//   - só vale comprimir acima de 250 KB por página, e a cópia só substitui
//     o original se ficar ao menos 10% menor (mesma regra das fotos);
//   - compressão: cada página desenhada (pdf.js) com o lado maior em até
//     1600 px (~140 dpi numa A4), JPEG 0,70, remontada (jsPDF) no MESMO
//     tamanho de página do original; o resultado é relido e precisa ter o
//     mesmo número de páginas.
//
// Bibliotecas carregadas só quando precisa (CDN, as mesmas versões já usadas
// no RMPF): pdf.js 3.11.174 (igual a js/pdf360-assinaturas.js) e jsPDF 2.5.1.
// Sem rede/biblioteca, analisar()/comprimir() rejeitam — quem chama decide
// (o preparo segue com o PDF original).
//
// Funciona no navegador (window.PdfEscaneado) e no Node (testes:
// tests/pdf-escaneado.test.js, só as partes puras).

(function (raiz) {
  'use strict';

  const PDFJS_URL    = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  const JSPDF_URL    = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';

  const LADO_MAX_PDF      = 1600;   // px no lado maior da página desenhada
  const QUALIDADE_PDF     = 0.7;    // JPEG
  const MIN_KB_POR_PAGINA = 250;    // abaixo disso não vale comprimir
  const GANHO_MIN         = 0.10;   // cópia ≥10% menor para substituir
  const PAGINAS_TEXTO     = 3;      // páginas lidas para procurar texto
  const MIN_CARACTERES    = 10;     // menos que isso = "sem texto"

  // ── Partes puras ────────────────────────────────────────────────────────

  // Procura marcas de assinatura digital nos bytes crus do PDF. O dicionário
  // de assinatura (/ByteRange + /Contents) fica fora de fluxo comprimido para
  // poder ser verificado, então a busca direta o encontra.
  function pareceAssinado(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const marcas = ['/ByteRange', '/Type /Sig', '/Type/Sig'];
    const alvo = marcas.map(m => Array.from(m, c => c.charCodeAt(0)));
    for (let i = 0; i < u8.length; i++) {
      if (u8[i] !== 0x2F) continue;   // '/'
      for (const m of alvo) {
        if (i + m.length > u8.length) continue;
        let k = 1;
        while (k < m.length && u8[i + k] === m[k]) k++;
        if (k === m.length) {
          // "/Type /Sig" não pode ser "/Type /SigFieldLock" etc.: exige fim do nome.
          const prox = u8[i + k];
          if (m[m.length - 1] === 0x67 /* g */ && prox !== undefined && /[A-Za-z0-9]/.test(String.fromCharCode(prox))) continue;
          return true;
        }
      }
    }
    return false;
  }

  function kbPorPagina(bytes, paginas) {
    return paginas > 0 ? bytes / 1024 / paginas : bytes / 1024;
  }

  // O que fazer com um PDF já analisado: 'comprimir' ou 'manter' (+ motivo).
  function decidir(info) {
    const { escaneado, assinado, bytes, paginas } = info || {};
    if (assinado) return { acao: 'manter', motivo: 'assinado' };
    if (!escaneado) return { acao: 'manter', motivo: 'texto' };
    if (kbPorPagina(bytes || 0, paginas || 1) < MIN_KB_POR_PAGINA) return { acao: 'manter', motivo: 'leve' };
    return { acao: 'comprimir', motivo: 'escaneado' };
  }

  function vale(antes, depois) {
    return depois > 0 && depois <= antes * (1 - GANHO_MIN);
  }

  // Escala do desenho da página: lado maior em LADO_MAX_PDF px, sem passar
  // de 3× (página minúscula) nem ficar abaixo de 0,5×.
  function escalaPagina(larguraPt, alturaPt, ladoMax) {
    const maior = Math.max(larguraPt, alturaPt) || 1;
    return Math.min(3, Math.max(0.5, (ladoMax || LADO_MAX_PDF) / maior));
  }

  // ── Bibliotecas (só navegador) ──────────────────────────────────────────
  let _pdfjs = null, _jspdf = null;

  function carregarScript(url, pronto, nome) {
    return new Promise((ok, falha) => {
      const s = raiz.document.createElement('script');
      s.src = url;
      s.onload = () => { const lib = pronto(); lib ? ok(lib) : falha(new Error(nome + ' não carregou')); };
      s.onerror = () => falha(new Error('não foi possível carregar o ' + nome + ' — confira a internet'));
      raiz.document.head.appendChild(s);
    });
  }

  function carregarPdfJs() {
    if (raiz.pdfjsLib) {
      raiz.pdfjsLib.GlobalWorkerOptions.workerSrc = raiz.pdfjsLib.GlobalWorkerOptions.workerSrc || PDFJS_WORKER;
      return Promise.resolve(raiz.pdfjsLib);
    }
    if (!_pdfjs) {
      _pdfjs = carregarScript(PDFJS_URL, () => {
        if (raiz.pdfjsLib) raiz.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
        return raiz.pdfjsLib;
      }, 'leitor de PDF').catch(e => { _pdfjs = null; throw e; });
    }
    return _pdfjs;
  }

  function carregarJsPdf() {
    if (raiz.jspdf && raiz.jspdf.jsPDF) return Promise.resolve(raiz.jspdf.jsPDF);
    if (!_jspdf) {
      _jspdf = carregarScript(JSPDF_URL, () => raiz.jspdf && raiz.jspdf.jsPDF, 'gerador de PDF')
        .catch(e => { _jspdf = null; throw e; });
    }
    return _jspdf;
  }

  // O pdf.js pode transferir o buffer para o worker: sempre passa uma cópia.
  const copia = buf => new Uint8Array(buf instanceof Uint8Array ? buf.slice() : buf.slice(0));

  /**
   * @param {ArrayBuffer|Uint8Array} buf
   * @returns {Promise<{paginas:number, escaneado:boolean, assinado:boolean, caracteres:number, bytes:number}>}
   */
  async function analisar(buf) {
    const bytes = buf.byteLength;
    let assinado = pareceAssinado(buf instanceof Uint8Array ? buf : new Uint8Array(buf));
    const lib = await carregarPdfJs();
    const doc = await lib.getDocument({ data: copia(buf) }).promise;
    try {
      if (!assinado && typeof doc.getFieldObjects === 'function') {
        try {
          const campos = await doc.getFieldObjects();
          if (campos) assinado = Object.values(campos).some(lista => (lista || []).some(c => c && c.type === 'signature'));
        } catch (_) { /* sem formulário */ }
      }
      let caracteres = 0;
      const ate = Math.min(doc.numPages, PAGINAS_TEXTO);
      for (let p = 1; p <= ate; p++) {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        caracteres += tc.items.reduce((s, it) => s + String(it.str || '').replace(/\s+/g, '').length, 0);
        page.cleanup();
        if (caracteres >= MIN_CARACTERES) break;
      }
      return { paginas: doc.numPages, escaneado: caracteres < MIN_CARACTERES, assinado, caracteres, bytes };
    } finally {
      doc.destroy();
    }
  }

  function canvasNovo(w, h) {
    if (typeof raiz.OffscreenCanvas === 'function') return new raiz.OffscreenCanvas(w, h);
    const c = raiz.document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  async function canvasJpeg(canvas, qualidade) {
    const blob = canvas.convertToBlob
      ? await canvas.convertToBlob({ type: 'image/jpeg', quality: qualidade })
      : await new Promise(ok => canvas.toBlob(ok, 'image/jpeg', qualidade));
    if (!blob || !blob.size) throw new Error('falha ao gerar a imagem da página');
    return new Uint8Array(await blob.arrayBuffer());
  }

  /**
   * Cópia leve de um PDF escaneado (não confere assinatura — chame
   * analisar()/decidir() antes).
   * @param {ArrayBuffer|Uint8Array} buf
   * @param {{aoProgresso?:(pagina:number,total:number)=>void}} [opcoes]
   * @returns {Promise<{blob:Blob, paginas:number, bytes:number}>}
   */
  async function comprimir(buf, opcoes) {
    const aoProgresso = opcoes && opcoes.aoProgresso;
    const [lib, JsPDF] = await Promise.all([carregarPdfJs(), carregarJsPdf()]);
    const doc = await lib.getDocument({ data: copia(buf) }).promise;
    let saida = null;
    const total = doc.numPages;
    try {
      for (let p = 1; p <= total; p++) {
        const page = await doc.getPage(p);
        const vp1 = page.getViewport({ scale: 1 });           // pt, já com a rotação da página
        const esc = escalaPagina(vp1.width, vp1.height);
        const vp = page.getViewport({ scale: esc });
        const w = Math.max(1, Math.round(vp.width)), h = Math.max(1, Math.round(vp.height));
        const canvas = canvasNovo(w, h);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, w, h);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        const jpeg = await canvasJpeg(canvas, QUALIDADE_PDF);
        canvas.width = 0; canvas.height = 0;                  // libera a memória (celular)
        page.cleanup();
        const formato = [vp1.width, vp1.height];
        const orient = vp1.width > vp1.height ? 'l' : 'p';
        if (!saida) saida = new JsPDF({ unit: 'pt', format: formato, orientation: orient, compress: true });
        else saida.addPage(formato, orient);
        saida.addImage(jpeg, 'JPEG', 0, 0, vp1.width, vp1.height, undefined, 'NONE');
        if (aoProgresso) aoProgresso(p, total);
      }
    } finally {
      doc.destroy();
    }
    if (!saida) throw new Error('PDF sem páginas');
    const ab = saida.output('arraybuffer');
    // Confere o resultado: abre e tem o mesmo número de páginas.
    const confere = await lib.getDocument({ data: new Uint8Array(ab.slice(0)) }).promise;
    const paginas = confere.numPages;
    confere.destroy();
    if (paginas !== total) throw new Error(`a cópia ficou com ${paginas} página(s) em vez de ${total}`);
    return { blob: new Blob([ab], { type: 'application/pdf' }), paginas, bytes: ab.byteLength };
  }

  const api = {
    LADO_MAX_PDF, QUALIDADE_PDF, MIN_KB_POR_PAGINA, GANHO_MIN, PAGINAS_TEXTO, MIN_CARACTERES,
    pareceAssinado, kbPorPagina, decidir, vale, escalaPagina,
    carregarPdfJs, carregarJsPdf, analisar, comprimir,
  };
  raiz.PdfEscaneado = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
