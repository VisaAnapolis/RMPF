// js/pdf360-assinaturas.js
// Conferência das assinaturas do PDF que o portal 360 gera (jsPDF) para o
// documento lavrado — Termo de Notificação, Auto de Infração etc.
//
// O PDF do 360 NÃO sai com assinatura digital: cada assinatura é uma IMAGEM num quadro,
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
// Fiscais e contribuinte, porém, podem baixar o PDF e assiná-lo
// DIGITALMENTE (gov.br, ICP-Brasil ou outro certificado) — ver "Assinatura
// digital" abaixo: aí o quadro fica sem traço e quem comprova é a assinatura.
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
      let nomeSeg = segs
        .filter(o => o !== s && o.y < s.y && s.y - o.y <= 16 && Math.abs((o.x0 + o.x1) / 2 - cx) <= 60)
        .sort((a, b) => b.y - a.y)[0];
      // Responsável que não foi incluído no 360 (legenda sem nome nem data):
      // o quadro fica logo acima da própria legenda — o contribuinte pode
      // ter assinado depois, com certificado digital.
      const semNome = !nomeSeg || RE_PAPEL_FISCAL.test(nomeSeg.texto) || RE_PAPEL_RESP.test(nomeSeg.texto);
      if (semNome && papel !== 'responsavel') continue;
      if (semNome) nomeSeg = { texto: '', y: s.y, h: s.h, x0: s.x0, x1: s.x1 };
      let nome = nomeSeg.texto || null, matricula = null;
      const mm = nome && nome.match(/^(.*?)\s*[—–-]\s*Matr[íi]cula\s*:?\s*(\d+)\s*$/i);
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

  // ── Assinatura digital (gov.br, ICP-Brasil ou qualquer certificado) ────
  // Fiscais e contribuinte podem baixar o PDF do 360 e assiná-lo
  // digitalmente — principalmente pelo assinador do gov.br, ou com
  // certificado ICP-Brasil (Adobe Reader etc.). Aí não há traço no quadro:
  // a assinatura é um dicionário /Sig com /ByteRange e /Contents (PKCS#7 /
  // CAdES). Aqui o app confere, sem servidor (WebCrypto):
  //   • integridade — o hash dos trechos assinados bate com o messageDigest
  //     (o PDF não mudou depois de assinado);
  //   • a assinatura criptográfica do titular (RSA, RSA-PSS ou ECDSA);
  //   • validade do certificado na data da assinatura.
  // Valendo os três, a assinatura é ✅ — QUALQUER certificado é aceito.
  // A cadeia só CLASSIFICA o certificado (mostrado ao gerente):
  //   'icp'   — ICP-Brasil (raiz em RAIZES_ICP_BRASIL, ou AC "ICP-Brasil");
  //   'govbr' — assinatura gov.br (AC do "Governo Federal do Brasil");
  //   'outro' — qualquer outra autoridade, inclusive autoassinado.
  // NÃO consulta revogação (LCR/OCSP): para valor jurídico pleno, o
  // documento deve ser validado em https://validar.iti.gov.br.
  //
  // Raízes confirmadas: SHA-256 do certificado DER. A v5 da ICP-Brasil foi
  // conferida pela cadeia de um PDF real assinado no Adobe Reader (validada
  // também pelo OpenSSL). Raiz fora das listas não reprova: só deixa de
  // ser "confirmada" (aviso na janela ✍️).
  const RAIZES_ICP_BRASIL = {
    'caa53fc6091c6951887c976e378f6ef89aa6377c55d97b6475422b71ed7e9b17': 'AC Raiz Brasileira v5',
  };
  const RAIZES_GOV_BR = {
    // Acrescentar a impressão digital da "AC Raiz do Governo Federal do
    // Brasil" quando houver um PDF assinado no gov.br para conferir.
  };
  const TIPO_CERT = { ICP: 'icp', GOVBR: 'govbr', OUTRO: 'outro' };
  const RE_GOVBR = /Governo Federal do Brasil|\bgov\.br\b/i;

  function hexDe(u8) {
    let s = '';
    for (let i = 0; i < u8.length; i++) s += (u8[i] < 16 ? '0' : '') + u8[i].toString(16);
    return s;
  }
  function bytesDeHex(h) {
    const n = h.length >> 1, out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
    return out;
  }
  function latin1(b) {
    let s = '';
    for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
    return s;
  }

  // DER mínimo: só comprimento definido (PKCS#7 de PDF é DER).
  function der(b, pos) {
    const tag = b[pos];
    let p = pos + 1, len = b[p++];
    if (len & 0x80) {
      const n = len & 0x7f;
      if (n < 1 || n > 4) throw new Error('DER: comprimento não suportado');
      len = 0;
      for (let i = 0; i < n; i++) len = len * 256 + b[p++];
    }
    const fim = p + len;
    if (fim > b.length) throw new Error('DER: fora do limite');
    return { tag, pos, ini: p, fim };
  }
  function filhos(b, n) {
    const out = [];
    for (let p = n.ini; p < n.fim;) { const f = der(b, p); out.push(f); p = f.fim; }
    return out;
  }
  const cru = (b, n) => b.subarray(n.pos, n.fim);
  const miolo = (b, n) => b.subarray(n.ini, n.fim);
  function oidDe(b, n) {
    const c = miolo(b, n), out = [];
    let v = 0;
    for (let i = 0; i < c.length; i++) {
      v = v * 128 + (c[i] & 0x7f);
      if (!(c[i] & 0x80)) {
        if (!out.length) { const a = v < 80 ? Math.floor(v / 40) : 2; out.push(a, v - a * 40); } else out.push(v);
        v = 0;
      }
    }
    return out.join('.');
  }
  function textoDer(b, n) {
    const c = miolo(b, n);
    if (n.tag === 0x1e) { let s = ''; for (let i = 0; i + 1 < c.length; i += 2) s += String.fromCharCode((c[i] << 8) | c[i + 1]); return s; }
    if (n.tag === 0x0c) return new TextDecoder('utf-8').decode(c);
    return latin1(c);
  }
  function tempoDer(b, n) {
    const s = textoDer(b, n);
    let m;
    if (n.tag === 0x17 && (m = s.match(/^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?Z$/))) {
      const a = +m[1];
      return Date.UTC(a < 50 ? 2000 + a : 1900 + a, m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    }
    if (n.tag === 0x18 && (m = s.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?(?:\.\d+)?Z$/))) {
      return Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    }
    return null;
  }
  const OID_NOME = { '2.5.4.3': 'CN', '2.5.4.10': 'O', '2.5.4.11': 'OU', '2.5.4.6': 'C' };
  function lerNome(b, n) {
    const out = [];
    for (const rdn of filhos(b, n)) for (const atv of filhos(b, rdn)) {
      const [o, v] = filhos(b, atv);
      const id = oidDe(b, o);
      out.push({ t: OID_NOME[id] || id, v: textoDer(b, v) });
    }
    return out;
  }
  const campoNome = (nome, t) => { const a = nome.find(x => x.t === t); return a ? a.v : null; };

  // AlgorithmIdentifier → { oid, pss: { hash, sal } | null, curva }.
  const HASH_OID = {
    '1.3.14.3.2.26': 'SHA-1', '2.16.840.1.101.3.4.2.1': 'SHA-256',
    '2.16.840.1.101.3.4.2.2': 'SHA-384', '2.16.840.1.101.3.4.2.3': 'SHA-512',
  };
  const OID_RSA = '1.2.840.113549.1.1.1';
  const OID_PSS = '1.2.840.113549.1.1.10';
  const OID_EC = '1.2.840.10045.2.1';
  const RSA_COM_HASH = {
    '1.2.840.113549.1.1.5': 'SHA-1', '1.2.840.113549.1.1.11': 'SHA-256',
    '1.2.840.113549.1.1.12': 'SHA-384', '1.2.840.113549.1.1.13': 'SHA-512',
  };
  const ECDSA_COM_HASH = {
    '1.2.840.10045.4.1': 'SHA-1', '1.2.840.10045.4.3.2': 'SHA-256',
    '1.2.840.10045.4.3.3': 'SHA-384', '1.2.840.10045.4.3.4': 'SHA-512',
  };
  const CURVAS = {
    '1.2.840.10045.3.1.7': ['P-256', 32], '1.3.132.0.34': ['P-384', 48], '1.3.132.0.35': ['P-521', 66],
  };
  function lerAlg(b, n) {
    const f = filhos(b, n);
    const out = { oid: oidDe(b, f[0]), pss: null, curva: null };
    if (out.oid === OID_PSS) {
      const pss = { hash: 'SHA-1', sal: 20 };
      if (f[1] && f[1].tag === 0x30) for (const p of filhos(b, f[1])) {
        if (p.tag === 0xa0) pss.hash = HASH_OID[oidDe(b, filhos(b, filhos(b, p)[0])[0])] || null;
        if (p.tag === 0xa2) { const i = filhos(b, p)[0]; pss.sal = parseInt(hexDe(miolo(b, i)) || '0', 16); }
      }
      out.pss = pss;
    }
    if (out.oid === OID_EC && f[1] && f[1].tag === 0x06) out.curva = oidDe(b, f[1]);
    return out;
  }

  function lerCertificado(b, n) {
    const [tbs, alg, sig] = filhos(b, n);
    const t = filhos(b, tbs);
    const i = t[0].tag === 0xa0 ? 1 : 0;
    const serial = t[i], emissor = t[i + 2], validade = t[i + 3], titular = t[i + 4], spki = t[i + 5];
    const [desde, ate] = filhos(b, validade);
    return {
      der: cru(b, n), tbs: cru(b, tbs),
      alg: lerAlg(b, alg),
      assinatura: b.subarray(sig.ini + 1, sig.fim), // BIT STRING: 1º byte = bits não usados
      serial: hexDe(miolo(b, serial)),
      emissorDer: hexDe(cru(b, emissor)), titularDer: hexDe(cru(b, titular)),
      emissor: lerNome(b, emissor), titular: lerNome(b, titular),
      desde: tempoDer(b, desde), ate: tempoDer(b, ate),
      spki: cru(b, spki), chave: lerAlg(b, filhos(b, spki)[0]),
    };
  }

  // ContentInfo → SignedData → certificados e o (primeiro) SignerInfo.
  function lerPkcs7(b) {
    const ci = der(b, 0);
    const [tipo, exp] = filhos(b, ci);
    if (oidDe(b, tipo) !== '1.2.840.113549.1.7.2') throw new Error('PKCS#7 sem SignedData');
    const partes = filhos(b, filhos(b, exp)[0]);
    const certs = [], vistos = new Set();
    for (const p of partes) if (p.tag === 0xa0) for (const c of filhos(b, p)) {
      if (c.tag !== 0x30) continue;
      const k = hexDe(cru(b, c));
      if (vistos.has(k)) continue; // a mesma AC repetida no pacote
      vistos.add(k);
      try { certs.push(lerCertificado(b, c)); } catch (_) { /* certificado exótico: ignora */ }
    }
    const si = filhos(b, partes[partes.length - 1])[0];
    const sp = filhos(b, si);
    let k = 1;
    const sid = sp[k++];
    let emissorSerial = null, ski = null;
    if (sid.tag === 0x30) {
      const [iss, ser] = filhos(b, sid);
      emissorSerial = { emissorDer: hexDe(cru(b, iss)), serial: hexDe(miolo(b, ser)) };
    } else ski = hexDe(miolo(b, sid));
    const algHash = oidDe(b, filhos(b, sp[k++])[0]);
    let attrsDer = null, messageDigest = null, signingTime = null;
    if (sp[k].tag === 0xa0) {
      const at = sp[k++];
      // A assinatura cobre os atributos codificados como SET (tag 0x31).
      attrsDer = new Uint8Array(cru(b, at)); attrsDer[0] = 0x31;
      for (const a of filhos(b, at)) {
        const [o, vals] = filhos(b, a);
        const id = oidDe(b, o), v = filhos(b, vals)[0];
        if (id === '1.2.840.113549.1.9.4') messageDigest = hexDe(miolo(b, v));
        if (id === '1.2.840.113549.1.9.5') signingTime = tempoDer(b, v);
      }
    }
    const algAss = lerAlg(b, sp[k++]);
    const assinatura = miolo(b, sp[k]);
    const porSki = ski && certs.find(c => hexDe(c.der).includes('0414' + ski));
    const assinante = (emissorSerial && certs.find(c => c.emissorDer === emissorSerial.emissorDer && c.serial === emissorSerial.serial)) ||
      porSki || certs.find(c => !certs.some(o => o !== c && o.emissorDer === c.titularDer)) || null;
    return { certs, assinante, algHash, algAss, assinatura, attrsDer, messageDigest, signingTime };
  }

  // ECDSA em DER (SEQUENCE { r, s }) → r‖s de tamanho fixo (WebCrypto).
  function ecdsaCru(sig, tam) {
    const s = der(sig, 0);
    const [r, ss] = filhos(sig, s);
    const fixo = (n) => {
      let v = miolo(sig, n);
      while (v.length > tam && v[0] === 0) v = v.subarray(1);
      const out = new Uint8Array(tam); out.set(v, tam - v.length); return out;
    };
    const out = new Uint8Array(tam * 2);
    out.set(fixo(r), 0); out.set(fixo(ss), tam);
    return out;
  }

  // Confere `assinatura` sobre `dados` com a chave pública de `cert`.
  //   alg: AlgorithmIdentifier da assinatura; hashPadrao: digestAlgorithm
  //   do SignerInfo (quando alg é só "rsaEncryption"/"ecPublicKey").
  // true / false; null = algoritmo que o app não sabe conferir.
  async function verificarAssinatura(subtle, cert, alg, hashPadrao, assinatura, dados) {
    if (!subtle || !cert || !alg) return null;
    try {
      const chave = cert.chave.oid;
      if (chave === OID_EC) {
        const curva = CURVAS[cert.chave.curva];
        const hash = ECDSA_COM_HASH[alg.oid] || (alg.oid === OID_EC ? hashPadrao : null);
        if (!curva || !hash) return null;
        const k = await subtle.importKey('spki', cert.spki, { name: 'ECDSA', namedCurve: curva[0] }, false, ['verify']);
        return await subtle.verify({ name: 'ECDSA', hash }, k, ecdsaCru(assinatura, curva[1]), dados);
      }
      if (chave === OID_RSA || chave === OID_PSS) {
        if (alg.oid === OID_PSS) {
          if (!alg.pss || !alg.pss.hash) return null;
          const k = await subtle.importKey('spki', cert.spki, { name: 'RSA-PSS', hash: alg.pss.hash }, false, ['verify']);
          return await subtle.verify({ name: 'RSA-PSS', saltLength: alg.pss.sal }, k, assinatura, dados);
        }
        const hash = RSA_COM_HASH[alg.oid] || (alg.oid === OID_RSA ? hashPadrao : null);
        if (!hash) return null;
        const k = await subtle.importKey('spki', cert.spki, { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']);
        return await subtle.verify('RSASSA-PKCS1-v1_5', k, assinatura, dados);
      }
      return null;
    } catch (_) { return null; }
  }

  // Data/hora local da assinatura: /M do PDF (já no fuso de quem assinou)
  // ou o signingTime do PKCS#7 no horário de Brasília.
  function quandoAssinatura(m, signingTime) {
    if (m) return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6] || '00'}`;
    if (signingTime == null) return null;
    try {
      return new Date(signingTime).toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 19);
    } catch (_) { return new Date(signingTime).toISOString().slice(0, 19).replace('T', ' '); }
  }

  // "NOME:12345678901" (e-CPF) ou "EMPRESA:12345678000190" (e-CNPJ).
  function nomeEDocumento(cn) {
    const m = String(cn || '').match(/^(.*?)\s*:\s*(\d{11}|\d{14})\s*$/);
    if (!m) return { nome: String(cn || '').trim(), documento: null };
    const d = m[2];
    return {
      nome: m[1].trim(),
      // CPF mascarado (dado pessoal); CNPJ é público.
      documento: d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`
        : `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`,
    };
  }

  async function conferirAssinaturaDigital(b, txt, faixa, op) {
    const [a0, l0, a1, l1] = faixa;
    const subtle = op.subtle;
    const ini = Math.max(0, txt.lastIndexOf(' obj', l0));
    const fimDic = txt.indexOf('endobj', a1);
    const dic = txt.slice(ini, l0) + txt.slice(a1, fimDic < 0 ? a1 + 4000 : fimDic);
    const mM = dic.match(/\/M\s*\(D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?/);
    const mApp = dic.match(/\/App\s*<<[\s\S]*?\/Name\s*\/([^\s/>\[(]+)/);
    const mSub = dic.match(/\/SubFilter\s*\/([^\s/>]+)/);
    const mNome = dic.match(/\/Name\s*\(([^)]{1,200})\)/);
    const out = {
      nome: null, documento: null, cn: null, ac: null, raiz: null, tipo: TIPO_CERT.OUTRO,
      quando: null, programa: mApp ? mApp[1].replace(/#([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))) : null,
      formato: mSub ? mSub[1] : null,
      integro: null, assinatura_ok: null, cadeia_ok: false, raiz_confirmada: false, valido_na_data: null,
      cobre_tudo: a0 === 0 && a1 + l1 === b.length,
      status: STATUS.CONFERIR, motivo: null, aviso: null,
    };
    let p7;
    try {
      const hex = txt.slice(l0, a1).replace(/[<>\s]/g, '');
      const bruto = bytesDeHex(hex);
      p7 = lerPkcs7(bruto.subarray(0, der(bruto, 0).fim));
    } catch (e) {
      out.motivo = 'assinatura digital ilegível';
      return out;
    }
    const cert = p7.assinante;
    if (cert) {
      out.cn = campoNome(cert.titular, 'CN') || (mNome ? mNome[1] : null);
      Object.assign(out, nomeEDocumento(out.cn));
      out.ac = campoNome(cert.emissor, 'CN');
    }
    out.quando = quandoAssinatura(mM, p7.signingTime);

    // 1. Integridade: hash dos trechos assinados × messageDigest.
    const hash = HASH_OID[p7.algHash];
    if (subtle && hash && p7.messageDigest) {
      const dados = new Uint8Array(l0 + l1);
      dados.set(b.subarray(a0, a0 + l0), 0);
      dados.set(b.subarray(a1, a1 + l1), l0);
      out.integro = hexDe(new Uint8Array(await subtle.digest(hash, dados))) === p7.messageDigest;
    }
    // 2. Assinatura do titular sobre os atributos assinados.
    if (cert && p7.attrsDer) {
      out.assinatura_ok = await verificarAssinatura(subtle, cert, p7.algAss, hash, p7.assinatura, p7.attrsDer);
    }
    if (cert) {
      // 3. Cadeia (só classifica): até a raiz autoassinada.
      let atual = cert, chegou = false;
      const nomesCadeia = [campoNome(cert.emissor, 'CN'), campoNome(cert.emissor, 'O')];
      for (let i = 0; i < 10; i++) {
        const autoassinado = atual.emissorDer === atual.titularDer;
        const pai = autoassinado ? atual : p7.certs.find(c => c !== atual && c.titularDer === atual.emissorDer);
        if (!pai) break;
        nomesCadeia.push(campoNome(pai.titular, 'CN'), campoNome(pai.titular, 'O'));
        const ok = await verificarAssinatura(subtle, pai, atual.alg, null, atual.assinatura, atual.tbs);
        if (ok !== true) break;
        if (autoassinado) { chegou = true; break; }
        atual = pai;
      }
      out.cadeia_ok = chegou;
      let fp = null;
      if (chegou) {
        out.raiz = campoNome(atual.titular, 'CN');
        fp = subtle ? hexDe(new Uint8Array(await subtle.digest('SHA-256', atual.der))) : null;
      }
      const nomes = nomesCadeia.filter(Boolean).join(' | ');
      if (fp && op.raizes[fp]) { out.tipo = TIPO_CERT.ICP; out.raiz_confirmada = true; }
      else if (fp && op.raizesGovBr[fp]) { out.tipo = TIPO_CERT.GOVBR; out.raiz_confirmada = true; }
      else if (RE_GOVBR.test(nomes)) out.tipo = TIPO_CERT.GOVBR;
      else if (/ICP-Brasil/i.test(nomes)) out.tipo = TIPO_CERT.ICP;

      // 4. Validade na data da assinatura.
      const t = p7.signingTime != null ? p7.signingTime
        : (mM ? Date.UTC(+mM[1], mM[2] - 1, +mM[3], +mM[4], +mM[5], +(mM[6] || 0)) : null);
      if (t != null && cert.desde != null && cert.ate != null) {
        // /M sem fuso: tolera ±1 dia na borda.
        const folga = p7.signingTime != null ? 0 : 86400000;
        out.valido_na_data = t >= cert.desde - folga && t <= cert.ate + folga;
      }
    }
    out.motivo =
      !cert ? 'certificado do assinante não encontrado'
      : out.integro === false ? 'o PDF foi ALTERADO depois de assinado'
      : out.integro == null ? 'não foi possível conferir a integridade'
      : out.assinatura_ok === false ? 'a assinatura criptográfica não confere'
      : out.assinatura_ok == null ? 'tipo de chave que o app não confere'
      : out.valido_na_data === false ? 'certificado vencido na data da assinatura'
      : null;
    if (!out.motivo) {
      out.status = STATUS.OK;
      // Não reprova: só informa o gerente.
      out.aviso = !out.cadeia_ok ? 'cadeia do certificado incompleta no PDF'
        : !out.raiz_confirmada ? (out.tipo === TIPO_CERT.OUTRO ? 'autoridade certificadora não reconhecida' : 'raiz não confirmada pelo app')
        : null;
    }
    return out;
  }

  // Lê todas as assinaturas digitais do PDF (bytes). Sem assinatura: [].
  //   opcoes: { raizes, raizesGovBr (impressões digitais), subtle (WebCrypto) }
  async function lerAssinaturasDigitais(bytes, opcoes) {
    const op = Object.assign({
      raizes: RAIZES_ICP_BRASIL,
      raizesGovBr: RAIZES_GOV_BR,
      subtle: raiz.crypto && raiz.crypto.subtle,
    }, opcoes || {});
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const txt = latin1(b);
    const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
    const out = [], vistos = new Set();
    let m;
    while ((m = re.exec(txt))) {
      const faixa = m.slice(1, 5).map(Number);
      const [a0, l0, a1, l1] = faixa;
      const chave = faixa.join(',');
      if (vistos.has(chave) || a0 !== 0 || l0 + 2 > a1 || a1 + l1 > b.length) continue;
      vistos.add(chave);
      out.push(await conferirAssinaturaDigital(b, txt, faixa, op));
    }
    // Várias assinaturas (cada fiscal assina por cima da anterior): cada
    // uma cobre a sua revisão; basta que uma assinatura íntegra cubra o
    // arquivo inteiro. Se nenhuma cobre, algo foi acrescentado depois.
    const algumaCobre = out.some(s => s.cobre_tudo && s.integro);
    for (const s of out) {
      if (!s.cobre_tudo && !algumaCobre && s.status === STATUS.OK) {
        s.status = STATUS.CONFERIR; s.motivo = 'o PDF recebeu alterações depois da assinatura';
      }
    }
    return out;
  }

  // Resumo do certificado (gravado no Firestore; pequeno).
  function resumoCertificado(d) {
    return {
      nome: d.nome || null, documento: d.documento || null, ac: d.ac || null,
      tipo: d.tipo || TIPO_CERT.OUTRO, status: d.status, integro: d.integro === true,
      quando: d.quando || null, programa: d.programa || null,
      motivo: d.motivo || null, aviso: d.aviso || null,
    };
  }

  const ORDEM_STATUS = { ok: 3, conferir: 2, branco: 1, ausente: 0 };
  // Junta as assinaturas digitais aos assinantes achados pelas legendas.
  //   1. nome de um fiscal do PDF → esse fiscal;
  //   2. nome de um fiscal da EQUIPE do formulário (o 360 nem sempre traz
  //      o fiscal que assinou pelo gov.br) → esse fiscal;
  //   3. qualquer outro (e-CPF do responsável, e-CNPJ da empresa, gov.br
  //      do contribuinte) → o contribuinte.
  // Vale o melhor resultado entre o traço e o certificado — exceto PDF
  // alterado depois de assinado, que nunca fica ✅.
  function aplicarAssinaturasDigitais(assinantes, certificados, fiscaisForm) {
    const lista = (assinantes || []).map(a => Object.assign({}, a));
    for (const c of certificados || []) {
      const cert = 'cn' in c ? resumoCertificado(c) : c;
      let alvo = lista.find(a => a.papel === 'fiscal' && cert.nome && mesmoNome(a.nome, cert.nome));
      if (!alvo && cert.nome) {
        const f = (fiscaisForm || []).find(x => mesmoNome(x.nome, cert.nome));
        if (f) {
          alvo = { papel: 'fiscal', nome: cert.nome, matricula: f.matricula || null, quando: cert.quando,
            pagina: null, quadro: null, status: STATUS.AUSENTE, tinta: null };
          lista.push(alvo);
        }
      }
      if (!alvo) alvo = lista.find(a => a.papel === 'responsavel');
      if (!alvo) {
        alvo = { papel: 'responsavel', nome: cert.nome, matricula: null, quando: cert.quando,
          pagina: null, quadro: null, status: STATUS.AUSENTE, tinta: null };
        lista.push(alvo);
      }
      if ((ORDEM_STATUS[cert.status] || 0) > (ORDEM_STATUS[alvo.status] || 0)) alvo.status = cert.status;
      if (!cert.integro && alvo.status === STATUS.OK && cert.motivo && /ALTERADO/.test(cert.motivo)) alvo.status = STATUS.CONFERIR;
      if (!alvo.nome) alvo.nome = cert.nome || null;
      if (!alvo.quando) alvo.quando = cert.quando || null;
      alvo.certificado = cert;
    }
    return lista;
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
        ...(a && a.certificado ? { certificado: a.certificado } : {}),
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
    // Certificados ficam à parte (os assinantes acima são só o traço) e são
    // casados de novo com a equipe a cada recálculo.
    const certificados = (leitura.certificados || []).map(x => ('cn' in x ? resumoCertificado(x) : x));
    const finais = aplicarAssinaturasDigitais(assinantes, certificados, c.fiscais || []);
    const { fiscais, extras } = casarFiscais(c.fiscais || [], finais);
    const resp = finais.find(a => a.papel === 'responsavel') || null;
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
      certificados,
      fiscais,
      fiscais_extras: extras,
      responsavel: resp
        ? { nome: resp.nome, quando: resp.quando, status: resp.status, tinta: resp.tinta, ...(resp.certificado ? { certificado: resp.certificado } : {}) }
        : { nome: null, quando: null, status: STATUS.AUSENTE, tinta: null },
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
      assinantes: resumo.assinantes, certificados: resumo.certificados || [],
      sha256: resumo.arquivo_sha256, nome: resumo.arquivo_nome,
      conferido_em: resumo.conferido_em,
    }, ctx);
    return r;
  }

  // "gov.br", "certificado ICP-Brasil" ou "certificado digital".
  function rotuloCertificado(cert) {
    if (!cert) return '';
    return cert.tipo === TIPO_CERT.GOVBR ? 'gov.br' : cert.tipo === TIPO_CERT.ICP ? 'certificado ICP-Brasil' : 'certificado digital';
  }

  // Texto curto para a dica do ícone e para a linha de resultado.
  function textoResumo(r) {
    if (!r) return 'PDF do 360 não anexado';
    const ok = r.fiscais.filter(f => f.status === STATUS.OK).length;
    const n = r.fiscais.length;
    const cert = r.responsavel && r.responsavel.certificado;
    const reg = r.regulado_ok ? (cert ? `contribuinte assinou (${rotuloCertificado(cert)})` : 'contribuinte assinou')
      : (r.responsavel && r.responsavel.status === STATUS.CONFERIR)
        ? (cert ? 'assinatura digital do contribuinte a conferir' : 'assinatura do contribuinte a conferir')
        : 'falta a assinatura do contribuinte';
    let t = `${ok}/${n} fiscais assinaram · ${reg}`;
    if (r.completo) t = `Assinado ${n === 1 ? 'pelo fiscal' : `pelos ${n}/${n} fiscais`} e pelo contribuinte${cert ? ` (${rotuloCertificado(cert)})` : ''}`;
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
    // Assinaturas digitais primeiro, numa cópia (o pdf.js pode transferir o
    // buffer para o worker).
    let digitais = [];
    try { digitais = await lerAssinaturasDigitais(new Uint8Array(buf.slice(0))); } catch (_) { digitais = []; }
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
      assinantes, certificados: digitais, sha256, nome: arquivo.name || null, bytes: arquivo.size || buf.byteLength,
      reconhecido: assinantes.length > 0,  // legendas do 360 achadas no texto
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
    medirTraco, classificarTraco, numeroConfere,
    RAIZES_ICP_BRASIL, RAIZES_GOV_BR, TIPO_CERT, rotuloCertificado, lerAssinaturasDigitais, aplicarAssinaturasDigitais, nomeEDocumento, cnpjConfere, dataConfere,
    casarFiscais, resumoAssinaturas, recalcularResumo, textoResumo,
    lerPdf360, compactarGzip, carregarPdfJs,
  };
  raiz.Pdf360 = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
