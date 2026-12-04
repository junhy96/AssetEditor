"""여러 PNG 형식 시험 그림을 만들고, Pillow 로 읽은 정답 RGBA 를 .rgba 로 저장한다 (시험용)."""
import os
import random
import sys

from PIL import Image

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
random.seed(1)
W, H = 37, 23
base = Image.new("RGBA", (W, H))
px = base.load()
for y in range(H):
    for x in range(W):
        px[x, y] = (x * 7 % 256, y * 11 % 256, (x * y) % 256, 0 if (x + y) % 5 == 0 else (x * 13) % 256)


def save(img, name, **kw):
    p = os.path.join(out, name)
    img.save(p, **kw)
    ref = Image.open(p).convert("RGBA")
    with open(p + ".rgba", "wb") as f:
        f.write(ref.tobytes())


save(base, "rgba8.png")
save(base, "rgba8_interlaced.png", interlace=1)
save(base.convert("RGB"), "rgb8.png")
save(base.convert("L"), "gray8.png")
save(base.convert("LA"), "graya8.png")
pal = base.convert("RGB").quantize(16)
save(pal, "pal4.png", bits=4)
pal2 = base.convert("RGB").quantize(256)
pal2.info["transparency"] = 3
save(pal2, "pal8_trns.png", transparency=3)
save(base.convert("1"), "bw1.png")
g16 = Image.new("I;16", (W, H))
g16.putdata([(x * 1500 + y * 300) % 65536 for y in range(H) for x in range(W)])
save(g16, "gray16.png")
print("ok")
