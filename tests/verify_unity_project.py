"""유니티 프로젝트로 보낸 결과 검사 (숫자만): 그림마다 .meta 가 있나, guid 가 겹치지 않나, .anim 이 가리키는
스프라이트가 있나, 스프라이트 칸이 그림 안에 있나, 도트용 설정(포인트 필터·압축 없음·밉맵 없음)인가.

사용법: py -3 tests/verify_unity_project.py <Assets/AssetSorter/팩이름 폴더>
"""
import collections
import os
import re
import sys

from PIL import Image

sys.stdout.reconfigure(encoding="utf-8")
root = sys.argv[1]
guids = {}
ids_by_guid = {}
problems = []
mode_count = collections.Counter()
sprites_total = 0
images = 0
for dp, ds, fs in os.walk(root):
    for f in fs:
        full = os.path.join(dp, f)
        if f.lower().endswith((".png", ".jpg", ".jpeg")):
            images += 1
            meta_p = full + ".meta"
            if not os.path.isfile(meta_p):
                problems.append(".meta 없음: " + os.path.relpath(full, root))
                continue
            meta = open(meta_p, encoding="utf-8").read()
            g = re.search(r"^guid: (\w{32})$", meta, re.M)
            if not g:
                problems.append("guid 이상: " + f)
                continue
            g = g.group(1)
            if g in guids:
                problems.append("guid 겹침: %s / %s" % (f, guids[g]))
            guids[g] = f
            if not re.search(r"filterMode: 0", meta) or not re.search(r"textureCompression: 0", meta) or not re.search(r"enableMipMap: 0", meta):
                problems.append("도트용 설정 아님: " + f)
            mode = re.search(r"^  spriteMode: (\d)", meta, re.M).group(1)
            mode_count[mode] += 1
            W, H = Image.open(full).size
            mx = int(re.search(r"^  maxTextureSize: (\d+)", meta, re.M).group(1))
            if max(W, H) > mx:
                problems.append("maxTextureSize 작음: " + f)
            ids = set(re.findall(r"internalID: (\d+)", meta)) - {"0"}
            ids_by_guid[g] = ids
            for x, y, w, h in re.findall(r"x: (\d+)\n\s+y: (\d+)\n\s+width: (\d+)\n\s+height: (\d+)", meta):
                sprites_total += 1
                if int(x) + int(w) > W or int(y) + int(h) > H:
                    problems.append("칸이 그림 밖: " + f)
                    break
anims = 0
for dp, ds, fs in os.walk(root):
    for f in fs:
        if f.endswith(".anim"):
            anims += 1
            clip = open(os.path.join(dp, f), encoding="utf-8").read()
            for fid, g in re.findall(r"value: \{fileID: (\d+), guid: (\w+), type: 3\}", clip):
                if g not in ids_by_guid or fid not in ids_by_guid[g]:
                    problems.append("anim 이 없는 스프라이트를 가리킴: " + f)
                    break
print(f"그림 {images}장 (.meta 스프라이트 방식: 한 장 {mode_count['1']} · 여러 장 {mode_count['2']}) · 잘린 스프라이트 {sprites_total}개 · .anim {anims}개")
print(f"문제 {len(problems)}개")
for p in problems[:15]:
    print("  " + p)
