"""에셋 정리 도우미 — 로컬 웹 서버.

AssetSorter.bat 을 더블클릭하면 이 파일이 실행되고, 브라우저 창이 열린다.
이 PC 안(127.0.0.1)에서만 열리고, 바깥에서는 접속할 수 없다.
"""
import argparse
import json
import mimetypes
import os
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import urllib.request
import webbrowser
import zipfile
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, APP_DIR)

import aseprite  # noqa: E402
import scanner  # noqa: E402

VERSION = "1.0.0"
TOOL_DIR = os.path.dirname(APP_DIR)
WEB_DIR = os.path.join(APP_DIR, "web")
DATA_DIR = os.path.join(TOOL_DIR, "data")
WORK_DIR = os.path.join(DATA_DIR, "work")
SETTINGS_PATH = os.path.join(DATA_DIR, "settings.json")
DEFAULT_OUT = os.path.join(TOOL_DIR, "내보내기")
KEEP_WORK = 8  # 풀어 둔 zip 작업 폴더를 몇 개까지 남길지
LIB_DIR = os.path.join(DATA_DIR, "library")  # 보관함: 연 팩의 원본을 한 벌 복사해 둠 (직접 지울 때까지 남음)
LIB_INDEX = os.path.join(LIB_DIR, "library.json")
LIB_AUTO_MAX = 500 * 1024 * 1024  # 이보다 큰 팩은 자동으로 안 넣음 (버튼으로는 넣을 수 있음)
LIB_BUSY = set()  # 지금 복사 중인 원본 경로

TOKEN = secrets.token_urlsafe(24)
PACKS = {}  # id -> {root, name, source, sourceType}
UPLOADS = {}  # uploadId -> dir
EXPORTS = {}  # exportId -> {dir, files, bytes}
LOCK = threading.Lock()
STATE = {"last_ping": 0.0, "pinged": False, "busy": 0}
PROGRESS = {}  # 여는 중인 일(job) -> {stage, n, total, item, t}  (화면의 진행 막대용)
PLOCK = threading.Lock()


def make_progress(job):
    """화면이 /api/progress 로 물어볼 수 있게 지금 하는 일을 적어 두는 함수를 만든다."""
    if not job:
        return None
    job = str(job)[:40]

    def cb(stage, n=0, total=0, item=""):
        now = time.time()
        with PLOCK:
            prev = PROGRESS.get(job) or {}
            # "전에 풀어 둔 zip" 표시는 다음 단계로 넘어가도 남겨 둔다 (화면이 늦게 물어봐도 알 수 있게)
            PROGRESS[job] = {"stage": stage, "n": n, "total": total, "item": item, "t": now,
                             "cached": bool(prev.get("cached")) or stage == "cached"}
            for k in [k for k, v in PROGRESS.items() if now - v["t"] > 600]:
                PROGRESS.pop(k, None)
    return cb

for s in (sys.stdout, sys.stderr):
    try:
        s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
STATE_APP = {"proc": None, "url": "", "port": 0}  # 툴 전용 엣지 창(프로세스)
LOCK_PATH = None  # data/running.json (이미 켜져 있으면 그 창을 씀)
PROFILE_DIR = None

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("audio/ogg", ".ogg")
mimetypes.add_type("audio/flac", ".flac")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("font/otf", ".otf")
mimetypes.add_type("font/woff", ".woff")
mimetypes.add_type("font/woff2", ".woff2")


LOG_PATH = os.path.join(DATA_DIR, "server.log")


def log(*a):
    line = time.strftime("[%H:%M:%S] ") + " ".join(str(x) for x in a)
    if sys.stdout is not None:
        try:
            print(line, flush=True)
        except Exception:
            pass
    # 검은 창 없이(pythonw) 돌 때도 무슨 일이 있었는지 남긴다
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        with open(LOG_PATH, "a", encoding="utf-8") as f:
            f.write(time.strftime("%Y-%m-%d ") + line + "\n")
    except OSError:
        pass


# ---------------------------------------------------------------- 설정

def load_settings():
    try:
        with open(SETTINGS_PATH, "r", encoding="utf-8") as f:
            s = json.load(f)
    except (OSError, ValueError):
        s = {}
    s.setdefault("outDir", DEFAULT_OUT)
    s.setdefault("recent", [])
    s.setdefault("memos", {})
    s.setdefault("options", {})
    s.setdefault("packKinds", {})  # 팩 이름 -> {kind, cell} (열 때 고른 팩 종류·칸 크기)
    s.setdefault("askKind", True)  # 팩을 열 때 종류를 물어볼지
    return s


def save_settings(s):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = SETTINGS_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(s, f, ensure_ascii=False, indent=1)
    os.replace(tmp, SETTINGS_PATH)


SETTINGS = load_settings()


def remember_recent(entry):
    with LOCK:
        rec = [r for r in SETTINGS["recent"] if r.get("source") != entry["source"]]
        rec.insert(0, entry)
        SETTINGS["recent"] = rec[:12]
        save_settings(SETTINGS)


# ---------------------------------------------------------------- 보관함

def lib_load():
    try:
        with open(LIB_INDEX, encoding="utf-8") as f:
            items = json.load(f)
    except (OSError, ValueError):
        return []
    out = []
    for e in items:
        # 보관함 안 위치는 "보관함 폴더 기준"으로 다시 계산 (드라이브 글자가 바뀌거나 다른 컴퓨터로 옮겨도 열리게)
        rel = e.get("rel")
        if not rel and e.get("path"):
            parts = os.path.normpath(e["path"]).split(os.sep)
            if e.get("id") in parts:
                rel = os.sep.join(parts[parts.index(e["id"]):])
        if rel:
            e["rel"] = rel
            e["path"] = os.path.join(LIB_DIR, rel)
        if os.path.exists(e.get("path", "")):
            out.append(e)
    return out


def lib_save(items):
    os.makedirs(LIB_DIR, exist_ok=True)
    tmp = LIB_INDEX + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=1)
    os.replace(tmp, LIB_INDEX)


def path_size(p):
    if os.path.isfile(p):
        return os.path.getsize(p)
    total = 0
    for dp, _ds, fs in os.walk(p):
        for fn in fs:
            try:
                total += os.path.getsize(os.path.join(dp, fn))
            except OSError:
                pass
    return total


def norm(p):
    return os.path.normcase(os.path.abspath(p or ""))


def in_library(p):
    return norm(p).startswith(norm(LIB_DIR) + os.sep)


def lib_find(source):
    """원본 경로(또는 보관함 안 경로)로 보관함 항목 찾기"""
    n = norm(source)
    items = lib_load()
    for e in items:
        if norm(e.get("source")) == n or norm(e.get("path")) == n:
            return e
    # 보관함 안 경로인데 드라이브 글자만 다른 경우 (예: E: → F:)
    tail = os.path.normcase(os.path.normpath(source or "")).split(os.sep)
    for e in items:
        if e.get("id") and os.path.normcase(e["id"]) in tail:
            return e
    return None


def lib_add(source, source_type, name):
    """원본(zip 파일 또는 폴더)을 보관함에 한 벌 복사. 이미 있으면 그 항목."""
    if in_library(source):
        return lib_find(source)
    old = lib_find(source)
    if old:
        return old
    lid = time.strftime("%Y%m%d-%H%M%S") + "-" + secrets.token_hex(3)
    dest_dir = os.path.join(LIB_DIR, lid)
    os.makedirs(dest_dir, exist_ok=True)
    LIB_BUSY.add(norm(source))
    try:
        if os.path.isfile(source):
            dest = os.path.join(dest_dir, os.path.basename(source))
            shutil.copy2(source, dest)
            kind = "zip"
        else:
            dest = os.path.join(dest_dir, os.path.basename(os.path.normpath(source)) or "pack")
            shutil.copytree(source, dest, ignore=shutil.ignore_patterns("Thumbs.db", ".DS_Store", "desktop.ini"))
            kind = "folder"
    except Exception:
        shutil.rmtree(dest_dir, ignore_errors=True)
        raise
    finally:
        LIB_BUSY.discard(norm(source))
    entry = {"id": lid, "name": name, "type": kind, "path": dest, "rel": os.path.relpath(dest, LIB_DIR), "source": source,
             "size": path_size(dest), "added": time.time()}
    with LOCK:
        items = [e for e in lib_load() if e["id"] != lid]
        items.insert(0, entry)
        lib_save(items)
    log("보관함에 넣음: %s (%.1f MB)" % (name, entry["size"] / 1048576))
    return entry


def lib_remove(lid):
    with LOCK:
        items = lib_load()
        e = next((x for x in items if x["id"] == lid), None)
        if not e:
            return False
        d = os.path.join(LIB_DIR, lid)
        if in_library(d):
            shutil.rmtree(d, ignore_errors=True)
        lib_save([x for x in items if x["id"] != lid])
    log("보관함에서 지움: %s" % e.get("name"))
    return True


def lib_state():
    items = lib_load()
    for e in items:
        e["sourceExists"] = os.path.exists(e.get("source", ""))
    return {"items": items, "total": sum(e.get("size", 0) for e in items), "dir": LIB_DIR}


def auto_library(source, source_type, name):
    """팩을 열 때 보관함에 자동으로 (켜져 있을 때). 결과: 항목 / {"pending"} / {"tooBig"} / None"""
    if in_library(source):
        return lib_find(source)
    old = lib_find(source)
    if old:
        return old
    if not SETTINGS.get("autoLibrary", True):
        return None
    size = path_size(source)
    if size > LIB_AUTO_MAX:
        return {"tooBig": size}
    if os.path.isfile(source):  # zip 은 금방 복사됨
        try:
            return lib_add(source, source_type, name)
        except Exception as ex:  # noqa
            log("보관함에 못 넣음: %s (%s)" % (name, ex))
            return None
    # 폴더는 뒤에서 천천히 복사
    def run():
        try:
            lib_add(source, source_type, name)
        except Exception as ex:  # noqa
            log("보관함에 못 넣음: %s (%s)" % (name, ex))
    threading.Thread(target=run, daemon=True).start()
    return {"pending": True, "size": size}


# ---------------------------------------------------------------- 팩 열기

def work_index():
    p = os.path.join(WORK_DIR, "index.json")
    try:
        with open(p, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_work_index(idx):
    os.makedirs(WORK_DIR, exist_ok=True)
    with open(os.path.join(WORK_DIR, "index.json"), "w", encoding="utf-8") as f:
        json.dump(idx, f, ensure_ascii=False, indent=1)


def cleanup_work(idx, keep_ids):
    items = sorted(idx.items(), key=lambda kv: kv[1].get("used", 0), reverse=True)
    for key, ent in items[KEEP_WORK:]:
        if key in keep_ids:
            continue
        d = ent.get("dir")
        if d and os.path.abspath(d).startswith(os.path.abspath(WORK_DIR)):
            shutil.rmtree(d, ignore_errors=True)
        idx.pop(key, None)


def unpack_zip_cached(zpath, label=None, progress=None):
    """zip 을 작업 폴더에 푼다. 같은 zip 을 다시 열면 풀어 둔 걸 그대로 쓴다."""
    key = scanner.file_key(zpath)
    with LOCK:
        idx = work_index()
        ent = idx.get(key)
        if ent and os.path.isdir(ent.get("dir", "")) and ent.get("ok"):
            ent["used"] = time.time()
            save_work_index(idx)
            if progress:
                progress("cached")
            return ent["dir"], ent.get("log", []), True
    dest = os.path.join(WORK_DIR, key)
    if os.path.isdir(dest):
        shutil.rmtree(dest, ignore_errors=True)
    logs = []
    scanner.extract_zip(zpath, os.path.join(dest, "files"), log=logs, progress=progress)
    with LOCK:
        idx = work_index()
        idx[key] = {"dir": dest, "zip": zpath, "label": label or os.path.basename(zpath),
                    "used": time.time(), "ok": True, "log": logs}
        cleanup_work(idx, {key})
        save_work_index(idx)
    return dest, logs, False


def pack_name_from(path):
    base = os.path.basename(os.path.normpath(path))
    stem = os.path.splitext(base)[0] if base.lower().endswith(".zip") else base
    return stem.strip() or "pack"


def open_pack_quiet(source, source_type, display_name=None):
    """겹치기에서 다른 팩 그림을 쓸 때: 파일만 읽을 수 있게 조용히 연다 (목록 검사·최근 목록·보관함은 안 건드림)."""
    if source_type in ("zip", "upload"):
        if not zipfile.is_zipfile(source):
            raise ValueError("zip 파일이 아니거나 망가졌어요")
        dest, _logs, _cached = unpack_zip_cached(source, display_name, None)
        root = scanner.single_top_folder(os.path.join(dest, "files"))
    else:
        if not os.path.isdir(source):
            raise ValueError("폴더를 찾을 수 없어요: %s" % source)
        root = os.path.abspath(source)
    name = display_name or pack_name_from(source)
    pid = scanner.file_key(source)
    with LOCK:
        PACKS[pid] = {"root": root, "name": name, "source": source, "sourceType": source_type}
    log("겹치기용으로 팩 열음: %s" % name)
    return pid, name


def open_pack(source, source_type, display_name=None, job=None):
    t0 = time.time()
    logs = []
    progress = make_progress(job)
    cached = False
    if source_type in ("zip", "upload"):
        if not zipfile.is_zipfile(source):
            raise ValueError("zip 파일이 아니거나 망가졌어요")
        dest, logs, cached = unpack_zip_cached(source, display_name, progress)
        root = scanner.single_top_folder(os.path.join(dest, "files"))
    else:
        if not os.path.isdir(source):
            raise ValueError("폴더를 찾을 수 없어요: %s" % source)
        root = os.path.abspath(source)
    name = display_name or pack_name_from(source)
    if source_type in ("zip", "upload") and name.lower().endswith(".zip"):
        name = name[:-4]
    res = scanner.scan_folder(root, progress=progress)
    if progress:
        progress("send", len(res["files"]), len(res["files"]))
    pid = scanner.file_key(source) if os.path.exists(source) else secrets.token_hex(8)
    with LOCK:
        PACKS[pid] = {"root": root, "name": name, "source": source, "sourceType": source_type}
    remember_recent({"source": source, "type": source_type, "name": name, "time": time.time()})
    res.update({
        "id": pid,
        "name": name,
        "source": source,
        "sourceType": source_type,
        "root": root,
        "memo": SETTINGS["memos"].get(name, ""),
        "log": logs,
        "cached": cached,
        "scanSeconds": round(time.time() - t0, 2),
    })
    try:
        res["library"] = auto_library(source, source_type, name)
    except Exception as ex:  # noqa
        log("보관함 확인 실패: %s" % ex)
        res["library"] = None
    log("팩 열음: %s (파일 %d 개, %.1f초)" % (name, len(res["files"]), time.time() - t0))
    return res


def pack_path(pid, rel):
    p = PACKS.get(pid)
    if not p:
        raise KeyError("팩이 닫혔어요. 다시 열어 주세요.")
    root = os.path.abspath(p["root"])
    full = os.path.abspath(os.path.join(root, *rel.split("/")))
    if not (full == root or full.startswith(root + os.sep)):
        raise PermissionError("팩 바깥 파일은 못 열어요")
    return full


# ---------------------------------------------------------------- 파일 고르기 창

PICK_CODE = r"""
import sys, tkinter as tk
from tkinter import filedialog
root = tk.Tk(); root.withdraw()
try:
    root.attributes('-topmost', True)
except Exception:
    pass
what, init = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else '')
kw = {'initialdir': init} if init else {}
if what == 'zip':
    p = filedialog.askopenfilename(title='에셋 팩 zip 파일 고르기', filetypes=[('zip 파일', '*.zip'), ('모든 파일', '*.*')], **kw)
elif what == 'folder':
    p = filedialog.askdirectory(title='에셋 팩 폴더 고르기 (압축 푼 폴더)', mustexist=True, **kw)
elif what == 'unity':
    p = filedialog.askdirectory(title='유니티 프로젝트 폴더 고르기 (Assets 가 들어 있는 폴더)', mustexist=True, **kw)
else:
    p = filedialog.askdirectory(title='정리한 파일을 넣을 폴더 고르기', mustexist=False, **kw)
sys.stdout.buffer.write((p or '').encode('utf-8'))
"""


def pick_path(what, initial=""):
    env = dict(os.environ, PYTHONIOENCODING="utf-8")
    r = subprocess.run([sys.executable, "-c", PICK_CODE, what, initial or ""],
                       capture_output=True, env=env, timeout=600)
    p = r.stdout.decode("utf-8", "replace").strip()
    return os.path.normpath(p) if p else ""


# ---------------------------------------------------------------- 내보내기

def unique_dir(base):
    if not os.path.exists(base):
        return base
    i = 2
    while os.path.exists("%s (%d)" % (base, i)):
        i += 1
    return "%s (%d)" % (base, i)


# ---------------------------------------------------------------- 유니티 프로젝트

def unity_info(path):
    """유니티 프로젝트 폴더인가 (Assets + ProjectSettings). Assets 폴더를 골라도 됨."""
    p = os.path.abspath((path or "").strip().strip('"'))
    if os.path.basename(p).lower() == "assets" and os.path.isdir(os.path.join(os.path.dirname(p), "ProjectSettings")):
        p = os.path.dirname(p)
    if not (os.path.isdir(os.path.join(p, "Assets")) and os.path.isdir(os.path.join(p, "ProjectSettings"))):
        return None
    ver = ""
    try:
        with open(os.path.join(p, "ProjectSettings", "ProjectVersion.txt"), encoding="utf-8", errors="replace") as f:
            for line in f:
                if line.startswith("m_EditorVersion:"):
                    ver = line.split(":", 1)[1].strip()
    except OSError:
        pass
    return {"root": p, "name": os.path.basename(p), "version": ver,
            "open": os.path.exists(os.path.join(p, "Temp", "UnityLockfile"))}


def unity_candidates():
    """고를 만한 유니티 프로젝트: 전에 보낸 곳 + 툴 폴더 옆 폴더들 (예: E:\\Unity 안)"""
    out, seen = [], set()
    def add(p):
        i = unity_info(p)
        if i and os.path.normcase(i["root"]) not in seen:
            seen.add(os.path.normcase(i["root"]))
            out.append(i)
    for p in SETTINGS.get("unityProjects", []):
        add(p)
    base = os.path.dirname(TOOL_DIR)
    try:
        for d in sorted(os.listdir(base)):
            add(os.path.join(base, d))
    except OSError:
        pass
    return out


def export_target(eid, rel):
    ex = EXPORTS.get(eid)
    if not ex:
        raise KeyError("내보내기 작업이 없어요")
    rel = scanner.safe_rel(rel)
    if not rel:
        raise ValueError("파일 이름이 비었어요")
    full = os.path.abspath(os.path.join(ex["dir"], *rel.split("/")))
    if not full.startswith(os.path.abspath(ex["dir"]) + os.sep):
        raise PermissionError("내보내기 폴더 바깥에는 못 써요")
    os.makedirs(os.path.dirname(full), exist_ok=True)
    return ex, full


# ---------------------------------------------------------------- HTTP

def j_mode(handler):
    """POST 본문(JSON)을 한 번만 읽어 두고 mode 값을 돌려준다 (같은 요청에서 다시 읽을 수 있게)"""
    if not hasattr(handler, "_json_cached"):
        raw = handler._body()
        try:
            handler._json_cached = json.loads(raw.decode("utf-8") or "{}")
        except ValueError:
            handler._json_cached = {}
    return handler._json_cached.get("mode")


class Handler(BaseHTTPRequestHandler):
    server_version = "AssetSorter/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # 조용히
        pass

    # --- 도우미
    def _host_ok(self):
        host = (self.headers.get("Host") or "").split(":")[0].lower()
        return host in ("127.0.0.1", "localhost")

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        elif isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _err(self, code, msg):
        self._send(code, {"ok": False, "error": msg})

    def _drain(self):
        try:
            self._body()
        except OSError:
            pass
        self.close_connection = True

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(n) if n else b""

    def _json(self):
        if hasattr(self, "_json_cached"):
            return self._json_cached
        b = self._body()
        return json.loads(b.decode("utf-8")) if b else {}

    def _token_ok(self, q):
        t = self.headers.get("X-Token") or (q.get("t") or [""])[0]
        return secrets.compare_digest(t, TOKEN)

    def _send_file(self, full, download_name=None):
        if not os.path.isfile(full):
            return self._err(404, "파일이 없어요")
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/"):
            ctype += "; charset=utf-8"
        size = os.path.getsize(full)
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        code = 200
        if rng and rng.startswith("bytes="):
            try:
                a, b = rng[6:].split("-", 1)
                if a:
                    start = int(a)
                    end = int(b) if b else size - 1
                else:
                    start = max(0, size - int(b))
                end = min(end, size - 1)
                code = 206
            except ValueError:
                pass
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if code == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(full, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(1024 * 1024, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                    return
                left -= len(chunk)

    # --- GET
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self._host_ok():
            return self._err(403, "bad host")
        u = urllib.parse.urlsplit(self.path)
        q = urllib.parse.parse_qs(u.query)
        path = urllib.parse.unquote(u.path)
        try:
            if path in ("/", "/index.html"):
                with open(os.path.join(WEB_DIR, "index.html"), "r", encoding="utf-8") as f:
                    html = f.read().replace("__TOKEN__", TOKEN).replace("__VERSION__", VERSION)
                return self._send(200, html, "text/html; charset=utf-8")
            if path.startswith("/static/"):
                rel = path[len("/static/"):]
                full = os.path.abspath(os.path.join(WEB_DIR, *rel.split("/")))
                if not full.startswith(os.path.abspath(WEB_DIR) + os.sep):
                    return self._err(403, "no")
                return self._send_file(full)
            if path == "/favicon.ico":
                return self._send_file(os.path.join(WEB_DIR, "favicon.svg"))
            if not path.startswith("/api/"):
                return self._err(404, "없는 주소")
            if not self._token_ok(q):
                return self._err(403, "토큰이 맞지 않아요. 창을 새로 고쳐 주세요.")
            STATE["last_ping"] = time.time()
            if path == "/api/ping":
                STATE["pinged"] = True
                return self._send(200, {"ok": True})
            if path == "/api/state":
                with LOCK:
                    # 다른 컴퓨터·다른 드라이브 글자로 옮겼으면 내보낼 곳을 툴 폴더 안 기본값으로
                    od = SETTINGS.get("outDir") or ""
                    drive = os.path.splitdrive(od)[0]
                    if not od or (drive and not os.path.exists(drive + os.sep)):
                        SETTINGS["outDir"] = DEFAULT_OUT
                    SETTINGS["recent"] = [r for r in SETTINGS["recent"] if os.path.exists(r.get("source", "")) or lib_find(r.get("source"))]
                return self._send(200, {"ok": True, "version": VERSION, "settings": SETTINGS,
                                        "defaultOut": DEFAULT_OUT, "toolDir": TOOL_DIR, "library": lib_state()})
            if path == "/api/unity/projects":
                return self._send(200, {"ok": True, "items": unity_candidates()})
            if path == "/api/library":
                return self._send(200, {"ok": True, "library": lib_state(), "busy": list(LIB_BUSY)})
            if path == "/api/file":
                full = pack_path(q["pack"][0], q["path"][0])
                return self._send_file(full)
            if path == "/api/ase":
                full = pack_path(q["pack"][0], q["path"][0])
                with open(full, "rb") as f:
                    data = aseprite.parse(f.read(), with_pixels=True)
                return self._send(200, {"ok": True, "ase": data})
            if path == "/api/progress":
                job = (q.get("job") or [""])[0]
                with PLOCK:
                    p = dict(PROGRESS.get(job) or {})
                return self._send(200, {"ok": True, "p": p or None})
            if path == "/api/text":
                full = pack_path(q["pack"][0], q["path"][0])
                return self._send(200, {"ok": True, "text": scanner.read_text(full, 2 * 1024 * 1024)})
            return self._err(404, "없는 기능")
        except KeyError as ex:
            return self._err(410, str(ex).strip("'\""))
        except PermissionError as ex:
            return self._err(403, str(ex))
        except Exception as ex:  # noqa
            traceback.print_exc()
            return self._err(500, "문제가 생겼어요: %s" % ex)

    # --- POST / PUT
    def do_PUT(self):
        self.do_POST()

    def do_POST(self):
        if hasattr(self, "_json_cached"):  # 같은 연결의 앞 요청에서 읽어 둔 본문은 버린다
            del self._json_cached
        if not self._host_ok():
            self._drain()
            return self._err(403, "bad host")
        u = urllib.parse.urlsplit(self.path)
        q = urllib.parse.parse_qs(u.query)
        path = u.path
        if not self._token_ok(q):
            self._drain()  # 거절해도 보낸 내용은 읽어 비워야 같은 연결의 다음 요청이 안 꼬임
            return self._err(403, "토큰이 맞지 않아요. 창을 새로 고쳐 주세요.")
        if path != "/api/bye":
            STATE["last_ping"] = time.time()
        STATE["busy"] += 1
        try:
            return self._post(path, q)
        except (KeyError, ValueError, zipfile.BadZipFile) as ex:
            return self._err(400, str(ex).strip("'\""))
        except PermissionError as ex:
            return self._err(403, str(ex))
        except Exception as ex:  # noqa
            traceback.print_exc()
            return self._err(500, "문제가 생겼어요: %s" % ex)
        finally:
            STATE["busy"] -= 1

    def _post(self, path, q):
        if path == "/api/open":
            j = self._json()
            src = os.path.normpath((j.get("path") or "").strip().strip('"'))
            if src and not os.path.exists(src):
                e = lib_find(src)  # 원본을 지웠어도 보관함에 있으면 그걸로
                if e:
                    t = "zip" if e["type"] == "zip" else "folder"
                    pack = open_pack(e["path"], t, display_name=e["name"], job=j.get("job"))
                    pack["fromLibrary"] = True
                    return self._send(200, {"ok": True, "pack": pack})
            if not src or not os.path.exists(src):
                raise ValueError("그 경로에 파일이나 폴더가 없어요")
            if os.path.isdir(src):
                return self._send(200, {"ok": True, "pack": open_pack(src, "folder", job=j.get("job"))})
            if src.lower().endswith(".zip") or zipfile.is_zipfile(src):
                return self._send(200, {"ok": True, "pack": open_pack(src, "zip", job=j.get("job"))})
            raise ValueError("zip 파일이나 폴더만 열 수 있어요")

        if path == "/api/pack/ensure":
            # 겹치기: 다른 팩(또는 지금 팩)의 그림을 쓰려고 팩 번호를 받는다. 이미 열려 있으면 그대로.
            j = self._json()
            src = os.path.normpath((j.get("source") or "").strip().strip('"'))
            if not src or src == ".":
                raise ValueError("팩 경로가 비었어요")
            with LOCK:
                for pid, pk in PACKS.items():
                    if os.path.normcase(os.path.normpath(pk["source"])) == os.path.normcase(src) and os.path.isdir(pk["root"]):
                        return self._send(200, {"ok": True, "id": pid, "name": pk["name"]})
            name = j.get("name") or None
            real = src
            if not os.path.exists(src):
                e = lib_find(src)  # 원본을 지웠어도 보관함에 있으면 그걸로
                if not e:
                    raise ValueError("팩을 찾을 수 없어요 (옮기거나 지웠나요?): %s" % src)
                real, typ, name = e["path"], ("zip" if e["type"] == "zip" else "folder"), (name or e["name"])
            else:
                typ = "folder" if os.path.isdir(src) else "zip"
            pid, nm = open_pack_quiet(real, typ, name)
            return self._send(200, {"ok": True, "id": pid, "name": nm})

        if path == "/api/upload":
            # zip 하나를 통째로 올림 (창에 끌어다 놓기)
            name = scanner.safe_part((q.get("name") or ["pack.zip"])[0]) or "pack.zip"
            uid = secrets.token_hex(6)
            d = os.path.join(WORK_DIR, "uploads", time.strftime("%Y%m%d-%H%M%S") + "-" + uid)
            os.makedirs(d, exist_ok=True)
            zp = os.path.join(d, name)
            n = int(self.headers.get("Content-Length") or 0)
            left = n
            with open(zp, "wb") as f:
                while left > 0:
                    chunk = self.rfile.read(min(4 * 1024 * 1024, left))
                    if not chunk:
                        break
                    f.write(chunk)
                    left -= len(chunk)
            pack = open_pack(zp, "upload", display_name=os.path.splitext(name)[0], job=(q.get("job") or [None])[0])
            return self._send(200, {"ok": True, "pack": pack})

        if path == "/api/upload-begin":
            j = self._json()
            uid = secrets.token_hex(6)
            name = scanner.safe_part(j.get("name") or "folder") or "folder"
            d = os.path.join(WORK_DIR, "uploads", time.strftime("%Y%m%d-%H%M%S") + "-" + uid, name)
            os.makedirs(d, exist_ok=True)
            UPLOADS[uid] = {"dir": d, "name": name}
            return self._send(200, {"ok": True, "uploadId": uid})

        if path == "/api/upload-part":
            up = UPLOADS[(q.get("uploadId") or [""])[0]]
            rel = scanner.safe_rel((q.get("path") or [""])[0])
            if not rel:
                raise ValueError("이름 없는 파일")
            full = os.path.abspath(os.path.join(up["dir"], *rel.split("/")))
            if not full.startswith(os.path.abspath(up["dir"]) + os.sep):
                raise PermissionError("이상한 경로")
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as f:
                f.write(self._body())
            return self._send(200, {"ok": True})

        if path == "/api/upload-end":
            j = self._json()
            up = UPLOADS.pop(j.get("uploadId"))
            pack = open_pack(up["dir"], "folder", display_name=up["name"], job=j.get("job"))
            return self._send(200, {"ok": True, "pack": pack})

        if path == "/api/pick":
            j = self._json()
            what = j.get("what") or "zip"
            init = j.get("initial") or ""
            if what == "outdir" and not init:
                init = SETTINGS.get("outDir") or DEFAULT_OUT
            if init and not os.path.isdir(init):
                init = os.path.dirname(init) if os.path.isdir(os.path.dirname(init)) else ""
            p = pick_path(what, init)
            return self._send(200, {"ok": True, "path": p})

        if path == "/api/settings":
            j = self._json()
            with LOCK:
                for k in ("outDir", "options", "packKinds", "askKind", "edits", "seqOverride", "autoLibrary", "comps", "fixes"):
                    if k in j:
                        SETTINGS[k] = j[k]
                save_settings(SETTINGS)
            return self._send(200, {"ok": True, "settings": SETTINGS})

        if path == "/api/memo":
            j = self._json()
            with LOCK:
                nm = j.get("pack") or ""
                if j.get("text"):
                    SETTINGS["memos"][nm] = j["text"]
                else:
                    SETTINGS["memos"].pop(nm, None)
                save_settings(SETTINGS)
            return self._send(200, {"ok": True})

        if path == "/api/library/add":
            j = self._json()
            src = j.get("source") or ""
            if not os.path.exists(src):
                raise ValueError("원본을 찾을 수 없어요: %s" % src)
            e = lib_add(src, j.get("type") or "", j.get("name") or pack_name_from(src))
            return self._send(200, {"ok": True, "entry": e, "library": lib_state()})

        if path == "/api/library/remove":
            j = self._json()
            lib_remove(j.get("id") or "")
            return self._send(200, {"ok": True, "library": lib_state()})

        if path == "/api/recent-remove":
            j = self._json()
            with LOCK:
                SETTINGS["recent"] = [r for r in SETTINGS["recent"] if r.get("source") != j.get("source")]
                save_settings(SETTINGS)
            return self._send(200, {"ok": True})

        if path == "/api/export/begin" and j_mode(self) == "unity":
            # 유니티 프로젝트로 보내기: Assets/<폴더>/<팩이름>/ 에 넣는다 (있던 파일은 지우지 않고 같은 이름만 바꿈)
            j = self._json_cached
            info = unity_info(j.get("unityProject") or "")
            if not info:
                raise ValueError("유니티 프로젝트 폴더가 아니에요 (Assets 와 ProjectSettings 가 있어야 해요)")
            sub = scanner.safe_rel(j.get("subdir") or "AssetSorter") or "AssetSorter"
            pack_dir_name = scanner.safe_part(j.get("packName") or "pack") or "pack"
            target = os.path.join(info["root"], "Assets", *sub.split("/"), pack_dir_name)
            os.makedirs(target, exist_ok=True)
            eid = secrets.token_hex(6)
            EXPORTS[eid] = {"dir": target, "files": 0, "bytes": 0, "pack": j.get("pack")}
            with LOCK:
                lst = [x for x in SETTINGS.get("unityProjects", []) if os.path.normcase(x) != os.path.normcase(info["root"])]
                SETTINGS["unityProjects"] = [info["root"]] + lst[:7]
                save_settings(SETTINGS)
            log("유니티 프로젝트로 보내기 시작:", target)
            return self._send(200, {"ok": True, "exportId": eid, "dir": target, "unity": info})

        if path == "/api/unity/check":
            j = self._json()
            info = unity_info(j.get("path") or "")
            if not info:
                raise ValueError("유니티 프로젝트 폴더가 아니에요 (Assets 와 ProjectSettings 가 있어야 해요)")
            return self._send(200, {"ok": True, "info": info})

        if path == "/api/export/begin":
            j = self._json_cached if hasattr(self, "_json_cached") else self._json()
            out_root = os.path.normpath((j.get("outDir") or SETTINGS.get("outDir") or DEFAULT_OUT).strip().strip('"'))
            if not os.path.isabs(out_root):
                raise ValueError("내보낼 폴더는 C:\\... 처럼 전체 경로로 적어 주세요")
            pack_dir_name = scanner.safe_part(j.get("packName") or "pack") or "pack"
            target = os.path.join(out_root, pack_dir_name)
            # 원본 팩 폴더 안에는 쓰지 않는다
            src_root = PACKS.get(j.get("pack"), {}).get("root")
            if src_root:
                a = os.path.abspath(target).lower()
                b = os.path.abspath(src_root).lower()
                if a == b or a.startswith(b + os.sep):
                    raise ValueError("원본 팩 폴더 안에는 내보낼 수 없어요. 다른 폴더를 골라 주세요.")
            if j.get("mode") == "overwrite" and os.path.isdir(target):
                # 우리가 만든 폴더(표시 파일 있음)만 지운다
                if os.path.isfile(os.path.join(target, "_sorted_info.json")):
                    shutil.rmtree(target)
                else:
                    target = unique_dir(target)
            else:
                target = unique_dir(target)
            os.makedirs(target, exist_ok=True)
            eid = secrets.token_hex(6)
            EXPORTS[eid] = {"dir": target, "files": 0, "bytes": 0, "pack": j.get("pack")}
            with LOCK:
                SETTINGS["outDir"] = out_root
                save_settings(SETTINGS)
            log("내보내기 시작:", target)
            return self._send(200, {"ok": True, "exportId": eid, "dir": target})

        if path == "/api/export/copy":
            j = self._json()
            eid = j["exportId"]
            ex = EXPORTS[eid]
            done = 0
            errors = []
            for it in j.get("items", []):
                try:
                    src = pack_path(ex["pack"], it["src"])
                    _, dst = export_target(eid, it["dst"])
                    shutil.copy2(src, dst)
                    ex["files"] += 1
                    ex["bytes"] += os.path.getsize(dst)
                    done += 1
                except Exception as e:  # noqa
                    errors.append("%s: %s" % (it.get("src"), e))
            return self._send(200, {"ok": True, "done": done, "errors": errors})

        if path == "/api/export/write":
            eid = (q.get("exportId") or [""])[0]
            ex, dst = export_target(eid, (q.get("dst") or [""])[0])
            data = self._body()
            with open(dst, "wb") as f:
                f.write(data)
            ex["files"] += 1
            ex["bytes"] += len(data)
            return self._send(200, {"ok": True})

        if path == "/api/export/end":
            j = self._json()
            ex = EXPORTS.pop(j["exportId"])
            log("내보내기 끝: %s (파일 %d 개)" % (ex["dir"], ex["files"]))
            return self._send(200, {"ok": True, "dir": ex["dir"], "files": ex["files"], "bytes": ex["bytes"]})

        if path == "/api/reveal":
            j = self._json()
            p = os.path.normpath(j.get("path") or "")
            if j.get("pack"):
                p = pack_path(j["pack"], j.get("rel") or "")
            if not os.path.exists(p):
                raise ValueError("폴더가 없어요")
            if os.path.isfile(p):
                subprocess.Popen(["explorer", "/select,", p])
            else:
                os.startfile(p)  # noqa
            return self._send(200, {"ok": True})

        if path == "/api/quit":
            self._send(200, {"ok": True})
            threading.Thread(target=lambda: (time.sleep(0.3), shutdown("끄기 버튼")), daemon=True).start()
            return None

        if path == "/api/bye":
            # 창을 닫거나 새로 고칠 때 화면이 보내는 신호. 잠깐 뒤에도 새 화면 소식이 없으면 끝낸다.
            STATE["bye"] = time.time()
            self._body()  # 보낸 내용을 읽어 비워야 같은 연결의 다음 요청이 안 꼬임
            return self._send(200, {"ok": True})

        if path == "/api/window":
            # 두 번째로 실행했을 때: 이미 켜진 이 툴에 창을 하나 더 연다
            j = self._json()
            url = STATE_APP["url"].split("?")[0]
            if j.get("open"):
                url += "?open=" + urllib.parse.quote(j["open"])
            open_window(url, "app", wait=False)
            return self._send(200, {"ok": True})

        return self._err(404, "없는 기능")


# ---------------------------------------------------------------- 실행

def cleanup_uploads(keep=6):
    """끌어다 놓아서 올라온 zip/폴더는 최근 몇 개만 남긴다."""
    d = os.path.join(WORK_DIR, "uploads")
    if not os.path.isdir(d):
        return
    ents = sorted((os.path.join(d, e) for e in os.listdir(d)), key=os.path.getmtime, reverse=True)
    for e in ents[keep:]:
        shutil.rmtree(e, ignore_errors=True)


def free_port(start):
    for p in range(start, start + 50):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    raise SystemExit("빈 포트를 못 찾았어요")


def find_edge():
    for p in (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
              r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"):
        if os.path.isfile(p):
            return p
    return None


def shutdown(why):
    log("끝냅니다: %s" % why)
    p = STATE_APP.get("proc")
    if p is not None and p.poll() is None and why == "끄기 버튼":
        try:
            p.terminate()  # 툴 전용 엣지 창도 같이 닫기
        except OSError:
            pass
    try:
        if LOCK_PATH and os.path.isfile(LOCK_PATH):
            with open(LOCK_PATH, encoding="utf-8") as f:
                mine = json.load(f).get("pid") == os.getpid()
            if mine:  # 파일을 닫은 뒤 지워야 윈도우에서 지워짐
                os.remove(LOCK_PATH)
    except (OSError, ValueError):
        pass
    os._exit(0)


def open_window(url, mode, wait=True):
    """툴 창 열기. app: 툴 전용 엣지 프로필로 앱 창을 띄운다 (그 창이 닫히면 툴도 끝남)."""
    if mode == "none":
        return None
    edge = find_edge() if mode == "app" else None
    if edge:
        try:
            os.makedirs(PROFILE_DIR, exist_ok=True)
            proc = subprocess.Popen([edge, "--app=" + url, "--user-data-dir=" + PROFILE_DIR, "--no-first-run",
                                     "--no-default-browser-check", "--disable-background-mode", "--window-size=1600,1000"])
            if wait:
                STATE_APP["proc"] = proc
                threading.Thread(target=wait_window, args=(proc,), daemon=True).start()
            return proc
        except OSError:
            pass
    webbrowser.open(url)
    return None


def wait_window(proc):
    """툴 전용 엣지가 끝나면(창을 모두 닫으면) 툴도 끝낸다. 창을 내려 두거나 오래 쉬어도 안 꺼진다."""
    t0 = time.time()
    proc.wait()
    if time.time() - t0 < 8:
        # 곧바로 끝났으면 이미 떠 있던 툴 전용 엣지에 창을 넘긴 것 → 화면 소식으로 판단 (watchdog)
        log("엣지 창을 다른 엣지에 넘겼어요. 화면 소식으로 끝낼 때를 정해요.")
        return
    while STATE["busy"]:
        time.sleep(1)
    shutdown("창을 닫음")


def watchdog(idle_timeout):
    """창을 닫았다는 신호(bye) 뒤 20초 안에 새 화면 소식이 없거나, 아주 오래(idle_timeout) 소식이 없으면 끝낸다.
    엣지가 내려 둔 창을 잠재워서 소식이 잠깐 끊기는 건 괜찮다."""
    while True:
        time.sleep(5)
        if STATE["busy"]:
            continue
        now = time.time()
        bye = STATE.get("bye", 0)
        if bye and bye >= STATE["last_ping"] - 0.5 and now - bye > 20:
            shutdown("창을 닫음 (신호)")
        if STATE["pinged"] and now - STATE["last_ping"] > idle_timeout:
            shutdown("오래 소식이 없음")


def already_running(open_path):
    """이미 켜진 툴이 있으면 그 툴에 창을 하나 더 열어 달라고 하고 True."""
    try:
        with open(LOCK_PATH, encoding="utf-8") as f:
            info = json.load(f)
        base = "http://127.0.0.1:%d" % int(info["port"])
        req = urllib.request.Request(base + "/api/ping?t=" + urllib.parse.quote(info["token"]))
        urllib.request.urlopen(req, timeout=1.5).read()
        req = urllib.request.Request(base + "/api/window", data=json.dumps({"open": open_path}).encode("utf-8"),
                                     headers={"X-Token": info["token"], "Content-Type": "application/json"})
        urllib.request.urlopen(req, timeout=3).read()
        return True
    except Exception:
        return False


def main():
    ap = argparse.ArgumentParser(description="에셋 정리 도우미")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--window", choices=["app", "browser", "none"], default="app",
                    help="app: 엣지 앱 창(기본), browser: 기본 브라우저, none: 창 안 엶")
    ap.add_argument("--open", default="", help="시작하면서 열 zip/폴더 경로")
    ap.add_argument("--no-autoclose", action="store_true", help="창을 닫아도 서버를 계속 켜 둠")
    ap.add_argument("--token", default="", help="(시험용) 고정 토큰")
    args = ap.parse_args()

    global TOKEN, LOCK_PATH, PROFILE_DIR
    if args.token:
        TOKEN = args.token
    os.makedirs(WORK_DIR, exist_ok=True)
    LOCK_PATH = os.path.join(DATA_DIR, "running.json")
    PROFILE_DIR = os.path.join(DATA_DIR, "edge-profile")
    # 이미 켜진 툴이 있으면 거기에 창만 하나 더 (시험용 --port/--window none 은 따로 켬)
    if args.window == "app" and not args.no_autoclose and already_running(args.open):
        return
    try:
        cleanup_uploads()
    except OSError:
        pass
    port = free_port(args.port)
    httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    httpd.daemon_threads = True
    url = "http://127.0.0.1:%d/" % port
    if args.open:
        url += "?open=" + urllib.parse.quote(args.open)
    STATE_APP["url"] = url
    STATE_APP["port"] = port
    log("에셋 정리 도우미 %s 시작: %s" % (VERSION, url.split("?")[0]))
    if sys.stdout is not None:
        print("=" * 60)
        print(" 에셋 정리 도우미 %s" % VERSION)
        print(" 주소: %s" % url.split("?")[0])
        print(" 툴 창을 닫으면 같이 꺼집니다.")
        print("=" * 60, flush=True)
    if not args.no_autoclose:
        try:
            with open(LOCK_PATH, "w", encoding="utf-8") as f:
                json.dump({"port": port, "token": TOKEN, "pid": os.getpid()}, f)
        except OSError:
            pass
        threading.Thread(target=watchdog, args=(6 * 3600,), daemon=True).start()
    threading.Timer(0.4, open_window, args=(url, args.window)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
