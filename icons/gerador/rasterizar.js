// Rasteriza os SVGs do ícone em PNG (Chromium via Playwright) e monta o favicon.ico.
// uso: node icons/gerador/rasterizar.js icons
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const dir = process.argv[2] || 'icons';
// [svg de origem, png de saída, tamanho, manter transparência]
const jobs = [
  ['rmpf.svg', 'rmpf-512.png', 512, true],
  ['rmpf.svg', 'rmpf-192.png', 192, true],
  ['rmpf-maskable.svg', 'rmpf-512-maskable.png', 512, false],
  ['rmpf-maskable.svg', 'rmpf-192-maskable.png', 192, false],
  ['rmpf-apple.svg', 'apple-touch-icon.png', 180, false],
  ['favicon.svg', 'favicon-48.png', 48, true],
  ['favicon.svg', 'favicon-32.png', 32, true],
  ['favicon.svg', 'favicon-16.png', 16, true],
];

// ICO com PNG embutido (formato aceito por todos os navegadores atuais).
function ico(pngs) {
  const head = Buffer.alloc(6 + 16 * pngs.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
  let off = head.length;
  pngs.forEach(([size, buf], i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, e); head.writeUInt8(size >= 256 ? 0 : size, e + 1);
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(buf.length, e + 8); head.writeUInt32LE(off, e + 12);
    off += buf.length;
  });
  return Buffer.concat([head, ...pngs.map((p) => p[1])]);
}

(async () => {
  const browser = await chromium.launch();
  for (const [svg, png, size, transparent] of jobs) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const url = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(dir, svg)).toString('base64');
    await page.setContent(`<body style="margin:0;background:transparent"><img src="${url}" width="${size}" height="${size}" style="display:block">`);
    await page.waitForFunction(() => document.images[0].complete);
    await page.screenshot({ path: path.join(dir, png), omitBackground: transparent });
    await page.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(dir, 'favicon.ico'), ico([16, 32, 48].map((s) => [s, fs.readFileSync(path.join(dir, `favicon-${s}.png`))])));
  fs.unlinkSync(path.join(dir, 'favicon-48.png'));
  console.log('ok');
})();
