"""Make the app's stock logos from those of the Trade Pulsar website (run in apps/web):
  python3 scripts/make_logos.py ../../../tradepalsar/apps/frontend/public/logos
One file per symbol: public/logos/<SYMBOL>.webp. Wide white margins are cut off, so a logo can still be read at 40 px."""
import sys
from pathlib import Path

from PIL import Image, ImageChops

SIZE = 128  # 40 px on the sharpest phones
FILL = 0.86  # how much of its tile a logo on white takes up
out = Path("public/logos")


def ink(img: Image.Image, below: int):
    """The box around everything darker than `below`, or None."""
    r, g, b = img.split()
    return ImageChops.darker(ImageChops.darker(r, g), b).point(lambda v: 255 if v < below else 0).getbbox()


def trim(img: Image.Image) -> Image.Image:
    w, h = img.size
    any_colour = ink(img, 240)
    if any_colour is None or any_colour[0] < 4 or any_colour[1] < 4 or any_colour[2] > w - 4 or any_colour[3] > h - 4:
        return img  # the colour goes up to the edge
    x0, y0, x1, y1 = ink(img, 225) or any_colour
    half = max(x1 - x0, y1 - y0) / FILL / 2
    if half * 2 > w:
        return img
    x, y = (x0 + x1) / 2, (y0 + y1) / 2
    left, top, side = round(x - half), round(y - half), round(half * 2)
    tile = Image.new("RGB", (side, side), "white")
    tile.paste(img, (-left, -top))
    return tile


out.mkdir(parents=True, exist_ok=True)
files = sorted(Path(sys.argv[1]).glob("*.png"))
for f in files:
    trim(Image.open(f).convert("RGB")).resize((SIZE, SIZE), Image.LANCZOS).save(out / f"{f.stem}.webp", quality=86, method=6)
print(f"{len(files)} logos in {out}")
