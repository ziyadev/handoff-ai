"""Writes the downloadable logos (public/brand) from the paths in logo.tsx.

The name is set in Geist semibold and turned into outlines, so the files need
no font: `python3 scripts/brand-assets/logo-files.py` in apps/web
(fonttools and brotli installed).
"""
import re
from pathlib import Path

from fontTools.misc.transform import Transform
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

WEB = Path(__file__).resolve().parents[2]
OUT = WEB / "public/brand"
source = (WEB / "src/components/brand/logo.tsx").read_text()


def constant(name: str) -> str:
    return re.search(name + r'\s*=\s*"([^"]+)"', source)[1]


ball, ink = constant("LOGO_BALL_PATH"), constant("LOGO_INK_PATH")
font_file = "node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"
font = instantiateVariableFont(TTFont(WEB / font_file), {"wght": 600})
glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
SCALE = 74 / font["head"].unitsPerEm
TRACKING = -2.2


def name_path(text: str, x: float, baseline: float) -> tuple[str, float]:
    pen = SVGPathPen(glyphs, lambda value: f"{value:.2f}".rstrip("0").rstrip("."))
    for letter in text:
        glyph = cmap[ord(letter)]
        glyphs[glyph].draw(TransformPen(pen, Transform(SCALE, 0, 0, -SCALE, x, baseline)))
        x += glyphs[glyph].width * SCALE + TRACKING
    return pen.getCommands(), x


def write(name: str, width: float, body: str) -> None:
    box = f"6 6 {width:.1f} 88"
    (OUT / name).write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{box}">'
        f"<title>Handoff</title>{body}</svg>\n"
    )


letters, end = name_path("Handoff", 112, 76)
for tone, paint, dot in (
    ("light", "#1c1b19", "#e53e1e"),
    ("dark", "#f5f3ef", "#f0512b"),
    ("orange", "#14130f", "#fffaf2"),
):
    mark = f'<path fill="{paint}" d="{ink}"/><path fill="{dot}" d="{ball}"/>'
    write(f"handoff-mark-on-{tone}.svg", 88, mark)
    write(
        f"handoff-logo-on-{tone}.svg",
        end - 6 + 2,
        mark + f'<path fill="{paint}" d="{letters}"/>',
    )
