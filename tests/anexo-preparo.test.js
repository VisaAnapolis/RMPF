// tests/anexo-preparo.test.js — preparo do anexo do lançamento manual
// (js/anexo-preparo.js): tipo e tamanho conferidos na escolha, foto reduzida
// a JPEG, PDF escaneado comprimido (PdfEscaneado injetado), PDF com texto
// intacto e limites (PDF 5 MB, escaneado 2 MB, imagem 2 MB, OPF/SRV/CUR 2 MB)
// aplicados ao arquivo já preparado.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências). A regravação da
// imagem (canvas) só existe no navegador: aqui ela é injetada.

'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const AP = require('../js/anexo-preparo.js');

const MB = 1024 * 1024;
const arq = (nome, tipo, bytes) => new File([new Uint8Array(bytes)], nome, { type: tipo });
const jpegDe = bytes => async () => new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
const falha = async () => { throw new Error('sem decodificador'); };

test('classificar: MIME do navegador ou, vazio, a extensão', () => {
  assert.equal(AP.classificar(arq('a.pdf', 'application/pdf', 1)).categoria, 'pdf');
  assert.equal(AP.classificar(arq('A.PDF', '', 1)).categoria, 'pdf');
  assert.equal(AP.classificar(arq('foto.jpg', '', 1)).categoria, 'foto');
  assert.equal(AP.classificar(arq('x.png', 'image/png', 1)).categoria, 'foto');
  assert.equal(AP.classificar(arq('x.gif', 'image/gif', 1)).categoria, 'gif');
  assert.equal(AP.classificar(arq('IMG_1.HEIC', '', 1)).categoria, 'heic');
  assert.equal(AP.classificar(arq('IMG_1.heic', 'image/heic', 1)).categoria, 'heic');
  assert.equal(AP.classificar(arq('planilha.xlsx', 'application/vnd.ms-excel', 1)).categoria, null);
  assert.equal(AP.classificar(arq('doc.docx', '', 1)).categoria, null);
});

test('dimensoesReduzidas: lado maior em 2000 px, proporção mantida, nunca amplia', () => {
  assert.deepEqual(AP.dimensoesReduzidas(4032, 3024), { largura: 2000, altura: 1500, reduziu: true });
  assert.deepEqual(AP.dimensoesReduzidas(3024, 4032), { largura: 1500, altura: 2000, reduziu: true });
  assert.deepEqual(AP.dimensoesReduzidas(1080, 2400), { largura: 900, altura: 2000, reduziu: true });
  assert.deepEqual(AP.dimensoesReduzidas(1280, 960), { largura: 1280, altura: 960, reduziu: false });
  assert.deepEqual(AP.dimensoesReduzidas(2000, 10), { largura: 2000, altura: 10, reduziu: false });
});

test('nomeJpg troca a extensão (ou acrescenta)', () => {
  assert.equal(AP.nomeJpg('IMG_4803.jpeg'), 'IMG_4803.jpg');
  assert.equal(AP.nomeJpg('Print tela.PNG'), 'Print tela.jpg');
  assert.equal(AP.nomeJpg('IMG_1.HEIC'), 'IMG_1.jpg');
  assert.equal(AP.nomeJpg('semext'), 'semext.jpg');
  assert.equal(AP.nomeJpg('.oculto'), '.oculto.jpg');
});

test('limites estritamente menores: PDF 5 MB, escaneado 2 MB, imagem 2 MB (rules seguem em 10 MB)', () => {
  assert.equal(AP.MAX_RULES, 10 * MB);
  assert.equal(AP.erroTamanho(5 * MB - 1, false), null);
  assert.match(AP.erroTamanho(5 * MB, false), /limite para PDF é 5 MB/);
  assert.equal(AP.erroTamanho(2 * MB - 1, false, 'escaneado'), null);
  assert.match(AP.erroTamanho(2 * MB, false, 'escaneado'), /limite para PDF escaneado é 2 MB/);
  assert.match(AP.erroTamanho(2 * MB, false, 'escaneado'), /PDF gerado/);
  assert.equal(AP.erroTamanho(2 * MB - 1, true), null);
  assert.match(AP.erroTamanho(2 * MB, true), /limite para imagens é 2 MB/);
  assert.match(AP.erroTamanho(3 * MB, true, 'reduzida'), /mesmo depois de reduzida/);
  assert.match(AP.erroTamanho(3 * MB, true, 'sem-reducao'), /não conseguiu reduzir/);
});

test('sem arquivo, vazio ou tipo não aceito: recusa', async () => {
  assert.equal((await AP.prepararAnexo(null)).ok, false);
  const vazio = await AP.prepararAnexo(arq('a.pdf', 'application/pdf', 0));
  assert.equal(vazio.ok, false);
  assert.match(vazio.erro, /vazio/);
  const xls = await AP.prepararAnexo(arq('p.xlsx', 'application/vnd.ms-excel', 1000));
  assert.equal(xls.ok, false);
  assert.match(xls.erro, /PDF ou imagem/);
});

test('PDF sem o leitor de PDF (sem rede) segue intacto, com limite de 5 MB', async () => {
  let chamou = false;
  const regravar = async () => { chamou = true; return null; };
  const pdf = arq('relatorio.pdf', 'application/pdf', 3 * MB);
  const r = await AP.prepararAnexo(pdf, { regravar, pdf: null });
  assert.equal(r.ok, true);
  assert.equal(r.arquivo, pdf);
  assert.equal(r.reduzido, false);
  assert.equal(chamou, false);

  const grande = await AP.prepararAnexo(arq('grande.pdf', 'application/pdf', 6 * MB), { regravar, pdf: null });
  assert.equal(grande.ok, false);
  assert.match(grande.erro, /PDF tem 6,0 MB e o limite para PDF é 5 MB/);

  const quase = await AP.prepararAnexo(arq('ok.pdf', 'application/pdf', 4.5 * MB), { regravar, pdf: null });
  assert.equal(quase.ok, true);   // PDF não cai no limite de imagem
});

// Dublê do PdfEscaneado: analisar() devolve `info`; comprimir() devolve
// `saida` bytes (ou falha). decidir/vale são os de verdade.
const PE = require('../js/pdf-escaneado.js');
function pdfDuble(info, saida) {
  const chamadas = { analisar: 0, comprimir: 0 };
  return {
    chamadas,
    decidir: PE.decidir, vale: PE.vale,
    analisar: async buf => { chamadas.analisar++; return Object.assign({ bytes: buf.byteLength }, info); },
    comprimir: async () => {
      chamadas.comprimir++;
      if (saida == null) throw new Error('sem jsPDF');
      return { blob: new Blob([new Uint8Array(saida)], { type: 'application/pdf' }), paginas: info.paginas };
    },
  };
}

test('PDF escaneado pesado: trocado pela cópia comprimida, com explicação didática', async () => {
  const d = pdfDuble({ paginas: 2, escaneado: true, assinado: false }, 900 * 1024);
  const r = await AP.prepararAnexo(arq('scan.pdf', 'application/pdf', 8.2 * MB), { pdf: d });
  assert.equal(r.ok, true);
  assert.equal(r.reduzido, true);
  assert.equal(r.escaneado, true);
  assert.equal(r.arquivo.name, 'scan.pdf');
  assert.equal(r.arquivo.type, 'application/pdf');
  assert.equal(r.arquivo.size, 900 * 1024);
  assert.match(r.descricao, /foto do papel/);
  assert.match(r.descricao, /compactou este PDF/);
  assert.match(r.descricao, /perder um pouco da qualidade/);
  assert.match(r.descricao, /compactou este PDF \(8,2 MB → 0,88 MB\) e as páginas/);
  assert.match(r.descricao, /O ideal é sempre o PDF gerado/);
});

test('PDF escaneado: cópia ainda ≥ 2 MB é recusada, sugerindo o PDF gerado', async () => {
  const d = pdfDuble({ paginas: 20, escaneado: true }, 3 * MB);
  const r = await AP.prepararAnexo(arq('livro.pdf', 'application/pdf', 4.9 * MB), { pdf: d });
  assert.equal(r.ok, false);
  assert.match(r.erro, /mesmo compactado, ficou com 3,0 MB/);
  assert.match(r.erro, /limite para PDF escaneado é 2 MB/);
});

test('PDF escaneado sem compressão possível: limite de 2 MB no original', async () => {
  const semJsPdf = pdfDuble({ paginas: 3, escaneado: true }, null);
  const grande = await AP.prepararAnexo(arq('s.pdf', 'application/pdf', 3 * MB), { pdf: semJsPdf });
  assert.equal(grande.ok, false);
  assert.match(grande.erro, /PDF escaneado/);
  const pequeno = await AP.prepararAnexo(arq('s.pdf', 'application/pdf', 1.5 * MB), { pdf: semJsPdf });
  assert.equal(pequeno.ok, true);
  assert.equal(pequeno.reduzido, false);
  assert.equal(pequeno.escaneado, true);
  assert.match(pequeno.descricao, /PDF gerado/);

  const semGanho = pdfDuble({ paginas: 3, escaneado: true }, 1.45 * MB);   // só 3% menor
  const r = await AP.prepararAnexo(arq('s.pdf', 'application/pdf', 1.5 * MB), { pdf: semGanho });
  assert.equal(r.reduzido, false);
});

test('PDF com texto ou assinado: nunca comprimido, limite de 5 MB', async () => {
  const texto = pdfDuble({ paginas: 1, escaneado: false }, 10);
  const r1 = await AP.prepararAnexo(arq('t.pdf', 'application/pdf', 4 * MB), { pdf: texto });
  assert.equal(r1.ok, true);
  assert.equal(r1.reduzido, false);
  assert.equal(texto.chamadas.comprimir, 0);

  const assinado = pdfDuble({ paginas: 1, escaneado: true, assinado: true }, 10);
  const r2 = await AP.prepararAnexo(arq('x_assinado.pdf', 'application/pdf', 4 * MB), { pdf: assinado });
  assert.equal(r2.ok, true);                // assinado escaneado: vale o limite de 5 MB
  assert.equal(r2.reduzido, false);
  assert.equal(assinado.chamadas.comprimir, 0);
});

test('PDF leve (< 250 KB) nem é analisado; falha na análise = PDF comum', async () => {
  const d = pdfDuble({ paginas: 1, escaneado: true }, 10);
  await AP.prepararAnexo(arq('l.pdf', 'application/pdf', 200 * 1024), { pdf: d });
  assert.equal(d.chamadas.analisar, 0);
  const quebra = { analisar: async () => { throw new Error('sem rede'); }, decidir: PE.decidir, vale: PE.vale, comprimir: async () => null };
  const r = await AP.prepararAnexo(arq('q.pdf', 'application/pdf', 3 * MB), { pdf: quebra });
  assert.equal(r.ok, true);
  assert.equal(r.escaneado, undefined);
});

test('erroLimiteTipo: OPF, SRV e CUR até 2 MB; PLT e outros sem limite próprio', () => {
  assert.equal(AP.erroLimiteTipo(2 * MB - 1, 'OPF'), null);
  assert.match(AP.erroLimiteTipo(2 * MB, 'OPF'), /Operações fiscais \(OPF\) o limite é 2 MB/);
  assert.match(AP.erroLimiteTipo(3 * MB, 'srv'), /\(SRV\)/);
  assert.match(AP.erroLimiteTipo(3 * MB, 'CUR'), /\(CUR\)/);
  assert.equal(AP.erroLimiteTipo(4 * MB, 'PLT'), null);
  assert.equal(AP.erroLimiteTipo(4 * MB, null), null);
});

test('prepararAnexo com tipo: aplica o limite do tipo ao arquivo já preparado', async () => {
  const pdf = arq('r.pdf', 'application/pdf', 3 * MB);
  const opf = await AP.prepararAnexo(pdf, { pdf: null, tipo: 'OPF' });
  assert.equal(opf.ok, false);
  assert.match(opf.erro, /OPF/);
  const plt = await AP.prepararAnexo(pdf, { pdf: null, tipo: 'PLT' });
  assert.equal(plt.ok, true);
  // escaneado comprimido abaixo de 2 MB passa no OPF
  const d = pdfDuble({ paginas: 2, escaneado: true }, 700 * 1024);
  const ok = await AP.prepararAnexo(arq('s.pdf', 'application/pdf', 8 * MB), { pdf: d, tipo: 'OPF' });
  assert.equal(ok.ok, true);
});

test('GIF segue intacto (animação não passa por canvas), com limite de imagem', async () => {
  const gif = arq('a.gif', 'image/gif', 500000);
  const r = await AP.prepararAnexo(gif, { regravar: jpegDe(1000) });
  assert.equal(r.ok, true);
  assert.equal(r.arquivo, gif);
  const grande = await AP.prepararAnexo(arq('b.gif', 'image/gif', 3 * MB), { regravar: jpegDe(1000) });
  assert.equal(grande.ok, false);
  assert.match(grande.erro, /limite para imagens é 2 MB/);
});

test('foto grande é trocada pela cópia JPEG reduzida', async () => {
  const foto = arq('IMG_4803.jpeg', 'image/jpeg', 6485362);
  const r = await AP.prepararAnexo(foto, { regravar: jpegDe(466545) });
  assert.equal(r.ok, true);
  assert.equal(r.reduzido, true);
  assert.equal(r.bytesOriginal, 6485362);
  assert.equal(r.arquivo.name, 'IMG_4803.jpg');
  assert.equal(r.arquivo.type, 'image/jpeg');
  assert.equal(r.arquivo.size, 466545);
  assert.match(r.descricao, /6,2 MB → 0,44 MB/);
});

test('foto acima de 10 MB passa se a cópia reduzida couber', async () => {
  const r = await AP.prepararAnexo(arq('pano.jpg', 'image/jpeg', 14 * MB), { regravar: jpegDe(900000) });
  assert.equal(r.ok, true);
  assert.equal(r.reduzido, true);
});

test('cópia que não fica ≥10% menor: segue o original (ex.: foto do WhatsApp)', async () => {
  const foto = arq('WhatsApp Image.jpeg', 'image/jpeg', 150000);
  const maior = await AP.prepararAnexo(foto, { regravar: jpegDe(160000) });
  assert.equal(maior.arquivo, foto);
  assert.equal(maior.reduzido, false);
  const quase = await AP.prepararAnexo(foto, { regravar: jpegDe(140000) });   // só 6,7% menor
  assert.equal(quase.arquivo, foto);
  const bem = await AP.prepararAnexo(foto, { regravar: jpegDe(130000) });     // 13% menor
  assert.equal(bem.reduzido, true);
});

test('navegador que não regrava: foto original, se couber no limite de 2 MB', async () => {
  const foto = arq('a.png', 'image/png', 1.5 * MB);
  const ok = await AP.prepararAnexo(foto, { regravar: falha });
  assert.equal(ok.ok, true);
  assert.equal(ok.arquivo, foto);
  const grande = await AP.prepararAnexo(arq('b.jpg', 'image/jpeg', 5 * MB), { regravar: falha });
  assert.equal(grande.ok, false);
  assert.match(grande.erro, /não conseguiu reduzir/);
});

test('cópia reduzida que ainda passa de 2 MB: recusa', async () => {
  const r = await AP.prepararAnexo(arq('vitrine.jpg', 'image/jpeg', 9 * MB), { regravar: jpegDe(2.5 * MB) });
  assert.equal(r.ok, false);
  assert.match(r.erro, /mesmo depois de reduzida/);
});

test('original acima de 2 MB: a cópia entra mesmo com ganho < 10% se couber', async () => {
  const foto = arq('c.jpg', 'image/jpeg', 2.1 * MB);
  const r = await AP.prepararAnexo(foto, { regravar: jpegDe(1.95 * MB) });   // ~7% menor
  assert.equal(r.ok, true);
  assert.equal(r.reduzido, true);
  assert.equal(r.arquivo.size, Math.round(1.95 * MB));
});

test('HEIC: convertido para JPEG quando o navegador abre; senão, recusa com orientação', async () => {
  const heic = arq('IMG_0001.HEIC', 'image/heic', 1 * MB);
  const ok = await AP.prepararAnexo(heic, { regravar: jpegDe(1.2 * MB) });   // converte mesmo se maior
  assert.equal(ok.ok, true);
  assert.equal(ok.arquivo.name, 'IMG_0001.jpg');
  assert.equal(ok.arquivo.type, 'image/jpeg');

  const nao = await AP.prepararAnexo(heic, { regravar: falha });
  assert.equal(nao.ok, false);
  assert.match(nao.erro, /HEIC/);
  assert.match(nao.erro, /Mais Compatível/);
});
