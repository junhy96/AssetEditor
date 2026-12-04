"""이름 규칙이 Pixel UI & HUD 와 전혀 다른 가짜 HUD 팩 (도형으로 직접 그림). 시험용.

사용법: py -3 tests/make_hud_pack.py <출력 폴더> [팩 이름]
"""
import io
import os
import sys

from PIL import Image, ImageDraw

out = sys.argv[1]
name = sys.argv[2] if len(sys.argv) > 2 else "Cozy GUI Kit"
root = os.path.join(out, name)


def save(rel, img):
    p = os.path.join(root, *rel.split("/"))
    os.makedirs(os.path.dirname(p), exist_ok=True)
    img.save(p)


def box(w, h, fill, border=(30, 30, 30, 255), inset=0):
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rectangle([inset, inset, w - 1 - inset, h - 1 - inset], fill=fill, outline=border)
    return im


THEMES = {"Wood": (150, 100, 60), "Metal": (150, 160, 170), "Stone": (110, 110, 100)}
STATES = {"normal": 0, "hover": 30, "down": -30, "disabled": -60}
for t, base in THEMES.items():
    for st, dv in STATES.items():
        c = tuple(max(0, min(255, v + dv)) for v in base) + (255,)
        save(f"Themes/{t}/Buttons/btn_{st}.png", box(48, 16, c))
    save(f"Themes/{t}/Buttons/check_on.png", box(12, 12, (60, 200, 80, 255)))
    save(f"Themes/{t}/Buttons/check_off.png", box(12, 12, base + (255,)))
    save(f"Themes/{t}/Frames/panel.png", box(64, 48, base + (220,)))
# 하이픈 + 상태
for bar, col in {"health": (220, 50, 50), "mana": (60, 90, 230)}.items():
    save(f"Bars/{bar}-bar-bg.png", box(80, 10, (40, 40, 40, 255)))
    save(f"Bars/{bar}-bar-fill.png", box(78, 8, col + (255,)))
# 이름 끝 색 (붙여 쓴 이름)
for item, shape in {"Sword": 0, "Shield": 1}.items():
    for cname, col in {"Red": (220, 60, 60), "Blue": (60, 100, 230), "Green": (60, 200, 90)}.items():
        im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        if shape:
            d.ellipse([2, 2, 13, 13], fill=col + (255,))
        else:
            d.polygon([(8, 1), (10, 12), (6, 12)], fill=col + (255,))
        save(f"Icons/Icon{item}{cname}.png", im)
# 붙여 쓴 상태 낱말
save("Windows/WindowNormal.png", box(64, 40, (60, 60, 80, 255)))
save("Windows/WindowFocused.png", box(64, 40, (90, 90, 130, 255)))
# 로딩 프레임
for i in range(8):
    im = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.pieslice([1, 1, 14, 14], i * 45, i * 45 + 90, fill=(240, 240, 240, 255))
    save(f"Loading/spinner_{i + 1:02d}.png", im)
# 한 장짜리
save("Misc/logo_small.png", box(40, 20, (200, 180, 60, 255)))
save("Misc/divider.png", box(60, 4, (180, 180, 180, 255)))
print("만듦:", root)
