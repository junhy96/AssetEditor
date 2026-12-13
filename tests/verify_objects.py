"""내보낸 오브젝트 모음 검사 (숫자만 출력).

- 자른 PNG 마다: 상자째 자른 것(보통)은 원본의 그 상자 부분과 똑같은지,
  제 모양대로 자른 것(cut: 상자가 옆 오브젝트와 겹침)은 남은 픽셀이 원본과 똑같은지.
- 원본의 모든 그림 픽셀이 자른 PNG 중 꼭 하나에만 들어 있는지 (빠진 픽셀 0, 두 오브젝트에 같이 들어간 픽셀 0).
  자른 PNG 가 없으면(오브젝트 자르기를 끈 내보내기) 상자로만 빠진 픽셀을 센다.

사용법: py -3 tests/verify_objects.py <내보낸 팩 폴더> <원본 팩 폴더>
"""
import json
import os
import sys

from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")
out, src = sys.argv[1], sys.argv[2]
info = json.load(open(os.path.join(out, "_sorted_info.json"), encoding="utf-8"))
sheets = files = bad = lost_total = twice_total = cut_total = 0
for it in info["items"]:
    if not it.get("objects"):
        continue
    sheets += 1
    im = Image.open(os.path.join(src, it["source"])).convert("RGBA")
    W, H = im.size
    px = im.load()
    count = bytearray(W * H)  # 그 픽셀이 들어간 자른 PNG 수 (자른 PNG 가 없으면 상자 수)
    ofiles = it.get("objectFiles", [])
    for k, b in enumerate(it["objects"]):
        fp = ofiles[k] if k < len(ofiles) else None
        if b.get("cut"):
            cut_total += 1
        if not fp:
            for y in range(b["y"], b["y"] + b["h"]):
                for x in range(b["x"], b["x"] + b["w"]):
                    count[y * W + x] = min(255, count[y * W + x] + 1)
            continue
        files += 1
        got = Image.open(os.path.join(out, fp)).convert("RGBA")
        if got.size != (b["w"], b["h"]):
            bad += 1
            continue
        if not b.get("cut"):
            want = im.crop((b["x"], b["y"], b["x"] + b["w"], b["y"] + b["h"]))
            if got.tobytes() != want.tobytes():
                bad += 1
        gp = got.load()
        wrong = False
        for y in range(b["h"]):
            for x in range(b["w"]):
                g = gp[x, y]
                if g[3]:
                    if g != px[b["x"] + x, b["y"] + y]:
                        wrong = True
                    i = (b["y"] + y) * W + b["x"] + x
                    count[i] = min(255, count[i] + 1)
        if wrong and b.get("cut"):
            bad += 1
    alpha = im.getchannel("A").tobytes()
    lost = sum(1 for i, a in enumerate(alpha) if a and not count[i])
    twice = sum(1 for i, a in enumerate(alpha) if a and count[i] > 1) if ofiles else 0
    lost_total += lost
    twice_total += twice
    print(f"  {it['source']}: 오브젝트 {it['objectCount']}개 (모양대로 자른 것 {sum(1 for b in it['objects'] if b.get('cut'))}), "
          f"자른 PNG {len(ofiles)}개, 빠진 픽셀 {lost}개, 두 오브젝트에 같이 든 픽셀 {twice}개")
print(f"오브젝트 모음 {sheets}개 · 자른 PNG {files}개 중 원본과 다른 것 {bad}개 · 모양대로 자른 오브젝트 {cut_total}개 · "
      f"빠진 픽셀 {lost_total}개 · 두 오브젝트에 같이 든 픽셀 {twice_total}개")
