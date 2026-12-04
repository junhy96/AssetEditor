"""같은 그림 찾기 시험용 가짜 팩 (도형으로 직접 그림).
- Overview/all_vehicles.png : 큰 판에 차 3대(빨강 승용차, 파랑 버스, 초록 트럭) — 안 잘린 그림
- Sprites/CarRed_Jump.png    : 빨강 승용차 점프 4칸 (1칸은 판과 똑같고, 나머지는 위아래로 움직임)
- Sprites/Bus_Land.png       : 파랑 버스 2칸 + 칸마다 먼지 (먼지가 옆에 붙어 있어도 찾아야 함)
- Sprites/Truck_Flip.png     : 초록 트럭을 좌우로 뒤집은 것 1장
- Sprites/Other.png          : 상관없는 그림

사용법: py -3 tests/make_find_pack.py <출력 폴더>
"""
import os
import sys

from PIL import Image, ImageDraw

out = os.path.join(sys.argv[1], "Find Test Pack")
for d in ("Overview", "Sprites"):
    os.makedirs(os.path.join(out, d), exist_ok=True)


def car(d, x, y, body, w=28, h=10, roof=True):
    d.rectangle([x, y + 4, x + w, y + h], fill=body)
    if roof:
        d.rectangle([x + 6, y, x + w - 8, y + 4], fill=body)
        d.rectangle([x + 8, y + 1, x + 12, y + 3], fill=(200, 230, 255, 255))
    d.rectangle([x + w - 3, y + 5, x + w, y + 7], fill=(255, 240, 120, 255))  # 앞등 (비대칭)
    for wx in (x + 4, x + w - 8):
        d.ellipse([wx, y + h - 2, wx + 5, y + h + 3], fill=(25, 25, 30, 255))


RED, BLUE, GREEN = (210, 50, 50, 255), (60, 90, 220, 255), (60, 170, 90, 255)
im = Image.new("RGBA", (200, 40), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
car(d, 6, 14, RED)
car(d, 52, 10, BLUE, w=56, h=14)
car(d, 130, 12, GREEN, w=40, h=12, roof=False)
im.save(os.path.join(out, "Overview", "all_vehicles.png"))

im = Image.new("RGBA", (160, 32), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
for k, dy in enumerate((14, 10, 8, 12)):
    car(d, k * 40 + 4, dy, RED)
im.save(os.path.join(out, "Sprites", "CarRed_Jump.png"))

im = Image.new("RGBA", (160, 36), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
for k in range(2):
    car(d, k * 80 + 10, 8, BLUE, w=56, h=14)
    d.ellipse([k * 80 + 2, 22, k * 80 + 9, 28], fill=(150, 140, 120, 200))  # 먼지가 차에 붙음
im.save(os.path.join(out, "Sprites", "Bus_Land.png"))

im = Image.new("RGBA", (60, 30), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
car(d, 8, 8, GREEN, w=40, h=12, roof=False)
im.transpose(Image.FLIP_LEFT_RIGHT).save(os.path.join(out, "Sprites", "Truck_Flip.png"))

im = Image.new("RGBA", (64, 32), (0, 0, 0, 0))
ImageDraw.Draw(im).ellipse([10, 4, 40, 28], fill=(240, 200, 40, 255))
im.save(os.path.join(out, "Sprites", "Other.png"))
open(os.path.join(out, "LICENSE.txt"), "w").write("CC0 1.0 Universal.\n")
print("만듦:", out)
