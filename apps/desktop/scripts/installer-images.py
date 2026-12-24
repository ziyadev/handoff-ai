"""Draws the pictures of the Windows installers from the logo in logo.tsx.

`python3 scripts/installer-images.py` in apps/desktop (cairosvg and pillow
installed). The output in src-tauri/windows is committed. Sizes are the ones
NSIS and WiX ask for; both only read 24-bit BMP files.
"""
import io
import re
from pathlib import Path

import cairosvg
from PIL import Image

DESKTOP = Path(__file__).resolve().parents[1]
OUT = DESKTOP / "src-tauri/windows"
source = (DESKTOP / "../web/src/components/brand/logo.tsx").read_text()
INK, WHITE = "#1c1b19", "#ffffff"
ORANGE, POSTER, CREAM = "#e53e1e", "#f04c27", "#fffaf2"


def constant(name: str) -> str:
    return re.search(name + r'\s*=\s*"([^"]+)"', source)[1]


def mark(x: float, y: float, edge: float, ball: str) -> str:
    left, top, view = map(float, constant("LOGO_VIEW_BOX").split()[:3])
    return (
        f'<g transform="translate({x} {y}) scale({edge / view}) translate({-left} {-top})">'
        f'<path fill="{INK}" d="{constant("LOGO_INK_PATH")}"/>'
        f'<path fill="{ball}" d="{constant("LOGO_BALL_PATH")}"/></g>'
    )


def draw(name: str, width: int, height: int, body: str) -> None:
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}">'
        f"{body}</svg>"
    )
    png = cairosvg.svg2png(svg.encode(), output_width=width * 4)
    image = Image.open(io.BytesIO(png)).convert("RGB")
    image.resize((width, height), Image.LANCZOS).save(OUT / name)


def field(width: float, height: float, colour: str) -> str:
    return f'<rect width="{width}" height="{height}" fill="{colour}"/>'


draw("sidebar.bmp", 164, 314, field(164, 314, POSTER) + mark(26, 101, 112, CREAM))
draw("header.bmp", 150, 57, field(150, 57, WHITE) + mark(101, 8, 41, ORANGE))
draw("banner.bmp", 493, 58, field(493, 58, WHITE) + mark(440, 9, 40, ORANGE))
# WiX writes its text over the right two thirds, in black.
draw(
    "dialog.bmp",
    493,
    312,
    field(493, 312, WHITE) + field(164, 312, POSTER) + mark(26, 100, 112, CREAM),
)
