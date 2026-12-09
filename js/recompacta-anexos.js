// js/recompacta-anexos.js — recompactação ÚNICA das imagens e dos PDFs
// escaneados já anexados aos lançamentos (coleção `manuais`, Storage
// `anexos/{docId}/…`).
// Página: recompacta-anexos.html (só o desenvolvedor — requireDev).
//
// Mesma regra dos anexos novos (js/anexo-preparo.js): JPEG, lado maior ≤
// 2000 px, qualidade 0,80, só quando a cópia fica ao menos 10% menor. GIF não
// entra. PDFs (desde dez/2026): só os ESCANEADOS, não assinados e acima de
// 250 KB por página, pela mesma compressão do envio (js/pdf-escaneado.js);
// PDF com texto e PDF assinado nunca são alterados. Decisão do usuário
// (09/12/2026): o ORIGINAL É APAGADO depois de cada troca — a redução é
// irreversível.
//
// Ordem por arquivo (um caminho no Storage pode servir a mais de um
// lançamento — todos são repontados antes de apagar o original):
//   1. baixa o original e regrava (feito na simulação; a execução reusa);
//   2. envia a cópia num caminho NOVO (`…_reduzida.jpg` / `…_reduzido.pdf`)
//      — nunca sobrescreve;
//   3. atualiza anexo_url/nome/path/bytes de TODOS os lançamentos do arquivo;
//   4. só então apaga o original.
// Falha em 2 ou na 1ª atualização de 3: a cópia é apagada e nada muda. Falha
// parcial em 3 (algum lançamento já repontado): os dois arquivos ficam — o
// original segue servindo aos lançamentos não repontados — e o log avisa.
// `updated_at` não é tocado: é manutenção técnica, não alteração do lançamento.
//
// Funciona no navegador (window.RecompactaAnexos) e no Node (testes:
// tests/recompacta-anexos.test.js, com as operações injetadas).

(function (raiz) {
  'use strict';

  const GANHO_MIN = 0.10;
  const EXT_IMAGEM = ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'heic', 'heif'];

  function extensao(nome) {
    const n = String(nome || '').toLowerCase();
    const i = n.lastIndexOf('.');
    return i >= 0 ? n.slice(i + 1) : '';
  }

  // Candidata pela extensão do nome gravado; a execução ainda confere o tipo
  // do arquivo baixado (imagemPeloTipo).
  function ehImagemCandidata(nome) {
    return EXT_IMAGEM.includes(extensao(nome));
  }
  function ehPdfCandidato(nome) {
    return extensao(nome) === 'pdf';
  }
  function imagemPeloTipo(tipo) {
    return /^image\/(jpeg|pjpeg|png|webp|heic|heif)$/i.test(String(tipo || ''));
  }

  // Lançamentos com anexo → um item por ARQUIVO (caminho no Storage).
  function agruparPorArquivo(docs) {
    const porPath = new Map();
    for (const d of docs || []) {
      const m = d.data || {};
      if (!m.anexo_path || !m.anexo_url) continue;
      let g = porPath.get(m.anexo_path);
      if (!g) {
        g = { path: m.anexo_path, url: m.anexo_url, nome: m.anexo_nome || m.anexo_path.split('/').pop(),
              docIds: [], competencias: new Set() };
        porPath.set(m.anexo_path, g);
      }
      g.docIds.push(d.id);
      if (!g.bytes && m.anexo_bytes) g.bytes = m.anexo_bytes;
      if (m.mes && m.ano) g.competencias.add(`${m.mes}/${m.ano}`);
    }
    return [...porPath.values()].map(g => ({ ...g, competencias: [...g.competencias] }));
  }

  function nomeJpg(nome) {
    const n = String(nome || 'foto').trim() || 'foto';
    const i = n.lastIndexOf('.');
    return (i > 0 ? n.slice(0, i) : n) + '.jpg';
  }

  // Caminho da cópia: mesma pasta, sufixo _reduzida.jpg (foto) ou
  // _reduzido.pdf (PDF) — sempre diferente do original (as rules só aceitam
  // anexos/{docId}/{arquivo}, um nível).
  function caminhoReduzido(path, formato) {
    const i = path.lastIndexOf('/');
    const pasta = path.slice(0, i + 1);
    const arq = path.slice(i + 1);
    const j = arq.lastIndexOf('.');
    const base = j > 0 ? arq.slice(0, j) : arq;
    return formato === 'pdf' ? `${pasta}${base}_reduzido.pdf` : `${pasta}${base}_reduzida.jpg`;
  }

  function vale(bytesOriginal, bytesNovo) {
    return bytesOriginal > 0 && bytesNovo > 0 && bytesNovo <= bytesOriginal * (1 - GANHO_MIN);
  }

  /**
   * Troca o arquivo de um grupo pela cópia reduzida.
   * @param grupo  item de agruparPorArquivo, com `blob` (cópia), `bytesOriginal`
   *               e `formato` ('pdf' para PDF; ausente = foto → JPEG)
   * @param ops    { enviar(path, blob, meta) → url, atualizar(docId, campos),
   *                 apagar(path) }
   * @returns {{status:'ok'|'ok-sem-apagar'|'parcial'|'erro', msg, url?, novoPath?}}
   */
  async function trocarArquivo(grupo, ops) {
    const pdf = grupo.formato === 'pdf';
    const novoPath = caminhoReduzido(grupo.path, pdf ? 'pdf' : 'jpg');
    if (novoPath === grupo.path) return { status: 'erro', msg: 'caminho da cópia igual ao original' };
    let url;
    try {
      url = await ops.enviar(novoPath, grupo.blob, {
        contentType: pdf ? 'application/pdf' : 'image/jpeg',
        customMetadata: { original_bytes: String(grupo.bytesOriginal), reduzido: '1', recompactado: '1' },
      });
    } catch (e) {
      return { status: 'erro', msg: 'envio da cópia falhou: ' + (e && e.message || e) };
    }
    const campos = { anexo_url: url, anexo_nome: pdf ? grupo.nome : nomeJpg(grupo.nome), anexo_path: novoPath, anexo_bytes: grupo.blob.size };
    const feitos = [];
    for (const id of grupo.docIds) {
      try {
        await ops.atualizar(id, campos);
        feitos.push(id);
      } catch (e) {
        if (!feitos.length) {
          try { await ops.apagar(novoPath); } catch (_) { /* cópia órfã: inofensiva */ }
          return { status: 'erro', msg: `lançamento ${id} não atualizado (${e && e.message || e}); nada mudou` };
        }
        return { status: 'parcial', url, novoPath,
          msg: `${feitos.length} de ${grupo.docIds.length} lançamento(s) repontados; ${id} falhou (${e && e.message || e}) — original mantido` };
      }
    }
    try {
      await ops.apagar(grupo.path);
    } catch (e) {
      if (!(e && e.code === 'storage/object-not-found')) {
        return { status: 'ok-sem-apagar', url, novoPath, msg: 'trocado, mas o original não foi apagado: ' + (e && e.message || e) };
      }
    }
    return { status: 'ok', url, novoPath, msg: 'trocado e original apagado' };
  }

  const api = { GANHO_MIN, extensao, ehImagemCandidata, ehPdfCandidato, imagemPeloTipo, agruparPorArquivo, nomeJpg, caminhoReduzido, vale, trocarArquivo };
  raiz.RecompactaAnexos = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
