// 애니메이션 "프레임 공급기" 들: 시트, 낱장 묶음, Aseprite, GIF, 아틀라스(json/xml)
// 모두 같은 모양: w, h, count, rgba(i), canvas(i), duration(i)
import { alphaMask, gridFrames, objectCrop } from './detect.js';
import { crop, blit } from './png.js';
import { toCanvas } from './images.js';
import { adjActive, adjSize, applyAdjust } from './adjust.js';

class Base {
  constructor() { this._cv = new Map(); this.w = 0; this.h = 0; this.count = 0; }
  canvas(i) {
    if (!this._cv.has(i)) this._cv.set(i, toCanvas(this.rgba(i), this.w, this.h));
    return this._cv.get(i);
  }
  duration() { return null; }
  // i 번째 프레임이 원본에서 몇 번째 프레임인가 (프레임 시간 고친 걸 기억하는 열쇠)
  srcIndex(i) { return i; }
  reset() { this._cv.clear(); }
}

export class SheetAnim extends Base {
  // row: null = 전체, 숫자 = 그 줄만
  constructor(img, grid, row = null) {
    super();
    this.img = img;
    this.mask = alphaMask(img.data, img.w, img.h);
    this.setGrid(grid, row);
  }
  setGrid(grid, row = this.row) {
    this.grid = { ...grid };
    this.row = row === undefined ? null : row;
    const cw = Math.max(1, Math.min(this.img.w, grid.cellW | 0));
    const ch = Math.max(1, Math.min(this.img.h, grid.cellH | 0));
    const g = gridFrames(this.mask, this.img.w, this.img.h, { ...grid, cellW: cw, cellH: ch, row: this.row });
    this.cells = g.cells;
    this.cols = g.cols;
    this.rows = g.rows;
    this.totalCount = this.row === null ? g.frames.length :
      gridFrames(this.mask, this.img.w, this.img.h, { ...grid, cellW: cw, cellH: ch, row: null }).frames.length;
    this.frames = g.frames.length ? g.frames : [{ x: 0, y: 0, w: cw, h: ch, empty: true }];
    this.count = this.frames.length;
    // 원본 프레임 번호 = 시트 전체(줄 고르기 전)에서의 차례
    const all = this.row === null ? g.frames : gridFrames(this.mask, this.img.w, this.img.h, { ...grid, cellW: cw, cellH: ch, row: null }).frames;
    const key = new Map(all.map((f, k) => [f.x + ',' + f.y, k]));
    this._src = this.frames.map((f, k) => (key.has(f.x + ',' + f.y) ? key.get(f.x + ',' + f.y) : k));
    this.w = cw;
    this.h = ch;
    this.reset();
  }
  rgba(i) {
    const f = this.frames[i];
    return crop(this.img.data, this.img.w, this.img.h, f.x, f.y, f.w, f.h);
  }
  srcIndex(i) { return this._src ? this._src[i] : i; }
}

// 시트의 여러 줄을 나란히 놓고 한꺼번에 재생 (색만 다른 판 비교용)
// 프레임 i = 각 줄의 i번째 프레임 (짧은 줄은 다시 처음부터)
export class MultiRowAnim extends Base {
  constructor(img, grid, gap = 4) {
    super();
    this.img = img;
    this.mask = alphaMask(img.data, img.w, img.h);
    this.gap = gap;
    this.setGrid(grid);
  }
  setGrid(grid) {
    this.grid = { ...grid };
    const cw = Math.max(1, Math.min(this.img.w, grid.cellW | 0));
    const ch = Math.max(1, Math.min(this.img.h, grid.cellH | 0));
    const all = gridFrames(this.mask, this.img.w, this.img.h, { ...grid, cellW: cw, cellH: ch, row: null });
    this.rowsAll = all.rows;
    this.cols = all.cols;
    this.cells = all.cells;
    this.frames = all.frames;
    this.totalCount = all.frames.length;
    this.lines = [];
    for (let r = 0; r < all.rows; r++) {
      const g = gridFrames(this.mask, this.img.w, this.img.h, { ...grid, cellW: cw, cellH: ch, row: r });
      const fr = g.frames;
      if (fr.some(f => !f.empty)) this.lines.push({ row: r, frames: fr });
    }
    if (!this.lines.length) this.lines.push({ row: 0, frames: [{ x: 0, y: 0, w: cw, h: ch, empty: true }] });
    const n = this.lines.length;
    const lc = n <= 4 ? n : Math.ceil(Math.sqrt(n));
    const lr = Math.ceil(n / lc);
    this.rows = all.rows;
    this.layout = { cols: lc, rows: lr, cw, ch, gap: this.gap, labels: this.lines.map(l => String(l.row + 1)) };
    this.w = lc * cw + (lc - 1) * this.gap;
    this.h = lr * ch + (lr - 1) * this.gap;
    this.count = Math.max(...this.lines.map(l => l.frames.length));
    this.reset();
  }
  rgba(i) {
    const out = new Uint8ClampedArray(this.w * this.h * 4);
    const { cols, cw, ch, gap } = this.layout;
    this.lines.forEach((l, k) => {
      const f = l.frames[i % l.frames.length];
      const part = crop(this.img.data, this.img.w, this.img.h, f.x, f.y, f.w, f.h);
      blit(out, this.w, this.h, part, f.w, f.h, (k % cols) * (cw + gap), Math.floor(k / cols) * (ch + gap));
    });
    return out;
  }
}

// 여러 애니메이션(또는 한 장 그림)을 격자로 나란히 놓고 같이 재생 (색·상태 묶음 비교용)
// cells: [{anim, label}] (빈 칸은 null), cols: 가로 칸 수
export class GridAnim extends Base {
  constructor(cells, cols, gap = 4) {
    super();
    this.cellsIn = cells;
    const real = cells.filter(Boolean);
    const cw = Math.max(...real.map(c => c.anim.w));
    const ch = Math.max(...real.map(c => c.anim.h));
    const rows = Math.ceil(cells.length / cols);
    this.layout = { cols, rows, cw, ch, gap, labels: cells.map(c => (c ? c.label : '')) };
    this.w = cols * cw + (cols - 1) * gap;
    this.h = rows * ch + (rows - 1) * gap;
    this.count = Math.max(...real.map(c => c.anim.count));
  }
  rgba(i) {
    const out = new Uint8ClampedArray(this.w * this.h * 4);
    const { cols, cw, ch, gap } = this.layout;
    this.cellsIn.forEach((c, k) => {
      if (!c) return;
      const a = c.anim;
      const d = a.rgba(i % a.count);
      // 칸 안에서 가운데 아래에 맞춤
      const x = (k % cols) * (cw + gap) + Math.floor((cw - a.w) / 2);
      const y = Math.floor(k / cols) * (ch + gap) + (ch - a.h);
      blit(out, this.w, this.h, d, a.w, a.h, x, y);
    });
    return out;
  }
}

// 한 장 그림을 1프레임 애니메이션으로
export class StillAnim extends Base {
  constructor(img) { super(); this.img = img; this.w = img.w; this.h = img.h; this.count = 1; }
  rgba() { return this.img.data; }
}

// 낱장 PNG 여러 장. 크기가 다르면 아래 가운데에 맞춘다.
export class SeqAnim extends Base {
  constructor(imgs, names) {
    super();
    this.imgs = imgs;
    this.names = names || [];
    this.w = Math.max(...imgs.map(i => i.w));
    this.h = Math.max(...imgs.map(i => i.h));
    this.same = imgs.every(i => i.w === this.w && i.h === this.h);
    this.count = imgs.length;
  }
  rgba(i) {
    const im = this.imgs[i];
    if (this.same) return im.data;
    const out = new Uint8ClampedArray(this.w * this.h * 4);
    blit(out, this.w, this.h, im.data, im.w, im.h, Math.floor((this.w - im.w) / 2), this.h - im.h);
    return out;
  }
}

// Aseprite: frames = 보여 줄 프레임 번호 목록, vis = 레이어 보이기 배열
export class AseAnim extends Base {
  constructor(doc, frames, vis) {
    super();
    this.doc = doc;
    this.frames = frames;
    this.vis = vis;
    this.w = doc.w;
    this.h = doc.h;
    this.count = frames.length;
  }
  rgba(i) { return this.doc.render(this.frames[i], this.vis); }
  srcIndex(i) { return this.frames[i]; }
  duration(i) { return this.doc.durations[this.frames[i]]; }
}

// GIF / APNG (브라우저 ImageDecoder 로 프레임별 해독)
export class DecodedAnim extends Base {
  constructor(frames) {
    super();
    this.fr = frames;
    this.w = frames[0].w;
    this.h = frames[0].h;
    this.count = frames.length;
  }
  rgba(i) { return this.fr[i].data; }
  duration(i) { return this.fr[i].dur || null; }
}

export async function decodeAnimated(bytes, type) {
  if (typeof ImageDecoder === 'undefined') return null;
  try {
    const dec = new ImageDecoder({ data: bytes, type });
    await dec.tracks.ready;
    const n = dec.tracks.selectedTrack.frameCount;
    const out = [];
    for (let i = 0; i < Math.min(n, 600); i++) {
      const { image } = await dec.decode({ frameIndex: i });
      const w = image.displayWidth, h = image.displayHeight;
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(image, 0, 0);
      out.push({ w, h, data: g.getImageData(0, 0, w, h).data, dur: image.duration ? image.duration / 1000 : null });
      image.close();
    }
    dec.close();
    return out.length ? out : null;
  } catch (e) {
    console.warn('움직이는 그림 해독 실패', e);
    return null;
  }
}

// 아틀라스(json/xml) 프레임. pick = 보여 줄 프레임 번호 목록(태그 범위), 없으면 전부
// 오브젝트 모음: 덩어리(상자)마다 한 장. 보기용은 가장 큰 오브젝트 크기 판에 놓는데,
// fit 이면 작은 오브젝트도 판에 꽉 차게 정수배로 키워서(도트가 안 뭉개지게) 가운데에 놓는다.
// 내보내기용(objectRGBA)은 원래 크기 그대로 오브젝트에 딱 맞게 자른다.
export class ObjectsAnim extends Base {
  constructor(img, boxes, fit = true) {
    super();
    this.img = img;
    this.fit = fit;
    this.setBoxes(boxes);
  }
  scaleOf(i) {
    const b = this.boxes[i];
    return b && this.fit ? Math.max(1, Math.floor(Math.min(this.w / b.w, this.h / b.h))) : 1;
  }
  setBoxes(boxes) {
    this.boxes = boxes && boxes.length ? boxes : [{ x: 0, y: 0, w: this.img.w, h: this.img.h }];
    this.frames = this.boxes.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h, empty: false }));
    this.cells = this.frames;
    this.count = this.frames.length;
    this.totalCount = this.count;
    this.rows = 1;
    this.cols = this.count;
    let w = 1, h = 1;
    for (const b of this.boxes) { if (b.w > w) w = b.w; if (b.h > h) h = b.h; }
    this.w = w;
    this.h = h;
    this.reset();
  }
  objectRGBA(i) {
    const b = this.boxes[i];
    // 상자가 옆 오브젝트와 겹치면 제 모양대로 (옆 오브젝트 픽셀이 섞이지 않게)
    if (b.cut) return objectCrop(this.img.data, this.img.w, this.img.h, b, b.m ?? 2);
    return crop(this.img.data, this.img.w, this.img.h, b.x, b.y, b.w, b.h);
  }
  rgba(i) {
    const b = this.boxes[i];
    const out = new Uint8ClampedArray(this.w * this.h * 4);
    if (!b) return out;
    const src = this.objectRGBA(i);
    const k = this.scaleOf(i);
    if (k === 1) {
      blit(out, this.w, this.h, src, b.w, b.h, (this.w - b.w) >> 1, this.fit ? (this.h - b.h) >> 1 : this.h - b.h);
      return out;
    }
    const sw = b.w * k, sh = b.h * k, ox = (this.w - sw) >> 1, oy = (this.h - sh) >> 1;
    for (let y = 0; y < sh; y++) {
      const row = ((y / k) | 0) * b.w;
      let d = ((oy + y) * this.w + ox) * 4;
      for (let x = 0; x < sw; x++, d += 4) {
        const s = (row + ((x / k) | 0)) * 4;
        out[d] = src[s]; out[d + 1] = src[s + 1]; out[d + 2] = src[s + 2]; out[d + 3] = src[s + 3];
      }
    }
    return out;
  }
}

export class AtlasAnim extends Base {
  constructor(img, frames, pick = null) {
    super();
    this.img = img;
    this.all = frames;
    this.fr = pick ? pick.map(i => frames[i]).filter(Boolean) : frames;
    this._src = pick ? pick.filter(i => frames[i]) : null;
    if (!this.fr.length) { this.fr = frames; this._src = null; }
    this.w = Math.max(...frames.map(f => f.sw));
    this.h = Math.max(...frames.map(f => f.sh));
    this.count = this.fr.length;
  }
  rgba(i) {
    const f = this.fr[i];
    if (f.empty || !f.w || !f.h) return new Uint8ClampedArray(this.w * this.h * 4);
    let part;
    if (f.rotated) {
      // 아틀라스에 시계 방향 90도로 돌려 저장된 것 → 되돌리기
      const rw = f.h, rh = f.w;
      const src = crop(this.img.data, this.img.w, this.img.h, f.x, f.y, rw, rh);
      part = new Uint8ClampedArray(f.w * f.h * 4);
      for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
        const nx = y, ny = rw - 1 - x;
        part.set(src.subarray((y * rw + x) * 4, (y * rw + x) * 4 + 4), (ny * f.w + nx) * 4);
      }
    } else part = crop(this.img.data, this.img.w, this.img.h, f.x, f.y, f.w, f.h);
    const out = new Uint8ClampedArray(this.w * this.h * 4);
    blit(out, this.w, this.h, part, f.w, f.h, f.ox, f.oy);
    return out;
  }
  duration(i) { return this.fr[i].dur || null; }
  srcIndex(i) { return this._src ? this._src[i] : i; }
}

// 고친 것 입히기: 효과(adjust.js)와 프레임마다 고친 시간. 원래 애니메이션을 감싸서, 나머지 성질은 그대로 넘긴다.
// edit = { adj, dur: {원본 프레임 번호: ms} }
export class EditedAnim extends Base {
  constructor(base, edit) {
    super();
    this.base = base;
    this.edit = edit || {};
    const s = adjSize(this.edit.adj, base.w, base.h);
    this.w = s.w;
    this.h = s.h;
    this.count = base.count;
    this.active = adjActive(this.edit.adj);
  }
  rgba(i) {
    const d = this.base.rgba(i);
    return this.active ? applyAdjust(d, this.base.w, this.base.h, this.edit.adj) : d;
  }
  srcIndex(i) { return this.base.srcIndex(i); }
  // 직접 고친 시간 (없으면 null)
  customDuration(i) { const d = this.edit.dur && this.edit.dur[this.base.srcIndex(i)]; return d > 0 ? d : null; }
  duration(i) { return this.customDuration(i) || this.base.duration(i); }
  // 시트 보기·줄 고르기 등에서 쓰는 성질은 원래 것 그대로
  get img() { return this.base.img; }
  get cells() { return this.base.cells; }
  get frames() { return this.base.frames; }
  get rows() { return this.base.rows; }
  get cols() { return this.base.cols; }
  get totalCount() { return this.base.totalCount; }
  get doc() { return this.base.doc; }
  get mask() { return this.base.mask; }
  get layout() { return this.base.layout; }
  get names() { return this.base.names; }
  get same() { return this.base.same; }
}

// 아틀라스 글 해석: 프레임 목록 + 태그
export function parseAtlas(text) {
  const t = text.trim();
  if (t.startsWith('{') || t.startsWith('[')) {
    const j = JSON.parse(t);
    // 프레임마다 "시트 안 위치 + 원래 캔버스에서 잘린 여백 + 시간" 이 적힌 manifest (예: PVFX Foundry)
    if (j && Array.isArray(j.source_size) && Array.isArray(j.frames) && j.frames.length && j.frames[0].sheet) {
      const [sw, sh] = j.source_size;
      const frames = j.frames.map((f, i) => {
        const r = f.sheet || {};
        const d = f.duration;
        const dur = d && typeof d === 'object' ? (d.numerator_ms || 0) / (d.denominator || 1) : (typeof d === 'number' ? d : null);
        if (f.visible_bounds === null || !r.width || !r.height) return { name: String(i), x: 0, y: 0, w: 0, h: 0, ox: 0, oy: 0, sw, sh, dur, empty: true };
        const full = r.width === sw && r.height === sh;
        const tb = f.trim_bounds || [0, 0];
        return { name: String(i), x: r.x, y: r.y, w: r.width, h: r.height, rotated: false, ox: full ? 0 : tb[0], oy: full ? 0 : tb[1], sw, sh, dur };
      });
      return { frames, tags: [], loop: j.loop_mode || null, pivot: j.pivot || null };
    }
    let list = [];
    if (Array.isArray(j.frames)) list = j.frames.map(f => ({ name: f.filename || f.name || '', ...f }));
    else if (j.frames && typeof j.frames === 'object') list = Object.entries(j.frames).map(([name, f]) => ({ name, ...f }));
    const frames = list.filter(f => f.frame).map(f => {
      const fr = f.frame, ss = f.spriteSourceSize || { x: 0, y: 0 }, so = f.sourceSize || { w: fr.w, h: fr.h };
      const o = { name: f.name, x: fr.x, y: fr.y, w: fr.w, h: fr.h, rotated: !!f.rotated, ox: ss.x || 0, oy: ss.y || 0, sw: so.w || fr.w, sh: so.h || fr.h, dur: f.duration || null };
      if (Array.isArray(f.boxes)) o.boxes = f.boxes.map(b => ({ type: b.type === 'atk' ? 'atk' : 'hurt', x: +b.x || 0, y: +b.y || 0, w: Math.max(1, +b.w || 1), h: Math.max(1, +b.h || 1) }));
      if (Array.isArray(f.events)) o.events = f.events.map(String);
      if (f.blank) o.empty = true;
      return o;
    });
    const tags = ((j.meta && j.meta.frameTags) || []).map(tg => ({ name: tg.name, from: tg.from, to: tg.to, direction: tg.direction || 'forward' }));
    // 이 툴(AssetSorter)이 내보낸 JSON: 기준점(칸 안 픽셀)도 읽어서 다시 겹칠 때 자리를 맞춤
    const meta = j.meta || {};
    const origin = meta.app === 'AssetSorter' && meta.origin && Number.isFinite(+meta.origin.x) ? { x: +meta.origin.x, y: +meta.origin.y } : null;
    return { frames, tags, origin, loop: meta.app === 'AssetSorter' ? meta.loop || null : undefined };
  }
  // Sparrow / Starling XML
  const doc = new DOMParser().parseFromString(t, 'application/xml');
  const frames = [...doc.querySelectorAll('SubTexture')].map(e => {
    const n = k => parseInt(e.getAttribute(k) || '0', 10);
    const w = n('width'), hh = n('height');
    const fw = e.hasAttribute('frameWidth') ? n('frameWidth') : w;
    const fh = e.hasAttribute('frameHeight') ? n('frameHeight') : hh;
    return { name: e.getAttribute('name') || '', x: n('x'), y: n('y'), w, h: hh, rotated: e.getAttribute('rotated') === 'true', ox: -n('frameX'), oy: -n('frameY'), sw: fw, sh: fh, dur: null };
  });
  return { frames, tags: [] };
}
