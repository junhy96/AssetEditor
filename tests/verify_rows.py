"""줄마다 따로 내보낸 프레임이 원본 시트의 그 줄 칸과 픽셀이 같은지 숫자로만 확인.

사용법: py -3 tests/verify_rows.py <내보낸 팩 폴더> <원본 팩 폴더>
"""
import collections
import json
import os
import sys

from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")
out, src = sys.argv[1], sys.argv[2]
info = json.load(open(os.path.join(out, "_sorted_info.json"), encoding="utf-8"))
n_items = n_frames = bad = 0
rows_total = 0
for it in info["items"]:
    if it["kind"] != "sheet" or not it.get("rowMode") or not it.get("exported"):
        continue
    g = it["grid"]
    sheet = Image.open(os.path.join(src, it["source"])).convert("RGBA")
    n_items += 1
    for e in it["exported"]:
        r = int(e["part"].split()[-1]) - 1
        folder = os.path.join(out, e["folder"])
        files = sorted(os.listdir(folder))
        rows_total += 1
        for k, fn in enumerate(files):
            x = g["offX"] + k * (g["cellW"] + g["gapX"])
            y = g["offY"] + r * (g["cellH"] + g["gapY"])
            a = sheet.crop((x, y, x + g["cellW"], y + g["cellH"])).tobytes()
            b = Image.open(os.path.join(folder, fn)).convert("RGBA").tobytes()
            n_frames += 1
            if a != b:
                bad += 1
print(f"줄마다 따로 시트 {n_items}개, 줄 {rows_total}개, 프레임 {n_frames}개 검사 → 원본 칸과 다른 것 {bad}개")
top = collections.Counter()
for root, ds, fs in os.walk(out):
    rel = os.path.relpath(root, out).replace("\\", "/").split("/")
    top["/".join(rel[:2]) if rel[0] != "." else "(맨 위)"] += len(fs)
print("폴더별 파일 수(앞 2단계):", dict(sorted(top.items())[:25]))
