"""내보낸 _unity 폴더 검사 (숫자만 출력): .anim 키 시간·스프라이트 연결, .meta 스프라이트 칸, 시트 PNG 크기.

사용법: py -3 tests/verify_unity.py <내보낸 팩 폴더>
"""
import os
import re
import sys

from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")
root = os.path.join(sys.argv[1], "_unity")
bad = 0
n = 0
for dp, ds, fs in os.walk(root):
    for f in sorted(fs):
        if not f.endswith(".anim"):
            continue
        n += 1
        clip = open(os.path.join(dp, f), encoding="utf-8").read()
        stem = f[:-5]
        png = os.path.join(dp, stem + ".png")
        meta = open(png + ".meta", encoding="utf-8").read()
        guid_meta = re.search(r"^guid: (\w+)", meta, re.M).group(1)
        im = Image.open(png)
        ids = dict(re.findall(r"^      (\S+): (\d+)$", meta.split("nameFileIdTable:")[1], re.M))
        rects = re.findall(r"x: (\d+)\n\s+y: (\d+)\n\s+width: (\d+)\n\s+height: (\d+)", meta)
        maxsize = int(re.search(r"^  maxTextureSize: (\d+)", meta, re.M).group(1))
        ppu = re.search(r"spritePixelsToUnits: (\d+)", meta).group(1)
        pivot = re.search(r"^  spritePivot: (.+)$", meta, re.M).group(1)
        keys = re.findall(r"- time: ([\d.]+)\n\s+value: \{fileID: (\d+), guid: (\w+), type: 3\}", clip)
        stop = float(re.search(r"m_StopTime: ([\d.]+)", clip).group(1))
        loop = re.search(r"m_LoopTime: (\d)", clip).group(1)
        times = [float(t) for t, _, _ in keys]
        durs = [round((b - a) * 1000) for a, b in zip(times, times[1:])]
        problems = []
        if any(g != guid_meta for _, _, g in keys):
            problems.append("guid 다름")
        if any(fid not in ids.values() for _, fid, _ in keys):
            problems.append("없는 스프라이트 번호")
        if max(im.size) > maxsize:
            problems.append("maxTextureSize 작음")
        for x, y, w, h in rects:
            if int(x) + int(w) > im.size[0] or int(y) + int(h) > im.size[1]:
                problems.append("칸이 그림 밖")
                break
        if abs(stop - times[-1]) > 1e-6:
            problems.append("끝 시간 다름")
        bad += bool(problems)
        rel = os.path.relpath(os.path.join(dp, f), root).replace("\\", "/")
        print(f"  {rel}: 시트 {im.size[0]}x{im.size[1]} · 스프라이트 {len(ids)}개 · 칸 {rects[0][2]}x{rects[0][3]} · 키 {len(keys)}개 · 길이 {stop}s · 반복 {loop} · 프레임 시간(ms) {durs} · PPU {ppu} · 기준점 {pivot}" + (" · 문제: " + ", ".join(problems) if problems else ""))
print(f".anim {n}개 중 문제 있는 것 {bad}개")
