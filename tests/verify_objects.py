"""내보낸 오브젝트 모음 검사 (숫자만 출력): 오브젝트 PNG = 원본의 그 상자 부분, 원본의 모든 픽셀이 어떤 상자 안에 있는지.

사용법: py -3 tests/verify_objects.py <내보낸 팩 폴더> <원본 팩 폴더>
"""
import json
import os
import sys

from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")
out, src = sys.argv[1], sys.argv[2]
info = json.load(open(os.path.join(out, "_sorted_info.json"), encoding="utf-8"))
sheets = files = bad = lost_total = 0
for it in info["items"]:
    if not it.get("objects"):
        continue
    sheets += 1
    im = Image.open(os.path.join(src, it["source"])).convert("RGBA")
    W, H = im.size
    cover = bytearray(W * H)
    for k, b in enumerate(it["objects"]):
        for y in range(b["y"], b["y"] + b["h"]):
            cover[y * W + b["x"]: y * W + b["x"] + b["w"]] = b"\x01" * b["w"]
        fp = it.get("objectFiles", [])[k] if k < len(it.get("objectFiles", [])) else None
        if fp:
            files += 1
            got = Image.open(os.path.join(out, fp)).convert("RGBA")
            want = im.crop((b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"]))
            if got.size != want.size or got.tobytes() != want.tobytes():
                bad += 1
    alpha = im.getchannel("A").tobytes()
    lost = sum(1 for i, a in enumerate(alpha) if a and not cover[i])
    lost_total += lost
    print(f"  {it['source']}: 오브젝트 {it['objectCount']}개, 자른 PNG {len(it.get('objectFiles', []))}개, 상자 밖 픽셀 {lost}개")
print(f"오브젝트 모음 {sheets}개 · 자른 PNG {files}개 중 원본과 다른 것 {bad}개 · 어느 상자에도 안 든 픽셀 {lost_total}개")
