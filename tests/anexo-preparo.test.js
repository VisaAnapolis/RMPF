// tests/anexo-preparo.test.js — preparo do anexo do lançamento manual
// (js/anexo-preparo.js): tipo e tamanho conferidos na escolha, foto reduzida
// a JPEG, PDF intacto e limite de 10 MB aplicado ao arquivo já preparado.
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

test('limite: estritamente menor que 10 MB, como as Storage rules', () => {
  assert.equal(AP.erroTamanho(10 * MB - 1), null);
  assert.match(AP.erroTamanho(10 * MB), /limite é 10 MB/);
  assert.match(AP.erroTamanho(12 * MB, true), /mesmo depois de reduzido/);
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

test('PDF segue intacto (sem regravar), com limite de 10 MB', async () => {
  let chamou = false;
  const regravar = async () => { chamou = true; return null; };
  const pdf = arq('relatorio.pdf', 'application/pdf', 3 * MB);
  const r = await AP.prepararAnexo(pdf, { regravar });
  assert.equal(r.ok, true);
  assert.equal(r.arquivo, pdf);
  assert.equal(r.reduzido, false);
  assert.equal(chamou, false);

  const grande = await AP.prepararAnexo(arq('grande.pdf', 'application/pdf', 11 * MB), { regravar });
  assert.equal(grande.ok, false);
  assert.match(grande.erro, /11 MB e o limite é 10 MB/);
});

test('GIF segue intacto (animação não passa por canvas)', async () => {
  const gif = arq('a.gif', 'image/gif', 500000);
  const r = await AP.prepararAnexo(gif, { regravar: jpegDe(1000) });
  assert.equal(r.ok, true);
  assert.equal(r.arquivo, gif);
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

test('navegador que não regrava: foto original, se couber no limite', async () => {
  const foto = arq('a.png', 'image/png', 2 * MB);
  const ok = await AP.prepararAnexo(foto, { regravar: falha });
  assert.equal(ok.ok, true);
  assert.equal(ok.arquivo, foto);
  const grande = await AP.prepararAnexo(arq('b.png', 'image/png', 12 * MB), { regravar: falha });
  assert.equal(grande.ok, false);
});

test('HEIC: convertido para JPEG quando o navegador abre; senão, recusa com orientação', async () => {
  const heic = arq('IMG_0001.HEIC', 'image/heic', 2 * MB);
  const ok = await AP.prepararAnexo(heic, { regravar: jpegDe(2.5 * MB) });   // converte mesmo se maior
  assert.equal(ok.ok, true);
  assert.equal(ok.arquivo.name, 'IMG_0001.jpg');
  assert.equal(ok.arquivo.type, 'image/jpeg');

  const nao = await AP.prepararAnexo(heic, { regravar: falha });
  assert.equal(nao.ok, false);
  assert.match(nao.erro, /HEIC/);
  assert.match(nao.erro, /Mais Compatível/);
});
