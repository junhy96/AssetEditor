"""내보낸 폴더의 모든 "원본 복사" 가 바이트까지 같은지, 아틀라스 프레임이 json 칸과 같은지 숫자로만 확인.

사용법: py -3 tests/verify_copies.py <내보낸 팩 폴더> <원본 팩 폴더>
"""
import hashlib
import json
import os
import sys

from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")
out, src = sys.argv[1], sys.argv[2]
info = json.load(open(os.path.join(out, "_sorted_info.json"), encoding="utf-8"))
sha = lambda p: hashlib.sha1(open(p, "rb").read()).hexdigest()
src_hash = {}
for root, ds, fs in os.walk(src):
    for f in fs:
        p = os.path.join(root, f)
        src_hash.setdefault(sha(p), []).append(os.path.relpath(p, src))
n = bad = 0
for it in info["items"]:
    for dst in it["files"]:
        n += 1
        if sha(os.path.join(out, dst)) not in src_hash:
            bad += 1
            print("원본에 없는 내용:", dst)
print(f"복사된 원본 파일 {n}개 중 원본과 다른 것 {bad}개")
# 아틀라스 태그/전체 프레임
for it in info["items"]:
    for e in it.get("exported", []) or []:
        if "atlasTags" not in it and it["kind"] == "sheet":
            pass
    if it["kind"] == "sheet" and it.get("framesDir") and it["source"].endswith(".png"):
        js = os.path.join(src, it["source"][:-4] + ".json")
        if os.path.exists(js):
            j = json.load(open(js, encoding="utf-8"))
            frames = list(j["frames"].values()) if isinstance(j["frames"], dict) else j["frames"]
            sheet = Image.open(os.path.join(src, it["source"])).convert("RGBA")
            fdir = os.path.join(out, it["framesDir"])
            files = sorted(os.listdir(fdir))
            diff = 0
            for k, fn in enumerate(files):
                fr = frames[k]["frame"]
                a = sheet.crop((fr["x"], fr["y"], fr["x"] + fr["w"], fr["y"] + fr["h"])).tobytes()
                b = Image.open(os.path.join(fdir, fn)).convert("RGBA").tobytes()
                diff += a != b
            print(f"아틀라스 {it['source']}: json 프레임 {len(frames)}개, 뽑은 프레임 {len(files)}개, 다른 것 {diff}개")
seps = [it for it in info["items"] if it["kind"] == "sequence" and "/separated/" in (it["files"][0] if it["files"] else "")]
print(f"부위별 판 묶음 {len(seps)}개, 예: {seps[0]['files'][0] if seps else '-'}")
main = [it for it in info["items"] if it["kind"] == "sequence" and "/separated/" not in it["files"][0]]
print(f"본체 프레임 묶음 {len(main)}개, 예: {main[0]['files'][0] if main else '-'}")
