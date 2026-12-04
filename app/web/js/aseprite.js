// Aseprite 문서 합성기: 서버가 읽어 준 구조(JSON)를 받아 프레임 그림(RGBA)을 만든다.
// 블렌드 계산은 Aseprite 원본 코드(doc/blend_funcs.cpp)와 같은 정수 계산을 따른다.
import { inflate } from './png.js';

function b64(s) {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

const MUL = (a, b) => { const t = a * b + 0x80; return ((t >> 8) + t) >> 8; };
const DIV = (a, b) => Math.floor((a * 255 + (b >> 1)) / b);

const SEP = {
  multiply: (b, s) => MUL(b, s),
  screen: (b, s) => b + s - MUL(b, s),
  overlay: (b, s) => hard(s, b),
  darken: (b, s) => Math.min(b, s),
  lighten: (b, s) => Math.max(b, s),
  'color-dodge': (b, s) => { if (b === 0) return 0; s = 255 - s; return b >= s ? 255 : DIV(b, s); },
  'color-burn': (b, s) => { if (b === 255) return 255; b = 255 - b; return b >= s ? 0 : 255 - DIV(b, s); },
  'hard-light': (b, s) => hard(b, s),
  'soft-light': (bb, ss) => {
    const b = bb / 255, s = ss / 255;
    const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    const r = s <= 0.5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (d - b);
    return Math.max(0, Math.min(255, Math.floor(r * 255 + 0.5)));
  },
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * MUL(b, s),
  addition: (b, s) => Math.min(b + s, 255),
  subtract: (b, s) => Math.max(b - s, 0),
  divide: (b, s) => { if (b === 0) return 0; if (b >= s) return 255; return DIV(b, s); },
};
function hard(b, s) { return s < 128 ? MUL(b, s << 1) : (b + ((s << 1) - 255) - MUL(b, (s << 1) - 255)); }

// HSL 블렌드 (W3C 식)
const lum = (r, g, b) => 0.3 * r + 0.59 * g + 0.11 * b;
function clipColor(c) {
  const l = lum(c[0], c[1], c[2]);
  const n = Math.min(c[0], c[1], c[2]), x = Math.max(c[0], c[1], c[2]);
  if (n < 0) for (let i = 0; i < 3; i++) c[i] = l + ((c[i] - l) * l) / (l - n);
  if (x > 1) for (let i = 0; i < 3; i++) c[i] = l + ((c[i] - l) * (1 - l)) / (x - l);
  return c;
}
function setLum(c, l) { const d = l - lum(c[0], c[1], c[2]); return clipColor([c[0] + d, c[1] + d, c[2] + d]); }
const sat = c => Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]);
function setSat(c, s) {
  const idx = [0, 1, 2].sort((a, b) => c[a] - c[b]);
  const out = [0, 0, 0];
  const mn = c[idx[0]], md = c[idx[1]], mx = c[idx[2]];
  if (mx > mn) { out[idx[1]] = ((md - mn) * s) / (mx - mn); out[idx[2]] = s; }
  return out;
}
const NONSEP = {
  hue: (b, s) => setLum(setSat(s, sat(b)), lum(b[0], b[1], b[2])),
  saturation: (b, s) => setLum(setSat(b, sat(s)), lum(b[0], b[1], b[2])),
  color: (b, s) => setLum(s, lum(b[0], b[1], b[2])),
  luminosity: (b, s) => setLum(b, lum(s[0], s[1], s[2])),
};

// dst(W×H RGBA) 위에 src(sw×sh) 를 (dx,dy) 에 opacity(0~255) 로 blend 해서 덮는다
export function blendInto(dst, W, H, src, sw, sh, dx, dy, opacity, mode) {
  const sep = SEP[mode];
  const nonsep = NONSEP[mode];
  for (let r = 0; r < sh; r++) {
    const y = dy + r;
    if (y < 0 || y >= H) continue;
    for (let c = 0; c < sw; c++) {
      const x = dx + c;
      if (x < 0 || x >= W) continue;
      const si = (r * sw + c) * 4;
      let Sa = src[si + 3];
      if (Sa === 0) continue;
      const di = (y * W + x) * 4;
      let Sr = src[si], Sg = src[si + 1], Sb = src[si + 2];
      const Ba = dst[di + 3];
      if (Ba !== 0 && (sep || nonsep)) {
        const Br = dst[di], Bg = dst[di + 1], Bb = dst[di + 2];
        if (sep) { Sr = sep(Br, Sr); Sg = sep(Bg, Sg); Sb = sep(Bb, Sb); }
        else {
          const o = nonsep([Br / 255, Bg / 255, Bb / 255], [Sr / 255, Sg / 255, Sb / 255]);
          Sr = Math.round(o[0] * 255); Sg = Math.round(o[1] * 255); Sb = Math.round(o[2] * 255);
        }
      }
      // 보통(normal) 합성
      if (Ba === 0) {
        dst[di] = Sr; dst[di + 1] = Sg; dst[di + 2] = Sb; dst[di + 3] = MUL(Sa, opacity);
        continue;
      }
      Sa = MUL(Sa, opacity);
      if (Sa === 0) continue;
      const Ra = Sa + Ba - MUL(Ba, Sa);
      const Br = dst[di], Bg = dst[di + 1], Bb = dst[di + 2];
      dst[di] = Br + Math.trunc(((Sr - Br) * Sa) / Ra);
      dst[di + 1] = Bg + Math.trunc(((Sg - Bg) * Sa) / Ra);
      dst[di + 2] = Bb + Math.trunc(((Sb - Bb) * Sa) / Ra);
      dst[di + 3] = Ra;
    }
  }
}

export class AseDoc {
  constructor(json) {
    this.j = json;
    this.w = json.width;
    this.h = json.height;
    this.layers = json.layers;
    this.tags = json.tags || [];
    this.frames = json.frames;
    this.durations = json.frames.map(f => f.duration || 100);
    this.count = json.frames.length;
    this.visible = this.layers.map(L => L.visible);
    this.cels = []; // [frame][layer] = {x,y,w,h,rgba,opacity,z}
    this.cache = new Map();
  }

  async init() {
    const j = this.j;
    const depth = j.depth;
    const pal = j.palette;
    const tIdx = j.transparentIndex;
    const conv = (raw, w, h, isBg) => {
      const out = new Uint8ClampedArray(w * h * 4);
      if (depth === 32) out.set(raw.subarray(0, w * h * 4));
      else if (depth === 16) {
        for (let i = 0; i < w * h; i++) {
          const v = raw[i * 2], a = raw[i * 2 + 1];
          out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v; out[i * 4 + 3] = a;
        }
      } else {
        for (let i = 0; i < w * h; i++) {
          const k = raw[i];
          if (k === tIdx && !isBg) continue;
          const c = pal[k] || [0, 0, 0, 255];
          out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = c[3];
        }
      }
      return out;
    };
    // 타일셋
    const tilesets = new Map();
    for (const ts of j.tilesets || []) {
      if (!ts.data) continue;
      const raw = await inflate(b64(ts.data));
      tilesets.set(ts.id, { ...ts, rgba: conv(raw, ts.w, ts.h * ts.count, false) });
    }
    for (let fi = 0; fi < this.count; fi++) {
      const row = new Array(this.layers.length).fill(null);
      for (const c of this.frames[fi].cels) {
        if (c.link !== undefined) {
          const src = this.cels[c.link] && this.cels[c.link][c.layer];
          if (src) row[c.layer] = { ...src, x: c.x, y: c.y, opacity: c.opacity, z: c.z };
          continue;
        }
        if (!c.data) continue;
        const L = this.layers[c.layer] || {};
        try {
          let raw = b64(c.data);
          raw = await inflate(raw).catch(() => raw); // 압축 안 된 셀은 서버가 눌러 보냄
          if (c.tilemap) {
            const ts = tilesets.get(L.tileset);
            if (!ts) continue;
            const pw = c.w * ts.w, ph = c.h * ts.h;
            const out = new Uint8ClampedArray(pw * ph * 4);
            const bytes = c.bits / 8;
            const dvw = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
            for (let ty = 0; ty < c.h; ty++) {
              for (let tx = 0; tx < c.w; tx++) {
                const o = (ty * c.w + tx) * bytes;
                let v = bytes === 4 ? dvw.getUint32(o, true) : bytes === 2 ? dvw.getUint16(o, true) : raw[o];
                const id = v & (c.idMask || 0x1fffffff);
                if (id === 0 || id >= ts.count) continue;
                for (let r = 0; r < ts.h; r++) {
                  const s0 = ((id * ts.h + r) * ts.w) * 4;
                  out.set(ts.rgba.subarray(s0, s0 + ts.w * 4), ((ty * ts.h + r) * pw + tx * ts.w) * 4);
                }
              }
            }
            row[c.layer] = { x: c.x, y: c.y, w: pw, h: ph, rgba: out, opacity: c.opacity, z: c.z };
          } else {
            row[c.layer] = { x: c.x, y: c.y, w: c.w, h: c.h, rgba: conv(raw, c.w, c.h, L.background), opacity: c.opacity, z: c.z };
          }
        } catch (e) {
          console.warn('셀 읽기 실패', fi, c.layer, e);
        }
      }
      this.cels.push(row);
    }
    // 원본 데이터는 버린다 (메모리 절약)
    this.frames = this.frames.map(f => ({ duration: f.duration }));
    this.j = null;
    return this;
  }

  effectiveVisible(i, vis = this.visible) {
    let L = this.layers[i];
    if (L.reference) return false;
    if (!vis[i]) return false;
    while (L.parent !== null && L.parent !== undefined) {
      if (!vis[L.parent]) return false;
      L = this.layers[L.parent];
    }
    return true;
  }

  effectiveOpacity(i) {
    let L = this.layers[i];
    let o = L.opacity;
    while (L.parent !== null && L.parent !== undefined) {
      L = this.layers[L.parent];
      o = MUL(o, L.opacity);
    }
    return o;
  }

  visKey(vis) { return vis.map(v => (v ? 1 : 0)).join(''); }

  // 프레임 하나 합성 → RGBA (W×H)
  render(fi, vis = this.visible) {
    const key = fi + '|' + this.visKey(vis);
    if (this.cache.has(key)) return this.cache.get(key);
    const W = this.w, H = this.h;
    const out = new Uint8ClampedArray(W * H * 4);
    const row = this.cels[fi] || [];
    const order = [];
    row.forEach((c, li) => { if (c && this.effectiveVisible(li, vis) && this.layers[li].type !== 'group') order.push({ li, c, o: li + (c.z || 0) }); });
    order.sort((a, b) => a.o - b.o || (a.c.z || 0) - (b.c.z || 0));
    for (const { li, c } of order) {
      const op = MUL(c.opacity, this.effectiveOpacity(li));
      blendInto(out, W, H, c.rgba, c.w, c.h, c.x, c.y, op, this.layers[li].blend);
    }
    if (this.cache.size > 400) this.cache.clear();
    this.cache.set(key, out);
    return out;
  }

  // 레이어(맨 위 단계)마다 내용이 있는 프레임 범위
  layerRanges() {
    const res = [];
    const top = this.layers.filter(L => L.parent === null || L.parent === undefined);
    const childrenOf = idx => {
      const out = [];
      const stack = [idx];
      while (stack.length) {
        const k = stack.pop();
        out.push(k);
        this.layers.forEach((L, j) => { if (L.parent === k) stack.push(j); });
      }
      return out;
    };
    for (const L of top) {
      const members = L.type === 'group' ? childrenOf(L.index) : [L.index];
      const frames = [];
      for (let fi = 0; fi < this.count; fi++) {
        const row = this.cels[fi] || [];
        if (members.some(m => row[m] && row[m].w > 0 && hasPixels(row[m].rgba))) frames.push(fi);
      }
      res.push({ index: L.index, name: L.name, type: L.type, visible: L.visible, members, frames,
        from: frames.length ? frames[0] : -1, to: frames.length ? frames[frames.length - 1] : -1 });
    }
    return res;
  }

  // 레이어마다 다른 동작이 들어 있는 파일인가 (보이는 맨 위 레이어들의 프레임 범위가 거의 안 겹침)
  looksLayerPerAction() {
    const rs = this.layerRanges().filter(r => r.frames.length && r.type !== 'group' || (r.type === 'group' && r.frames.length));
    const vis = rs.filter(r => r.visible);
    if (vis.length < 2) return false;
    let overlap = 0, total = 0;
    for (let a = 0; a < vis.length; a++) {
      const sa = new Set(vis[a].frames);
      total += vis[a].frames.length;
      for (let b = a + 1; b < vis.length; b++) overlap += vis[b].frames.filter(f => sa.has(f)).length;
    }
    return total > 0 && overlap / total < 0.1;
  }
}

function hasPixels(rgba) {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]) return true;
  return false;
}
