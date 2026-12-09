// tests/pdf360-assinaturas.test.js
// Conferência das assinaturas do PDF do 360 (js/pdf360-assinaturas.js) e o
// ícone ✍️ das telas (js/utils.js). Dados FICTÍCIOS — nenhum nome real.
//
// Rodar: `node --test tests/` (Node ≥ 20, sem dependências).

'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const P = require('../js/pdf360-assinaturas.js');

// ── Página de assinaturas sintética (mesmo layout do jsPDF do 360) ────────
// Duas colunas de fiscais e o responsável embaixo, à esquerda. y = topo (pt).
function item(str, cx, y, w) { return { str, x: cx - w / 2, y, w, h: 7.4 }; }
const PAGINA2 = [
  item('ANA PAULA DE SOUZA — Matrícula 1111', 160, 152, 190),
  item('Fiscal — 03/12/2026, 12:59:53', 160, 161, 110),
  item('BRUNO LIMA — Matrícula 2222', 433, 152, 160),
  item('Fiscal — 03/12/2026, 13:02:33', 433, 161, 110),
  item('CÁSSIA MARIA JOSÉ DOS REIS — Matrícula 3333', 160, 237, 220),
  item('Fiscal — 03/12/2026, 13:04:24', 160, 246, 110),
  item('Maria Contribuinte Teste', 160, 322, 100),
  item('Responsável pelo Estabelecimento — 03/12/2026, 13:09:47', 160, 331, 200),
  item('Impresso em 03/12/2026, 13:12:05', 90, 800, 120),
];

test('localiza legendas, nomes, matrículas e quadros das assinaturas', () => {
  const { segmentos } = P.agruparTexto(PAGINA2);
  const ass = P.localizarAssinantes({ numero: 2, largura: 595.28, altura: 841.89, segmentos });
  assert.deepEqual(ass.map(a => [a.papel, a.nome, a.matricula, a.quando]), [
    ['fiscal', 'ANA PAULA DE SOUZA', '1111', '2026-12-03 12:59:53'],
    ['fiscal', 'BRUNO LIMA', '2222', '2026-12-03 13:02:33'],
    ['fiscal', 'CÁSSIA MARIA JOSÉ DOS REIS', '3333', '2026-12-03 13:04:24'],
    ['responsavel', 'Maria Contribuinte Teste', null, '2026-12-03 13:09:47'],
  ]);
  // Quadro acima do nome, sem invadir a linha de texto de cima nem a coluna vizinha.
  const [a, b, c] = ass;
  assert.ok(a.quadro.y1 < 152 && a.quadro.y1 > 140);
  assert.ok(c.quadro.y0 > 161, 'o quadro da 2ª linha começa abaixo da legenda da 1ª');
  assert.ok(a.quadro.x1 <= b.quadro.x0 + 1, 'colunas não se sobrepõem');
});

test('cabeçalho: nº, CNPJ e data da inspeção', () => {
  const { linhas } = P.agruparTexto([
    item('TERMO DE NOTIFICAÇÃO', 300, 120, 150),
    item('Nº TN-2026-00077', 300, 130, 90),
    { str: 'CPF/CNPJ', x: 57, y: 200, w: 40, h: 8 },
    { str: '12.345.678/0001-90', x: 240, y: 200, w: 90, h: 8 },
    { str: 'Data da inspeção', x: 57, y: 300, w: 70, h: 8 },
    { str: '03/12/2026', x: 240, y: 300, w: 50, h: 8 },
  ]);
  const cab = P.extrairCabecalho(linhas.map(l => l.texto));
  assert.deepEqual(cab, { numero: 'TN-2026-00077', cnpj: '12.345.678/0001-90', data: '2026-12-03', titulo: 'TERMO DE NOTIFICAÇÃO' });
});

// ── Medição do traço (imagens sintéticas em tons de cinza) ───────────────
function tela(w, h, fundo) { return new Uint8ClampedArray(w * h).fill(fundo == null ? 255 : fundo); }
function pincel(g, w, h, x, y, r, cor) {
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    const X = Math.round(x + dx), Y = Math.round(y + dy);
    if (X >= 0 && Y >= 0 && X < w && Y < h && dx * dx + dy * dy <= r * r) g[Y * w + X] = cor;
  }
}
// Assinatura cursiva (senoides), da esquerda à direita do quadro.
function assinar(g, w, h, x0, x1, cor, r) {
  for (let x = x0; x <= x1; x += 0.5) {
    const y = h * 0.5 + Math.sin(x / 9) * h * 0.22 + Math.sin(x / 23) * h * 0.08;
    pincel(g, w, h, x, y, r || 1.5, cor);
  }
}
function borrar(g, w, h) {
  const o = new Uint8ClampedArray(g);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += g[(y + dy) * w + x + dx];
    o[y * w + x] = s / 9;
  }
  return o;
}
// Foto de papel (retângulo cinza com sombra e grão) no meio do quadro branco.
function fotoPapel(g, w, h, { base = 140, sombra = 40, grao = 6, semente = 7 } = {}) {
  let s = semente;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const x0 = Math.round(w * 0.1), x1 = Math.round(w * 0.9), y0 = Math.round(h * 0.15), y1 = Math.round(h * 0.9);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    g[y * w + x] = base + sombra * (x - x0) / (x1 - x0) + (rnd() - 0.5) * 2 * grao;
  }
  return { x0, x1, y0, y1 };
}
const W = 750, H = 195;
const regua = (g) => { for (let x = 20; x < W - 20; x++) g[(H - 3) * W + x] = 40; };

test('traço: assinatura de tablet (fundo transparente) = ok; quadro vazio = em branco', () => {
  const g = tela(W, H); assinar(g, W, H, 150, 600, 20); regua(g);
  assert.equal(P.classificarTraco(P.medirTraco(g, W, H)), 'ok');
  const vazio = tela(W, H); regua(vazio);
  const m = P.medirTraco(vazio, W, H);
  assert.equal(m.tinta, 0, 'a régua da assinatura não conta como traço');
  assert.equal(P.classificarTraco(m), 'branco');
});

test('traço: foto de papel com traço fraco e desfocado = ok; papel sem traço (com sombra e grão) = em branco', () => {
  const g = tela(W, H); regua(g);
  const r = fotoPapel(g, W, H);
  assinar(g, W, H, r.x0 + 40, r.x1 - 60, 85, 2.5);
  const m = P.medirTraco(borrar(g, W, H), W, H);
  assert.ok(m.foto, 'reconhece a foto opaca');
  assert.equal(P.classificarTraco(m), 'ok');

  const papel = tela(W, H); regua(papel);
  fotoPapel(papel, W, H, { sombra: 70, grao: 9 });
  const mp = P.medirTraco(borrar(papel, W, H), W, H);
  assert.equal(P.classificarTraco(mp), 'branco', 'o contorno da foto e a sombra não são traço');
});

test('traço: mancha de fundo mal removido não vira assinatura', () => {
  const g = tela(W, H);
  for (let y = 40; y < 150; y++) for (let x = 200; x < 380; x++) g[y * W + x] = 150;
  const m = P.medirTraco(borrar(g, W, H), W, H);
  assert.notEqual(P.classificarTraco(m), 'ok');
});

test('traço: assinatura muito clara vira "conferir" (nunca ✅ nem ❌)', () => {
  const g = tela(W, H); regua(g);
  const r = fotoPapel(g, W, H, { base: 170, sombra: 10, grao: 3 });
  assinar(g, W, H, r.x0 + 40, r.x1 - 60, 150, 2.5);
  const cinza = borrar(g, W, H);
  const forte = P.medirTraco(cinza, W, H);
  const fraco = P.medirTraco(cinza, W, H, { contraste: 14 });
  assert.equal(P.classificarTraco(forte, fraco), 'conferir');
});

// ── Comparações com o formulário ──────────────────────────────────────────
test('nº do documento: aceita as formas usuais de digitar', () => {
  for (const d of ['2026-00050', 'TN-2026-00050', '50/2026', '00050', 'TN 50 2026']) {
    assert.equal(P.numeroConfere(d, 'TN-2026-00050'), true, d);
  }
  for (const d of ['2026-00051', '51', '50/2025']) assert.equal(P.numeroConfere(d, 'TN-2026-00050'), false, d);
  assert.equal(P.numeroConfere('50', null), null);
  assert.equal(P.cnpjConfere('12345678000190', '12.345.678/0001-90'), true);
  assert.equal(P.cnpjConfere('12345678000199', '12.345.678/0001-90'), false);
  assert.equal(P.dataConfere('2026-12-03', '2026-12-03'), true);
});

test('nomes: sem acento e sem partículas; cadastro abreviado casa se o 1º nome bate', () => {
  assert.ok(P.mesmoNome('Cássia Maria José dos Reis', 'CASSIA MARIA JOSE DOS REIS'));
  assert.ok(P.mesmoNome('Cássia Reis', 'CÁSSIA MARIA JOSÉ DOS REIS'));
  assert.ok(!P.mesmoNome('Maria Reis', 'CÁSSIA MARIA JOSÉ DOS REIS'));
  assert.ok(!P.mesmoNome('Cássia', 'CÁSSIA MARIA JOSÉ DOS REIS'), 'um nome só não basta');
});

const LEITURA = {
  cabecalho: { numero: 'TN-2026-00077', cnpj: '12.345.678/0001-90', data: '2026-12-03' },
  sha256: 'abc', nome: 'tn.pdf', conferido_em: '2026-12-03T16:00:00.000Z',
  assinantes: [
    { papel: 'fiscal', nome: 'ANA PAULA DE SOUZA', matricula: '1111', quando: '2026-12-03 12:59:53', status: 'ok', tinta: 6.2 },
    { papel: 'fiscal', nome: 'BRUNO LIMA', matricula: '2222', quando: '2026-12-03 13:02:33', status: 'branco', tinta: 0 },
    { papel: 'responsavel', nome: 'Maria Contribuinte Teste', matricula: null, quando: '2026-12-03 13:09:47', status: 'ok', tinta: 5.1 },
  ],
};
const CTX = {
  fiscais: [
    { nome: 'Ana Paula Souza', email: 'ana@x', matricula: null },
    { nome: 'Bruno Lima', email: 'bruno@x', matricula: '2222' },
  ],
  numeroDoc: '2026-00077', cnpj: '12.345.678/0001-90', data: '2026-12-03',
};

test('resumo: casa por matrícula e por nome; falta de assinatura não some', () => {
  const r = P.resumoAssinaturas(LEITURA, CTX);
  assert.deepEqual(r.fiscais.map(f => [f.email, f.status, f.casado_por, f.matricula]), [
    ['ana@x', 'ok', 'nome', '1111'],
    ['bruno@x', 'branco', 'matricula', '2222'],
  ]);
  assert.equal(r.todos_fiscais_ok, false);
  assert.equal(r.regulado_ok, true);
  assert.equal(r.completo, false);
  assert.deepEqual(r.confere, { numero: true, cnpj: true, data: true });
  assert.ok(JSON.stringify(r).length < 2000, 'resumo pequeno (Firestore)');

  // Fiscal da equipe que não está no PDF = ausente.
  const r2 = P.resumoAssinaturas(LEITURA, { ...CTX, fiscais: [...CTX.fiscais, { nome: 'Carlos Novo', email: 'c@x' }] });
  assert.equal(r2.fiscais[2].status, 'ausente');
  // Equipe mudou na edição: recalcula sem o PDF.
  const r3 = P.recalcularResumo(r, { ...CTX, fiscais: [CTX.fiscais[0]] });
  assert.equal(r3.completo, true);
  assert.equal(r3.fiscais_extras.length, 1);
  // Nº de outro documento: não confere (e não fica completo).
  const r4 = P.resumoAssinaturas(LEITURA, { ...CTX, fiscais: [CTX.fiscais[0]], numeroDoc: '2026-00078' });
  assert.equal(r4.confere.numero, false);
  assert.equal(r4.completo, false);
});

// ── Ícone ✍️ (js/utils.js) ────────────────────────────────────────────────
test('ícone ✍️: verde completo, amarelo com falta, cinza sem PDF (só documento entregue)', () => {
  const sandbox = { console, window: {}, document: undefined };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js/utils.js'), 'utf8'), sandbox, { filename: 'utils.js' });
  const completo = P.recalcularResumo(P.resumoAssinaturas(LEITURA, CTX), { ...CTX, fiscais: [CTX.fiscais[0]] });
  const base = { id: 'L1', origem: 'insp360', tipo_codigo: 'VIS', documento: 'TERMO DE NOTIFICAÇÃO', numero: '2026-00077' };
  assert.equal(sandbox.assinaturas360Estado({ ...base, assinaturas_360: completo }), 'ok');
  assert.equal(sandbox.assinaturas360Estado({ ...base, assinaturas_360: P.resumoAssinaturas(LEITURA, CTX) }), 'falta');
  assert.equal(sandbox.assinaturas360Estado(base), 'sem');
  assert.equal(sandbox.assinaturas360Estado({ ...base, origem: 'visa_csv' }), null, 'só Lançamento 360');
  assert.match(sandbox.assinaturas360Html({ ...base, assinaturas_360: completo }), /class="ass360 ass360-ok"[^>]*>🔖</);
  assert.match(sandbox.assinaturas360Html(base), /title="Check do documento — clique para ver"/);
  assert.doesNotMatch(sandbox.assinaturas360Html({ ...base, assinaturas_360: completo }), /[Aa]ssina/);
  // Janela ✍️: só ✅/❌, nomes e horários, sem explicações nem selo.
  const falta = P.resumoAssinaturas(LEITURA, CTX);
  const corpo = sandbox._ass360CorpoHtml({ ...base, assinaturas_360: { ...falta, confere: { numero: true, cnpj: false, data: true } } });
  assert.doesNotMatch(corpo, /[Aa]ssina|não encontrada|conferir no PDF|Conferência automática|🔏|Também no PDF/);
  assert.match(corpo, /CNPJ não confere/);
  assert.doesNotMatch(corpo, /nº confere|data confere/);
  assert.doesNotMatch(sandbox._ass360CorpoHtml({ ...base, assinaturas_360: { ...completo, confere: { numero: true, cnpj: true, data: true } } }), /confere/);
  assert.match(sandbox._ass360CorpoHtml(base), /^<p[^>]*>PDF não anexado\.<\/p>$/);
  // Assinatura digital: tipo (gov.br / ICP-Brasil / outro) e motivo.
  assert.match(sandbox._certHtml360({ tipo: 'govbr', ac: 'AC Final Teste', aviso: 'raiz não confirmada pelo app' }, 'ok'),
    /🔏 gov\.br \(AC Final Teste\).*raiz não confirmada/);
  assert.match(sandbox._certHtml360({ tipo: 'outro', motivo: 'o PDF foi ALTERADO depois de assinado' }, 'conferir'), /ALTERADO/);
  assert.equal(sandbox._ass360Resumo({ ...completo, responsavel: { ...completo.responsavel, certificado: { tipo: 'icp' } } }),
    'Assinado por o fiscal e pelo contribuinte (certificado ICP-Brasil)');
});

// ── Assinatura digital (gov.br, ICP-Brasil, qualquer certificado) ─────────
// Cadeias e PDFs montados aqui mesmo (DER à mão + node:crypto). Nenhum
// certificado real: nomes, CPFs e autoridades são fictícios.
const crypto = require('node:crypto');
function derLen(n) {
  if (n < 128) return Buffer.from([n]);
  const b = []; while (n) { b.unshift(n & 255); n = Math.floor(n / 256); }
  return Buffer.from([0x80 | b.length, ...b]);
}
function tlv(tag, ...partes) { const c = Buffer.concat(partes); return Buffer.concat([Buffer.from([tag]), derLen(c.length), c]); }
const SEQ = (...p) => tlv(0x30, ...p), SET = (...p) => tlv(0x31, ...p);
function OID(s) {
  const a = s.split('.').map(Number), out = [a[0] * 40 + a[1]];
  for (const v of a.slice(2)) { const t = [v & 127]; let x = Math.floor(v / 128); while (x) { t.unshift((x & 127) | 128); x = Math.floor(x / 128); } out.push(...t); }
  return tlv(6, Buffer.from(out));
}
const INT = (n) => tlv(2, Buffer.from([n]));
const UTF8 = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const UTC = (d) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z'));
const NULO = Buffer.from([5, 0]);
const SHA256 = SEQ(OID('2.16.840.1.101.3.4.2.1'), NULO);
const nomeX509 = (cn, o) => SEQ(SET(SEQ(OID('2.5.4.10'), UTF8(o))), SET(SEQ(OID('2.5.4.3'), UTF8(cn))));

// Algoritmos: RSA PKCS#1 v1.5, RSA-PSS e ECDSA P-256 (o gov.br pode usar
// curva elíptica).
const ALG = {
  rsa: { gerar: () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
    id: SEQ(OID('1.2.840.113549.1.1.11'), NULO), siId: SEQ(OID('1.2.840.113549.1.1.1'), NULO),
    assinar: (d, k) => crypto.sign('sha256', d, k) },
  pss: { gerar: () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }),
    id: SEQ(OID('1.2.840.113549.1.1.10'), SEQ(tlv(0xa0, SHA256),
      tlv(0xa1, SEQ(OID('1.2.840.113549.1.1.8'), SHA256)), tlv(0xa2, INT(32)))),
    assinar: (d, k) => crypto.sign('sha256', d, { key: k, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }) },
  ec: { gerar: () => crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }),
    id: SEQ(OID('1.2.840.10045.4.3.2')),
    assinar: (d, k) => crypto.sign('sha256', d, k) },
};
ALG.pss.siId = ALG.pss.id; ALG.ec.siId = ALG.ec.id;

function certificado(serial, emissor, titular, pub, privEmissor, algEmissor, desde, ate) {
  const tbs = SEQ(tlv(0xa0, INT(2)), INT(serial), algEmissor.id, emissor, SEQ(UTC(desde), UTC(ate)), titular,
    pub.export({ type: 'spki', format: 'der' }));
  return SEQ(tbs, algEmissor.id, tlv(3, Buffer.concat([Buffer.from([0]), algEmissor.assinar(tbs, privEmissor)])));
}
// Cadeia raiz → AC → titular, toda no mesmo algoritmo.
function cadeia(tipo, cnTitular, { raiz = 'Raiz de Teste', ac = 'AC de Teste', o = 'Autoridade de Teste' } = {}) {
  const alg = ALG[tipo];
  const kR = alg.gerar(), kA = alg.gerar(), kT = alg.gerar();
  const nR = nomeX509(raiz, o), nA = nomeX509(ac, o), nT = nomeX509(cnTitular, o);
  const d0 = new Date('2026-01-01T00:00:00Z'), d1 = new Date('2027-01-01T00:00:00Z');
  const cR = certificado(1, nR, nR, kR.publicKey, kR.privateKey, alg, d0, d1);
  return {
    alg, chave: kT.privateKey, nAc: nA, raiz: cR,
    certs: [certificado(3, nA, nT, kT.publicKey, kA.privateKey, alg, d0, d1),
      certificado(2, nR, nA, kA.publicKey, kR.privateKey, alg, d0, d1), cR],
    fp: crypto.createHash('sha256').update(cR).digest('hex'),
  };
}
function pkcs7(c, dados, quando) {
  const md = crypto.createHash('sha256').update(dados).digest();
  const attrs = SET(
    SEQ(OID('1.2.840.113549.1.9.3'), SET(OID('1.2.840.113549.1.7.1'))),
    ...(quando ? [SEQ(OID('1.2.840.113549.1.9.5'), SET(UTC(quando)))] : []), // PAdES (gov.br) não leva signingTime
    SEQ(OID('1.2.840.113549.1.9.4'), SET(tlv(4, md))));
  const ass = c.alg.assinar(attrs, c.chave);
  const implicito = Buffer.from(attrs); implicito[0] = 0xa0;
  const si = SEQ(INT(1), SEQ(c.nAc, INT(3)), SHA256, implicito, c.alg.siId, tlv(4, ass));
  const sd = SEQ(INT(1), SET(SHA256), SEQ(OID('1.2.840.113549.1.7.1')), tlv(0xa0, ...c.certs, c.certs[1]), SET(si));
  return SEQ(OID('1.2.840.113549.1.7.2'), tlv(0xa0, sd));
}
// Acrescenta uma assinatura ao PDF (revisão incremental, como o Adobe e o
// gov.br fazem quando várias pessoas assinam o mesmo arquivo).
function assinarPdf(base, c, { quando = new Date('2026-12-07T13:03:14Z'), m = '20261207100314', sub = 'adbe.pkcs7.detached', app = 'Assinador#20de#20Teste' } = {}) {
  const ESPACO = 16384, Z = '0000000000';
  const ini = `\n9 0 obj <</Type/Sig/Filter/Adobe.PPKLite/SubFilter/${sub}/ByteRange[0 ${Z} ${Z} ${Z}]/Contents`;
  const fimTxt = `/M(D:${m}-03'00')/Prop_Build<</App<</Name/${app}>>>>>> endobj\ntrailer <</Root 1 0 R>>\n%%EOF\n`;
  const pre = Buffer.concat([base, Buffer.from(ini, 'latin1')]);
  const l0 = pre.length, a1 = l0 + ESPACO + 2, l1 = fimTxt.length;
  const p = (n) => String(n).padStart(10, '0');
  const preOk = Buffer.from(pre.toString('latin1').replace(`[0 ${Z} ${Z} ${Z}]`, `[0 ${p(l0)} ${p(a1)} ${p(l1)}]`), 'latin1');
  const dados = Buffer.concat([preOk, Buffer.from(fimTxt, 'latin1')]);
  const hex = pkcs7(c, dados, quando).toString('hex').padEnd(ESPACO, '0');
  return Buffer.concat([preOk, Buffer.from('<' + hex + '>' + fimTxt, 'latin1')]);
}
const PDF_BASE = Buffer.from('%PDF-1.6\n1 0 obj <</Type/Catalog>> endobj\ntrailer <</Root 1 0 R>>\n%%EOF\n', 'latin1');

const ICP = cadeia('rsa', 'MARIA CONTRIBUINTE TESTE:12345678909',
  { raiz: 'Raiz Brasileira de Teste', ac: 'AC Teste ICP', o: 'ICP-Brasil' });
const GOV = cadeia('ec', 'BRUNO LIMA',
  { raiz: 'AC Raiz do Governo Federal do Brasil (teste)', ac: 'AC Final do Governo Federal do Brasil (teste)', o: 'Gov-Br' });
const OUTRO = cadeia('pss', 'EMPRESA FICTICIA LTDA:12345678000190', { o: 'Fornecedor X' });
const RAIZES = { raizes: { [ICP.fp]: 'teste' }, raizesGovBr: { [GOV.fp]: 'teste' } };

test('certificado ICP-Brasil (RSA): íntegro e válido = ok, raiz confirmada', async () => {
  const [d, ...resto] = await P.lerAssinaturasDigitais(assinarPdf(PDF_BASE, ICP), RAIZES);
  assert.equal(resto.length, 0);
  assert.equal(d.status, 'ok', d.motivo);
  assert.deepEqual([d.tipo, d.raiz_confirmada, d.aviso], ['icp', true, null]);
  assert.equal(d.nome, 'MARIA CONTRIBUINTE TESTE');
  assert.equal(d.documento, '***.456.789-**', 'CPF mascarado');
  assert.equal(d.ac, 'AC Teste ICP');
  assert.equal(d.quando, '2026-12-07 10:03:14');
  assert.equal(d.programa, 'Assinador de Teste');
  assert.deepEqual([d.integro, d.assinatura_ok, d.cadeia_ok, d.valido_na_data, d.cobre_tudo], [true, true, true, true, true]);
  // Raiz fora da lista: continua ok, só deixa de ser "confirmada".
  const semLista = (await P.lerAssinaturasDigitais(assinarPdf(PDF_BASE, ICP)))[0];
  assert.deepEqual([semLista.status, semLista.tipo, semLista.raiz_confirmada], ['ok', 'icp', false]);
  assert.match(semLista.aviso, /não confirmada/);
});

test('gov.br (ECDSA P-256, PAdES sem signingTime) = ok', async () => {
  const sub = 'ETSI.CAdES.detached';
  const d = (await P.lerAssinaturasDigitais(assinarPdf(PDF_BASE, GOV, { quando: null, sub }), RAIZES))[0];
  assert.equal(d.status, 'ok', d.motivo);
  assert.deepEqual([d.tipo, d.raiz_confirmada, d.formato, d.nome, d.documento], ['govbr', true, sub, 'BRUNO LIMA', null]);
  assert.equal(d.quando, '2026-12-07 10:03:14', 'data do /M');
  // Sem a raiz cadastrada: reconhece gov.br pelo nome da AC, ainda ok.
  const d2 = (await P.lerAssinaturasDigitais(assinarPdf(PDF_BASE, GOV, { quando: null, sub })))[0];
  assert.deepEqual([d2.status, d2.tipo, d2.raiz_confirmada], ['ok', 'govbr', false]);
});

test('qualquer outro certificado (RSA-PSS, autoridade desconhecida) = ok, com aviso', async () => {
  const d = (await P.lerAssinaturasDigitais(assinarPdf(PDF_BASE, OUTRO), RAIZES))[0];
  assert.equal(d.status, 'ok', d.motivo);
  assert.deepEqual([d.tipo, d.documento], ['outro', '12.345.678/0001-90']);
  assert.match(d.aviso, /não reconhecida/);
});

test('PDF alterado depois de assinado, certificado vencido = conferir; sem assinatura = []', async () => {
  const pdf = assinarPdf(PDF_BASE, ICP);
  pdf[5] ^= 1; // muda 1 byte do trecho assinado
  const alterado = (await P.lerAssinaturasDigitais(pdf, RAIZES))[0];
  assert.deepEqual([alterado.status, alterado.integro], ['conferir', false]);
  assert.match(alterado.motivo, /ALTERADO/);

  const vencido = (await P.lerAssinaturasDigitais(assinarPdf(PDF_BASE, ICP, { quando: new Date('2027-03-01T12:00:00Z') }), RAIZES))[0];
  assert.equal(vencido.status, 'conferir');
  assert.match(vencido.motivo, /vencido/);

  assert.deepEqual(await P.lerAssinaturasDigitais(PDF_BASE), [], 'PDF do 360 sem assinatura digital');
});

test('várias assinaturas em sequência (fiscal no gov.br + contribuinte ICP) = todas ok', async () => {
  const pdf = assinarPdf(assinarPdf(PDF_BASE, GOV, { quando: null }), ICP);
  const ds = await P.lerAssinaturasDigitais(pdf, RAIZES);
  assert.deepEqual(ds.map(d => [d.nome, d.tipo, d.status, d.cobre_tudo]), [
    ['BRUNO LIMA', 'govbr', 'ok', false],
    ['MARIA CONTRIBUINTE TESTE', 'icp', 'ok', true],
  ]);
  // Algo acrescentado depois da última assinatura: nenhuma cobre tudo.
  const depois = Buffer.concat([pdf, Buffer.from('\n% acrescentado\n')]);
  const ds2 = await P.lerAssinaturasDigitais(depois, RAIZES);
  assert.ok(ds2.every(d => d.status === 'conferir'));
});

test('resumo: gov.br do fiscal (mesmo fora do PDF) e certificado do contribuinte', async () => {
  // Página: fiscal ANA com traço; BRUNO não está no PDF (assinou só no
  // gov.br); responsável não incluído no 360 (legenda sem nome).
  const { segmentos } = P.agruparTexto([
    ...PAGINA2.slice(0, 2),
    item('Responsável pelo Estabelecimento', 160, 331, 125),
  ]);
  const ass = P.localizarAssinantes({ numero: 2, largura: 595.28, altura: 841.89, segmentos });
  const resp = ass.find(a => a.papel === 'responsavel');
  assert.ok(resp && resp.nome === null && resp.quadro, 'legenda sem nome também tem quadro');
  for (const a of ass) { a.status = a.papel === 'fiscal' ? 'ok' : 'branco'; a.tinta = 0; }

  const pdf = assinarPdf(assinarPdf(PDF_BASE, GOV, { quando: null }), ICP);
  const certificados = await P.lerAssinaturasDigitais(pdf, RAIZES);
  const ctx = { fiscais: [{ nome: 'Ana Paula de Souza' }, { nome: 'Bruno Lima', matricula: '2222' }] };
  const r = P.resumoAssinaturas({ cabecalho: {}, assinantes: ass, certificados }, ctx);
  assert.deepEqual(r.fiscais.map(f => [f.nome, f.status, f.certificado ? f.certificado.tipo : null]), [
    ['Ana Paula de Souza', 'ok', null],
    ['Bruno Lima', 'ok', 'govbr'],
  ]);
  assert.equal(r.responsavel.status, 'ok');
  assert.equal(r.responsavel.nome, 'MARIA CONTRIBUINTE TESTE');
  assert.equal(r.responsavel.certificado.tipo, 'icp');
  assert.equal(r.completo, true);
  assert.match(P.textoResumo(r), /certificado ICP-Brasil/);
  assert.ok(JSON.stringify(r).length < 3000, 'resumo pequeno (Firestore)');
  assert.ok(!JSON.stringify(r).includes('12345678909'), 'CPF inteiro não é gravado');

  // Edição sem anexar de novo: a equipe muda e o casamento é refeito.
  const r2 = P.recalcularResumo(r, { fiscais: [ctx.fiscais[0]] });
  assert.equal(r2.responsavel.certificado.nome, 'MARIA CONTRIBUINTE TESTE');
  assert.equal(r2.fiscais.length, 1);
  assert.equal(P.recalcularResumo(r, ctx).fiscais[1].status, 'ok');

  // Só o gov.br do contribuinte (sem legenda nenhuma) também serve.
  const soGov = await P.lerAssinaturasDigitais(assinarPdf(PDF_BASE, GOV, { quando: null }), RAIZES);
  const r3 = P.resumoAssinaturas({ cabecalho: {}, assinantes: [], certificados: soGov }, { fiscais: [] });
  assert.deepEqual([r3.responsavel.status, r3.responsavel.certificado.tipo], ['ok', 'govbr']);
  assert.match(P.textoResumo(r3), /gov\.br/);

  // PDF alterado depois de assinado nunca fica ✅, mesmo com traço no quadro.
  const adult = assinarPdf(PDF_BASE, ICP); adult[5] ^= 1;
  const r4 = P.resumoAssinaturas({ cabecalho: {}, certificados: await P.lerAssinaturasDigitais(adult, RAIZES),
    assinantes: [{ papel: 'responsavel', nome: 'X', status: 'ok', tinta: 3 }] }, { fiscais: [] });
  assert.equal(r4.responsavel.status, 'conferir');
});
