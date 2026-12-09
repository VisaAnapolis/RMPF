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
// 3. PDF e GIF seguem intactos: o gzip rendia só 12,7% nos PDFs e mexer no
//    conteúdo de um PDF invalidaria a assinatura digital dos "_assinado".
// 4. Limites, aplicados ao arquivo JÁ PREPARADO (uma foto de 12 MB passa,
//    reduzida), sempre "estritamente menor", como as Storage rules:
//      - PDF: 10 MB — o mesmo das rules (VISA/storage.rules); 19 dos 730 PDFs
//        medidos passam de 2 MB (relatórios digitalizados legítimos);
//      - imagem: 2 MB — reduzidas, as 170 imagens medidas ficaram todas abaixo
//        de 0,6 MB; o limite só pesa quando a redução falha (navegador antigo)
//        ou num GIF grande. Fica SÓ na tela: as rules seguem em 10 MB porque o
//        caminho anexos/ é compartilhado com os anexos de OS do VISA (aud-os).
//
// Funciona no navegador (window.AnexoPreparo) e no Node (testes:
// tests/anexo-preparo.test.js), onde a regravação é injetada.

(function (raiz) {
  'use strict';

  const MAX_BYTES   = 10 * 1024 * 1024;   // PDF (= Storage rules)
  const MAX_IMAGEM  = 2 * 1024 * 1024;    // imagem, depois de preparada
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
      if (bytes < MAX_BYTES) return null;
      return `o PDF tem ${fmtMB(bytes)} e o limite para PDF é 10 MB` +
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

  function comoArquivo(blob, nome) {
    if (typeof raiz.File === 'function') return new raiz.File([blob], nome, { type: 'image/jpeg', lastModified: Date.now() });
    blob.name = nome;
    return blob;
  }

  /**
   * Valida e prepara o arquivo escolhido.
   * @returns {Promise<{ok:boolean, erro?:string, arquivo?:File, reduzido?:boolean,
   *                    bytesOriginal?:number, descricao?:string}>}
   *   `erro`/`descricao` são frases curtas, sem HTML, para a tela.
   */
  async function prepararAnexo(arquivo, opcoes) {
    const regravar = (opcoes && opcoes.regravar) || regravarJpeg;
    if (!arquivo) return { ok: false, erro: 'nenhum arquivo selecionado' };
    const { categoria } = classificar(arquivo);
    const bytesOriginal = arquivo.size || 0;

    if (!categoria) {
      return { ok: false, erro: 'o anexo precisa ser PDF ou imagem (JPEG, PNG, WebP ou GIF)' };
    }
    if (!bytesOriginal) return { ok: false, erro: 'o arquivo está vazio' };

    if (categoria === 'pdf' || categoria === 'gif') {
      const e = erroTamanho(bytesOriginal, categoria === 'gif');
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
  function ligarCampo(input, elStatus, aoMudar) {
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
      promessa = prepararAnexo(arq).then(r => {
        if (atual !== seq) return r;
        if (r.ok) mostrar('ok', r.descricao);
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
        if (promessa) return promessa;
        const arq = input.files && input.files[0];
        return arq ? (promessa = prepararAnexo(arq)) : null;
      },
      limpar: () => { seq++; promessa = null; input.value = ''; mostrar(null, ''); },
    };
  }

  const api = {
    MAX_BYTES, MAX_IMAGEM, LADO_MAX, QUALIDADE, GANHO_MIN,
    extensao, classificar, dimensoesReduzidas, nomeJpg, fmtMB, erroTamanho,
    regravarJpeg, prepararAnexo, ligarCampo,
  };
  raiz.AnexoPreparo = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
