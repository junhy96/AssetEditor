"""내보낸 폴더 검사 (숫자만 출력): 원본 복사 일치, 시트 프레임 = 원본 칸, 폴더 구조 요약.

사용법: py -3 tests/verify_export.py <내보낸 팩 폴더> <원본 팩 폴더(압축 푼 곳)>
"""
import collections
import hashlib
import json
import os
import sys

from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")
out, src = sys.argv[1], sys.argv[2]
info = json.load(open(os.path.join(out, "_sorted_info.json"), encoding="utf-8"))


def sha(p):
    return hashlib.sha1(open(p, "rb").read()).hexdigest()


bad_copy = 0
n_copy = 0
bad_frames = 0
n_frames = 0
n_atlas_frames = 0
n_atlas_skip = 0
for it in info["items"]:
    # 원본 복사본
    first = it["files"][0] if it["files"] else None
    if it["kind"] != "sequence" and first:
        n_copy += 1
        if sha(os.path.join(out, first)) != sha(os.path.join(src, it["source"])):
            bad_copy += 1
            print("복사 다름:", it["source"])
    # 짝 프레임 데이터(pvfx manifest)가 있는 시트: 프레임 = 원래 크기 빈 판 위에 시트 조각을 제자리에
    if it["kind"] == "sheet" and it.get("framesDir") and it.get("atlas"):
        man = json.load(open(os.path.join(src, it["atlas"]), encoding="utf-8"))
        if "source_size" not in man:
            n_atlas_skip += 1
            continue
        sw, sh_ = man["source_size"]
        sheet = Image.open(os.path.join(src, it["source"])).convert("RGBA")
        fdir = os.path.join(out, it["framesDir"])
        frames = sorted(os.listdir(fdir))
        if len(frames) != len(man["frames"]):
            print("프레임 수 다름:", it["source"], len(frames), len(man["frames"]))
        for k, fn in enumerate(frames):
            fr = man["frames"][k]
            r = fr["sheet"]
            canvas = Image.new("RGBA", (sw, sh_), (0, 0, 0, 0))
            if fr.get("visible_bounds") is not None and r["width"] and r["height"]:
                full = r["width"] == sw and r["height"] == sh_
                ox, oy = (0, 0) if full else (fr["trim_bounds"][0], fr["trim_bounds"][1])
                canvas.paste(sheet.crop((r["x"], r["y"], r["x"] + r["width"], r["y"] + r["height"])), (ox, oy))
            b = Image.open(os.path.join(fdir, fn)).convert("RGBA")
            n_frames += 1
            n_atlas_frames += 1
            if b.size != (sw, sh_) or canvas.tobytes() != b.tobytes():
                bad_frames += 1
                if bad_frames <= 5:
                    print("프레임 다름:", it["source"], k)
        if it.get("durations"):
            want = [(f["duration"]["numerator_ms"] / f["duration"]["denominator"]) for f in man["frames"]]
            if [round(x, 3) for x in want] != [round(x or 0, 3) for x in it["durations"]]:
                print("프레임 시간 다름:", it["source"])
        continue
    # 시트 프레임 = 원본 칸
    if it["kind"] == "sheet" and it.get("framesDir"):
        g = it["grid"]
        sheet = Image.open(os.path.join(src, it["source"])).convert("RGBA")
        cols = (sheet.width - g["offX"] + g["gapX"]) // (g["cellW"] + g["gapX"])
        fdir = os.path.join(out, it["framesDir"])
        frames = sorted(os.listdir(fdir))
        for k, fn in enumerate(frames):
            x = g["offX"] + (k % cols) * (g["cellW"] + g["gapX"])
            y = g["offY"] + (k // cols) * (g["cellH"] + g["gapY"])
            a = sheet.crop((x, y, x + g["cellW"], y + g["cellH"])).tobytes()
            b = Image.open(os.path.join(fdir, fn)).convert("RGBA").tobytes()
            n_frames += 1
            if a != b:
                bad_frames += 1
        if len(frames) != it["frameCount"]:
            print("프레임 수 다름:", it["source"], len(frames), it["frameCount"])

print(f"원본 복사 {n_copy}개 중 다른 것 {bad_copy}개")
print(f"시트에서 잘라 낸 프레임 {n_frames}개 중 원본 칸과 다른 것 {bad_frames}개 (그중 manifest 기준 {n_atlas_frames}개, 검사 못 한 아틀라스 {n_atlas_skip}개)")
# 짝 파일(manifest·recipe 같은 json)이 시트 옆에 같이 왔나
src_json = collections.Counter()
for root, ds, fs in os.walk(src):
    for f in fs:
        if f.lower().endswith(".json"):
            src_json[f.lower()] += 1
out_json = collections.Counter()
for root, ds, fs in os.walk(out):
    for f in fs:
        if f.lower().endswith(".json") and f != "_sorted_info.json":
            out_json[f.lower()] += 1
print("json 원본/내보낸 수:", {k: (src_json[k], out_json.get(k, 0)) for k in sorted(src_json) if src_json[k] > 1})
top = collections.Counter()
for root, ds, fs in os.walk(out):
    rel = os.path.relpath(root, out).replace("\\", "/")
    t = rel.split("/")[0] if rel != "." else "(맨 위)"
    top[t] += len(fs)
print("폴더별 파일 수:", dict(sorted(top.items())))
ase = [it for it in info["items"] if it["kind"] == "aseprite"]
for it in ase[:40]:
    parts = ", ".join(f"{e['part']}({len(e['frames'])})" for e in it.get("exported", []))
    print(f"  {it['source'].split('/')[-1]} [{it.get('exportMode')}] → {parts}")
