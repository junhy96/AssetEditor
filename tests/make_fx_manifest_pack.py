"""PVFX 처럼 "효과 폴더/판/배치/sprite-sheet.png + manifest.json" 구조의 가짜 효과 팩 (도형으로 직접 그림). 시험용.

사용법: py -3 tests/make_fx_manifest_pack.py <출력 폴더>
"""
import json
import math
import os
import sys

from PIL import Image, ImageDraw

out = os.path.join(sys.argv[1], "Fake FX Foundry")
W = H = 32
N = 10


def frames_for(kind, color, style):
    fr = []
    for i in range(N):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(im)
        if kind == "ring":
            r = 2 + i * 1.4
            d.ellipse([16 - r, 16 - r, 16 + r, 16 + r], outline=color + (255,), width=2 if style == "lit" else 1)
        else:  # spark: 점들이 퍼짐
            for k in range(6):
                a = k * math.pi / 3 + i * 0.2
                x, y = 16 + math.cos(a) * i * 1.4, 16 + math.sin(a) * i * 1.4
                d.rectangle([x - 1, y - 1, x + 1, y + 1], fill=color + (255 - i * 20,))
        if i == N - 1:
            im = Image.new("RGBA", (W, H), (0, 0, 0, 0))  # 마지막은 빈 프레임
        fr.append(im)
    return fr


def write(dirp, frames, layout):
    os.makedirs(dirp, exist_ok=True)
    mf = []
    if layout == "grid":
        cols = 8
        rows = math.ceil(len(frames) / cols)
        sheet = Image.new("RGBA", (cols * W, rows * H), (0, 0, 0, 0))
        for i, f in enumerate(frames):
            x, y = (i % cols) * W, (i // cols) * H
            sheet.alpha_composite(f, (x, y))
            bb = f.getbbox()
            mf.append({"frame": i, "duration": {"numerator_ms": 70, "denominator": 1},
                       "visible_bounds": list(bb) if bb else None, "trim_bounds": list(bb) if bb else None,
                       "sheet": {"image": "sprite-sheet.png", "x": x, "y": y, "width": W, "height": H, "scale": 1}})
    else:
        x = 1
        parts = []
        for f in frames:
            bb = f.getbbox()
            parts.append((f, bb))
        tw = sum((bb[2] - bb[0] + 2) if bb else 3 for f, bb in parts) + 2
        sheet = Image.new("RGBA", (tw, H + 2), (0, 0, 0, 0))
        for i, (f, bb) in enumerate(parts):
            if bb:
                crop = f.crop(bb)
                sheet.alpha_composite(crop, (x, 1))
                mf.append({"frame": i, "duration": {"numerator_ms": 70, "denominator": 1},
                           "visible_bounds": list(bb), "trim_bounds": list(bb),
                           "sheet": {"image": "sprite-sheet.png", "x": x, "y": 1, "width": bb[2] - bb[0], "height": bb[3] - bb[1], "scale": 1}})
                x += bb[2] - bb[0] + 2
            else:
                mf.append({"frame": i, "duration": {"numerator_ms": 70, "denominator": 1}, "visible_bounds": None,
                           "trim_bounds": None, "sheet": {"image": "sprite-sheet.png", "x": 0, "y": 0, "width": 1, "height": 1, "scale": 1}})
                x += 3
    sheet.save(os.path.join(dirp, "sprite-sheet.png"))
    man = {"schema": "pvfx.fx.export-manifest/1", "loop_mode": "loop", "source_size": [W, H], "pivot": [16, 16], "frames": mf}
    json.dump(man, open(os.path.join(dirp, "manifest.json"), "w"), indent=1)
    json.dump({"schema": "recipe/1", "layout": layout}, open(os.path.join(dirp, "recipe.json"), "w"))


for fam, effects in {"magic": ["ring", "spark"], "impacts": ["ring"]}.items():
    for eff in effects:
        base = os.path.join(out, "effects", fam, eff)
        for style in ("lit", "strict"):
            for layout in ("grid", "packed"):
                write(os.path.join(base, style, layout), frames_for(eff, (240, 200, 60), style), layout)
        if fam == "magic":
            for pal, col in {"fire": (240, 80, 40), "ice": (90, 200, 255)}.items():
                for style in ("lit", "strict"):
                    for layout in ("grid", "packed"):
                        write(os.path.join(base, "variants", pal, style, layout), frames_for(eff, col, style), layout)
open(os.path.join(out, "LICENSE.txt"), "w").write("CC0 1.0 Universal. Free for commercial use. No credit required.\n")
print("만듦:", out)
