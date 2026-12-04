"""스크린샷을 열어 보지 않고 숫자로만 검사: 로딩 덮개가 찍혔는지, 가운데에 내용이 있는지."""
import os
import sys

from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")
for fn in sorted(os.listdir(sys.argv[1])):
    if not fn.endswith(".png"):
        continue
    im = Image.open(os.path.join(sys.argv[1], fn)).convert("RGB")
    w, h = im.size
    header = im.getpixel((w // 2, 8))           # 위 막대 (정상: 25,27,34 근처)
    left = im.getpixel((20, h // 2))            # 왼쪽 목록 바탕
    center = im.crop((340, 110, w - 360, h - 200))
    cols = center.getcolors(1 << 20) or []
    bg = max(cols)[1] if cols else None
    busy_like = header[0] < 20 and header[1] < 22
    nonbg = sum(c for c, v in cols if v != bg) / (center.width * center.height)
    print(f"{fn}: {w}x{h} 위막대색 {header} 덮개찍힘={busy_like} 가운데 색 {len(cols)}가지, 바탕 아닌 비율 {nonbg:.2f}")
