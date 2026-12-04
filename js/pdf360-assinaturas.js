// js/pdf360-assinaturas.js
// Conferência das assinaturas do PDF que o portal 360 gera (jsPDF) para o
// documento lavrado — Termo de Notificação, Auto de Infração etc.
//
// O PDF NÃO tem assinatura digital: cada assinatura é uma IMAGEM num quadro,
// com a legenda impressa embaixo:
//     NOME DO FISCAL — Matrícula 4582
//     Fiscal — 03/12/2026, 12:59:53
// e, para o regulado,
//     Nome do Responsável
//     Responsável pelo Estabelecimento — 03/12/2026, 13:09:47
//
// A legenda (e o carimbo de data/hora) sai assim que a pessoa é incluída no
// documento, então ela só serve para LOCALIZAR o quadro. O que comprova a
// assinatura é o TRAÇO dentro do quadro. As assinaturas dos fiscais são fotos
// de manuscrito em papel (o fundo nem sempre é removido direito); a do
// regulado é desenhada no tablet, com fundo transparente. Por isso o traço é
// medido por BORDAS NÍTIDAS conectadas (o contorno da caneta), não pela cor:
// sombra e fundo cinza de foto mudam devagar e não contam.
//
// Tudo é lido no navegador (pdf.js); o PDF nunca é enviado a terceiros.
// A parte pura (sem DOM) roda também no Node — tests/pdf360-assinaturas.test.js.

(function (raiz) {
  'use strict';

  // ── Parâmetros da medição de traço (calibrados com o PDF real do 360) ──
  // Escala de renderização: 1 pt do PDF = ESCALA px no canvas.
  const ESCALA = 3;
  // Traço: pixel pelo menos CONTRASTE_MIN (luminância 0–255) mais escuro que
  // a média do fundo ao redor dele.
  const CONTRASTE_MIN = 30;
  // Segunda leitura, mais sensível, só para separar "em branco" de "traço
  // muito claro" (este vira ⚠️ conferir, nunca ✅).
  const CONTRASTE_FRACO = 14;
  // Mancha de traço abaixo disso (em px) é ponto solto / grão de foto.
  const COMPONENTE_MIN_PX = 40;
  // Classificação pela fração da área do quadro coberta por borda de traço
  // (em %) e pela largura ocupada pelo traço (fração da largura do quadro).
  const TINTA_OK = 0.6;
  const TINTA_BRANCO = 0.12;
  const ESPALHAMENTO_OK = 0.12;

  // Geometria do quadro de assinatura, em pt, relativa à linha do nome.
  const QUADRO_ALTURA = 66;
  const QUADRO_MEIA_LARGURA = 125;
  const QUADRO_FOLGA_BASE = 0.5;

  const STATUS = { OK: 'ok', CONFERIR: 'conferir', BRANCO: 'branco', AUSENTE: 'ausente' };

  // ── Texto ──────────────────────────────────────────────────────────────
  function normalizarNome(s) {
    return String(s || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9 ]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  const PARTICULAS = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E']);
  function tokensNome(s) {
    return normalizarNome(s).split(' ').filter(t => t && !PARTICULAS.has(t));
  }
  // Mesmo nome? Igual sem acento/partículas, ou um contém todos os nomes do
  // outro (cadastro com nome abreviado), desde que o primeiro nome coincida e
  // haja pelo menos dois nomes em comum.
  function mesmoNome(a, b) {
    const ta = tokensNome(a), tb = tokensNome(b);
    if (!ta.length || !tb.length) return false;
    if (ta.join(' ') === tb.join(' ')) return true;
    if (ta[0] !== tb[0]) return false;
    const [menor, maior] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
    if (menor.length < 2) return false;
    const set = new Set(maior);
    return menor.every(t => set.has(t));
  }

  // Itens de texto (pdf.js) → linhas da página (todos os itens na mesma
  // altura, da esquerda para a direita) e segmentos (itens vizinhos na mesma
  // linha; duas legendas lado a lado viram dois segmentos).
  //   itens: [{ str, x, y (topo, em pt, a partir do alto da página), w, h }]
  function agruparTexto(itens) {
    const lista = (itens || []).filter(i => i && String(i.str || '').trim())
      .map(i => ({ str: String(i.str), x: +i.x, y: +i.y, w: +i.w || 0, h: +i.h || 0 }))
      .sort((a, b) => a.y - b.y || a.x - b.x);
    const linhas = [];
    for (const it of lista) {
      const l = linhas.find(l => Math.abs(l.y - it.y) <= 2);
      if (l) l.itens.push(it);
      else linhas.push({ y: it.y, itens: [it] });
    }
    const segmentos = [];
    for (const l of linhas) {
      l.itens.sort((a, b) => a.x - b.x);
      l.texto = l.itens.map(i => i.str.trim()).join(' ').replace(/\s+/g, ' ').trim();
      let atual = null;
      for (const it of l.itens) {
        if (atual && it.x - atual.x1 <= 20) {
          atual.texto += ' ' + it.str.trim();
          atual.x1 = Math.max(atual.x1, it.x + it.w);
          atual.h = Math.max(atual.h, it.h);
        } else {
          atual = { texto: it.str.trim(), x0: it.x, x1: it.x + it.w, y: it.y, h: it.h };
          segmentos.push(atual);
        }
      }
    }
    for (const s of segmentos) s.texto = s.texto.replace(/\s+/g, ' ').trim();
    return { linhas, segmentos };
  }

  // Cabeçalho do documento: nº (TN-2026-00050), CPF/CNPJ e data da inspeção.
  function extrairCabecalho(linhasTexto) {
    const out = { numero: null, cnpj: null, data: null, titulo: null };
    for (const t of linhasTexto) {
      if (!out.numero) {
        const m = t.match(/N\s*[º°o]\.?\s*([A-Z]{1,6})\s*-\s*(\d{4})\s*-\s*(\d+)/i);
        if (m) out.numero = `${m[1].toUpperCase()}-${m[2]}-${m[3]}`;
      }
      if (!out.cnpj && /CPF\s*\/\s*CNPJ|CNPJ|CPF/i.test(t)) {
        const m = t.match(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2}|\b\d{14}\b|\b\d{11}\b/);
        if (m) out.cnpj = m[0];
      }
      if (!out.data && /data da inspe[cç][aã]o/i.test(t)) {
        const m = t.match(/(\d{2})\/(\d{2})\/(\d{4})/);
        if (m) out.data = `${m[3]}-${m[2]}-${m[1]}`;
      }
      if (!out.titulo && /^(TERMO|AUTO|RELAT[ÓO]RIO|CERTID[ÃA]O|AN[ÁA]LISE|MANIFESTA[ÇC][ÃA]O)\b/i.test(t.trim()) && t.trim().length < 60) {
        out.titulo = t.trim();
      }
    }
    return out;
  }

  const RE_PAPEL_FISCAL = /^Fiscal\b\s*(?:[—–-]\s*(\d{2}\/\d{2}\/\d{4})(?:\s*,?\s*(\d{2}:\d{2}(?::\d{2})?))?)?/i;
  const RE_PAPEL_RESP = /^Respons[áa]vel pelo Estabelecimento\b\s*(?:[—–-]\s*(\d{2}\/\d{2}\/\d{4})(?:\s*,?\s*(\d{2}:\d{2}(?::\d{2})?))?)?/i;

  // Assinantes de uma página: para cada legenda de papel ("Fiscal — …",
  // "Responsável pelo Estabelecimento — …"), a linha do nome logo acima na
  // mesma coluna e o quadro da assinatura acima do nome.
  //   pagina: { numero, largura, altura, segmentos }
  function localizarAssinantes(pagina) {
    const segs = pagina.segmentos || [];
    const out = [];
    for (const s of segs) {
      let papel = null, m = s.texto.match(RE_PAPEL_FISCAL);
      if (m) papel = 'fiscal';
      else if ((m = s.texto.match(RE_PAPEL_RESP))) papel = 'responsavel';
      if (!papel) continue;
      const cx = (s.x0 + s.x1) / 2;
      // Nome: segmento imediatamente acima, centralizado na mesma coluna.
      const nomeSeg = segs
        .filter(o => o !== s && o.y < s.y && s.y - o.y <= 16 && Math.abs((o.x0 + o.x1) / 2 - cx) <= 60)
        .sort((a, b) => b.y - a.y)[0];
      if (!nomeSeg) continue;
      let nome = nomeSeg.texto, matricula = null;
      const mm = nome.match(/^(.*?)\s*[—–-]\s*Matr[íi]cula\s*:?\s*(\d+)\s*$/i);
      if (mm) { nome = mm[1].trim(); matricula = mm[2]; }
      // Quadro: acima do nome, limitado pela linha de texto anterior na coluna.
      const topoNome = nomeSeg.y - (nomeSeg.h || 8) * 0.85;
      const acima = segs.filter(o => o.y < topoNome - 1 &&
        Math.min(o.x1, cx + QUADRO_MEIA_LARGURA) - Math.max(o.x0, cx - QUADRO_MEIA_LARGURA) > 0);
      const baseAnterior = acima.length ? Math.max(...acima.map(o => o.y + (o.h || 8) * 0.3)) : 0;
      const y0 = Math.max(topoNome - QUADRO_ALTURA, baseAnterior + 2, 0);
      const y1 = topoNome - QUADRO_FOLGA_BASE;
      const x0 = Math.max(cx - QUADRO_MEIA_LARGURA, 0);
      const x1 = Math.min(cx + QUADRO_MEIA_LARGURA, pagina.largura || cx + QUADRO_MEIA_LARGURA);
      out.push({
        papel, nome, matricula,
        quando: m[1] ? (m[1].split('/').reverse().join('-') + (m[2] ? ' ' + m[2] : '')) : null,
        pagina: pagina.numero,
        quadro: y1 - y0 >= 12 ? { x0, y0, x1, y1 } : null,
      });
    }
    return out;
  }

  // ── Medição do traço ───────────────────────────────────────────────────
  // gray: luminância 0–255 (já sobre fundo branco), largura w, altura h.
  // Retorna { tinta (% da área do quadro), espalhamento (0–1), componentes,
  // foto (o quadro tem uma foto opaca) }.
  //
  // Traço = pixel bem MAIS ESCURO que o fundo ao redor dele (média local).
  // Funciona com a foto desfocada de papel (traço de borda suave), com fundo
  // cinza, sombra que muda devagar, e com o traço de tablet sobre fundo
  // transparente. O que não é caneta sai antes de contar:
  //   • o contorno da foto sobre a página branca — quando o quadro tem uma
  //     foto opaca, só o miolo dela é medido;
  //   • retas perfeitas (a régua da assinatura);
  //   • pontos soltos e grão de foto (componentes pequenos).
  function medirTraco(gray, w, h, opcoes) {
    const op = Object.assign({ contraste: CONTRASTE_MIN, compMin: COMPONENTE_MIN_PX }, opcoes || {});
    const N = w * h;
    const vazio = { tinta: 0, espalhamento: 0, componentes: 0, foto: false };
    if (!w || !h || !gray || gray.length < N) return vazio;

    // 1. Foto opaca? Linhas e colunas majoritariamente não brancas formam um
    //    retângulo cheio — mede só o miolo (sem o contorno contra o branco).
    let ax0 = 0, ay0 = 0, ax1 = w - 1, ay1 = h - 1, foto = false;
    const naoBranco = (i) => gray[i] < 244;
    const linhas = [];
    for (let y = 0; y < h; y++) {
      let c = 0; for (let x = 0; x < w; x++) if (naoBranco(y * w + x)) c++;
      if (c >= w * 0.3) linhas.push(y);
    }
    if (linhas.length >= h * 0.2) {
      const fy0 = linhas[0], fy1 = linhas[linhas.length - 1];
      let fx0 = -1, fx1 = -1;
      for (let x = 0; x < w; x++) {
        let c = 0; for (let y = fy0; y <= fy1; y++) if (naoBranco(y * w + x)) c++;
        if (c >= (fy1 - fy0 + 1) * 0.5) { if (fx0 < 0) fx0 = x; fx1 = x; }
      }
      if (fx0 >= 0) {
        let cheio = 0;
        for (let y = fy0; y <= fy1; y++) for (let x = fx0; x <= fx1; x++) if (naoBranco(y * w + x)) cheio++;
        const area = (fy1 - fy0 + 1) * (fx1 - fx0 + 1);
        if (cheio >= area * 0.8 && (fx1 - fx0) >= w * 0.15) {
          const m = 4;
          ax0 = fx0 + m; ay0 = fy0 + m; ax1 = fx1 - m; ay1 = fy1 - m;
          foto = true;
          if (ax1 <= ax0 || ay1 <= ay0) return Object.assign(vazio, { foto });
        }
      }
    }
    const aw = ax1 - ax0 + 1, ah = ay1 - ay0 + 1;

    // 2. Média local (imagem integral) dentro da área medida.
    const R = Math.max(6, Math.round(op.raio || Math.min(aw, ah) * 0.22));
    const integ = new Float64Array((aw + 1) * (ah + 1));
    for (let y = 0; y < ah; y++) {
      let soma = 0;
      for (let x = 0; x < aw; x++) {
        soma += gray[(ay0 + y) * w + ax0 + x];
        integ[(y + 1) * (aw + 1) + x + 1] = integ[y * (aw + 1) + x + 1] + soma;
      }
    }
    const tinta = new Uint8Array(aw * ah);
    for (let y = 0; y < ah; y++) {
      const ya = Math.max(0, y - R), yb = Math.min(ah, y + R + 1);
      for (let x = 0; x < aw; x++) {
        const xa = Math.max(0, x - R), xb = Math.min(aw, x + R + 1);
        const s = integ[yb * (aw + 1) + xb] - integ[ya * (aw + 1) + xb] - integ[yb * (aw + 1) + xa] + integ[ya * (aw + 1) + xa];
        const media = s / ((yb - ya) * (xb - xa));
        if (gray[(ay0 + y) * w + ax0 + x] <= media - op.contraste) tinta[y * aw + x] = 1;
      }
    }

    // 3. Retas perfeitas (régua da assinatura): corridas longas na mesma
    //    linha ou coluna.
    const retaH = Math.max(40, Math.round(aw * 0.45)), retaV = Math.max(30, Math.round(ah * 0.85));
    const apagar = new Uint8Array(aw * ah);
    for (let y = 0; y < ah; y++) {
      let ini = -1;
      for (let x = 0; x <= aw; x++) {
        const on = x < aw && tinta[y * aw + x];
        if (on && ini < 0) ini = x;
        else if (!on && ini >= 0) { if (x - ini >= retaH) for (let k = ini; k < x; k++) apagar[y * aw + k] = 1; ini = -1; }
      }
    }
    for (let x = 0; x < aw; x++) {
      let ini = -1;
      for (let y = 0; y <= ah; y++) {
        const on = y < ah && tinta[y * aw + x];
        if (on && ini < 0) ini = y;
        else if (!on && ini >= 0) { if (y - ini >= retaV) for (let k = ini; k < y; k++) apagar[k * aw + x] = 1; ini = -1; }
      }
    }
    for (let i = 0; i < tinta.length; i++) if (apagar[i]) tinta[i] = 0;

    // 4. Componentes conectados (8-vizinhança): descarta os pequenos.
    const M = aw * ah;
    const visto = new Uint8Array(M);
    const pilha = new Int32Array(M);
    let tintaPx = 0, comps = 0;
    const faixas = [];
    for (let i = 0; i < M; i++) {
      if (!tinta[i] || visto[i]) continue;
      let topo = 0, n = 0, minX = aw, maxX = 0, minY = ah, maxY = 0;
      pilha[topo++] = i; visto[i] = 1;
      while (topo) {
        const p = pilha[--topo];
        n++;
        const px = p % aw, py = (p - px) / aw;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= ah) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = px + dx;
            if (nx < 0 || nx >= aw) continue;
            const q = ny * aw + nx;
            if (tinta[q] && !visto[q]) { visto[q] = 1; pilha[topo++] = q; }
          }
        }
      }
      if (n < op.compMin) continue;
      // Reta fina que sobrou (régua curta, dobra do papel bem reta).
      const largura = maxX - minX + 1, altura = maxY - minY + 1;
      if (altura <= 3 && largura >= aw * 0.2) continue;
      // Mancha cheia (resto de fundo mal removido, sombra de dedo): traço de
      // caneta é fino e ocupa pouco do próprio retângulo.
      if (largura * altura >= 400 && n > largura * altura * 0.5) continue;
      tintaPx += n; comps++;
      faixas.push([minX, maxX]);
    }
    // Espalhamento: fração da largura do QUADRO coberta pela união das faixas.
    faixas.sort((a, b) => a[0] - b[0]);
    let cobre = 0, ini = -1, fim = -2;
    for (const [a, b] of faixas) {
      if (a > fim + 1) { if (ini >= 0) cobre += fim - ini + 1; ini = a; fim = b; }
      else if (b > fim) fim = b;
    }
    if (ini >= 0) cobre += fim - ini + 1;
    return { tinta: 100 * tintaPx / N, espalhamento: cobre / w, componentes: comps, foto };
  }

  // med: medição com o contraste normal; medFraco (opcional): com contraste
  // baixo, para não dar ❌ a uma assinatura real mas muito clara na foto —
  // nesse caso o resultado é ⚠️ "conferir no PDF".
  function classificarTraco(med, medFraco) {
    if (!med) return STATUS.BRANCO;
    if (med.tinta >= TINTA_OK && med.espalhamento >= ESPALHAMENTO_OK) return STATUS.OK;
    if (med.tinta >= TINTA_BRANCO) return STATUS.CONFERIR;
    if (medFraco && medFraco.tinta >= TINTA_OK && medFraco.espalhamento >= ESPALHAMENTO_OK) return STATUS.CONFERIR;
    return STATUS.BRANCO;
  }

  // ── Comparações com o formulário ───────────────────────────────────────
  function digitos(s) { return String(s || '').replace(/\D/g, ''); }

  // Nº digitado × nº do PDF (TN-2026-00050). Aceita "2026-00050",
  // "TN-2026-00050", "50/2026", "00050"…: o sequencial tem de bater e, se o
  // ano foi digitado, ele também.
  function numeroConfere(digitado, numeroPdf) {
    const m = String(numeroPdf || '').match(/(\d{4})-(\d+)$/);
    if (!m) return null;
    const anoPdf = m[1], seqPdf = Number(m[2]);
    const grupos = String(digitado || '').match(/\d+/g);
    if (!grupos) return false;
    const nums = grupos.map(Number);
    if (!nums.includes(seqPdf)) return false;
    const anos = grupos.filter(g => g.length === 4 && /^20\d\d$/.test(g) && Number(g) !== seqPdf);
    return !anos.length || anos.includes(anoPdf);
  }
  function cnpjConfere(cnpjRegulado, cnpjPdf) {
    const a = digitos(cnpjRegulado), b = digitos(cnpjPdf);
    if (!a || !b) return null;
    return a === b;
  }
  function dataConfere(dataISO, dataPdf) {
    if (!dataISO || !dataPdf) return null;
    return String(dataISO).slice(0, 10) === dataPdf;
  }

  // Casa os fiscais do formulário com os assinantes do PDF: matrícula
  // primeiro (quando o cadastro tem), depois o nome.
  //   fiscaisForm: [{ nome, email, matricula? }]
  //   assinantes:  [{ papel, nome, matricula, quando, status, tinta }]
  function casarFiscais(fiscaisForm, assinantes) {
    const pdfFiscais = (assinantes || []).filter(a => a.papel === 'fiscal');
    const usados = new Set();
    const fiscais = (fiscaisForm || []).map(f => {
      let a = null, por = null;
      if (f.matricula) {
        a = pdfFiscais.find(x => !usados.has(x) && x.matricula && digitos(x.matricula) === digitos(f.matricula));
        if (a) por = 'matricula';
      }
      if (!a) {
        a = pdfFiscais.find(x => !usados.has(x) && mesmoNome(x.nome, f.nome));
        if (a) por = 'nome';
      }
      if (a) usados.add(a);
      return {
        nome: f.nome || '', email: f.email || null,
        nome_pdf: a ? a.nome : null,
        matricula: a ? (a.matricula || null) : (f.matricula || null),
        casado_por: por,
        quando: a ? a.quando : null,
        status: a ? a.status : STATUS.AUSENTE,
        tinta: a && a.tinta != null ? Math.round(a.tinta * 100) / 100 : null,
      };
    });
    const extras = pdfFiscais.filter(x => !usados.has(x)).map(x => ({ nome: x.nome, matricula: x.matricula || null, status: x.status }));
    return { fiscais, extras };
  }

  // Resumo gravado no Firestore (insp360 e cada lançamento): pequeno e
  // suficiente para recalcular o casamento se a equipe mudar na edição.
  //   leitura: retorno de lerPdf360 ({ cabecalho, assinantes, sha256 })
  //   ctx: { fiscais (do formulário), numeroDoc, cnpj, data }
  function resumoAssinaturas(leitura, ctx) {
    const c = ctx || {};
    const assinantes = (leitura.assinantes || []).map(a => ({
      papel: a.papel, nome: a.nome, matricula: a.matricula || null, quando: a.quando || null,
      status: a.status, tinta: a.tinta != null ? Math.round(a.tinta * 100) / 100 : null,
    }));
    const { fiscais, extras } = casarFiscais(c.fiscais || [], assinantes);
    const resp = assinantes.find(a => a.papel === 'responsavel') || null;
    const cab = leitura.cabecalho || {};
    const confere = {
      numero: numeroConfere(c.numeroDoc, cab.numero),
      cnpj: cnpjConfere(c.cnpj, cab.cnpj),
      data: dataConfere(c.data, cab.data),
    };
    const todosFiscaisOk = fiscais.length > 0 && fiscais.every(f => f.status === STATUS.OK);
    const reguladoOk = !!resp && resp.status === STATUS.OK;
    const documentoConfere = confere.numero !== false && confere.cnpj !== false && confere.data !== false;
    return {
      versao: 1,
      conferido_em: leitura.conferido_em || new Date().toISOString(),
      arquivo_sha256: leitura.sha256 || null,
      arquivo_nome: leitura.nome || null,
      numero_pdf: cab.numero || null, cnpj_pdf: cab.cnpj || null, data_pdf: cab.data || null,
      confere,
      documento_confere: documentoConfere,
      assinantes,
      fiscais,
      fiscais_extras: extras,
      responsavel: resp ? { nome: resp.nome, quando: resp.quando, status: resp.status, tinta: resp.tinta } : { nome: null, quando: null, status: STATUS.AUSENTE, tinta: null },
      todos_fiscais_ok: todosFiscaisOk,
      regulado_ok: reguladoOk,
      completo: todosFiscaisOk && reguladoOk && documentoConfere,
    };
  }

  // Recalcula o casamento de um resumo já gravado com a equipe atual (edição
  // da inspeção sem anexar o PDF de novo).
  function recalcularResumo(resumo, ctx) {
    if (!resumo || !Array.isArray(resumo.assinantes)) return null;
    const r = resumoAssinaturas({
      cabecalho: { numero: resumo.numero_pdf, cnpj: resumo.cnpj_pdf, data: resumo.data_pdf },
      assinantes: resumo.assinantes, sha256: resumo.arquivo_sha256, nome: resumo.arquivo_nome,
      conferido_em: resumo.conferido_em,
    }, ctx);
    return r;
  }

  // Texto curto para a dica do ícone e para a linha de resultado.
  function textoResumo(r) {
    if (!r) return 'PDF do 360 não anexado';
    const ok = r.fiscais.filter(f => f.status === STATUS.OK).length;
    const n = r.fiscais.length;
    const reg = r.regulado_ok ? 'contribuinte assinou' : 'falta a assinatura do contribuinte';
    let t = `${ok}/${n} fiscais assinaram · ${reg}`;
    if (r.completo) t = `Assinado por ${n === 1 ? 'o fiscal' : `${n}/${n} fiscais`} e pelo contribuinte`;
    if (!r.documento_confere) t += ' · nº/CNPJ/data do PDF não conferem';
    return t;
  }

  // ── Navegador: leitura do arquivo com pdf.js ───────────────────────────
  const PDFJS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
  let _pdfjs = null;
  function carregarPdfJs() {
    if (raiz.pdfjsLib) {
      raiz.pdfjsLib.GlobalWorkerOptions.workerSrc = raiz.pdfjsLib.GlobalWorkerOptions.workerSrc || PDFJS_WORKER;
      return Promise.resolve(raiz.pdfjsLib);
    }
    if (_pdfjs) return _pdfjs;
    _pdfjs = new Promise((ok, falha) => {
      const s = document.createElement('script');
      s.src = PDFJS_URL;
      s.onload = () => {
        if (!raiz.pdfjsLib) { falha(new Error('pdf.js não carregou')); return; }
        raiz.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
        ok(raiz.pdfjsLib);
      };
      s.onerror = () => { _pdfjs = null; falha(new Error('não foi possível carregar o leitor de PDF — confira a internet')); };
      document.head.appendChild(s);
    });
    return _pdfjs;
  }

  async function sha256Hex(buf) {
    if (!raiz.crypto || !raiz.crypto.subtle) return null;
    const h = await raiz.crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  // Luminância do recorte do canvas, com o fundo já branco.
  function cinzaDoCanvas(ctx, x, y, w, h) {
    const d = ctx.getImageData(x, y, w, h).data;
    const g = new Uint8ClampedArray(w * h);
    for (let i = 0, j = 0; j < g.length; i += 4, j++) {
      const a = d[i + 3] / 255;
      const r = d[i] * a + 255 * (1 - a), gg = d[i + 1] * a + 255 * (1 - a), b = d[i + 2] * a + 255 * (1 - a);
      g[j] = (r * 299 + gg * 587 + b * 114) / 1000;
    }
    return g;
  }

  // Lê o PDF (File/Blob) e devolve { cabecalho, assinantes, sha256, nome,
  // bytes, reconhecido }. `reconhecido` = é um documento do 360 (tem
  // legendas de assinatura).
  async function lerPdf360(arquivo) {
    const pdfjsLib = await carregarPdfJs();
    const buf = await arquivo.arrayBuffer();
    const sha256 = await sha256Hex(buf.slice(0));
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    const linhasTexto = [];
    const assinantes = [];
    try {
      for (let p = 1; p <= doc.numPages; p++) {
        const page = await doc.getPage(p);
        const vp1 = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const itens = tc.items.map(it => {
          const [a, b, , , e, f] = it.transform;
          const tam = Math.hypot(a, b) || it.height || 8;
          return { str: it.str, x: e, y: vp1.height - f, w: it.width, h: tam };
        });
        const { linhas, segmentos } = agruparTexto(itens);
        for (const l of linhas) linhasTexto.push(l.texto);
        const achados = localizarAssinantes({ numero: p, largura: vp1.width, altura: vp1.height, segmentos });
        if (!achados.length) continue;
        const vp = page.getViewport({ scale: ESCALA });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        for (const a of achados) {
          if (!a.quadro) { a.status = STATUS.BRANCO; a.tinta = 0; assinantes.push(a); continue; }
          const x = Math.floor(a.quadro.x0 * ESCALA), y = Math.floor(a.quadro.y0 * ESCALA);
          const w = Math.max(1, Math.floor((a.quadro.x1 - a.quadro.x0) * ESCALA));
          const h = Math.max(1, Math.floor((a.quadro.y1 - a.quadro.y0) * ESCALA));
          const cinza = cinzaDoCanvas(ctx, x, y, w, h);
          const med = medirTraco(cinza, w, h);
          let fraco = null;
          if (classificarTraco(med) === STATUS.BRANCO) fraco = medirTraco(cinza, w, h, { contraste: CONTRASTE_FRACO });
          a.tinta = med.tinta; a.espalhamento = med.espalhamento;
          a.status = classificarTraco(med, fraco);
          assinantes.push(a);
        }
        canvas.width = canvas.height = 0;
      }
    } finally {
      try { await doc.destroy(); } catch (_) { /* ignora */ }
    }
    return {
      cabecalho: extrairCabecalho(linhasTexto),
      assinantes, sha256, nome: arquivo.name || null, bytes: arquivo.size || buf.byteLength,
      reconhecido: assinantes.length > 0,
      conferido_em: new Date().toISOString(),
    };
  }

  // Compacta (gzip) para o Storage. Sem CompressionStream (navegador antigo),
  // devolve null e o envio segue sem compressão.
  async function compactarGzip(arquivo) {
    if (typeof raiz.CompressionStream !== 'function') return null;
    const stream = arquivo.stream().pipeThrough(new raiz.CompressionStream('gzip'));
    return await new Response(stream).blob();
  }

  const api = {
    STATUS, ESCALA,
    normalizarNome, mesmoNome, agruparTexto, extrairCabecalho, localizarAssinantes,
    medirTraco, classificarTraco, numeroConfere, cnpjConfere, dataConfere,
    casarFiscais, resumoAssinaturas, recalcularResumo, textoResumo,
    lerPdf360, compactarGzip, carregarPdfJs,
  };
  raiz.Pdf360 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
