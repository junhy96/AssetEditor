"""Aseprite(.aseprite / .ase) 파일 읽기 — 표준 라이브러리만 사용.

그림 합성은 브라우저(JS)가 한다. 여기서는 파일 구조(레이어·태그·프레임·셀)를
읽어서 JSON 으로 넘길 수 있는 dict 로 만든다. 셀 픽셀은 zlib 로 압축된 채로
base64 로 넘기고, 압축 안 된(raw) 셀은 여기서 zlib 로 눌러서 같은 모양으로 맞춘다.

형식 문서: https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md
"""
import base64
import struct
import zlib

BLEND_NAMES = [
    "normal", "multiply", "screen", "overlay", "darken", "lighten",
    "color-dodge", "color-burn", "hard-light", "soft-light", "difference",
    "exclusion", "hue", "saturation", "color", "luminosity",
    "addition", "subtract", "divide",
]
LOOP_NAMES = ["forward", "reverse", "pingpong", "pingpong-reverse"]


class AseError(Exception):
    pass


class _R:
    """작은 바이트 읽개."""

    def __init__(self, data, pos=0):
        self.d = data
        self.p = pos

    def take(self, n):
        if self.p + n > len(self.d):
            raise AseError("파일이 중간에 끊겼어요")
        b = self.d[self.p:self.p + n]
        self.p += n
        return b

    def u8(self):
        return self.take(1)[0]

    def u16(self):
        return struct.unpack_from("<H", self.take(2))[0]

    def i16(self):
        return struct.unpack_from("<h", self.take(2))[0]

    def u32(self):
        return struct.unpack_from("<I", self.take(4))[0]

    def i32(self):
        return struct.unpack_from("<i", self.take(4))[0]

    def string(self):
        n = self.u16()
        return self.take(n).decode("utf-8", "replace")


def _b64(b):
    return base64.b64encode(b).decode("ascii")


def read_header(data):
    if len(data) < 128:
        raise AseError("Aseprite 파일이 너무 작아요")
    r = _R(data)
    r.u32()  # file size
    magic = r.u16()
    if magic != 0xA5E0:
        raise AseError("Aseprite 파일이 아니에요 (표시값이 달라요)")
    h = {}
    h["frames"] = r.u16()
    h["width"] = r.u16()
    h["height"] = r.u16()
    h["depth"] = r.u16()
    h["flags"] = r.u32()
    h["speed"] = r.u16()
    r.u32()
    r.u32()
    h["transparentIndex"] = r.u8()
    r.take(3)
    h["numColors"] = r.u16() or 256
    h["pixelW"] = r.u8() or 1
    h["pixelH"] = r.u8() or 1
    h["gridX"] = r.i16()
    h["gridY"] = r.i16()
    h["gridW"] = r.u16()
    h["gridH"] = r.u16()
    return h


def parse(data, with_pixels=True):
    """Aseprite 바이트를 읽어 dict 로 돌려준다.

    with_pixels=False 면 셀 픽셀은 빼고 구조만(목록 표시용, 빠름).
    """
    h = read_header(data)
    depth = h["depth"]
    if depth not in (8, 16, 32):
        raise AseError("모르는 색 깊이: %d" % depth)
    bpp = depth // 8
    flags = h["flags"]
    layers = []
    tags = []
    slices = []
    palette = [[0, 0, 0, 255] for _ in range(256)]
    tilesets = {}
    frames = []
    warnings = []
    pos = 128
    last_chunk = None  # 사용자 데이터(0x2020)가 붙을 대상
    tag_user_idx = 0
    old_palette_seen = False
    new_palette_seen = False

    for fi in range(h["frames"]):
        if pos + 16 > len(data):
            warnings.append("프레임 %d 부터 파일이 끊겼어요" % fi)
            break
        r = _R(data, pos)
        fbytes = r.u32()
        fmagic = r.u16()
        if fmagic != 0xF1FA:
            warnings.append("프레임 %d 표시값이 이상해요" % fi)
            break
        old_n = r.u16()
        dur = r.u16()
        r.take(2)
        new_n = r.u32()
        nchunks = new_n if new_n else old_n
        frame = {"duration": dur or 100, "cels": []}
        cpos = pos + 16
        end = pos + fbytes
        for _ in range(nchunks):
            if cpos + 6 > end:
                break
            csize, ctype = struct.unpack_from("<IH", data, cpos)
            if csize < 6:
                break
            cr = _R(data[cpos + 6: cpos + csize])
            try:
                if ctype == 0x2004:  # layer
                    lf = cr.u16()
                    ltype = cr.u16()
                    level = cr.u16()
                    cr.u16()
                    cr.u16()
                    blend = cr.u16()
                    opacity = cr.u8()
                    cr.take(3)
                    name = cr.string()
                    tileset_idx = None
                    if ltype == 2:
                        tileset_idx = cr.u32()
                    if not (flags & 1):
                        opacity = 255
                    layer = {
                        "index": len(layers),
                        "name": name,
                        "type": ["image", "group", "tilemap"][ltype] if ltype < 3 else "image",
                        "level": level,
                        "visible": bool(lf & 1),
                        "background": bool(lf & 8),
                        "reference": bool(lf & 64),
                        "blend": BLEND_NAMES[blend] if blend < len(BLEND_NAMES) else "normal",
                        "opacity": opacity,
                        "tileset": tileset_idx,
                    }
                    layers.append(layer)
                    last_chunk = layer
                elif ctype == 0x2005:  # cel
                    li = cr.u16()
                    x = cr.i16()
                    y = cr.i16()
                    op = cr.u8()
                    ctype2 = cr.u16()
                    z = cr.i16()
                    cr.take(5)
                    cel = {"layer": li, "x": x, "y": y, "opacity": op, "z": z}
                    if ctype2 == 1:
                        cel["link"] = cr.u16()
                    elif ctype2 in (0, 2):
                        w = cr.u16()
                        hh = cr.u16()
                        cel["w"] = w
                        cel["h"] = hh
                        rest = cr.d[cr.p:]
                        if with_pixels:
                            if ctype2 == 0:
                                raw = rest[: w * hh * bpp]
                                cel["data"] = _b64(zlib.compress(raw, 1))
                            else:
                                cel["data"] = _b64(rest)
                    elif ctype2 == 3:
                        w = cr.u16()
                        hh = cr.u16()
                        bits = cr.u16()
                        idmask = cr.u32()
                        cr.u32()
                        cr.u32()
                        cr.u32()
                        cr.take(10)
                        cel["tilemap"] = True
                        cel["w"] = w
                        cel["h"] = hh
                        cel["bits"] = bits
                        cel["idMask"] = idmask
                        if with_pixels:
                            cel["data"] = _b64(cr.d[cr.p:])
                    else:
                        warnings.append("모르는 셀 종류 %d" % ctype2)
                    frame["cels"].append(cel)
                    last_chunk = cel
                elif ctype == 0x2018:  # tags
                    n = cr.u16()
                    cr.take(8)
                    for _t in range(n):
                        a = cr.u16()
                        b = cr.u16()
                        d = cr.u8()
                        rep = cr.u16()
                        cr.take(6)
                        rgb = cr.take(3)
                        cr.u8()
                        nm = cr.string()
                        tags.append({
                            "name": nm,
                            "from": a,
                            "to": b,
                            "direction": LOOP_NAMES[d] if d < 4 else "forward",
                            "repeat": rep,
                            "color": "#%02x%02x%02x" % (rgb[0], rgb[1], rgb[2]),
                        })
                    tag_user_idx = 0
                    last_chunk = "tags"
                elif ctype == 0x2019:  # new palette
                    new_palette_seen = True
                    size = cr.u32()
                    first = cr.u32()
                    last = cr.u32()
                    cr.take(8)
                    if size > len(palette):
                        palette.extend([[0, 0, 0, 255]] * (size - len(palette)))
                    for i in range(first, last + 1):
                        ef = cr.u16()
                        rgba = list(cr.take(4))
                        if ef & 1:
                            cr.string()
                        if i < len(palette):
                            palette[i] = rgba
                elif ctype in (0x0004, 0x0011) and not new_palette_seen:
                    old_palette_seen = True
                    npk = cr.u16()
                    idx = 0
                    for _p in range(npk):
                        idx += cr.u8()
                        nc = cr.u8() or 256
                        for _c in range(nc):
                            rgb = list(cr.take(3))
                            if ctype == 0x0011:
                                rgb = [min(255, v * 255 // 63) for v in rgb]
                            if idx < 256:
                                palette[idx] = rgb + [255]
                            idx += 1
                elif ctype == 0x2020:  # user data
                    udf = cr.u32()
                    text = cr.string() if udf & 1 else None
                    if last_chunk == "tags" and tag_user_idx < len(tags):
                        if text:
                            tags[tag_user_idx]["userData"] = text
                        tag_user_idx += 1
                    elif isinstance(last_chunk, dict) and text:
                        last_chunk["userData"] = text
                elif ctype == 0x2022:  # slice
                    nkeys = cr.u32()
                    sf = cr.u32()
                    cr.u32()
                    nm = cr.string()
                    keys = []
                    for _k in range(nkeys):
                        key = {"frame": cr.u32(), "x": cr.i32(), "y": cr.i32(),
                               "w": cr.u32(), "h": cr.u32()}
                        if sf & 1:
                            key["center"] = [cr.i32(), cr.i32(), cr.u32(), cr.u32()]
                        if sf & 2:
                            key["pivot"] = [cr.i32(), cr.i32()]
                        keys.append(key)
                    sl = {"name": nm, "keys": keys}
                    slices.append(sl)
                    last_chunk = sl
                elif ctype == 0x2023:  # tileset
                    tid = cr.u32()
                    tflags = cr.u32()
                    ntiles = cr.u32()
                    tw = cr.u16()
                    th = cr.u16()
                    base = cr.i16()
                    cr.take(14)
                    nm = cr.string()
                    ts = {"id": tid, "count": ntiles, "w": tw, "h": th, "base": base,
                          "name": nm, "emptyZero": bool(tflags & 4)}
                    if tflags & 1:
                        cr.u32()
                        cr.u32()
                        ts["external"] = True
                    if tflags & 2:
                        ln = cr.u32()
                        if with_pixels:
                            ts["data"] = _b64(cr.take(ln))
                    tilesets[tid] = ts
            except AseError:
                warnings.append("조각(0x%04x)을 읽다가 끊겼어요" % ctype)
            cpos += csize
        frames.append(frame)
        pos += fbytes

    # 그룹 안의 레이어: 부모 번호 채우기
    stack = []
    for L in layers:
        while stack and stack[-1]["level"] >= L["level"]:
            stack.pop()
        L["parent"] = stack[-1]["index"] if stack else None
        if L["type"] == "group":
            stack.append(L)

    return {
        "width": h["width"],
        "height": h["height"],
        "depth": depth,
        "colorMode": {32: "rgba", 16: "grayscale", 8: "indexed"}[depth],
        "transparentIndex": h["transparentIndex"],
        "pixelRatio": [h["pixelW"], h["pixelH"]],
        "grid": [h["gridX"], h["gridY"], h["gridW"], h["gridH"]],
        "frameCount": len(frames),
        "layers": layers,
        "tags": tags,
        "slices": slices,
        "palette": palette if depth == 8 else None,
        "tilesets": list(tilesets.values()),
        "frames": frames,
        "warnings": warnings,
        "oldPalette": old_palette_seen,
    }


def summary(data):
    """목록에 보여 줄 짧은 정보 (픽셀 없음)."""
    a = parse(data, with_pixels=False)
    durs = [f["duration"] for f in a["frames"]]
    return {
        "width": a["width"],
        "height": a["height"],
        "colorMode": a["colorMode"],
        "frameCount": a["frameCount"],
        "durations": durs,
        "layers": [{"name": L["name"], "type": L["type"], "visible": L["visible"],
                    "level": L["level"]} for L in a["layers"]],
        "tags": [{"name": t["name"], "from": t["from"], "to": t["to"],
                  "direction": t["direction"]} for t in a["tags"]],
        "slices": [s["name"] for s in a["slices"]],
        "warnings": a["warnings"],
    }


if __name__ == "__main__":
    import json
    import sys
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    for p in sys.argv[1:]:
        with open(p, "rb") as f:
            s = summary(f.read())
        print(p)
        print(json.dumps(s, ensure_ascii=False))
