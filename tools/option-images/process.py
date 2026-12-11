import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).parent
RAW, OUT = ROOT / "raw", ROOT / "out"
SIZE, QUALITY = 320, 72


def to_webp(src: Path) -> Path:
    OUT.mkdir(exist_ok=True)
    dst = OUT / f"{src.stem}.webp"
    img = Image.open(src).convert("RGB")
    side = min(img.size)
    left, top = (img.width - side) // 2, (img.height - side) // 2
    img.crop((left, top, left + side, top + side)).resize((SIZE, SIZE), Image.LANCZOS).save(dst, "WEBP", quality=QUALITY, method=6)
    return dst


def contact_sheet(ids: list[str], dst: Path) -> None:
    labels = {m["id"]: m["opts"][0] for m in json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))}
    font = ImageFont.truetype("C:/Windows/Fonts/tahoma.ttf", 18)
    cell, cols = 240, 6
    rows = (len(ids) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * cell, rows * (cell + 52)), "white")
    draw = ImageDraw.Draw(sheet)
    for i, key in enumerate(ids):
        x, y = (i % cols) * cell, (i // cols) * (cell + 52)
        sheet.paste(Image.open(OUT / f"{key}.webp").resize((cell - 8, cell - 8)), (x + 4, y + 4))
        draw.text((x + 6, y + cell), key, fill="black", font=font)
        draw.text((x + 6, y + cell + 24), labels.get(key, ""), fill="#555", font=font)
    sheet.save(dst)


if __name__ == "__main__":
    done = sorted(p.stem for p in RAW.glob("*.png"))
    for key in done:
        to_webp(RAW / f"{key}.png")
    contact_sheet(done, ROOT / (sys.argv[1] if len(sys.argv) > 1 else "sheet.png"))
    total = sum((OUT / f"{k}.webp").stat().st_size for k in done)
    print(f"{len(done)} images, {total // 1024} KB webp total")
