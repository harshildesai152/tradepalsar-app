"""Generate PWA icons (run: python3 scripts/make_icons.py). Draws the Trade Pulsar mark:
a blue rounded square with a white pulse line."""
import os
import sys
from PIL import Image, ImageDraw

out = sys.argv[1] if len(sys.argv) > 1 else "public/icons"
os.makedirs(out, exist_ok=True)
BLUE = (31, 85, 230, 255)


def mark(size: int, pad: float, rounded: bool = True) -> Image.Image:
    scale = 4
    S = size * scale
    img = Image.new("RGBA", (S, S), (255, 255, 255, 0) if rounded else BLUE)
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.23), fill=BLUE)
    inner = S * (1 - 2 * pad)
    ox = oy = S * pad
    pts = [(0.0, 0.55), (0.28, 0.55), (0.38, 0.30), (0.50, 0.78), (0.62, 0.22), (0.72, 0.55), (1.0, 0.55)]
    pts = [(ox + x * inner, oy + y * inner) for x, y in pts]
    d.line(pts, fill=(255, 255, 255, 255), width=int(S * 0.075), joint="curve")
    r = S * 0.045
    x, y = pts[-1]
    d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 255))
    return img.resize((size, size), Image.LANCZOS)


mark(192, 0.2).save(f"{out}/icon-192.png")
mark(512, 0.2).save(f"{out}/icon-512.png")
mark(512, 0.28, rounded=False).save(f"{out}/maskable-512.png")
mark(180, 0.2, rounded=False).save(f"{out}/apple-touch-icon.png")
mark(64, 0.18).save(f"{out}/favicon-64.png")
print("icons written to", out)
