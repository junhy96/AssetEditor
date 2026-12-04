"""화면 시험용 가짜 에셋 팩 만들기 (도형으로 직접 그린 그림만 씀). Pillow 필요 — 시험용.

사용법: py -3 tests/make_test_pack.py <출력 zip 경로>
"""
import io
import math
import os
import struct
import sys
import wave
import zipfile
import zlib

from PIL import Image, ImageDraw

OUT = sys.argv[1]
files = {}


def png(img):
    b = io.BytesIO()
    img.save(b, "PNG")
    return b.getvalue()


def hero_frame(i, n, size=32, color=(230, 120, 60)):
    """작은 막대 인간: 프레임마다 팔다리가 흔들림"""
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    s = size / 32
    t = i / n * 2 * math.pi
    bob = round(math.sin(t * 2) * 1 * s)
    cx = size // 2
    d.rectangle([cx - 4 * s, 6 * s + bob, cx + 3 * s, 13 * s + bob], fill=(250, 210, 170, 255))  # 머리
    d.rectangle([cx - 5 * s, 14 * s + bob, cx + 4 * s, 22 * s + bob], fill=color + (255,))  # 몸
    sw = math.sin(t) * 5 * s
    d.line([cx - 2 * s, 22 * s + bob, cx - 2 * s - sw, 30 * s], fill=(60, 60, 90, 255), width=max(1, int(2 * s)))
    d.line([cx + 2 * s, 22 * s + bob, cx + 2 * s + sw, 30 * s], fill=(60, 60, 90, 255), width=max(1, int(2 * s)))
    d.line([cx - 5 * s, 15 * s + bob, cx - 8 * s + sw, 21 * s + bob], fill=color + (255,), width=max(1, int(2 * s)))
    d.line([cx + 4 * s, 15 * s + bob, cx + 7 * s - sw, 21 * s + bob], fill=color + (255,), width=max(1, int(2 * s)))
    return im


# 1) 가로 시트 (빈틈 있음): hero/idle_strip.png 6프레임 32x32
strip = Image.new("RGBA", (32 * 6, 32))
for i in range(6):
    strip.alpha_composite(hero_frame(i, 6), (i * 32, 0))
files["Sprites/Hero/idle_strip.png"] = png(strip)

# 2) 격자 시트 4x2 48x48 (7프레임 + 빈 칸 1)
grid = Image.new("RGBA", (48 * 4, 48 * 2))
for i in range(7):
    f = hero_frame(i, 7, 48, (80, 160, 230))
    grid.alpha_composite(f, ((i % 4) * 48, (i // 4) * 48))
files["Sprites/Hero/attack.png"] = png(grid)

# 3) 낱장 프레임 묶음 run_01..run_08
for i in range(8):
    files["Sprites/Hero/Run/run_%02d.png" % (i + 1)] = png(hero_frame(i, 8, 32, (120, 200, 90)))

# 4) 효과 시트 (폭발 5프레임)
fx = Image.new("RGBA", (40 * 5, 40))
d = ImageDraw.Draw(fx)
for i in range(5):
    r = 4 + i * 4
    cx = i * 40 + 20
    d.ellipse([cx - r, 20 - r, cx + r, 20 + r], fill=(255, 200 - i * 30, 40, 255 - i * 40))
    d.ellipse([cx - r // 2, 20 - r // 2, cx + r // 2, 20 + r // 2], fill=(255, 255, 200, 255 - i * 40))
files["Effects/explosion_sheet.png"] = png(fx)

# 5) 타일셋 16px 8x4
tiles = Image.new("RGBA", (128, 64))
d = ImageDraw.Draw(tiles)
for ty in range(4):
    for tx in range(8):
        c = [(90, 160, 70), (120, 90, 60), (110, 110, 120), (70, 120, 180)][ty]
        d.rectangle([tx * 16, ty * 16, tx * 16 + 15, ty * 16 + 15], fill=c + (255,))
        d.rectangle([tx * 16 + 2, ty * 16 + 2, tx * 16 + 5 + tx, ty * 16 + 4], fill=tuple(min(255, v + 50) for v in c) + (255,))
files["Tiles/terrain_tiles.png"] = png(tiles)

# 6) 배경 2장
sky = Image.new("RGBA", (320, 180))
d = ImageDraw.Draw(sky)
for y in range(180):
    d.line([0, y, 320, y], fill=(40 + y // 3, 80 + y // 4, 160 + y // 6, 255))
files["Backgrounds/bg_sky.png"] = png(sky)
mt = Image.new("RGBA", (320, 180), (0, 0, 0, 0))
d = ImageDraw.Draw(mt)
d.polygon([(0, 180), (60, 90), (120, 150), (200, 70), (280, 140), (320, 110), (320, 180)], fill=(60, 70, 100, 255))
files["Backgrounds/bg_mountains.png"] = png(mt)

# 7) UI 아이콘 8x2 16px
ic = Image.new("RGBA", (128, 32), (0, 0, 0, 0))
d = ImageDraw.Draw(ic)
for i in range(16):
    x, y = (i % 8) * 16, (i // 8) * 16
    col = [(230, 60, 60), (240, 200, 60), (80, 200, 120), (90, 140, 240)][i % 4]
    if i % 2:
        d.ellipse([x + 2, y + 2, x + 13, y + 13], fill=col + (255,))
    else:
        d.rectangle([x + 3, y + 3, x + 12, y + 12], fill=col + (255,))
files["UI/icons.png"] = png(ic)

# 8) 낱장 소품
coin = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
ImageDraw.Draw(coin).ellipse([2, 2, 13, 13], fill=(250, 210, 60, 255), outline=(150, 100, 20, 255))
files["Props/coin.png"] = png(coin)

# 9) 움직이는 GIF (소개용)
gframes = []
for i in range(6):
    f = Image.new("RGBA", (64, 64), (30, 30, 40, 255))
    f.alpha_composite(hero_frame(i, 6, 64), (0, 0))
    gframes.append(f.convert("P"))
b = io.BytesIO()
gframes[0].save(b, "GIF", save_all=True, append_images=gframes[1:], duration=120, loop=0)
files["preview.gif"] = b.getvalue()

# 10) 소리 (짧은 삐 소리)
b = io.BytesIO()
with wave.open(b, "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(22050)
    data = b"".join(struct.pack("<h", int(12000 * math.sin(2 * math.pi * (440 + i / 30) * i / 22050) * max(0, 1 - i / 8000))) for i in range(8000))
    w.writeframes(data)
files["Audio/jump.wav"] = b.getvalue()

# 11) 라이선스·읽어보기
files["License.txt"] = (
    "Test Pack License\n\nYou can use these assets in personal and commercial projects.\n"
    "Credit is required: please credit 'Test Artist'.\n"
    "Do not redistribute or resell these assets, even if modified.\n"
    "You may not use these assets to train AI or machine learning models. No NFTs.\n"
).encode("utf-8")
files["readme.md"] = "# 시험용 팩\n\n도형으로 그린 시험용 에셋입니다.\n".encode("utf-8")
files["Source/hero.psd"] = b"8BPS fake psd"


# 12) Aseprite 파일 (직접 쓰기: 레이어 3개 + 그룹 + 숨긴 레이어 + 태그 2개)
def ase_string(s):
    b = s.encode("utf-8")
    return struct.pack("<H", len(b)) + b


def chunk(t, body):
    return struct.pack("<IH", 6 + len(body), t) + body


def layer_chunk(name, flags=1, ltype=0, level=0, blend=0, opacity=255):
    return chunk(0x2004, struct.pack("<HHHHHHB3x", flags, ltype, level, 0, 0, blend, opacity) + ase_string(name))


def cel_chunk(layer, x, y, img):
    raw = img.tobytes()
    return chunk(0x2005, struct.pack("<HhhBHh5x", layer, x, y, 255, 2, 0) + struct.pack("<HH", img.width, img.height) + zlib.compress(raw))


W, H, N = 40, 40, 8
frames = []
for fi in range(N):
    chunks = []
    if fi == 0:
        chunks.append(layer_chunk("shadow"))                     # 0
        chunks.append(layer_chunk("body", ltype=1))              # 1 group
        chunks.append(layer_chunk("hero", level=1))              # 2
        chunks.append(layer_chunk("sword", level=1))             # 3
        chunks.append(layer_chunk("guide (hidden)", flags=0))    # 4 숨김
        tags = [("jump", 0, 3, 0), ("fall", 4, 7, 2)]
        body = struct.pack("<H8x", len(tags))
        for nm, a, b_, d in tags:
            body += struct.pack("<HHBH6x", a, b_, d, 0) + bytes([255, 120, 0]) + b"\x00" + ase_string(nm)
        chunks.append(chunk(0x2018, body))
    sh = Image.new("RGBA", (20, 4), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse([0, 0, 19, 3], fill=(0, 0, 0, 120))
    chunks.append(cel_chunk(0, 10, 35, sh))
    hy = [0, -4, -8, -10, -10, -8, -4, 0][fi]
    chunks.append(cel_chunk(2, 4, 4 + hy, hero_frame(fi, N, 32, (200, 80, 200))))
    sw = Image.new("RGBA", (12, 3), (0, 0, 0, 0))
    ImageDraw.Draw(sw).rectangle([0, 0, 11, 2], fill=(220, 220, 240, 255))
    chunks.append(cel_chunk(3, 24, 20 + hy, sw))
    gd = Image.new("RGBA", (40, 1), (255, 0, 0, 255))
    chunks.append(cel_chunk(4, 0, 36, gd))
    body = b"".join(chunks)
    frames.append(struct.pack("<IHHH2xI", 16 + len(body), 0xF1FA, len(chunks), 100, len(chunks)) + body)
fbody = b"".join(frames)
header = struct.pack("<IHHHHHIHII", 128 + len(fbody), 0xA5E0, N, W, H, 32, 1, 100, 0, 0) + bytes([0, 0, 0, 0]) + struct.pack("<HBBhhHH", 0, 1, 1, 0, 0, 16, 16) + bytes(84)
assert len(header) == 128, len(header)
files["Sprites/Hero/hero_jump.aseprite"] = header + fbody

# 13) 색만 다른 줄이 여러 개인 효과 시트 (5프레임 × 3줄, 칸 32)
rows = Image.new("RGBA", (32 * 5, 32 * 3), (0, 0, 0, 0))
d = ImageDraw.Draw(rows)
for r, col in enumerate([(255, 80, 80), (80, 200, 255), (140, 255, 120)]):
    for i in range(5):
        cx, cy, rr = i * 32 + 16, r * 32 + 16, 3 + i * 2
        d.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], outline=col + (255,), width=2)
files["Effects/magic_ring_colors.png"] = png(rows)

# 14) 폴더 이름 = 파일 이름 낱장 (그림자가 떨어져 있어 "2칸 시트"로 오해하기 쉬움)
for i in range(6):
    im = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    dd = ImageDraw.Draw(im)
    h_ = 10 + (i % 3) * 2
    dd.ellipse([6, 24 - h_, 26, 24], fill=(90, 200, 120, 255))
    dd.ellipse([8, 28, 24, 30], fill=(0, 0, 0, 100))
    files["Sprites/Slime/Slime%02d.png" % (i + 1)] = png(im)

# 15) 아틀라스 json + 태그 (Aseprite 내보내기 모양)
atlas = Image.new("RGBA", (24 * 6, 24), (0, 0, 0, 0))
frames_json = {}
for i in range(6):
    f = hero_frame(i, 6, 24, (230, 200, 60))
    atlas.alpha_composite(f, (i * 24, 0))
    frames_json["bat %d.aseprite" % i] = {"frame": {"x": i * 24, "y": 0, "w": 24, "h": 24}, "rotated": False, "trimmed": False,
                                          "spriteSourceSize": {"x": 0, "y": 0, "w": 24, "h": 24}, "sourceSize": {"w": 24, "h": 24}, "duration": 90}
files["Sprites/Bat/bat_sheet.png"] = png(atlas)
import json as _json
files["Sprites/Bat/bat_sheet.json"] = _json.dumps({"frames": frames_json, "meta": {"app": "http://www.aseprite.org/", "frameTags": [
    {"name": "fly", "from": 0, "to": 3, "direction": "forward"}, {"name": "hit", "from": 4, "to": 5, "direction": "forward"}]}}).encode()

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
    for k, v in files.items():
        z.writestr("Test Pixel Pack/" + k, v)
print("만듦:", OUT, len(files), "개")
