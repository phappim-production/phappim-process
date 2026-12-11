import base64
import json
from pathlib import Path

ROOT = Path(__file__).parent
FORM = ROOT.parents[1] / "production-confirmation.html"
SRC_PREFIX, MAP_PREFIX = "const OPT_PHOTO_SRC=", "const OPT_PHOTO="
ANCHOR = "const OPT_IMG = { "


def photo_lines() -> tuple[str, str]:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    sources, by_option = {}, {}
    for item in manifest:
        data = base64.b64encode((ROOT / "out" / f"{item['id']}.webp").read_bytes()).decode()
        sources[item["id"]] = f"data:image/webp;base64,{data}"
        for option in item["opts"]:
            if option in by_option:
                raise SystemExit(f"ตัวเลือก {option} มีรูปซ้ำ 2 รูป")
            by_option[option] = item["id"]
    return (SRC_PREFIX + json.dumps(sources, ensure_ascii=False, separators=(",", ":")) + ";",
            MAP_PREFIX + json.dumps(by_option, ensure_ascii=False, separators=(",", ":")) + ";")


def main() -> None:
    lines = FORM.read_text(encoding="utf-8").split("\n")
    if not any(ln.startswith("function optPhotos(") for ln in lines):
        raise SystemExit("ฟอร์มไม่มี function optPhotos() · ใส่ก่อนรันสคริปต์นี้")
    lines = [ln for ln in lines if not ln.startswith((SRC_PREFIX, MAP_PREFIX))]
    at = next(i for i, ln in enumerate(lines) if ln.startswith(ANCHOR))
    lines[at:at] = photo_lines()
    if "...optPhotos()" not in lines[at + 2]:
        lines[at + 2] = lines[at + 2].replace(ANCHOR, ANCHOR + "...optPhotos(), ", 1)
    FORM.write_text("\n".join(lines), encoding="utf-8")
    print(f"{FORM.name}: {FORM.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
