// js/anexo-preparo.js — prepara o anexo de um lançamento manual ANTES do envio
// (lancamento.html e meus-lancamentos.html).
//
// 1. Confere o tipo e o tamanho NA HORA em que o arquivo é escolhido — antes,
//    a recusa só aparecia depois de o lançamento já estar salvo.
// 2. Foto (JPEG, PNG, WebP; HEIC/HEIF quando o navegador abre) é regravada em
//    JPEG com no máximo 2000 px no lado maior e qualidade 0,80. Medição de
//    09/12/2026 com os 900 anexos do Storage: as 170 imagens caíram de 247,6 MB
//    para 37,9 MB (−85%); fotos de celular de 4–6 MB viram ~0,4 MB. Se a cópia
//    não ficar ao menos 10% menor, segue o original (fotos do WhatsApp, por
//    exemplo, já vêm compactadas e cresciam ao regravar).
// 3. PDF ESCANEADO (páginas só com imagem, sem texto), não assinado e acima
//    de 250 KB por página, é regravado em cópia leve (js/pdf-escaneado.js:
//    páginas em JPEG ~140 dpi) e o fiscal é orientado a preferir o PDF
//    original. Desde dez/2026: a análise de nov/2026 mostrou PDFs com 79–94%
//    do volume e os maiores eram digitalizações (até 4,1 MB por página).
//    PDF com texto, PDF assinado digitalmente e GIF seguem intactos (mexer no
//    conteúdo invalidaria a assinatura dos "_assinado"). Sem pdf.js/jsPDF
//    (sem rede, navegador antigo), o PDF segue original — só os limites valem.
// 4. Limites, aplicados ao arquivo JÁ PREPARADO (uma foto de 12 MB passa,
//    reduzida), sempre "estritamente menor", como as Storage rules:
//      - PDF com texto (ou assinado): 5 MB (até dez/2026, 10 MB);
//      - PDF escaneado: 2 MB, depois de comprimido;
//      - imagem: 2 MB — reduzidas, as 170 imagens medidas ficaram todas abaixo
//        de 0,6 MB; o limite só pesa quando a redução falha (navegador antigo)
//        ou num GIF grande;
//      - tipos OPF, SRV e CUR (menor peso na pontuação, ~97% do volume em
//        nov/2026): qualquer anexo até 2 MB (erroLimiteTipo).
//    Todos ficam SÓ na tela: as Storage rules seguem em 10 MB (MAX_RULES)
//    porque o caminho anexos/ é compartilhado com os anexos de OS do VISA.
//
// Funciona no navegador (window.AnexoPreparo) e no Node (testes:
// tests/anexo-preparo.test.js), onde a regravação é injetada.

(function (raiz) {
  'use strict';

  const MAX_RULES   = 10 * 1024 * 1024;   // Storage rules (só referência)
  const MAX_BYTES   = 5 * 1024 * 1024;    // PDF com texto / assinado
  const MAX_PDF_ESCANEADO = 2 * 1024 * 1024;   // PDF escaneado, depois de comprimido
  const MAX_IMAGEM  = 2 * 1024 * 1024;    // imagem, depois de preparada
  const MAX_TIPO_MENOR = 2 * 1024 * 1024; // qualquer anexo dos tipos abaixo
  const TIPOS_LIMITE_MENOR = {
    OPF: 'Operações fiscais', SRV: 'Serviços técnicos', CUR: 'Curso, palestra ou evento',
  };
  const MIN_ANALISE_PDF = 250 * 1024;     // abaixo disso, nenhum limite de PDF pesa
  const LADO_MAX    = 2000;
  const QUALIDADE   = 0.8;
  const GANHO_MIN   = 0.10;   // a cópia precisa ser ≥10% menor para substituir

  const MIME_POR_EXT = {
    pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg',
    png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif',
  };
  const CATEGORIA_POR_MIME = {
    'application/pdf': 'pdf',
    'image/jpeg': 'foto', 'image/pjpeg': 'foto', 'image/png': 'foto', 'image/webp': 'foto',
    'image/gif': 'gif',
    'image/heic': 'heic', 'image/heif': 'heic', 'image/heic-sequence': 'heic', 'image/heif-sequence': 'heic',
  };

  function extensao(nome) {
    const n = String(nome || '').toLowerCase();
    const i = n.lastIndexOf('.');
    return i >= 0 ? n.slice(i + 1) : '';
  }

  // Tipo efetivo do arquivo: o MIME informado pelo navegador ou, se vier
  // vazio/genérico (comum no Windows e em alguns Android), o da extensão.
  function classificar(arquivo) {
    const informado = String((arquivo && arquivo.type) || '').toLowerCase();
    const mime = CATEGORIA_POR_MIME[informado] ? informado : (MIME_POR_EXT[extensao(arquivo && arquivo.name)] || informado);
    return { mime, categoria: CATEGORIA_POR_MIME[mime] || null };
  }

  function dimensoesReduzidas(largura, altura, ladoMax) {
    const lado = ladoMax || LADO_MAX;
    const maior = Math.max(largura, altura);
    if (!(maior > lado)) return { largura, altura, reduziu: false };
    const k = lado / maior;
    return { largura: Math.max(1, Math.round(largura * k)), altura: Math.max(1, Math.round(altura * k)), reduziu: true };
  }

  function nomeJpg(nome) {
    const n = String(nome || 'foto').trim() || 'foto';
    const i = n.lastIndexOf('.');
    return (i > 0 ? n.slice(0, i) : n) + '.jpg';
  }

  function fmtMB(bytes) {
    const mb = bytes / 1048576;
    return (mb >= 10 ? mb.toFixed(0) : mb >= 1 ? mb.toFixed(1) : mb.toFixed(2)).replace('.', ',') + ' MB';
  }

  // Motivo da recusa por tamanho, ou null. `situacao` (só imagem):
  // 'reduzida' (a cópia ainda passou), 'sem-reducao' (o navegador não
  // conseguiu regravar) ou ausente (GIF / original mantido).
  function erroTamanho(bytes, imagem, situacao) {
    if (!imagem) {
      if (situacao === 'escaneado') {
        if (bytes < MAX_PDF_ESCANEADO) return null;
        return `o PDF escaneado tem ${fmtMB(bytes)} e o limite para PDF escaneado é ${MAX_PDF_ESCANEADO / 1048576} MB` +
          '. PDF escaneado é foto do papel (scanner ou câmera do celular) e pesa muito; envie o PDF gerado' +
          ' (salvo direto pelo sistema, Word ou navegador, com o texto de verdade) ou escaneie só as páginas essenciais';
      }
      if (bytes < MAX_BYTES) return null;
      return `o PDF tem ${fmtMB(bytes)} e o limite para PDF é ${MAX_BYTES / 1048576} MB` +
        ' — envie uma versão menor (com menos páginas ou digitalizada em resolução menor)';
    }
    if (bytes < MAX_IMAGEM) return null;
    if (situacao === 'reduzida') {
      return `a imagem ficou com ${fmtMB(bytes)} mesmo depois de reduzida e o limite para imagens é 2 MB` +
        ' — recorte a imagem ou envie-a dentro de um PDF';
    }
    if (situacao === 'sem-reducao') {
      return `este navegador não conseguiu reduzir a imagem (${fmtMB(bytes)}) e o limite para imagens é 2 MB` +
        ' — atualize o navegador ou envie a imagem dentro de um PDF';
    }
    return `a imagem tem ${fmtMB(bytes)} e o limite para imagens é 2 MB — envie uma versão menor ou dentro de um PDF`;
  }

  // ── Regravação em JPEG (só navegador) ───────────────────────────────────
  // createImageBitmap aplica a orientação EXIF da foto do celular; sem ele
  // (navegador antigo), um <img> — que também respeita o EXIF desde 2020.
  async function decodificar(arquivo) {
    if (typeof raiz.createImageBitmap === 'function') {
      try {
        const bmp = await raiz.createImageBitmap(arquivo, { imageOrientation: 'from-image' });
        return { fonte: bmp, largura: bmp.width, altura: bmp.height, fechar: () => bmp.close && bmp.close() };
      } catch (_) { /* tenta pelo <img> */ }
    }
    if (typeof raiz.Image !== 'function' || !raiz.URL) throw new Error('navegador sem decodificador de imagem');
    const url = raiz.URL.createObjectURL(arquivo);
    try {
      const img = new raiz.Image();
      await new Promise((ok, falha) => { img.onload = ok; img.onerror = () => falha(new Error('imagem ilegível')); img.src = url; });
      return { fonte: img, largura: img.naturalWidth, altura: img.naturalHeight, fechar: () => raiz.URL.revokeObjectURL(url) };
    } catch (e) {
      raiz.URL.revokeObjectURL(url);
      throw e;
    }
  }

  async function regravarJpeg(arquivo) {
    const img = await decodificar(arquivo);
    try {
      const d = dimensoesReduzidas(img.largura, img.altura, LADO_MAX);
      let canvas;
      if (typeof raiz.OffscreenCanvas === 'function') canvas = new raiz.OffscreenCanvas(d.largura, d.altura);
      else { canvas = raiz.document.createElement('canvas'); canvas.width = d.largura; canvas.height = d.altura; }
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';                 // PNG com transparência não vira fundo preto no JPEG
      ctx.fillRect(0, 0, d.largura, d.altura);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img.fonte, 0, 0, d.largura, d.altura);
      const blob = canvas.convertToBlob
        ? await canvas.convertToBlob({ type: 'image/jpeg', quality: QUALIDADE })
        : await new Promise(ok => canvas.toBlob(ok, 'image/jpeg', QUALIDADE));
      if (!blob || !blob.size) throw new Error('falha ao regravar a imagem');
      return blob;
    } finally {
      img.fechar();
    }
  }

  // Limite do tipo de atividade, ou null. Vale para o arquivo já preparado.
  function erroLimiteTipo(bytes, tipoCodigo) {
    const nome = TIPOS_LIMITE_MENOR[String(tipoCodigo || '').toUpperCase()];
    if (!nome || bytes < MAX_TIPO_MENOR) return null;
    return `o anexo tem ${fmtMB(bytes)} e em ${nome} (${String(tipoCodigo).toUpperCase()}) o limite é ${MAX_TIPO_MENOR / 1048576} MB` +
      ' — envie só as páginas essenciais, o PDF original do documento ou uma foto';
  }

  function comoArquivo(blob, nome, tipo) {
    const mime = tipo || 'image/jpeg';
    if (typeof raiz.File === 'function') return new raiz.File([blob], nome, { type: mime, lastModified: Date.now() });
    blob.name = nome;
    return blob;
  }

  // Texto didático exibido sempre que o PDF é reconhecido como escaneado.
  const EXPLICA_ESCANEADO =
    'Este é um PDF escaneado: cada página é uma foto do papel (tirada no scanner ou na câmera do celular). ' +
    'Por isso pesa muito e o texto não pode ser pesquisado nem copiado.';
  const avisoCompactado = (antes, depois) =>
    `Para economizar espaço, o sistema compactou este PDF (${fmtMB(antes)} → ${fmtMB(depois)}) e as páginas ` +
    'podem perder um pouco da qualidade (letras miúdas, carimbos e fotos ficam menos nítidos).';
  const SUGESTAO_ORIGINAL =
    'O ideal é sempre o PDF gerado: aquele salvo direto pelo sistema, pelo Word ou pelo navegador ' +
    '("Salvar como PDF" ou "Imprimir ▸ Salvar como PDF"). Ele traz o texto de verdade, fica muito menor e mais nítido. ' +
    'Escaneie ou fotografe só o que existe apenas em papel (por exemplo, um documento assinado à mão).';

  // PDF: analisa (se pesado), comprime o escaneado e aplica o limite certo.
  // `pdfApi` = PdfEscaneado (ou dublê nos testes); sem ele, PDF segue original.
  async function prepararPdf(arquivo, bytesOriginal, pdfApi) {
    let info = null;
    if (pdfApi && bytesOriginal >= MIN_ANALISE_PDF) {
      let buf = null;
      try {
        buf = await arquivo.arrayBuffer();
        info = await pdfApi.analisar(buf);
      } catch (_) { info = null; }
      const escaneado = !!(info && info.escaneado && !info.assinado);
      if (escaneado && pdfApi.decidir(info).acao === 'comprimir') {
        let c = null;
        try { c = await pdfApi.comprimir(buf); } catch (_) { c = null; }
        if (c && c.blob && pdfApi.vale(bytesOriginal, c.blob.size)) {
          if (c.blob.size >= MAX_PDF_ESCANEADO) {
            return { ok: false, erro: `é um PDF escaneado de ${fmtMB(bytesOriginal)} e, mesmo compactado, ficou com ` +
              `${fmtMB(c.blob.size)} — o limite para PDF escaneado é ${MAX_PDF_ESCANEADO / 1048576} MB. ` +
              'PDF escaneado é foto do papel (scanner ou câmera do celular) e pesa muito; envie o PDF gerado' +
              ' (salvo direto pelo sistema, Word ou navegador, com o texto de verdade) ou escaneie só as páginas essenciais' };
          }
          return { ok: true, arquivo: comoArquivo(c.blob, arquivo.name, 'application/pdf'), reduzido: true,
            escaneado: true, bytesOriginal,
            descricao: `${EXPLICA_ESCANEADO} ${avisoCompactado(bytesOriginal, c.blob.size)} ${SUGESTAO_ORIGINAL}` };
        }
      }
      if (escaneado) {
        const e = erroTamanho(bytesOriginal, false, 'escaneado');
        if (e) return { ok: false, erro: e };
        return { ok: true, arquivo, reduzido: false, escaneado: true, bytesOriginal,
          descricao: `Arquivo pronto (${fmtMB(bytesOriginal)}). ${EXPLICA_ESCANEADO} ${SUGESTAO_ORIGINAL}` };
      }
    }
    const e = erroTamanho(bytesOriginal, false);
    return e ? { ok: false, erro: e } : { ok: true, arquivo, reduzido: false, bytesOriginal, descricao: `Arquivo pronto (${fmtMB(bytesOriginal)}).` };
  }

  /**
   * Valida e prepara o arquivo escolhido.
   * @returns {Promise<{ok:boolean, erro?:string, arquivo?:File, reduzido?:boolean,
   *                    bytesOriginal?:number, descricao?:string}>}
   *   `erro`/`descricao` são frases curtas, sem HTML, para a tela.
   */
  async function prepararAnexo(arquivo, opcoes) {
    const r = await prepararSemTipo(arquivo, opcoes);
    const tipo = opcoes && opcoes.tipo;
    if (r.ok && tipo) {
      const e = erroLimiteTipo(r.arquivo.size, tipo);
      if (e) return { ok: false, erro: e };
    }
    return r;
  }

  async function prepararSemTipo(arquivo, opcoes) {
    const regravar = (opcoes && opcoes.regravar) || regravarJpeg;
    const pdfApi = opcoes && 'pdf' in opcoes ? opcoes.pdf : raiz.PdfEscaneado;
    if (!arquivo) return { ok: false, erro: 'nenhum arquivo selecionado' };
    const { categoria } = classificar(arquivo);
    const bytesOriginal = arquivo.size || 0;

    if (!categoria) {
      return { ok: false, erro: 'o anexo precisa ser PDF ou imagem (JPEG, PNG, WebP ou GIF)' };
    }
    if (!bytesOriginal) return { ok: false, erro: 'o arquivo está vazio' };

    if (categoria === 'pdf') return prepararPdf(arquivo, bytesOriginal, pdfApi);
    if (categoria === 'gif') {
      const e = erroTamanho(bytesOriginal, true);
      return e ? { ok: false, erro: e } : { ok: true, arquivo, reduzido: false, bytesOriginal, descricao: `Arquivo pronto (${fmtMB(bytesOriginal)}).` };
    }

    // Foto: tenta regravar.
    let blob = null;
    try { blob = await regravar(arquivo); } catch (_) { blob = null; }

    if (categoria === 'heic') {
      if (!blob) {
        return { ok: false, erro: 'este navegador não abre fotos HEIC (formato do iPhone). Envie a foto em JPEG — no iPhone: ' +
          'Ajustes ▸ Câmera ▸ Formatos ▸ "Mais Compatível" — ou tire um print da foto e anexe o print' };
      }
      const e = erroTamanho(blob.size, true, 'reduzida');
      if (e) return { ok: false, erro: e };
      return { ok: true, arquivo: comoArquivo(blob, nomeJpg(arquivo.name)), reduzido: true, bytesOriginal,
        descricao: `Imagem convertida para JPEG: ${fmtMB(bytesOriginal)} → ${fmtMB(blob.size)}.` };
    }

    // A cópia entra se ficar ≥10% menor — ou, com o original acima do limite
    // de imagem, se for menor em qualquer medida (melhor que recusar).
    if (blob && (blob.size <= bytesOriginal * (1 - GANHO_MIN) ||
                 (bytesOriginal >= MAX_IMAGEM && blob.size < bytesOriginal))) {
      const e = erroTamanho(blob.size, true, 'reduzida');
      if (e) return { ok: false, erro: e };
      return { ok: true, arquivo: comoArquivo(blob, nomeJpg(arquivo.name)), reduzido: true, bytesOriginal,
        descricao: `Imagem reduzida para envio: ${fmtMB(bytesOriginal)} → ${fmtMB(blob.size)}.` };
    }

    const e = erroTamanho(bytesOriginal, true, blob ? null : 'sem-reducao');
    return e ? { ok: false, erro: e } : { ok: true, arquivo, reduzido: false, bytesOriginal, descricao: `Arquivo pronto (${fmtMB(bytesOriginal)}).` };
  }

  // Liga um <input type="file"> à preparação: valida assim que o arquivo é
  // escolhido, mostra o resultado em `elStatus` (via alerta() de utils.js) e,
  // se o arquivo for recusado, limpa o campo — o arquivo inválido nunca chega
  // a ser enviado. `aguardar()` devolve o resultado do arquivo atual (null se
  // não há arquivo), esperando a preparação em curso.
  //
  // `tipoAtual()` (opcional) devolve o código do tipo de atividade em edição:
  // o limite do tipo (OPF/SRV/CUR) é conferido na escolha E de novo em
  // aguardar(), porque o tipo pode mudar depois de o arquivo ser escolhido.
  function ligarCampo(input, elStatus, aoMudar, tipoAtual) {
    const tipo = () => (typeof tipoAtual === 'function' ? tipoAtual() : null) || null;
    let seq = 0;
    let promessa = null;
    const mostrar = (tipo, texto) => {
      if (!elStatus) return;
      if (!texto) { elStatus.innerHTML = ''; elStatus.style.display = 'none'; return; }
      const esc = raiz.escHtml || (s => String(s));
      elStatus.innerHTML = typeof raiz.alerta === 'function' ? raiz.alerta(tipo, esc(texto)) : esc(texto);
      elStatus.style.display = '';
    };
    input.addEventListener('change', () => {
      const atual = ++seq;
      const arq = input.files && input.files[0];
      if (!arq) { promessa = null; mostrar(null, ''); if (aoMudar) aoMudar(null); return; }
      mostrar('info', 'Conferindo o arquivo…');
      promessa = prepararAnexo(arq, { tipo: tipo() }).then(r => {
        if (atual !== seq) return r;
        if (r.ok) mostrar(r.escaneado ? 'info' : 'ok', r.descricao);
        else {
          // Quem já esperava (salvar clicado durante a conferência) recebe a
          // recusa; daqui em diante o campo está vazio e vale "sem anexo".
          input.value = '';
          promessa = null;
          mostrar('warn', 'Arquivo recusado: ' + r.erro + '.');
        }
        if (aoMudar) aoMudar(r);
        return r;
      });
    });
    return {
      aguardar: async () => {
        let r = promessa ? await promessa : null;
        if (!r) {
          const arq = input.files && input.files[0];
          if (!arq) return null;
          r = await (promessa = prepararAnexo(arq, { tipo: tipo() }));
        }
        if (r && r.ok) {
          const e = erroLimiteTipo(r.arquivo.size, tipo());
          if (e) return { ok: false, erro: e };
        }
        return r;
      },
      limpar: () => { seq++; promessa = null; input.value = ''; mostrar(null, ''); },
    };
  }

  const api = {
    MAX_RULES, MAX_BYTES, MAX_PDF_ESCANEADO, MAX_IMAGEM, MAX_TIPO_MENOR, TIPOS_LIMITE_MENOR,
    MIN_ANALISE_PDF, LADO_MAX, QUALIDADE, GANHO_MIN,
    EXPLICA_ESCANEADO, SUGESTAO_ORIGINAL,
    extensao, classificar, dimensoesReduzidas, nomeJpg, fmtMB, erroTamanho, erroLimiteTipo,
    regravarJpeg, prepararAnexo, ligarCampo,
  };
  raiz.AnexoPreparo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
