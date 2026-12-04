"""오브젝트 모음(맵 소품 시트) 시험용 가짜 팩 (도형으로 직접 그림).
- Art/set_a.png        : 이름에 낱말 없음. 줄마다 풀 덤불(1px 떨어진 풀잎 가닥)·작은 나무·기둥이 제각각 간격으로 → 구조만으로 소품
- Props/fences.png     : 폴더 이름 Props. 길이가 다른 울타리·계단 난간 → 낱말 + 구조로 소품
- Hero/run.png         : 진짜 달리기 애니메이션 6칸 → 시트로 남아야 함

사용법: py -3 tests/make_props_pack.py <출력 폴더>
"""
import os
import random
import sys

from PIL import Image, ImageDraw

out = os.path.join(sys.argv[1], "Map Props Pack")
for d in ("Art", "Props", "Hero"):
    os.makedirs(os.path.join(out, d), exist_ok=True)
random.seed(7)
G1, G2, DK = (60, 170, 110, 255), (30, 120, 80, 255), (20, 40, 50, 255)

# 1) 풀·나무 줄 시트
im = Image.new("RGBA", (384, 80), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
x = 6
for k in range(9):  # 1줄: 풀 덤불 (가닥 사이 1px)
    n = random.randint(3, 6)
    for b in range(n):
        hgt = random.randint(3, 8)
        d.line([x + b * 2, 22, x + b * 2, 22 - hgt], fill=G1 if b % 2 else G2)
    x += n * 2 + random.randint(10, 22)
x = 8
for k in range(6):  # 2줄: 작은 나무 / 기둥 (크기 제각각)
    if k % 2 == 0:
        r = random.randint(5, 10)
        d.ellipse([x, 52 - 2 * r, x + 2 * r, 52], fill=G2)
        d.line([x + r, 52, x + r, 62], fill=DK, width=2)
        x += 2 * r + random.randint(14, 30)
    else:
        hgt = random.randint(14, 26)
        d.rectangle([x, 62 - hgt, x + 2, 62], fill=G1)
        x += 3 + random.randint(14, 30)
im.save(os.path.join(out, "Art", "set_a.png"))

# 2) 울타리 줄 시트
im = Image.new("RGBA", (300, 70), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
for (x0, w) in ((8, 30), (52, 46), (112, 40)):
    d.rectangle([x0, 10, x0 + w, 24], outline=DK)
    for xx in range(x0 + 4, x0 + w, 4):
        d.line([xx, 10, xx, 24], fill=DK)
# 계단 난간 두 개 (서로 다른 모양)
d.line([170, 24, 190, 6], fill=DK, width=2)
d.line([170, 24, 196, 24], fill=DK)
d.line([214, 6, 234, 24], fill=DK, width=2)
d.line([208, 24, 234, 24], fill=DK)
for (x0, w) in ((10, 60), (90, 24), (130, 90)):
    d.rectangle([x0, 44, x0 + w, 60], outline=DK)
    for xx in range(x0 + 5, x0 + w, 5):
        d.line([xx, 44, xx, 60], fill=DK)
im.save(os.path.join(out, "Props", "fences.png"))

# 3) 진짜 애니메이션 (달리기 6칸, 칸마다 사람 모양 하나)
im = Image.new("RGBA", (192, 32), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
for k in range(6):
    cx = k * 32 + 16
    d.ellipse([cx - 4, 4, cx + 4, 12], fill=(230, 190, 150, 255))
    d.rectangle([cx - 3, 12, cx + 3, 22], fill=(60, 90, 200, 255))
    s = [-4, -2, 0, 2, 4, 2][k]
    d.line([cx - 1, 22, cx - 1 + s, 30], fill=(40, 40, 60, 255), width=2)
    d.line([cx + 1, 22, cx + 1 - s, 30], fill=(40, 40, 60, 255), width=2)
im.save(os.path.join(out, "Hero", "run.png"))

open(os.path.join(out, "LICENSE.txt"), "w").write("CC0 1.0 Universal. Free for commercial use.\n")
print("만듦:", out)
