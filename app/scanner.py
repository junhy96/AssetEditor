"""팩 폴더 훑기, zip 풀기, 그림 크기 읽기, 문서·라이선스 요약.

표준 라이브러리만 사용한다. 그림 픽셀 분석은 브라우저가 한다.
"""
import hashlib
import json
import os
import re
import shutil
import struct
import time
import zipfile

import aseprite
import license_summary

IMAGE_EXT = {".png", ".gif", ".jpg", ".jpeg", ".bmp", ".webp", ".tga", ".tif", ".tiff", ".ico"}
ASE_EXT = {".aseprite", ".ase"}
AUDIO_EXT = {".wav", ".ogg", ".mp3", ".flac", ".m4a", ".aac", ".aif", ".aiff", ".opus", ".wma", ".mid", ".midi", ".xm", ".mod", ".it", ".s3m"}
FONT_EXT = {".ttf", ".otf", ".woff", ".woff2", ".fnt", ".bdf", ".pcf", ".fon", ".ttc", ".bmfc"}
DOC_EXT = {".txt", ".md", ".pdf", ".rtf", ".html", ".htm", ".url", ".doc", ".docx", ".odt", ".nfo", ".markdown", ".rst"}
DATA_EXT = {".json", ".xml", ".tmx", ".tsx", ".tmj", ".tsj", ".tiled-project", ".tiled-session", ".csv",
            ".plist", ".atlas", ".ldtk", ".gpl", ".pal", ".hex", ".act", ".ase-palette", ".yaml", ".yml", ".ini", ".cfg"}
SOURCE_EXT = {".psd", ".psb", ".kra", ".pdn", ".xcf", ".clip", ".pyxel", ".piskel", ".procreate", ".sai", ".sai2",
              ".blend", ".fbx", ".obj", ".gltf", ".glb", ".svg", ".ai", ".eps", ".spine", ".skel", ".scml", ".dbproj"}
UNITY_EXT = {".unitypackage", ".anim", ".controller", ".prefab", ".asset", ".mat", ".unity", ".overridecontroller"}
ARCHIVE_EXT = {".zip", ".rar", ".7z", ".tar", ".gz"}
VIDEO_EXT = {".mp4", ".webm", ".mov", ".avi", ".mkv"}

SKIP_DIRS = {"__MACOSX", ".git", ".svn", ".idea", ".vs", "__pycache__"}
SKIP_FILES = {".ds_store", "thumbs.db", "desktop.ini", ".gitignore", ".gitattributes"}

MAX_FILES = 30000
MAX_ZIP_TOTAL = 6 * 1024 ** 3  # 풀었을 때 6GB 넘으면 거절 (압축 폭탄 막기)
MAX_TEXT = 256 * 1024

DOC_ROLE_PATTERNS = [
    ("license", re.compile(r"licen[cs]e|licen[cs]ing|eula|terms|copyright|사용\s*권|라이선스|라이센스|이용\s*약관|저작권|利用規約|ライセンス", re.I)),
    ("credits", re.compile(r"credit|attribution|author|autor|thanks|크레딧|제작자", re.I)),
    ("readme", re.compile(r"read\s*me|readme|read_me|instructions?|how\s*to|guide|info|about|notes?|읽어|설명|안내|説明", re.I)),
]


# ---------------------------------------------------------------- 그림 크기

def image_size(path, ext):
    try:
        with open(path, "rb") as f:
            head = f.read(64 * 1024)
    except OSError:
        return None
    try:
        if head[:8] == b"\x89PNG\r\n\x1a\n" and head[12:16] == b"IHDR":
            w, h = struct.unpack(">II", head[16:24])
            return w, h
        if head[:6] in (b"GIF87a", b"GIF89a"):
            w, h = struct.unpack("<HH", head[6:10])
            return w, h
        if head[:2] == b"BM":
            w, h = struct.unpack("<ii", head[18:26])
            return abs(w), abs(h)
        if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
            chunk = head[12:16]
            if chunk == b"VP8 ":
                w, h = struct.unpack("<HH", head[26:30])
                return w & 0x3FFF, h & 0x3FFF
            if chunk == b"VP8L":
                b = head[21:25]
                w = 1 + (((b[1] & 0x3F) << 8) | b[0])
                h = 1 + (((b[3] & 0xF) << 10) | (b[2] << 2) | ((b[1] & 0xC0) >> 6))
                return w, h
            if chunk == b"VP8X":
                w = 1 + int.from_bytes(head[24:27], "little")
                h = 1 + int.from_bytes(head[27:30], "little")
                return w, h
        if head[:2] == b"\xff\xd8":
            i = 2
            with open(path, "rb") as f:
                data = f.read()
            while i < len(data) - 9:
                if data[i] != 0xFF:
                    i += 1
                    continue
                m = data[i + 1]
                if m in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    h, w = struct.unpack(">HH", data[i + 5:i + 9])
                    return w, h
                if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
                    i += 2
                    continue
                seg = struct.unpack(">H", data[i + 2:i + 4])[0]
                i += 2 + seg
        if ext == ".tga" and len(head) >= 18:
            w, h = struct.unpack("<HH", head[12:16])
            return w, h
    except (struct.error, IndexError):
        return None
    return None


def png_info(path):
    """PNG 의 색 형식과 텍스트 조각(소프트웨어 이름 등)."""
    info = {}
    try:
        with open(path, "rb") as f:
            data = f.read(256 * 1024)
        if data[:8] != b"\x89PNG\r\n\x1a\n":
            return info
        p = 8
        while p + 8 <= len(data):
            ln = struct.unpack(">I", data[p:p + 4])[0]
            t = data[p + 4:p + 8]
            if t == b"IHDR":
                info["bitDepth"] = data[p + 16]
                info["colorType"] = data[p + 17]
                info["interlace"] = data[p + 20]
            elif t == b"acTL":
                info["apng"] = True
            elif t == b"IDAT":
                break
            p += 12 + ln
    except OSError:
        pass
    return info


# ---------------------------------------------------------------- 글자 파일

def read_text(path, limit=MAX_TEXT):
    with open(path, "rb") as f:
        raw = f.read(limit + 1)
    cut = len(raw) > limit
    raw = raw[:limit]
    if raw.startswith(b"\xef\xbb\xbf"):
        txt = raw[3:].decode("utf-8", "replace")
    elif raw.startswith(b"\xff\xfe") or raw.startswith(b"\xfe\xff"):
        txt = raw.decode("utf-16", "replace")
    else:
        txt = None
        for enc in ("utf-8", "cp949", "shift_jis"):
            try:
                txt = raw.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        if txt is None:
            txt = raw.decode("utf-8", "replace")
    if cut:
        txt += "\n\n…(너무 길어서 여기까지만 보여 줘요)"
    return txt


def strip_html(t):
    t = re.sub(r"(?is)<(script|style).*?</\1>", " ", t)
    t = re.sub(r"(?i)<br\s*/?>|</p>|</div>|</li>|</h\d>", "\n", t)
    t = re.sub(r"<[^>]+>", " ", t)
    t = re.sub(r"&nbsp;", " ", t)
    t = re.sub(r"&amp;", "&", t)
    t = re.sub(r"&lt;", "<", t)
    t = re.sub(r"&gt;", ">", t)
    t = re.sub(r"[ \t]+", " ", t)
    return re.sub(r"\n\s*\n+", "\n\n", t).strip()


def rtf_to_text(t):
    t = re.sub(r"\\par[d]?", "\n", t)
    t = re.sub(r"\{\\\*[^{}]*\}", "", t)
    t = re.sub(r"\\'[0-9a-f]{2}", "", t)
    t = re.sub(r"\\[a-z]+-?\d* ?", "", t)
    t = t.replace("{", "").replace("}", "")
    return re.sub(r"\n\s*\n+", "\n\n", t).strip()


def doc_role(name):
    stem = os.path.splitext(name)[0]
    for role, pat in DOC_ROLE_PATTERNS:
        if pat.search(stem):
            return role
    return "other"


# ---------------------------------------------------------------- 파일 종류

def kind_of(ext):
    if ext in IMAGE_EXT:
        return "image"
    if ext in ASE_EXT:
        return "aseprite"
    if ext in AUDIO_EXT:
        return "audio"
    if ext in FONT_EXT:
        return "font"
    if ext in DOC_EXT:
        return "doc"
    if ext in DATA_EXT:
        return "data"
    if ext in SOURCE_EXT:
        return "source"
    if ext in UNITY_EXT:
        return "unity"
    if ext in ARCHIVE_EXT:
        return "archive"
    if ext in VIDEO_EXT:
        return "video"
    return "other"


def scan_folder(root, progress=None):
    """root 아래 파일을 모두 훑어서 목록(dict) 을 만든다.
    progress(stage, n, total, item) 를 주면 진행 상황을 알린다 (화면의 진행 막대용)."""
    files = []
    docs = []
    warnings = []
    root = os.path.abspath(root)
    # 1) 먼저 파일 목록만 모은다 (전체 개수를 알아야 진행 막대를 그릴 수 있어서)
    entries = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS and not d.startswith("."))
        for fn in sorted(filenames):
            low = fn.lower()
            if low in SKIP_FILES or low.endswith(".meta") or fn.startswith("._"):
                continue
            entries.append((dirpath, fn))
            if progress and len(entries) % 200 == 0:
                progress("list", len(entries), 0, os.path.relpath(dirpath, root).replace("\\", "/"))
            if len(entries) > MAX_FILES:
                break
        else:
            continue
        break
    if len(entries) > MAX_FILES:
        warnings.append("파일이 %d 개를 넘어서 나머지는 안 읽었어요" % MAX_FILES)
        entries = entries[:MAX_FILES]
    total = len(entries)
    # 2) 파일마다 크기·그림 크기·문서 글·데이터 종류 읽기
    for i, (dirpath, fn) in enumerate(entries):
        full = os.path.join(dirpath, fn)
        rel = os.path.relpath(full, root).replace("\\", "/")
        if progress and (i % 25 == 0 or i == total - 1):
            progress("scan", i + 1, total, rel)
        ext = os.path.splitext(fn)[1].lower()
        try:
            size = os.path.getsize(full)
        except OSError:
            continue
        k = kind_of(ext)
        e = {"p": rel, "n": fn, "e": ext, "s": size, "k": k}
        if k == "image":
            wh = image_size(full, ext)
            if wh:
                e["w"], e["h"] = wh
            if ext == ".png":
                pi = png_info(full)
                if pi.get("apng"):
                    e["apng"] = True
        elif k == "aseprite":
            try:
                with open(full, "rb") as f:
                    e["ase"] = aseprite.summary(f.read())
                e["w"] = e["ase"]["width"]
                e["h"] = e["ase"]["height"]
            except Exception as ex:  # 망가진 파일
                e["error"] = "Aseprite 파일을 못 읽었어요: %s" % ex
        elif k == "doc":
            role = doc_role(fn)
            e["role"] = role
            text = ""
            try:
                if ext in (".txt", ".md", ".nfo", ".markdown", ".rst"):
                    text = read_text(full)
                elif ext in (".html", ".htm"):
                    text = strip_html(read_text(full))
                elif ext == ".rtf":
                    text = rtf_to_text(read_text(full))
                elif ext == ".url":
                    t = read_text(full)
                    m = re.search(r"(?im)^URL=(.+)$", t)
                    text = "인터넷 바로가기: " + (m.group(1).strip() if m else t)
                    e["url"] = m.group(1).strip() if m else None
                elif ext == ".pdf":
                    text = ""
            except OSError:
                text = ""
            docs.append({"p": rel, "n": fn, "e": ext, "role": role, "text": text})
        elif k == "data" and ext in (".json", ".xml", ".tsx", ".tmx", ".atlas", ".plist") and size < 4 * 1024 * 1024:
            e["dataKind"] = sniff_data(full, ext)
        files.append(e)
    if progress:
        progress("license", total, total)
    lic = license_summary.summarize(docs)
    return {"files": files, "docs": docs, "license": lic, "warnings": warnings}


def sniff_data(path, ext):
    """json/xml 가 스프라이트 아틀라스(프레임 정보)인지 살짝 본다."""
    try:
        txt = read_text(path, 64 * 1024)
    except OSError:
        return None
    if ext == ".json":
        if '"frames"' in txt and '"source_size"' in txt and '"sheet"' in txt:
            return "frame-manifest"
        if '"frames"' in txt and ('"meta"' in txt or '"frame"' in txt):
            if '"frameTags"' in txt or "aseprite" in txt.lower():
                return "aseprite-json"
            return "atlas-json"
        if '"tilewidth"' in txt or '"tiledversion"' in txt:
            return "tiled"
        return None
    if ext == ".xml":
        if "<TextureAtlas" in txt or "<SubTexture" in txt:
            return "atlas-xml"
        if "<tileset" in txt or "<map" in txt:
            return "tiled"
        return None
    if ext in (".tsx", ".tmx"):
        return "tiled"
    if ext == ".atlas":
        return "spine-atlas" if "\nsize:" in txt or "\nformat:" in txt else "atlas"
    if ext == ".plist":
        return "atlas-plist" if "<key>frames</key>" in txt else None
    return None


# ---------------------------------------------------------------- zip

def _fix_name(info):
    name = info.filename
    if not (info.flag_bits & 0x800):
        try:
            raw = name.encode("cp437")
        except UnicodeEncodeError:
            raw = None
        if raw is not None:
            for enc in ("utf-8", "cp949", "shift_jis"):
                try:
                    name = raw.decode(enc)
                    break
                except UnicodeDecodeError:
                    continue
    return name


_BAD = re.compile(r'[<>:"|?*\x00-\x1f]')
_RESERVED = {"con", "prn", "aux", "nul"} | {"com%d" % i for i in range(1, 10)} | {"lpt%d" % i for i in range(1, 10)}


def safe_part(part):
    part = _BAD.sub("_", part).strip().rstrip(".")
    if not part or part in (".", ".."):
        return None
    if part.split(".")[0].lower() in _RESERVED:
        part = "_" + part
    return part[:180]


def safe_rel(path):
    parts = []
    for p in re.split(r"[\\/]+", path):
        if p in ("", ".", ".."):
            continue
        if re.match(r"^[a-zA-Z]:$", p):
            continue
        sp = safe_part(p)
        if sp:
            parts.append(sp)
    return "/".join(parts)


def extract_zip(zpath, dest, depth=0, log=None, progress=None):
    """zip 을 dest 에 안전하게 푼다. 안에 든 zip 은 한 번 더 푼다."""
    with zipfile.ZipFile(zpath) as z:
        infos = z.infolist()
        total = sum(i.file_size for i in infos)
        if total > MAX_ZIP_TOTAL:
            raise ValueError("풀면 %.1fGB 나 돼서 멈췄어요" % (total / 1024 ** 3))
        if len(infos) > MAX_FILES * 2:
            raise ValueError("파일이 너무 많아요 (%d 개)" % len(infos))
        os.makedirs(dest, exist_ok=True)
        done_bytes = 0
        for i, info in enumerate(infos):
            done_bytes += info.file_size
            if progress and depth == 0 and (i % 10 == 0 or i == len(infos) - 1):
                # 크기 기준 진행률 (큰 파일 하나가 오래 걸려도 막대가 맞게)
                progress("unzip", done_bytes, max(total, 1), _fix_name(info))
            name = safe_rel(_fix_name(info))
            if not name:
                continue
            target = os.path.join(dest, *name.split("/"))
            if info.is_dir() or _fix_name(info).endswith(("/", "\\")):
                os.makedirs(target, exist_ok=True)
                continue
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with z.open(info) as src, open(target, "wb") as out:
                shutil.copyfileobj(src, out, 1024 * 1024)
            try:
                ts = time.mktime(info.date_time + (0, 0, -1))
                os.utime(target, (ts, ts))
            except (OverflowError, ValueError, OSError):
                pass
    if depth == 0:
        # 안에 든 zip 풀기 (한 단계만)
        for dirpath, _dirs, fns in os.walk(dest):
            for fn in fns:
                if fn.lower().endswith(".zip"):
                    inner = os.path.join(dirpath, fn)
                    stem = os.path.splitext(fn)[0]
                    # 옆에 같은 이름 폴더가 이미 있으면 그 폴더를 압축한 것 → 또 풀면 똑같은 게 두 벌
                    if any(d.lower() == stem.lower() for d in os.listdir(dirpath) if os.path.isdir(os.path.join(dirpath, d))):
                        if log is not None:
                            log.append("안에 든 zip 은 옆에 같은 폴더가 있어서 풀지 않았어요: %s" % fn)
                        continue
                    sub = os.path.join(dirpath, stem + " (zip 안)")
                    if progress:
                        progress("unzip-inner", 0, 0, fn)
                    try:
                        extract_zip(inner, sub, depth + 1)
                        if log is not None:
                            log.append("안에 든 zip 도 풀었어요: %s" % fn)
                    except (zipfile.BadZipFile, ValueError, OSError) as ex:
                        if log is not None:
                            log.append("안에 든 zip 을 못 풀었어요: %s (%s)" % (fn, ex))


def single_top_folder(root):
    """root 안에 폴더 하나만 있고 파일이 없으면 그 폴더를 돌려준다."""
    try:
        entries = [e for e in os.listdir(root) if e not in SKIP_DIRS and not e.startswith(".")]
    except OSError:
        return root
    entries = [e for e in entries if e.lower() not in SKIP_FILES]
    if len(entries) == 1 and os.path.isdir(os.path.join(root, entries[0])):
        return os.path.join(root, entries[0])
    return root


EXTRACT_VERSION = 2  # zip 푸는 방식이 바뀌면 올려서 예전에 풀어 둔 것을 다시 풀게 한다


def file_key(path):
    st = os.stat(path)
    h = hashlib.sha1(("v%d|%s|%d|%d" % (EXTRACT_VERSION, os.path.abspath(path).lower(), st.st_size, int(st.st_mtime))).encode("utf-8"))
    return h.hexdigest()[:16]
