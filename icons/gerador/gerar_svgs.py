"""Gera os SVGs do ícone do RMPF ("dinheirinho": a cédula verde com R$).

Combinação adotada na v1.66.0:
  - fundo azul + maço de notas 3D  -> Android (maskable) e iPhone (apple-touch-icon)
  - maço de notas 3D transparente  -> ícone "any" do manifest (Windows/computador) e favicon

Os textos (R$ e RMPF) viram contorno a partir da fonte Inter (SIL Open Font License),
para o desenho não depender da fonte instalada no aparelho.

Uso:  pip install fonttools
      python3 icons/gerador/gerar_svgs.py icons
      node icons/gerador/rasterizar.js icons
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

OUT = sys.argv[1]
BLACK = "/usr/share/fonts/opentype/inter/Inter-Black.otf"
BOLD = "/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf"


def text_path(text, cx, cy, height, font=BLACK, track=-40):
    f = TTFont(font)
    gs = f.getGlyphSet()
    cmap = f.getBestCmap()
    names = [cmap[ord(c)] for c in text]
    x = 0
    xmin = ymin = 1e9
    xmax = ymax = -1e9
    for n in names:
        bp = BoundsPen(gs)
        gs[n].draw(TransformPen(bp, (1, 0, 0, 1, x, 0)))
        if bp.bounds:
            a, b, c, d = bp.bounds
            xmin, ymin, xmax, ymax = min(xmin, a), min(ymin, b), max(xmax, c), max(ymax, d)
        x += gs[n].width + track
    s = height / (ymax - ymin)
    w = (xmax - xmin) * s
    ox = cx - w / 2 - xmin * s
    oy = cy + (ymax - ymin) * s / 2 + ymin * s
    pen = SVGPathPen(gs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
    x = 0
    for n in names:
        gs[n].draw(TransformPen(pen, (s, 0, 0, -s, ox + x * s, oy)))
        x += gs[n].width + track
    return pen.getCommands()


RS = text_path("R$", 256, 258, 64)
RMPF_TL = text_path("RMPF", 128, 186, 22, BOLD, 10)
RMPF_BR = text_path("RMPF", 384, 326, 22, BOLD, 10)  # será girado 180°

DEFS = """  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#1e88e5"/>
      <stop offset="0.5" stop-color="#1565c0"/>
      <stop offset="1" stop-color="#002060"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.25" cy="0.12" r="0.8">
      <stop offset="0" stop-color="#fff" stop-opacity="0.22"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="note" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="#4caf50"/>
      <stop offset="0.55" stop-color="#2e7d32"/>
      <stop offset="1" stop-color="#1b5e20"/>
    </linearGradient>
    <linearGradient id="noteBack" x1="0" y1="0" x2="0.35" y2="1">
      <stop offset="0" stop-color="#388e3c"/>
      <stop offset="1" stop-color="#14501a"/>
    </linearGradient>
    <radialGradient id="seal" cx="0.4" cy="0.35" r="0.7">
      <stop offset="0" stop-color="#2e7d32"/>
      <stop offset="1" stop-color="#103d14"/>
    </radialGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffe57f"/>
      <stop offset="0.5" stop-color="#ffc107"/>
      <stop offset="1" stop-color="#e09600"/>
    </linearGradient>
    <linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff" stop-opacity="0.30"/>
      <stop offset="0.45" stop-color="#fff" stop-opacity="0.04"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="170%">
      <feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#000c26" flood-opacity="0.45"/>
    </filter>
    <filter id="shadowSoft" x="-30%" y="-30%" width="160%" height="170%">
      <feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000" flood-opacity="0.35"/>
    </filter>
  </defs>
"""

# Cédula na grade de 512 (centro 256,256): 400 x 220.
def note(gloss=False, fill="url(#note)"):
    g = f"""      <rect x="56" y="146" width="400" height="220" rx="24" fill="{fill}"/>
      <rect x="70" y="160" width="372" height="192" rx="14" fill="none" stroke="#c8e6c9" stroke-width="5" opacity="0.85"/>
      <!-- guilhoché discreto -->
      <ellipse cx="256" cy="256" rx="128" ry="80" fill="none" stroke="#a5d6a7" stroke-width="3" opacity="0.30"/>
      <ellipse cx="256" cy="256" rx="152" ry="92" fill="none" stroke="#a5d6a7" stroke-width="2" opacity="0.20"/>
      <!-- selo central com R$ -->
      <circle cx="256" cy="256" r="74" fill="url(#seal)" stroke="#c8e6c9" stroke-width="6"/>
      <path d="{RS}" fill="url(#gold)"/>
      <!-- legendas RMPF nos cantos (dentro da cédula) -->
      <path d="{RMPF_TL}" fill="#c8e6c9"/>
      <path d="{RMPF_BR}" fill="#c8e6c9" transform="rotate(180 384 326)"/>
"""
    if gloss:
        g += '      <rect x="56" y="146" width="400" height="220" rx="24" fill="url(#gloss)"/>\n'
    return g


def stack():
    """Maço de 3 cédulas com espessura (efeito 3D)."""
    back2 = f'      <g transform="translate(22 30)"><rect x="56" y="146" width="400" height="220" rx="24" fill="#0f3d13"/></g>\n'
    back1 = f'      <g transform="translate(11 15)"><rect x="56" y="146" width="400" height="220" rx="24" fill="url(#noteBack)"/>' \
            f'<rect x="70" y="160" width="372" height="192" rx="14" fill="none" stroke="#a5d6a7" stroke-width="4" opacity="0.5"/></g>\n'
    # espessura: camadas finas entre as cédulas
    edge = "".join(
        f'      <rect x="56" y="146" width="400" height="220" rx="24" fill="#e8f5e9" opacity="0.9" transform="translate({i*11/3:.1f} {i*15/3:.1f})"/>\n'
        for i in (2, 1))
    return back2 + back1 + edge + note(gloss=True)


def svg(name, body):
    with open(f"{OUT}/{name}", "w") as fh:
        fh.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">\n')
        fh.write(DEFS + body + "</svg>\n")


BG_FULL = '  <rect width="512" height="512" fill="url(#bg)"/>\n  <rect width="512" height="512" fill="url(#glow)"/>\n'

# Transparente 3D: ícone "any" (Windows/computador, notificações) e favicon da aba.
svg("rmpf.svg", f'  <g filter="url(#shadow)" transform="translate(256 248) rotate(-14) scale(1.08) translate(-267 -271)">\n{stack()}  </g>\n')
svg("favicon.svg", f'  <g filter="url(#shadow)" transform="translate(256 248) rotate(-14) scale(1.08) translate(-267 -271)">\n{stack()}  </g>\n')
# Android (maskable): fundo sangrado; arte dentro do círculo seguro (raio de 40%).
svg("rmpf-maskable.svg", BG_FULL + f'  <g filter="url(#shadow)" transform="translate(256 250) rotate(-12) scale(0.82) translate(-267 -271)">\n{stack()}  </g>\n')
# iPhone: o iOS arredonda os cantos e pinta a transparência de preto; por isso, fundo sangrado.
svg("rmpf-apple.svg", BG_FULL + f'  <g filter="url(#shadow)" transform="translate(256 250) rotate(-12) scale(0.92) translate(-267 -271)">\n{stack()}  </g>\n')
print("ok")
