"""누락 검사 시험용 가짜 팩 (도형으로 직접 그림).
- effects/fade_out.png : 32px 칸 6개, 5·6번째 프레임은 아주 옅음(불투명도 5, 3) → 예전엔 4프레임으로 잘림
- sprites/coin_spin.png : 65×32, 32px 칸 2개 + 오른쪽 끝 1px 줄에 그림 → 칸 밖 가장자리 누락

사용법: py -3 tests/make_loss_pack.py <출력 폴더>
"""
import os
import sys

from PIL import Image, ImageDraw

out = os.path.join(sys.argv[1], "Loss Test Pack")
os.makedirs(os.path.join(out, "effects"), exist_ok=True)
os.makedirs(os.path.join(out, "sprites"), exist_ok=True)

im = Image.new("RGBA", (192, 32), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
for k in range(6):
    a = [255, 230, 180, 120, 5, 3][k]
    r = 4 + k * 2
    d.ellipse([k * 32 + 16 - r, 16 - r, k * 32 + 16 + r, 16 + r], outline=(255, 170, 60, a), width=2)
im.save(os.path.join(out, "effects", "fade_out.png"))

im = Image.new("RGBA", (65, 32), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
d.ellipse([8, 6, 24, 26], fill=(250, 210, 40, 255))
d.ellipse([44, 6, 52, 26], fill=(250, 210, 40, 255))
d.line([64, 4, 64, 28], fill=(250, 210, 40, 255))
im.save(os.path.join(out, "sprites", "coin_spin.png"))

open(os.path.join(out, "LICENSE.txt"), "w").write("CC0 1.0 Universal. Free for commercial use.\n")
print("만듦:", out)
