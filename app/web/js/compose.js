// 겹치기: 여러 애니메이션·그림을 한 타임라인에 줄(레이어)로 겹쳐서 새 애니메이션을 만든다.
//  - 겹치기(comp) = 줄(track) 여러 개. 위 줄이 앞에 그려진다.
//  - 줄 = 조각(clip) 여러 개. 조각 = 애니메이션 하나(또는 그림 한 장)를 정한 시각에 한 번(또는 여러 번) 재생.
//    조각 사이·앞뒤는 비워 둘 수 있다 (그 시간엔 아무것도 안 나옴).
//  - 조각마다 위치(x, y: 기준점에서 몇 픽셀), 크기(배율), 좌우 뒤집기. 줄마다 보이기·잠그기·투명도·섞는 방식.
//  - 다른 팩의 그림도 섞을 수 있다 (조각마다 "어느 팩의 어느 파일, 어느 부분"을 적어 둠).
import { h, debounce, toast, safeName } from './util.js';
import * as api from './api.js';
import { getRGBA } from './images.js';
import { SheetAnim, SeqAnim, AseAnim, DecodedAnim, AtlasAnim, StillAnim, EditedAnim, decodeAnimated, parseAtlas } from './anim.js';
import { AseDoc } from './aseprite.js';
import { crop } from './png.js';
import { objectCrop } from './detect.js';
import { adjActive, adjSize, applyAdjust } from './adjust.js';
import { spriteSheet, gridSheet, keysFromSegments, animClipMulti, guidFor, nativeMeta, prefabMeta, controllerYaml, prefabYaml, yname } from './unity.js';
import { hitAt, atlasJSON, evLabel } from './hitbox.js';

const uid = () => Math.random().toString(36).slice(2, 10);
const r3 = x => Math.round(x * 1000) / 1000;
const secs = ms => (ms / 1000).toFixed(2) + '초';
const MAX_SEGS = 3000;

// ------------------------------------------------------------------ 만들기
export function newComp(name) { return { id: uid(), name, tracks: [], end: null, loop: 'loop', created: Date.now(), updated: Date.now(), v: 1 }; }
export function newTrack(name) { return { id: uid(), name: name || '줄', visible: true, locked: false, opacity: 100, blend: 'normal', clips: [] }; }
export function newClip(src, start = 0) { return { id: uid(), src, start: Math.max(0, Math.round(start)), x: 0, y: 0, scale: 1, flipX: false, repeat: 1, pivot: null, hold: 500 }; }
// 한 장 그림(프레임 1개)은 보이는 시간을 조각마다 정한다 (기본 0.5초)
export const isStill = L => !!L && L.ms.length === 1;
// 조각의 기본 판정 종류: 효과(FX)에서 온 조각은 공격, 그 밖은 피격 (같은 그림을 여러 조각이 같이 읽어도 조각마다)
export const clipHitKind = c => (c.src && c.src.fx ? 'atk' : 'hurt');
// 조각이 실제로 쓰는 프레임 차례: ks = 원래 프레임 번호, ms = 프레임마다 시간 (조각에서 뺀 프레임은 빠지고, 조각에서 고친 시간이 먼저)
export function clipSeq(c, L) {
  if (isStill(L)) { const T = Math.max(10, +c.hold || 500); return { ks: [0], ms: [T], cum: [0, T], total: T }; }
  const skip = c.skip || {}, dur = c.dur || {};
  const ks = [], ms = [];
  for (let k = 0; k < L.ms.length; k++) { if (skip[k]) continue; ks.push(k); ms.push(dur[k] > 0 ? +dur[k] : L.ms[k]); }
  if (!ks.length) { ks.push(0); ms.push(L.ms[0]); }
  const cum = [0];
  for (const d of ms) cum.push(cum[cum.length - 1] + d);
  return { ks, ms, cum, total: cum[cum.length - 1] };
}

// 조각이 가리키는 그림 (같은 그림이면 같은 열쇠 → 한 번만 읽음)
export const srcKey = s => JSON.stringify([s.pack && s.pack.source, s.kind, s.p, s.row ?? null, s.pick || null, s.frames || null, s.box || null, s.files ? s.files.length : 0, s.fps || 12]);

// ------------------------------------------------------------------ 그림 읽기
// ctx: { packId(pack) → Promise<id>, edit(packName, path) → {adj, dur}|null }
export class SourceStore {
  constructor(ctx) { this.ctx = ctx; this.map = new Map(); this.atlas = new Map(); this.ase = new Map(); }
  get(src) { const e = this.map.get(srcKey(src)); return e && e.ready ? e.val : null; }
  error(src) { const e = this.map.get(srcKey(src)); return e && e.err; }
  // 고친 것(시간·효과)이 바뀌었을 때 다시 읽게
  forget(pred = () => true) { for (const [k, e] of [...this.map]) if (!e.val || pred(e.val.src)) this.map.delete(k); }
  load(src) {
    const k = srcKey(src);
    if (!this.map.has(k)) {
      const e = { ready: false, err: null, val: null };
      e.promise = this._load(src).then(v => { e.val = v; e.ready = true; return v; }).catch(err => { e.err = err.message || String(err); e.ready = true; return null; });
      this.map.set(k, e);
    }
    return this.map.get(k).promise;
  }
  async _load(src) {
    const pid = await this.ctx.packId(src.pack);
    const edit = this.ctx.edit(src.pack.name, src.p) || null;
    let anim, atlasFrames = null;
    if (src.kind === 'still' || src.kind === 'object') {
      let img = await getRGBA(pid, src.p);
      // 상자가 옆 오브젝트와 겹치는 오브젝트(cut)는 제 모양대로 잘라 옆 그림이 안 섞이게
      if (src.kind === 'object' && src.box) { const b = src.box; img = { w: b.w, h: b.h, data: src.cut ? objectCrop(img.data, img.w, img.h, { ...b, parts: src.parts }, src.merge ?? 2) : crop(img.data, img.w, img.h, b.x, b.y, b.w, b.h) }; }
      if (src.kind === 'still' && edit && adjActive(edit.adj)) { const s = adjSize(edit.adj, img.w, img.h); img = { w: s.w, h: s.h, data: applyAdjust(img.data, img.w, img.h, edit.adj) }; }
      anim = new StillAnim(img);
    } else {
      let base;
      if (src.kind === 'sheet') base = new SheetAnim(await getRGBA(pid, src.p), src.grid, src.row ?? null);
      else if (src.kind === 'atlas') {
        const ak = pid + '|' + src.atlas;
        if (!this.atlas.has(ak)) this.atlas.set(ak, api.get('/api/text', { pack: pid, path: src.atlas }).then(r => parseAtlas(r.text)));
        const at = await this.atlas.get(ak);
        base = new AtlasAnim(await getRGBA(pid, src.p), at.frames, src.pick || null);
        if (at.frames.some(f => f.boxes || f.events)) atlasFrames = at.frames;
      } else if (src.kind === 'sequence') {
        base = new SeqAnim(await Promise.all(src.files.map(p => getRGBA(pid, p))), src.files.map(p => p.split('/').pop()));
      } else if (src.kind === 'aseprite') {
        const ak = pid + '|' + src.p;
        if (!this.ase.has(ak)) this.ase.set(ak, api.get('/api/ase', { pack: pid, path: src.p }).then(r => new AseDoc(r.ase).init()));
        const doc = await this.ase.get(ak);
        const fr = (src.frames && src.frames.length ? src.frames : [...Array(doc.count).keys()]).filter(f => f < doc.count);
        base = new AseAnim(doc, fr, src.vis && src.vis.length === doc.layers.length ? src.vis : doc.visible);
      } else if (src.kind === 'gif') {
        const bytes = await api.fetchBytes(pid, src.p);
        const fr = await decodeAnimated(bytes, /\.gif$/i.test(src.p) ? 'image/gif' : 'image/png');
        if (fr) base = new DecodedAnim(fr);
        else { const img = await getRGBA(pid, src.p); base = new DecodedAnim([{ ...img, dur: null }]); }
      } else throw new Error('모르는 종류: ' + src.kind);
      const has = edit && (adjActive(edit.adj) || (edit.dur && Object.keys(edit.dur).length));
      anim = has ? new EditedAnim(base, { adj: edit.adj, dur: edit.dur || {} }) : base;
    }
    const fps = src.fps || 12;
    const ms = [...Array(anim.count).keys()].map(k => (anim.customDuration && anim.customDuration(k)) || anim.duration(k) || 1000 / fps);
    const cum = [0];
    for (const d of ms) cum.push(cum[cum.length - 1] + d);
    const imp = atlasFrames ? (k => { const f = atlasFrames[anim.srcIndex(k)]; return f && (f.boxes || f.events) ? f : null; }) : null;
    return { src, anim, ms, cum, total: cum[cum.length - 1], w: anim.w, h: anim.h, pivot: src.pivot || 'center', edit, imp, hitKind: src.fx ? 'atk' : 'hurt' };
  }
}

// ------------------------------------------------------------------ 겹친 모습 (미리보기·내보내기 공용)
// 미리보기 화면(Viewer)이 쓰는 애니메이션 모양: w, h, count, canvas(i), duration(i)
// 프레임 = "아무것도 안 바뀌는 시간 구간". 조각의 프레임이 바뀌거나 조각이 시작·끝나는 시각마다 끊는다.
export class CompAnim {
  constructor(comp, store, prev = null) {
    this.comp = comp;
    this.store = store;
    this._cv = new Map();
    this.layout = null;
    this.minHalf = prev ? prev.half : null;
    this.build();
  }
  pivotOf(c, L) { return c.pivot || L.pivot; }
  // 조각의 그림 자리 (기준점 0,0 에서, 화면 좌표: 오른쪽 +x, 아래 +y)
  clipRect(c, L) {
    const s = c.scale > 0 ? c.scale : 1;
    const w = Math.max(1, Math.round(L.w * s)), hh = Math.max(1, Math.round(L.h * s));
    const pv = this.pivotOf(c, L);
    let ax, ay;
    if (pv && typeof pv === 'object') { ax = Math.round(pv.x * s); ay = Math.round(pv.y * s); } else { ax = Math.round(w / 2); ay = pv === 'bottom' ? hh : Math.round(hh / 2); }
    return { x: Math.round(c.x) - ax, y: Math.round(c.y) - ay, w, h: hh };
  }
  // 조각의 프레임 차례 (만들 때마다 한 번만 셈)
  seq(c, L) {
    if (!this._seq) this._seq = new Map();
    let q = this._seq.get(c);
    if (!q || q.L !== L) { q = { L, v: clipSeq(c, L) }; this._seq.set(c, q); }
    return q.v;
  }
  // 조각 한 번 재생 길이 (한 장 그림은 보이는 시간)
  tot(c, L) { return this.seq(c, L).total; }
  clipLen(c) { const L = this.store.get(c.src); return L ? this.tot(c, L) * Math.max(1, c.repeat | 0) : 0; }
  build() {
    const comp = this.comp;
    const bounds = new Set([0]);
    let maxEnd = 0, hx = 16, hy = 16;
    for (const tr of comp.tracks) for (const c of tr.clips) {
      const L = this.store.get(c.src);
      if (!L) continue;
      const rep = Math.max(1, c.repeat | 0), T = this.tot(c, L), end = c.start + T * rep;
      maxEnd = Math.max(maxEnd, end);
      const r = this.clipRect(c, L);
      hx = Math.max(hx, Math.abs(r.x), Math.abs(r.x + r.w));
      hy = Math.max(hy, Math.abs(r.y), Math.abs(r.y + r.h));
      if (!tr.visible) continue;
      const sq = this.seq(c, L);
      if (sq.ks.length * rep < 5000) for (let q = 0; q < rep; q++) for (let j = 0; j < sq.ks.length; j++) bounds.add(r3(c.start + q * T + sq.cum[j]));
      bounds.add(r3(end));
    }
    this.autoEnd = maxEnd;
    this.end = comp.end > 0 ? comp.end : (maxEnd || 1000);
    let b = [...bounds].filter(t => t >= 0 && t < this.end - 0.01).sort((a, x) => a - x);
    b = b.filter((t, i) => i === 0 || t - b[i - 1] >= 0.5); // 0.5ms 보다 짧은 구간은 합침
    if (b.length > MAX_SEGS) b = b.slice(0, MAX_SEGS);
    this.segs = b.map((t, i) => ({ t, d: (i + 1 < b.length ? b[i + 1] : this.end) - t }));
    this.count = this.segs.length;
    // 판 크기: 기준점이 가운데, 조각이 다 들어가게 (끄는 중에 판이 줄어 화면이 흔들리지 않게 커지기만 함)
    const pad = 8;
    let half = { x: Math.ceil((hx + pad) / 8) * 8, y: Math.ceil((hy + pad) / 8) * 8 };
    if (this.minHalf) half = { x: Math.max(half.x, this.minHalf.x), y: Math.max(half.y, this.minHalf.y) };
    this.half = half;
    this.w = half.x * 2;
    this.h = half.y * 2;
    this.ox = half.x;
    this.oy = half.y;
  }
  // 시각 t 에 조각이 보여 줄 프레임: {j: 조각 안 차례, k: 원래 프레임 번호, q: 몇 번째 반복, t0: 그 프레임 시작 시각} 또는 null
  slotAt(c, L, t) {
    const rep = Math.max(1, c.repeat | 0), sq = this.seq(c, L), T = sq.total;
    const local = t - c.start;
    if (local < 0 || local >= T * rep || !T) return null;
    const q = Math.floor(local / T), lt = local - q * T;
    let lo = 0, hi = sq.ks.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (sq.cum[m] <= lt) lo = m; else hi = m - 1; }
    return { j: lo, k: sq.ks[lo], q, t0: c.start + q * T + sq.cum[lo] };
  }
  // 시각 t 에 조각이 보여 줄 원래 프레임 번호 (안 보이면 -1)
  frameAt(c, L, t) { const s = this.slotAt(c, L, t); return s ? s.k : -1; }
  segMid(i) { const s = this.segs[i]; return s ? s.t + s.d / 2 : 0; }
  // 구간 i 의 판정 {boxes: [기준점 기준 화면 좌표], events}. 줄의 "판정" 이 공격/피격이면 그 줄 상자를 그 종류로, 없음이면 뺌.
  hitSeg(i) {
    const out = { boxes: [], events: [] };
    const sg = this.segs[i];
    if (!sg) return out;
    const tm = this.segMid(i);
    for (const tr of this.comp.tracks) {
      if (!tr.visible || tr.hit === 'none') continue;
      for (const c of tr.clips) {
        const L = this.store.get(c.src);
        if (!L) continue;
        const sl = this.slotAt(c, L, tm);
        if (!sl) continue;
        const force = tr.hit === 'atk' || tr.hit === 'hurt' ? tr.hit : null;
        const hh = hitAt(L.edit, L.anim, sl.k, force || clipHitKind(c), force ? null : L.imp);
        const r = this.clipRect(c, L), sx = r.w / L.w, sy = r.h / L.h;
        for (const b of hh.boxes) {
          const bx = c.flipX ? L.w - (b.x + b.w) : b.x;
          out.boxes.push({ type: force || b.type, x: Math.round(r.x + bx * sx), y: Math.round(r.y + b.y * sy), w: Math.max(1, Math.round(b.w * sx)), h: Math.max(1, Math.round(b.h * sy)) });
        }
        if (sl.t0 >= sg.t - 0.5 && sl.t0 < sg.t + 0.5) for (const e of hh.events) if (!out.events.includes(e)) out.events.push(e);
      }
    }
    return out;
  }
  indexAt(t) {
    let lo = 0, hi = this.count - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.segs[m].t <= t + 1e-6) lo = m; else hi = m - 1; }
    return lo;
  }
  // 시각 t 에 보이는 조각들 (앞 → 뒤 차례)
  activeAt(t, all = false) {
    const out = [];
    this.comp.tracks.forEach((tr, ti) => {
      if (!tr.visible && !all) return;
      for (let i = tr.clips.length - 1; i >= 0; i--) {
        const c = tr.clips[i], L = this.store.get(c.src);
        if (!L) continue;
        const k = this.frameAt(c, L, t);
        if (k >= 0) out.push({ tr, ti, c, L, k, r: this.clipRect(c, L) });
      }
    });
    return out;
  }
  drawAt(g, t, ox, oy) {
    g.imageSmoothingEnabled = false;
    const tracks = this.comp.tracks;
    for (let ti = tracks.length - 1; ti >= 0; ti--) {
      const tr = tracks[ti];
      if (!tr.visible) continue;
      g.globalAlpha = Math.max(0, Math.min(100, tr.opacity ?? 100)) / 100;
      g.globalCompositeOperation = tr.blend === 'add' ? 'lighter' : 'source-over';
      for (const c of tr.clips) {
        const L = this.store.get(c.src);
        if (!L) continue;
        const k = this.frameAt(c, L, t);
        if (k < 0) continue;
        const r = this.clipRect(c, L);
        const src = L.anim.canvas(k);
        if (c.flipX) { g.save(); g.translate(ox + r.x + r.w, oy + r.y); g.scale(-1, 1); g.drawImage(src, 0, 0, r.w, r.h); g.restore(); } else g.drawImage(src, ox + r.x, oy + r.y, r.w, r.h);
      }
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }
  canvas(i) {
    if (this._cv.has(i)) return this._cv.get(i);
    const c = document.createElement('canvas');
    c.width = this.w; c.height = this.h;
    this.drawAt(c.getContext('2d'), this.segMid(i), this.ox, this.oy);
    if (this._cv.size > 300) this._cv.clear();
    this._cv.set(i, c);
    return c;
  }
  rgba(i) { return this.canvas(i).getContext('2d').getImageData(0, 0, this.w, this.h).data; }
  duration(i) { return this.segs[i] ? this.segs[i].d : 100; }
  srcIndex(i) { return i; }
  reset() { this._cv.clear(); }
}

// ------------------------------------------------------------------ 내보내기 재료
const fnv = d => { let x = 2166136261; for (let i = 0; i < d.length; i += 3) { x ^= d[i]; x = Math.imul(x, 16777619); } return (x >>> 0).toString(16) + ':' + d.length; };
const isBlank = d => { for (let i = 3; i < d.length; i += 4) if (d[i]) return false; return true; };

// 한 장으로 합치기: 모든 구간의 그림을 같은 크기(보이는 부분만 꼭 맞게)로 자르고, 같은 그림은 하나로.
export function flattenComp(ca) {
  // 1번째: 보이는 부분 상자 재기 (그림은 들고 있지 않음 → 긴 애니메이션도 메모리 적게)
  let x0 = ca.w, y0 = ca.h, x1 = -1, y1 = -1;
  for (let i = 0; i < ca.count; i++) {
    const d = ca.rgba(i);
    ca.reset();
    for (let y = 0; y < ca.h; y++) {
      const row = y * ca.w * 4;
      for (let x = 0; x < ca.w; x++) if (d[row + x * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  ca.reset();
  if (x1 < 0) return { w: 0, h: 0, frames: [], seq: ca.segs.map(s => ({ t: s.t, d: s.d, f: -1 })), origin: { x: 0, y: 0 }, end: ca.end };
  const w = x1 - x0 + 1, hh = y1 - y0 + 1;
  // 2번째: 잘라서 같은 그림은 하나로
  const uniq = new Map(), frames = [];
  const seq = ca.segs.map((s, i) => {
    const d = crop(ca.rgba(i), ca.w, ca.h, x0, y0, w, hh);
    ca.reset();
    if (isBlank(d)) return { t: s.t, d: s.d, f: -1 };
    const k = fnv(d);
    if (!uniq.has(k)) { uniq.set(k, frames.length); frames.push(d); }
    return { t: s.t, d: s.d, f: uniq.get(k) };
  });
  return { w, h: hh, frames, seq, origin: { x: ca.ox - x0, y: ca.oy - y0 }, end: ca.end };
}

// 줄 나눈 그대로: 줄마다 쓰는 그림(크기·뒤집기 넣은 것)과 구간마다 어느 그림인지. 같은 줄에서 겹친 조각은 뒤에 있는 조각.
export function layerParts(ca) {
  const out = [];
  const used = new Set();
  ca.comp.tracks.forEach((tr, ti) => {
    if (!tr.visible) return;
    const map = new Map(), frames = [];
    let overlap = false;
    const seq = ca.segs.map((s, i) => {
      const t = ca.segMid(i);
      let hit = null, n = 0;
      for (const c of tr.clips) {
        const L = ca.store.get(c.src);
        if (!L) continue;
        const k = ca.frameAt(c, L, t);
        if (k >= 0) { hit = { c, L, k }; n++; }
      }
      if (n > 1) overlap = true;
      if (!hit) return -1;
      const key = hit.c.id + '|' + hit.k;
      if (!map.has(key)) {
        const r = ca.clipRect(hit.c, hit.L);
        const cv = document.createElement('canvas');
        cv.width = r.w; cv.height = r.h;
        const g = cv.getContext('2d');
        g.imageSmoothingEnabled = false;
        if (hit.c.flipX) { g.translate(r.w, 0); g.scale(-1, 1); }
        g.drawImage(hit.L.anim.canvas(hit.k), 0, 0, r.w, r.h);
        map.set(key, frames.length);
        frames.push({ w: r.w, h: r.h, data: g.getImageData(0, 0, r.w, r.h).data, pivot: { x: -r.x / r.w, y: (r.h + r.y) / r.h } });
      }
      return map.get(key);
    });
    const nm = yname(safeName(tr.name || `줄${ti + 1}`));
    let q = nm, n2 = 2;
    while (used.has(q.toLowerCase())) q = `${nm}_${n2++}`;
    used.add(q.toLowerCase());
    out.push({ tr, ti, name: q, frames, seq, overlap });
  });
  return out;
}

// 겹치기 파일 쓰기. io: {writePNG(dst,w,h,data), writeText(dst,text), seed, tick(msg)}
// what: {flat: 한 장으로 합친 애니메이션, layers: 줄 나눈 프리팹, folderExtras: 프레임 PNG·json (폴더로 내보낼 때)}
export async function writeComp(ca, opts, io) {
  const comp = ca.comp;
  const base = opts.prefix || '';
  const nm = safeName(comp.name || '겹치기').replace(/\s+/g, '_');
  const ppu = opts.ppu || 100;
  const loop = (comp.loop || 'loop') !== 'once';
  const notes = [];
  const files = [];
  if (opts.flat) {
    io.tick('한 장으로 합치는 중…');
    const F = flattenComp(ca);
    if (!F.frames.length) notes.push('보이는 그림이 하나도 없어서 합친 애니메이션은 안 만들었어요.');
    else {
      const dir = base;
      const pivot = { x: F.origin.x / F.w, y: (F.h - F.origin.y) / F.h };
      // 빈 시간이 있으면 투명한 칸 하나를 시트 끝에 (JSON 에서 그 구간이 가리킬 칸. 유니티 .anim 에서는 스프라이트 None)
      const blankAt = F.seq.some(s => s.f < 0) ? F.frames.length : -1;
      const cells = blankAt >= 0 ? [...F.frames, new Uint8ClampedArray(F.w * F.h * 4)] : F.frames;
      const sh = await gridSheet({ seed: `${io.seed}|${dir}${nm}`, frames: cells, w: F.w, h: F.h, names: cells.map((_, k) => (k === blankAt ? `${nm}_blank` : `${nm}_${k}`)), pivot, ppu });
      await io.writePNG(`${dir}${nm}.png`, sh.png.w, sh.png.h, sh.png.data);
      await io.writeText(`${dir}${nm}.png.meta`, sh.meta);
      // 구간마다 판정·이벤트 (기준점 기준 → 칸 왼쪽 위 기준)
      const hits = ca.segs.map((_, i) => ca.hitSeg(i));
      const entries = F.seq.map((sq, i) => ({
        rect: sh.rects[sq.f >= 0 ? sq.f : blankAt], ms: sq.d, blank: sq.f < 0,
        boxes: (hits[i] ? hits[i].boxes : []).map(b => ({ type: b.type, x: b.x + F.origin.x, y: b.y + F.origin.y, w: b.w, h: b.h })),
        events: hits[i] ? hits[i].events : [],
      }));
      const json = atlasJSON({ name: nm, image: `${nm}.png`, sheetW: sh.png.w, sheetH: sh.png.h, frameW: F.w, frameH: F.h, entries, origin: F.origin, loop: comp.loop || 'loop' });
      json.meta.composition = comp.name;
      await io.writeText(`${dir}${nm}.json`, JSON.stringify(json, null, 1));
      const keys = keysFromSegments(F.seq.map(s => ({ t: s.t, ref: s.f >= 0 ? sh.refs[s.f] : null })), F.end);
      const events = opts.unityEvents ? entries.flatMap((e, i) => e.events.map(name => ({ t: F.seq[i].t / 1000, name }))) : null;
      const clipGuid = await guidFor(`${io.seed}|${dir}${nm}.anim`);
      await io.writeText(`${dir}${nm}.anim`, animClipMulti({ name: nm, curves: [{ path: '', keys }], stop: F.end / 1000, loop, events }));
      await io.writeText(`${dir}${nm}.anim.meta`, nativeMeta(clipGuid, 7400000));
      files.push(`${dir}${nm}.png`, `${dir}${nm}.json`, `${dir}${nm}.anim`);
      if (blankAt >= 0) notes.push('빈 시간(아무것도 안 나오는 구간)은 유니티에서 스프라이트를 비워서(None) 안 보이게 했어요. JSON 에서는 투명한 칸을 가리켜요.');
      const nev = entries.reduce((n, e) => n + e.events.length, 0), nbox = entries.reduce((n, e) => n + e.boxes.length, 0);
      notes.push(`${nm}.json 에 프레임 ${entries.length}개(시간 포함)·판정 상자 ${nbox}개·이벤트 ${nev}개·기준점을 적었어요. 이 폴더를 이 툴에서 다시 열면 그대로 한 애니메이션이 되고, 겹치기에 넣으면 기준점·판정까지 따라와요.` + (nev && !opts.unityEvents ? ' (유니티 .anim 이벤트는 꺼 둠)' : ''));
    }
  }
  if (opts.layers) {
    io.tick('줄 나눈 프리팹 만드는 중…');
    const parts = layerParts(ca).filter(p => p.frames.length);
    if (!parts.length) notes.push('보이는 줄에 그림이 없어서 프리팹은 안 만들었어요.');
    else {
      const dir = base + `${nm}_layers/`;
      const curves = [], children = [];
      for (const p of parts) {
        const sh = await spriteSheet({ seed: `${io.seed}|${dir}${p.name}`, frames: p.frames.map((f, k) => ({ ...f, name: `${p.name}_${k}` })), ppu });
        await io.writePNG(`${dir}${p.name}.png`, sh.png.w, sh.png.h, sh.png.data);
        await io.writeText(`${dir}${p.name}.png.meta`, sh.meta);
        curves.push({ path: p.name, keys: keysFromSegments(ca.segs.map((s, i) => ({ t: s.t, ref: p.seq[i] >= 0 ? sh.refs[p.seq[i]] : null })), ca.end) });
        const first = p.seq.find(x => x >= 0);
        children.push({ name: p.name, sprite: first >= 0 ? sh.refs[first] : null, order: parts.length - 1 - parts.indexOf(p), alpha: Math.max(0, Math.min(100, p.tr.opacity ?? 100)) / 100 });
        if (p.overlap) notes.push(`"${p.tr.name}" 줄은 조각끼리 시간이 겹쳐서, 프리팹에서는 겹친 동안 나중에 넣은 조각(앞에 그려지는 것)만 보여요. 둘 다 보이게 하려면 한 조각을 다른 줄로 옮기세요.`);
        if (p.tr.blend === 'add') notes.push(`"${p.tr.name}" 줄의 "더하기" 섞기는 프리팹에 안 들어가요 (유니티에서 그 자식에 더하기 재질을 넣어 주세요). 합친 애니메이션에는 들어가요.`);
        io.tick(`"${p.tr.name}" 줄 만드는 중…`);
      }
      const clipGuid = await guidFor(`${io.seed}|${dir}${nm}.anim`);
      const ctrlGuid = await guidFor(`${io.seed}|${dir}${nm}.controller`);
      const pfGuid = await guidFor(`${io.seed}|${dir}${nm}.prefab`);
      await io.writeText(`${dir}${nm}.anim`, animClipMulti({ name: nm, curves, stop: ca.end / 1000, loop }));
      await io.writeText(`${dir}${nm}.anim.meta`, nativeMeta(clipGuid, 7400000));
      await io.writeText(`${dir}${nm}.controller`, controllerYaml({ name: nm, clipGuid }));
      await io.writeText(`${dir}${nm}.controller.meta`, nativeMeta(ctrlGuid, 9100000));
      await io.writeText(`${dir}${nm}.prefab`, prefabYaml({ name: nm, controllerGuid: ctrlGuid, children }));
      await io.writeText(`${dir}${nm}.prefab.meta`, prefabMeta(pfGuid));
      files.push(`${dir}${nm}.prefab`);
    }
  }
  return { notes, files };
}

// ------------------------------------------------------------------ 화면: 타임라인 + 오른쪽 칸 + 미리보기 끌기
// deps: { viewer, film, refreshPanel(), saveComps(), comps() → {id: comp}, itemParts(itemId) → Promise<[{label, src}]>,
//         openSource(src), exportDialog(), packCtx }
export class Composer {
  constructor(deps) {
    this.d = deps;
    this.store = new SourceStore(deps.packCtx);
    this.comp = null;
    this.anim = null;
    this.sel = { track: null, clip: null };
    this.sc = +(localStorage.getItem('assetsorter.compScale') || 0.6); // 1ms 당 화면 픽셀 (보통 타임라인과 같게: 83ms = 50px)
    this.seekT = null;
    this.save = debounce(() => this.d.saveComps(), 600);
    this.undoStack = [];
    this.redoStack = [];
    this._snap = null;
  }
  // --- 되돌리기 (Ctrl+Z / Ctrl+Y) ---
  resetHistory() { this.undoStack = []; this.redoStack = []; this._snap = this.comp ? JSON.stringify({ ...this.comp, updated: 0 }) : null; }
  restore(json) {
    const snap = JSON.parse(json);
    for (const k of Object.keys(this.comp)) delete this.comp[k];
    Object.assign(this.comp, snap);
    this._snap = json;
    if (!this.findClip()) this.sel.clip = null;
    if (!this.selTrack()) this.sel.track = null;
    this.comp.updated = Date.now();
    this.save();
    this.rebuild(true);
  }
  undo() { if (!this.undoStack.length) return false; this.redoStack.push(JSON.stringify({ ...this.comp, updated: 0 })); this.restore(this.undoStack.pop()); return true; }
  redo() { if (!this.redoStack.length) return false; this.undoStack.push(JSON.stringify({ ...this.comp, updated: 0 })); this.restore(this.redoStack.pop()); return true; }

  // --- 겹치기 고르기 ---
  list() { return Object.values(this.d.comps()).sort((a, b) => (b.updated || 0) - (a.updated || 0)); }
  ensureComp() {
    if (this.comp) return this.comp;
    const all = this.d.comps();
    const last = localStorage.getItem('assetsorter.lastComp');
    this.comp = all[last] || this.list()[0] || null;
    if (!this.comp) this.createComp();
    return this.comp;
  }
  createComp(name) {
    const all = this.d.comps();
    let n = Object.keys(all).length + 1;
    while (Object.values(all).some(c => c.name === `겹치기 ${n}`)) n++;
    const c = newComp(name || `겹치기 ${n}`);
    all[c.id] = c;
    this.comp = c;
    this.sel = { track: null, clip: null };
    localStorage.setItem('assetsorter.lastComp', c.id);
    this.save();
    this.resetHistory();
    return c;
  }
  async openComp(id) {
    const c = this.d.comps()[id];
    if (!c) return;
    this.comp = c;
    this.anim = null;
    this.sel = { track: null, clip: null };
    localStorage.setItem('assetsorter.lastComp', c.id);
    this.resetHistory();
    await this.show();
  }
  // 지금 겹치기의 모든 그림을 읽고 화면에
  async show() {
    this.ensureComp();
    if (this._snap === null) this.resetHistory();
    const v = this.d.viewer;
    v.stop();
    // 예전에 넣은 조각은 효과인지(판정 종류) 모를 수 있어서, 지금 열린 팩에 그 파일이 있으면 채워 둠
    for (const t of this.comp.tracks) for (const c of t.clips) if (c.src.fx === undefined && this.d.fxOf) { const v = this.d.fxOf(c.src); if (v !== undefined) c.src.fx = v; }
    const srcs = this.comp.tracks.flatMap(t => t.clips.map(c => c.src));
    if (srcs.some(s => !this.store.get(s) && !this.store.error(s))) {
      this.d.film.textContent = '';
      this.d.film.append(h('div.muted', { style: { padding: '12px' } }, '겹친 그림들을 읽는 중…'));
      await Promise.all(srcs.map(s => this.store.load(s)));
      const bad = srcs.filter(s => this.store.error(s));
      if (bad.length) toast(`못 읽은 조각 ${bad.length}개: ${this.store.error(bad[0])}`, 'err', 7000);
    }
    this.rebuild(false);
  }
  // 고친 뒤 다시 그리기 (keep: 재생 위치 유지)
  rebuild(keep = true) {
    const v = this.d.viewer;
    const t = keep && this.anim ? this.curT() : 0;
    // 판 크기는 조각에 꼭 맞게 다시 잼 (기준점이 늘 판 가운데라 크기가 바뀌어도 화면 속 기준점 자리는 그대로)
    this.anim = new CompAnim(this.comp, this.store, null);
    v.useFileTiming = true;
    if (keep && v.anim instanceof CompAnim) {
      v.updateAnim(this.anim, null, null);
      v.frame = this.anim.indexAt(t);
      v.draw();
    } else {
      this.seekT = null;
      v.setContent({ anim: this.anim, mode: 'anim' });
    }
    this.hookViewer();
    this.renderTimeline();
    this.d.refreshPanel();
  }
  changed() {
    this.comp.updated = Date.now();
    const now = JSON.stringify({ ...this.comp, updated: 0 });
    if (this._snap && this._snap !== now) {
      this.undoStack.push(this._snap);
      if (this.undoStack.length > 100) this.undoStack.shift();
      this.redoStack = [];
    }
    this._snap = now;
    this.save();
    this.rebuild(true);
  }

  // --- 넣기 ---
  async addSrc(src, { trackId = null, t = null, props = null } = {}) {
    this.ensureComp();
    const L = await this.store.load(src);
    if (!L) { toast('그림을 못 읽었어요: ' + this.store.error(src), 'err', 6000); return null; }
    const start = t ?? 0;
    const c = newClip(src, start);
    if (props) Object.assign(c, JSON.parse(JSON.stringify(props)));
    let tr = trackId && this.comp.tracks.find(x => x.id === trackId);
    if (tr && tr.locked) tr = null;
    if (!tr) { tr = newTrack(src.label || '줄'); this.comp.tracks.unshift(tr); }
    tr.clips.push(c);
    this.sel = { track: tr.id, clip: c.id };
    this.changed();
    return c;
  }
  findClip(id = this.sel.clip) {
    for (const tr of (this.comp ? this.comp.tracks : [])) { const c = tr.clips.find(x => x.id === id); if (c) return { tr, c }; }
    return null;
  }
  selTrack() { return this.comp && this.comp.tracks.find(t => t.id === this.sel.track) || null; }
  select(trackId, clipId = null, render = true) {
    this.sel = { track: trackId, clip: clipId };
    if (!render) return;
    this.d.film.querySelectorAll('.cp-clip.on').forEach(e => e.classList.remove('on'));
    this.d.film.querySelectorAll('.cp-row.on').forEach(e => e.classList.remove('on'));
    if (clipId) { const e = this.d.film.querySelector(`.cp-clip[data-id="${clipId}"]`); if (e) e.classList.add('on'); }
    if (trackId) { const e = this.d.film.querySelector(`.cp-row[data-id="${trackId}"]`); if (e) e.classList.add('on'); }
    this.d.viewer.draw();
    this.d.refreshPanel();
  }
  removeClip(id) {
    const f = this.findClip(id);
    if (!f) return;
    f.tr.clips = f.tr.clips.filter(x => x !== f.c);
    if (this.sel.clip === id) this.sel.clip = null;
    this.changed();
  }
  dupClip(id) {
    const f = this.findClip(id);
    if (!f) return;
    const c = { ...JSON.parse(JSON.stringify(f.c)), id: uid() };
    c.start = Math.round(f.c.start + this.anim.clipLen(f.c));
    f.tr.clips.push(c);
    this.sel = { track: f.tr.id, clip: c.id };
    this.changed();
  }

  // --- 재생 위치 ---
  curT() { const a = this.anim; if (!a) return 0; if (this.seekT !== null) return this.seekT; const s = a.segs[this.d.viewer.frame]; return s ? s.t : 0; }
  seek(t) {
    const a = this.anim;
    if (!a) return;
    t = Math.max(0, Math.min(a.end - 0.01, t));
    this.d.viewer.stop();
    this.seekT = t;
    this.d.viewer.setFrame(a.indexAt(t));
    this.updatePlayhead();
  }
  onFrame() { if (this.d.viewer.playing) this.seekT = null; this.updatePlayhead(); }
  updatePlayhead() {
    const ph = this.d.film.querySelector('.cp-playhead');
    if (!ph || !this.anim) return;
    const t = this.curT();
    ph.style.left = (TH_W + t * this.sc) + 'px';
    const lab = this.d.film.querySelector('.cp-time');
    if (lab) lab.textContent = `${secs(t)} / ${secs(this.anim.end)}`;
    // 지금 재생 위치에 있는 프레임 칸에 표시
    this.d.film.querySelectorAll('.cp-fr.now').forEach(e => e.classList.remove('now'));
    for (const e of this.d.film.querySelectorAll('.cp-fr')) {
      const t0 = +e.dataset.t;
      if (t0 <= t + 0.01 && t + 0.01 < t0 + +e.dataset.d) e.classList.add('now');
    }
    const fl = document.getElementById('cpFrameList');
    if (fl) {
      const f = this.findClip(), L = f && this.store.get(f.c.src);
      const s2 = L ? this.anim.slotAt(f.c, L, t + 0.01) : null;
      fl.querySelectorAll('.cp-frow.now').forEach(e => e.classList.remove('now'));
      if (s2) { const r = fl.querySelector(`.cp-frow[data-k="${s2.k}"]`); if (r) r.classList.add('now'); }
    }
  }

  // --- 미리보기: 기준점·고른 조각 상자, 끌어서 옮기기 ---
  hookViewer() {
    const v = this.d.viewer;
    v.overlay = (g, r) => this.drawOverlay(g, r);
    v.dragHook = {
      down: p => this.dragDown(p),
      move: p => this.dragMove(p),
      up: () => this.dragUp(),
    };
  }
  unhookViewer() { const v = this.d.viewer; v.overlay = null; v.dragHook = null; }
  drawOverlay(g, r) {
    const a = this.anim;
    if (!a || this.d.viewer.anim !== a) return;
    const dpr = window.devicePixelRatio || 1, z = r.z;
    const X = r.x + a.ox * z, Y = r.y + a.oy * z;
    g.save();
    g.strokeStyle = 'rgba(79,195,247,.8)';
    g.lineWidth = Math.max(1, Math.round(dpr));
    g.beginPath();
    g.moveTo(X - 10 * dpr, Y + 0.5); g.lineTo(X + 10 * dpr, Y + 0.5);
    g.moveTo(X + 0.5, Y - 10 * dpr); g.lineTo(X + 0.5, Y + 10 * dpr);
    g.stroke();
    const f = this.findClip();
    if (f) {
      const L = this.store.get(f.c.src);
      if (L) {
        const cr = a.clipRect(f.c, L);
        const on = a.frameAt(f.c, L, this.curT() + 0.001) >= 0;
        g.setLineDash(on ? [] : [4 * dpr, 4 * dpr]);
        g.strokeStyle = on ? '#ffb02e' : 'rgba(255,176,46,.55)';
        g.lineWidth = Math.max(1, Math.round(1.5 * dpr));
        g.strokeRect(X + cr.x * z - 1, Y + cr.y * z - 1, cr.w * z + 2, cr.h * z + 2);
        g.setLineDash([]);
        const fs = Math.round(11 * dpr);
        g.font = `${fs}px "Segoe UI", sans-serif`;
        const lab = `x ${Math.round(f.c.x)}, y ${Math.round(f.c.y)}` + ((f.c.scale || 1) !== 1 ? ` · ×${f.c.scale}` : '') + (f.c.flipX ? ' · 뒤집음' : '') + (on ? '' : ' · 지금은 안 보임');
        const tw = g.measureText(lab).width + 8 * dpr;
        const ly = Math.max(fs + 6 * dpr, Y + cr.y * z - 4 * dpr);
        g.fillStyle = 'rgba(10,12,20,.85)';
        g.fillRect(X + cr.x * z - 1, ly - fs - 3 * dpr, tw, fs + 6 * dpr);
        g.fillStyle = '#ffd27a';
        g.fillText(lab, X + cr.x * z + 3 * dpr, ly);
      }
    }
    g.restore();
  }
  dragDown(p) {
    const a = this.anim;
    if (!a) return false;
    const px = p.x - a.ox, py = p.y - a.oy, t = this.curT() + 0.001;
    const inside = (c, L) => { const r = a.clipRect(c, L); return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h; };
    let pick = null;
    const f = this.findClip();
    if (f && !f.tr.locked) { const L = this.store.get(f.c.src); if (L && inside(f.c, L)) pick = f; }
    if (!pick) {
      for (const x of a.activeAt(t)) if (!x.tr.locked && inside(x.c, x.L)) { pick = { tr: x.tr, c: x.c }; break; }
    }
    if (!pick) return false;
    if (this.sel.clip !== pick.c.id) this.select(pick.tr.id, pick.c.id);
    this._drag = { c: pick.c, x0: pick.c.x, y0: pick.c.y, p0: p, moved: false };
    return true;
  }
  dragMove(p) {
    const d = this._drag;
    if (!d) return;
    const dx = Math.round(p.x - d.p0.x), dy = Math.round(p.y - d.p0.y);
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 1) return;
    d.moved = true;
    d.c.x = d.x0 + dx;
    d.c.y = d.y0 + dy;
    this.anim.reset();
    this.d.viewer.draw();
    this.syncInputs();
  }
  dragUp() {
    const d = this._drag;
    this._drag = null;
    if (d && d.moved) this.changed();
  }
  nudge(dx, dy) {
    const f = this.findClip();
    if (!f || f.tr.locked) return false;
    f.c.x = Math.round(f.c.x + dx);
    f.c.y = Math.round(f.c.y + dy);
    this.anim.reset();
    this.d.viewer.draw();
    this.syncInputs();
    this.changedSoon();
    return true;
  }
  changedSoon() { clearTimeout(this._soon); this._soon = setTimeout(() => this.changed(), 400); }
  syncInputs() {
    const f = this.findClip();
    if (!f) return;
    for (const k of ['x', 'y']) { const e = document.getElementById('cpIn_' + k); if (e && document.activeElement !== e) e.value = Math.round(f.c[k]); }
  }

  // --- 아래 타임라인 ---
  renderTimeline() {
    const film = this.d.film;
    const a = this.anim, comp = this.comp;
    film.textContent = '';
    film.className = 'film comp';
    const sc = this.sc;
    const span = Math.max(a.end, a.autoEnd, 1000);
    const W = TH_W + span * sc + 240;
    // 머리줄
    const nameIn = h('input.cp-name', { value: comp.name, title: '겹치기 이름 (내보낼 때 파일 이름)' });
    nameIn.addEventListener('change', () => { comp.name = nameIn.value.trim() || comp.name; this.changed(); });
    const endIn = h('input.num', { type: 'number', min: 0, step: 10, value: comp.end > 0 ? Math.round(comp.end) : '', placeholder: `자동 ${Math.round(a.autoEnd)}`, title: '전체 길이 (ms). 비우면 마지막 조각이 끝나는 때. 늘리면 뒤에 빈 시간이 생겨요.', style: { width: '86px' } });
    endIn.addEventListener('change', () => { const v = Math.round(+endIn.value); comp.end = v > 0 ? v : null; this.changed(); });
    const zoom = f => { this.sc = Math.max(0.02, Math.min(3, sc * f)); localStorage.setItem('assetsorter.compScale', this.sc); this.renderTimeline(); };
    film.append(h('div.cp-head',
      h('b', '🎬'), nameIn,
      h('span.cp-time.mono', ''),
      h('span.muted', '길이'), endIn, h('span.muted', 'ms'),
      h('span.tl-zoom', h('button.btn.small', { title: '타임라인 좁게', onclick: () => zoom(1 / 1.5) }, '−'), h('button.btn.small', { title: '타임라인 넓게', onclick: () => zoom(1.5) }, '+')),
      h('button.btn.small', { title: '되돌리기 (Ctrl+Z)', disabled: !this.undoStack.length, onclick: () => this.undo() }, '↶'),
      h('button.btn.small', { title: '다시 하기 (Ctrl+Y)', disabled: !this.redoStack.length, onclick: () => this.redo() }, '↷'),
      h('button.btn.small', { onclick: () => { const tr = newTrack(`줄 ${comp.tracks.length + 1}`); comp.tracks.unshift(tr); this.sel = { track: tr.id, clip: null }; this.changed(); } }, '＋ 빈 줄'),
      h('button.btn.small', { onclick: e => this.compMenu(e) }, '겹치기 ▾'),
      h('span.spacer'),
      h('button.btn.small.primary', { onclick: () => this.d.exportDialog() }, '내보내기…')));
    const body = h('div.cp-body');
    const inner = h('div.cp-inner', { style: { width: W + 'px' } });
    body.append(inner);
    film.append(body);
    // 눈금자
    const ruler = h('div.cp-ruler', { style: { width: (W - TH_W) + 'px' } });
    const step = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find(s => s * sc >= 56) || 10000;
    for (let t = 0; t <= span + step; t += step) ruler.append(h('span.cp-tick', { style: { left: (t * sc) + 'px' } }, t % 1000 === 0 ? `${t / 1000}초` : `${(t / 1000).toFixed(t % 100 ? 2 : 1)}`));
    const endGrip = h('div.cp-endgrip', { style: { left: (a.end * sc) + 'px' }, title: '끌어서 전체 길이 바꾸기 (두 번 누르면 자동)' });
    ruler.append(endGrip);
    inner.append(h('div.cp-rrow', h('div.cp-corner', h('span.muted', `줄 ${comp.tracks.length}개 · 위 줄이 앞`)), ruler));
    const seekFrom = ev => { const b = ruler.getBoundingClientRect(); this.seek((ev.clientX - b.left) / sc); };
    ruler.addEventListener('pointerdown', ev => {
      if (ev.target === endGrip) return;
      ruler.setPointerCapture(ev.pointerId);
      seekFrom(ev);
      const mv = e2 => seekFrom(e2);
      const up = () => { ruler.removeEventListener('pointermove', mv); ruler.removeEventListener('pointerup', up); };
      ruler.addEventListener('pointermove', mv);
      ruler.addEventListener('pointerup', up);
    });
    endGrip.addEventListener('pointerdown', ev => {
      ev.stopPropagation(); ev.preventDefault();
      endGrip.setPointerCapture(ev.pointerId);
      const x0 = ev.clientX, e0 = a.end;
      let v = e0;
      const mv = e2 => { v = Math.max(10, Math.round((e0 + (e2.clientX - x0) / sc) / 10) * 10); endGrip.style.left = (v * sc) + 'px'; endGrip.title = `${v}ms`; };
      const up = () => { endGrip.removeEventListener('pointermove', mv); endGrip.removeEventListener('pointerup', up); if (v !== e0) { comp.end = v; this.changed(); } };
      endGrip.addEventListener('pointermove', mv);
      endGrip.addEventListener('pointerup', up);
    });
    endGrip.addEventListener('dblclick', () => { comp.end = null; this.changed(); });
    // 줄들
    if (!comp.tracks.length) {
      inner.append(h('div.cp-empty', '왼쪽 목록에서 애니메이션·그림을 고르고 오른쪽 "＋ 새 줄로 넣기"를 누르거나, 목록에서 여기로 끌어다 놓으세요.'));
    }
    comp.tracks.forEach((tr, ti) => inner.append(this.trackRow(tr, ti, W)));
    const drop = h('div.cp-droprow', '여기에 놓으면 새 줄로 들어가요');
    this.dropTarget(drop, null);
    inner.append(drop);
    // 재생 위치 선, 끝 뒤 어둡게
    inner.append(h('div.cp-after', { style: { left: (TH_W + a.end * sc) + 'px', width: Math.max(0, W - TH_W - a.end * sc) + 'px' } }));
    inner.append(h('div.cp-playhead'));
    this.updatePlayhead();
  }
  trackRow(tr, ti, W) {
    const comp = this.comp, a = this.anim, sc = this.sc;
    const row = h('div.cp-row' + (this.sel.track === tr.id ? '.on' : '') + (tr.visible ? '' : '.off') + (tr.locked ? '.locked' : ''), { 'data-id': tr.id });
    const eye = h('button.cp-ib' + (tr.visible ? '.on' : ''), { title: tr.visible ? '보이는 중 (누르면 숨김)' : '숨김 (누르면 보임) — 숨긴 줄은 내보내기에도 안 들어가요', onclick: e => { e.stopPropagation(); tr.visible = !tr.visible; this.changed(); } }, tr.visible ? '👁' : '—');
    const lock = h('button.cp-ib' + (tr.locked ? '.on' : ''), { title: tr.locked ? '잠김 (누르면 풂)' : '잠그기 (못 옮기게)', onclick: e => { e.stopPropagation(); tr.locked = !tr.locked; this.changed(); } }, tr.locked ? '🔒' : '🔓');
    const nm = h('span.cp-tname', { title: '두 번 누르면 이름 바꾸기' }, tr.name);
    nm.addEventListener('dblclick', () => { const v = prompt('줄 이름', tr.name); if (v && v.trim()) { tr.name = v.trim(); this.changed(); } });
    const mv = (d, e) => { e.stopPropagation(); const j = ti + d; if (j < 0 || j >= comp.tracks.length) return; comp.tracks.splice(ti, 1); comp.tracks.splice(j, 0, tr); this.changed(); };
    const th = h('div.cp-th', { onclick: () => this.select(tr.id, null) },
      h('div.row', eye, lock, nm),
      h('div.row.cp-tsub',
        h('span.muted', `${tr.opacity ?? 100}%${tr.blend === 'add' ? ' · 더하기' : ''}`),
        h('span.spacer'),
        h('button.cp-ib', { title: '앞으로 (위로)', onclick: e => mv(-1, e) }, '▲'),
        h('button.cp-ib', { title: '뒤로 (아래로)', onclick: e => mv(1, e) }, '▼'),
        h('button.cp-ib', { title: '이 줄 지우기', onclick: e => { e.stopPropagation(); if (tr.clips.length && !confirm(`"${tr.name}" 줄과 안의 조각 ${tr.clips.length}개를 지울까요?`)) return; comp.tracks.splice(ti, 1); this.changed(); } }, '✕')));
    const lane = h('div.cp-lane', { 'data-track': tr.id, style: { width: (W - TH_W) + 'px' } });
    lane.addEventListener('pointerdown', ev => {
      if (ev.target !== lane) return;
      this.select(tr.id, null);
      const b = lane.getBoundingClientRect();
      this.seek((ev.clientX - b.left) / sc);
    });
    this.dropTarget(lane, tr);
    for (const c of tr.clips) lane.append(this.clipBlock(tr, c));
    row.append(th, lane);
    return row;
  }
  clipBlock(tr, c) {
    const a = this.anim, sc = this.sc;
    const L = this.store.get(c.src), err = this.store.error(c.src);
    const rep = Math.max(1, c.repeat | 0);
    const still = isStill(L);
    const len = L ? a.tot(c, L) * rep : 300;
    const blk = h('div.cp-clip' + (this.sel.clip === c.id ? '.on' : '') + (L ? '' : '.bad'), {
      'data-id': c.id, style: { left: (c.start * sc) + 'px', width: Math.max(6, len * sc) + 'px' },
      title: `${c.src.label || ''}${c.src.pack ? ' · ' + c.src.pack.name : ''}\n시작 ${secs(c.start)} · 길이 ${secs(len)}${rep > 1 ? ` (${rep}번 반복)` : ''}\nx ${c.x}, y ${c.y} · 크기 ×${c.scale || 1}${err ? '\n못 읽음: ' + err : ''}`,
    });
    if (L) {
      // 프레임마다 칸: 너비 = 그 프레임 시간, 안에 그 프레임 그림과 번호 (반복이 바뀌는 곳은 주황 선)
      const sq = a.seq(c, L), T = sq.total, n = sq.ks.length * rep;
      const thumbH = 30;
      if (n <= 800) {
        for (let q = 0; q < rep; q++) for (let j = 0; j < sq.ks.length; j++) {
          const k = sq.ks[j], w = sq.ms[j] * sc;
          const fsel = this.frameSel && this.frameSel.clip === c.id ? this.frameSel : null;
          const cell = h('div.cp-fr' + (q > 0 && j === 0 ? '.rep' : '') + (fsel && fsel.k === k ? '.sel' : '') + (fsel && fsel.multi && fsel.ks && fsel.ks.has(k) ? '.pick' : ''), {
            style: { left: ((q * T + sq.cum[j]) * sc) + 'px', width: Math.max(1, w) + 'px' },
            'data-k': k, 'data-t': c.start + q * T + sq.cum[j], 'data-d': sq.ms[j],
            title: `${k + 1}번 프레임 · ${Math.round(sq.ms[j])}ms${c.dur && c.dur[k] ? ' (이 조각에서 고침)' : ''}${q ? ` · ${q + 1}번째 반복` : ''}\n누르면 그 프레임으로, 우클릭 = 프레임 메뉴`,
          });
          if (w >= 12 && n <= 400) {
            const sc2 = Math.min(thumbH / L.h, (w - 3) / L.w);
            if (sc2 > 0) {
              const cv = document.createElement('canvas');
              cv.width = Math.max(1, Math.round(L.w * sc2)); cv.height = Math.max(1, Math.round(L.h * sc2));
              const g = cv.getContext('2d');
              g.imageSmoothingEnabled = false;
              g.drawImage(L.anim.canvas(k), 0, 0, cv.width, cv.height);
              cell.append(cv);
            }
          }
          if (w >= 16) cell.append(h('span.n', k + 1));
          if (tr.hit !== 'none') {
            const ev = hitAt(L.edit, L.anim, k, clipHitKind(c), L.imp).events;
            if (ev.length && w >= 10) cell.append(h('span.tl-ev', { title: ev.map(evLabel).join(', ') }, '▲' + (w >= 40 ? ev.map(evLabel).join('·') : '')));
          }
          blk.append(cell);
        }
      }
    }
    blk.append(h('span.cp-clab', (c.src.label || '?') + (rep > 1 ? ` ×${rep}` : '')));
    const grip = h('div.cp-grip', { title: still ? '끌어서 보이는 시간 바꾸기' : '끌어서 반복 횟수 바꾸기' });
    blk.append(grip);
    blk.addEventListener('pointerdown', ev => {
      if (ev.button !== 0 || ev.target === grip) return;
      ev.stopPropagation();
      const downCell = ev.target.closest && ev.target.closest('.cp-fr');
      const mods = { shift: ev.shiftKey, ctrl: ev.ctrlKey || ev.metaKey };
      const pickFrame = () => { if (downCell) this.pickFrame(c, +downCell.dataset.k, +downCell.dataset.t, mods); };
      if (this.sel.clip !== c.id) this.select(tr.id, c.id);
      if (tr.locked || ((mods.shift || mods.ctrl) && downCell)) { pickFrame(); return; }
      blk.setPointerCapture(ev.pointerId);
      const x0 = ev.clientX, s0 = c.start;
      let ns = s0, moved = false, target = tr;
      const edges = [0, this.curT()];
      for (const t2 of this.comp.tracks) for (const c2 of t2.clips) if (c2 !== c) { edges.push(c2.start, c2.start + a.clipLen(c2)); }
      edges.push(a.end - len);
      const mv = e2 => {
        const dx = e2.clientX - x0;
        if (!moved && Math.abs(dx) < 3 && Math.abs(e2.movementY) < 3) return;
        moved = true;
        ns = Math.max(0, s0 + dx / sc);
        let best = null;
        for (const e of edges) for (const cand of [e, e - len]) if (cand >= 0 && Math.abs(cand - ns) * sc < 7 && (best === null || Math.abs(cand - ns) < Math.abs(best - ns))) best = cand;
        ns = best !== null ? best : Math.round(ns / 10) * 10;
        blk.style.left = (ns * sc) + 'px';
        blk.dataset.tip = secs(ns);
        const el = document.elementFromPoint(e2.clientX, e2.clientY);
        const ln = el && el.closest && el.closest('.cp-lane');
        this.d.film.querySelectorAll('.cp-lane.hot').forEach(x => x.classList.remove('hot'));
        target = tr;
        if (ln && ln.dataset.track !== tr.id) {
          const t2 = this.comp.tracks.find(x => x.id === ln.dataset.track);
          if (t2 && !t2.locked) { target = t2; ln.classList.add('hot'); }
        }
      };
      const up = () => {
        blk.removeEventListener('pointermove', mv);
        blk.removeEventListener('pointerup', up);
        delete blk.dataset.tip;
        this.d.film.querySelectorAll('.cp-lane.hot').forEach(x => x.classList.remove('hot'));
        if (!moved) { pickFrame(); return; }
        c.start = Math.round(ns * 1000) / 1000;
        if (target !== tr) { tr.clips = tr.clips.filter(x => x !== c); target.clips.push(c); this.sel.track = target.id; }
        this.changed();
      };
      blk.addEventListener('pointermove', mv);
      blk.addEventListener('pointerup', up);
    });
    grip.addEventListener('pointerdown', ev => {
      ev.stopPropagation(); ev.preventDefault();
      if (tr.locked || !L) return;
      grip.setPointerCapture(ev.pointerId);
      const x0 = ev.clientX, w0 = len * sc;
      let r = rep, hold = a.tot(c, L);
      const mv = e2 => {
        if (still) { hold = Math.max(10, Math.round((w0 + e2.clientX - x0) / sc / rep / 10) * 10); blk.style.width = Math.max(6, hold * rep * sc) + 'px'; blk.dataset.tip = `${hold}ms`; return; }
        const T1 = a.tot(c, L);
        r = Math.max(1, Math.min(999, Math.round((w0 + e2.clientX - x0) / (T1 * sc)))); blk.style.width = Math.max(6, T1 * r * sc) + 'px'; blk.dataset.tip = `${r}번`;
      };
      const up = () => {
        grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); delete blk.dataset.tip;
        if (still && hold !== a.tot(c, L)) { c.hold = hold; this.changed(); } else if (!still && r !== rep) { c.repeat = r; this.changed(); }
      };
      grip.addEventListener('pointermove', mv);
      grip.addEventListener('pointerup', up);
    });
    blk.addEventListener('contextmenu', ev => {
      ev.preventDefault();
      this.select(tr.id, c.id);
      const cell = ev.target.closest && ev.target.closest('.cp-fr');
      if (cell && L && !still) { this.pickFrame(c, +cell.dataset.k, +cell.dataset.t); this.frameMenu(ev, tr, c, +cell.dataset.k); } else this.clipMenu(ev, tr, c);
    });
    blk.addEventListener('dblclick', () => { if (L) this.seek(c.start); });
    return blk;
  }
  // 목록에서 끌어다 놓기
  dropTarget(el, tr) {
    el.addEventListener('dragover', ev => {
      if (![...ev.dataTransfer.types].includes('text/x-asset-item')) return;
      if (tr && tr.locked) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
      el.classList.add('hot');
    });
    el.addEventListener('dragleave', () => el.classList.remove('hot'));
    el.addEventListener('drop', async ev => {
      const id = ev.dataTransfer.getData('text/x-asset-item');
      el.classList.remove('hot');
      if (!id) return;
      ev.preventDefault();
      ev.stopPropagation();
      const b = el.getBoundingClientRect();
      const t = tr ? Math.max(0, Math.round((ev.clientX - b.left) / this.sc / 10) * 10) : this.curT();
      const parts = await this.d.itemParts(id);
      if (!parts || !parts.length) { toast('이건 겹치기에 넣을 수 없어요 (그림·애니메이션만 돼요)', 'info'); return; }
      await this.addSrc(parts[parts.def || 0].src, { trackId: tr ? tr.id : null, t });
    });
  }
  // 프레임 고르기: 그냥 누르면 하나, Shift = 앞에 고른 데서 여기까지, Ctrl = 하나씩 넣고 빼기.
  // 그 프레임 시작으로 가고, 타임라인 칸·오른쪽 목록에 표시. 여러 개 고르면 Ctrl+C 로 그 프레임만 복사.
  pickFrame(c, k, t, mods = {}) {
    const old = this.frameSel && this.frameSel.clip === c.id ? this.frameSel : null;
    let ks;
    if (mods.shift && old) {
      const L = this.store.get(c.src), order = L ? clipSeq(c, L).ks : [];
      const a = order.indexOf(old.anchor ?? old.k), b = order.indexOf(k);
      ks = new Set(a >= 0 && b >= 0 ? order.slice(Math.min(a, b), Math.max(a, b) + 1) : [k]);
    } else if (mods.ctrl && old) {
      ks = new Set(old.ks || [old.k]);
      if (ks.has(k) && ks.size > 1) ks.delete(k); else ks.add(k);
    } else ks = new Set([k]);
    const multi = (mods.shift || mods.ctrl) ? ks.size > 1 || !!(old && old.multi) : false;
    this.frameSel = { clip: c.id, k, ks, anchor: mods.shift && old ? (old.anchor ?? old.k) : k, multi };
    this.seek(t + 0.01);
    this.paintFrameSel();
    this.d.refreshPanel();
  }
  paintFrameSel() {
    this.d.film.querySelectorAll('.cp-fr.sel, .cp-fr.pick').forEach(e => e.classList.remove('sel', 'pick'));
    const fs = this.frameSel;
    if (!fs) return;
    const blk = this.d.film.querySelector(`.cp-clip[data-id="${fs.clip}"]`);
    if (!blk) return;
    blk.querySelectorAll('.cp-fr').forEach(e => { const k = +e.dataset.k; if (fs.ks && fs.ks.has(k) && fs.multi) e.classList.add('pick'); if (k === fs.k) e.classList.add('sel'); });
  }
  // 여러 프레임을 골랐으면 그 프레임 목록 (고른 조각 안), 아니면 null
  pickedFrames() {
    const fs = this.frameSel, f = this.findClip();
    if (!fs || !fs.multi || !f || f.c.id !== fs.clip || !fs.ks || !fs.ks.size) return null;
    return { c: f.c, tr: f.tr, ks: [...fs.ks] };
  }
  // 고른 프레임들을 이 조각에서 빼기 (Delete)
  dropPicked() {
    const p = this.pickedFrames();
    if (!p) return false;
    const L = this.store.get(p.c.src);
    const left = L ? clipSeq(p.c, L).ks.filter(k => !p.ks.includes(k)) : [];
    if (!left.length) { toast('프레임이 하나는 있어야 해요. 조각을 지우려면 프레임 고르기를 풀고(그냥 누르기) Delete 를 누르세요.', 'info', 4000); return true; }
    p.c.skip = { ...(p.c.skip || {}) };
    for (const k of p.ks) p.c.skip[k] = true;
    this.frameSel = null;
    this.changed();
    toast(`프레임 ${p.ks.length}개를 이 조각에서 뺐어요 (Ctrl+Z 로 되돌리기)`, 'ok', 2500);
    return true;
  }
  // 고른 조각 안에서 프레임 한 칸씩 (d = -1 / +1)
  stepFrame(d) {
    const f = this.findClip();
    if (!f) return false;
    const L = this.store.get(f.c.src);
    if (!L) return false;
    const a = this.anim, sq = a.seq(f.c, L), T = sq.total, rep = Math.max(1, f.c.repeat | 0);
    const now = a.slotAt(f.c, L, this.curT() + 0.01);
    let q = 0, j = 0;
    if (now) { q = now.q; j = now.j + d; if (j < 0) { q--; j = sq.ks.length - 1; } if (j >= sq.ks.length) { q++; j = 0; } }
    if (q < 0) { q = rep - 1; j = sq.ks.length - 1; }
    if (q >= rep) { q = 0; j = 0; }
    this.pickFrame(f.c, sq.ks[j], f.c.start + q * T + sq.cum[j]);
    return true;
  }
  frameMenu(ev, tr, c, k) {
    closeMenus();
    const L = this.store.get(c.src);
    if (!L) return;
    const orig = Math.round(L.ms[k]), cur = Math.round(c.dur && c.dur[k] > 0 ? c.dur[k] : L.ms[k]);
    const setDur = v => { c.dur = { ...(c.dur || {}) }; if (v > 0 && Math.round(v) !== orig) c.dur[k] = Math.round(v); else delete c.dur[k]; this.changed(); };
    const inp = h('input.num', { type: 'number', min: 1, value: cur, style: { width: '70px' } });
    inp.addEventListener('keydown', x => { if (x.key === 'Enter') { closeMenus(); setDur(+inp.value); } });
    const item = (label, fn) => h('div.ctx-item', { onclick: () => { closeMenus(); fn(); } }, label);
    const used = clipSeq(c, L).ks.length;
    const m = h('div.ctx-menu.cp-menu',
      h('div.ctx-title', `${c.src.label || '조각'} · ${k + 1}번 프레임 (지금 ${cur}ms${cur !== orig ? `, 원래 ${orig}ms` : ''})`),
      h('div.row.gap', { style: { padding: '4px 10px' } }, inp, 'ms', h('button.btn.small', { onclick: () => { closeMenus(); setDur(+inp.value); } }, '적용')),
      item('2배로 길게', () => setDur(cur * 2)),
      item('절반으로 짧게', () => setDur(Math.max(1, cur / 2))),
      item(`원래 시간으로 (${orig}ms)`, () => setDur(0)),
      used > 1 ? item('이 프레임 빼기 (이 조각에서만)', () => { c.skip = { ...(c.skip || {}), [k]: true }; this.changed(); }) : null,
      h('div.ctx-sep'),
      item('조각 메뉴…', () => this.clipMenu(ev, tr, c)));
    document.body.append(m);
    placeMenu(m, ev);
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  }
  clipMenu(ev, tr, c) {
    closeMenus();
    const item = (label, fn) => h('div.ctx-item', { onclick: () => { closeMenus(); fn(); } }, label);
    const prevEnd = () => { let e = 0; for (const c2 of tr.clips) if (c2 !== c && c2.start <= c.start) e = Math.max(e, c2.start + this.anim.clipLen(c2)); return e; };
    const m = h('div.ctx-menu.cp-menu',
      h('div.ctx-title', `${c.src.label || '조각'} · 시작 ${secs(c.start)}`),
      item('복제 (바로 뒤에)', () => this.dupClip(c.id)),
      item('복사 (Ctrl+C) → 재생 위치에 붙이기 Ctrl+V', () => this.d.copyClip && this.d.copyClip(false)),
      item('잘라 내기 (Ctrl+X)', () => this.d.copyClip && this.d.copyClip(true)),
      item('재생 위치에서 시작', () => { c.start = Math.round(this.curT()); this.changed(); }),
      item('맨 앞(0초)에서 시작', () => { c.start = 0; this.changed(); }),
      item('앞 조각 끝에 붙이기', () => { c.start = prevEnd(); this.changed(); }),
      item('기준점에 맞추기 (x 0, y 0)', () => { c.x = 0; c.y = 0; this.changed(); }),
      item('좌우 뒤집기', () => { c.flipX = !c.flipX; this.changed(); }),
      h('div.ctx-sep'),
      item('원래 항목 크게 보기', () => this.d.openSource(c.src)),
      item('지우기 (Delete)', () => this.removeClip(c.id)));
    document.body.append(m);
    placeMenu(m, ev);
  }
  compMenu(ev) {
    ev.stopPropagation();
    closeMenus();
    const item = (label, fn, cls = '') => h('div.ctx-item' + cls, { onclick: () => { closeMenus(); fn(); } }, label);
    const m = h('div.ctx-menu.cp-menu', h('div.ctx-title', '겹치기 고르기'));
    for (const c of this.list()) {
      const n = c.tracks.reduce((s, t) => s + t.clips.length, 0);
      m.append(item(`${c === this.comp ? '● ' : ''}${c.name}  (줄 ${c.tracks.length} · 조각 ${n})`, () => this.openComp(c.id)));
    }
    m.append(h('div.ctx-sep'),
      item('＋ 새 겹치기', () => { this.createComp(); this.anim = null; this.show(); }),
      item('이 겹치기 복제', () => { const all = this.d.comps(); const c = JSON.parse(JSON.stringify(this.comp)); c.id = uid(); c.name = this.comp.name + ' 복사'; c.updated = Date.now(); all[c.id] = c; this.save(); this.openComp(c.id); }),
      item('이 겹치기 지우기…', () => {
        if (!confirm(`"${this.comp.name}" 겹치기를 지울까요? (원본 그림은 그대로예요)`)) return;
        const all = this.d.comps();
        delete all[this.comp.id];
        this.comp = null; this.anim = null;
        this.save();
        this.show();
      }));
    document.body.append(m);
    placeMenu(m, ev);
  }

  // --- 오른쪽 칸 ---
  panel(addCard) {
    const out = [];
    const comp = this.ensureComp();
    out.push(h('h2', '🎬 겹치기'));
    if (addCard) out.push(addCard);
    const f = this.findClip();
    if (f) out.push(...this.clipPanel(f.tr, f.c));
    const tr = this.selTrack();
    if (tr) out.push(...this.trackPanel(tr));
    out.push(h('h3', '이 겹치기'));
    const loopSel = h('select', h('option', { value: 'loop', selected: (comp.loop || 'loop') === 'loop' }, '반복'), h('option', { value: 'once', selected: comp.loop === 'once' }, '한 번만'));
    loopSel.addEventListener('change', () => { comp.loop = loopSel.value; this.d.viewer.loop = comp.loop === 'once' ? 'once' : 'loop'; $sel('#tLoop', comp.loop === 'once' ? 'once' : 'loop'); this.changed(); });
    const a = this.anim;
    out.push(h('div.kv', h('label', '이름'), h('span', comp.name),
      h('label', '길이'), h('span', a ? `${secs(a.end)}${comp.end > 0 ? ' (직접 정함)' : ' (자동)'}` : '-'),
      h('label', '판 크기'), h('span', a ? `${a.w}×${a.h} (기준점 가운데)` : '-'),
      h('label', '유니티에서'), loopSel));
    out.push(h('div.note', '파란 십자 = 기준점(0, 0). 미리보기에서 조각을 끌면 옮겨지고, 고른 조각은 화살표 키로 1칸씩(Shift 는 10칸) 움직여요. 빈 곳을 끌면 화면이 움직여요.'));
    out.push(h('div.note', '조각 사이를 띄우면 그 시간엔 아무것도 안 나와요. 끝을 늘리면(눈금자 오른쪽 손잡이·길이 칸) 뒤에 빈 시간이 생겨요.'));
    out.push(h('div.note', '단축키: Ctrl+Z 되돌리기 · Ctrl+Shift+Z(또는 Ctrl+Y) 다시 하기 · Ctrl+C 복사(조각, 또는 목록에서 고른 것) · Ctrl+X 잘라 내기 · Ctrl+V 재생 위치에 붙이기 · Ctrl+D 복제 · Delete 지우기 · , . 프레임 한 칸씩'));
    out.push(h('div.btn-row', h('button.btn.primary', { onclick: () => this.d.exportDialog() }, '내보내기…')));
    return out;
  }
  clipPanel(tr, c) {
    const L = this.store.get(c.src);
    const out = [h('h3', '고른 조각')];
    out.push(h('div.cp-src', h('b', c.src.label || '?'), h('div.muted', `${c.src.pack ? c.src.pack.name : ''} · ${c.src.p}`)));
    if (!L) { out.push(h('div.note.warn', '못 읽었어요: ' + (this.store.error(c.src) || ''))); }
    const numIn = (key, opts = {}) => {
      const e = h('input.num', { id: 'cpIn_' + key, type: 'number', step: opts.step || 1, min: opts.min ?? '', value: c[key] ?? opts.def ?? '', style: { width: opts.w || '80px' } });
      e.addEventListener('change', () => {
        let v = +e.value;
        if (!Number.isFinite(v)) return;
        if (opts.min !== undefined) v = Math.max(opts.min, v);
        if (opts.max !== undefined) v = Math.min(opts.max, v);
        if (opts.int) v = Math.round(v);
        c[key] = v;
        this.changed();
      });
      return e;
    };
    const scaleBtns = h('div.row', { style: { gap: '3px', flexWrap: 'wrap' } }, ...[0.5, 1, 2, 3, 4].map(s => h('button.btn.small' + ((c.scale || 1) === s ? '.on' : ''), { onclick: () => { c.scale = s; this.changed(); } }, `×${s}`)));
    const flip = h('input', { type: 'checkbox', checked: !!c.flipX });
    flip.addEventListener('change', () => { c.flipX = flip.checked; this.changed(); });
    const piv = h('select',
      h('option', { value: '', selected: !c.pivot }, `원래대로 (${L && typeof L.pivot === 'object' ? '파일에 적힌 기준점' : L && L.pivot === 'bottom' ? '발밑' : '가운데'})`),
      h('option', { value: 'bottom', selected: c.pivot === 'bottom' }, '발밑 (아래 가운데)'),
      h('option', { value: 'center', selected: c.pivot === 'center' }, '가운데'));
    piv.addEventListener('change', () => { c.pivot = piv.value || null; this.changed(); });
    out.push(h('div.kv',
      h('label', '시작'), h('div.row.gap', numIn('start', { min: 0, step: 10 }), h('span.muted', 'ms')),
      ...(isStill(L)
        ? [h('label', '보이는 시간'), h('div.row.gap', numIn('hold', { min: 10, step: 10, int: true, def: 500 }), h('span.muted', 'ms (조각 오른쪽 끝을 끌어도 돼요)'))]
        : [h('label', '반복'), h('div.row.gap', numIn('repeat', { min: 1, max: 999, int: true, w: '60px' }), h('span.muted', L ? `번 · 한 번 ${Math.round(clipSeq(c, L).total)}ms, 모두 ${Math.round(clipSeq(c, L).total * Math.max(1, c.repeat | 0))}ms` : '번'))]),
      h('label', '좌표 x'), h('div.row.gap', numIn('x', { int: true }), h('span.muted', '오른쪽 +')),
      h('label', '좌표 y'), h('div.row.gap', numIn('y', { int: true }), h('span.muted', '아래 +')),
      h('label', '크기'), h('div', h('div.row.gap', numIn('scale', { min: 0.05, max: 16, step: 0.25, w: '70px' }), h('span.muted', '배')), scaleBtns),
      h('label', '붙이는 점'), piv,
      h('label', '뒤집기'), h('label.chk', flip, '좌우 뒤집기')));
    out.push(h('div.note', '좌표 = 이 조각의 붙이는 점(발밑 또는 가운데)이 기준점에서 몇 픽셀 떨어졌는지. 크기는 2·3배처럼 정수배가 도트가 고르게 커져요.'));
    if (L && !isStill(L)) out.push(...this.framePanel(c, L));
    out.push(h('div.btn-row',
      h('button.btn.small', { onclick: () => { c.x = 0; c.y = 0; this.changed(); } }, '기준점에 맞추기'),
      h('button.btn.small', { onclick: () => this.dupClip(c.id) }, '복제'),
      h('button.btn.small', { onclick: () => this.d.openSource(c.src) }, '원래 항목 보기'),
      h('button.btn.small', { onclick: () => this.removeClip(c.id) }, '지우기')));
    return out;
  }
  // 고른 조각의 프레임 목록: 넣기 체크, 이 조각에서의 시간(ms), 그림. 누르면 그 프레임으로.
  framePanel(c, L) {
    const sq = clipSeq(c, L);
    const out = [h('h3', `프레임 (${sq.ks.length} / ${L.ms.length} 넣음 · 한 번 ${Math.round(sq.total)}ms)`)];
    out.push(h('div.row.gap', { style: { flexWrap: 'wrap', marginBottom: '4px' } },
      h('button.btn.small', { title: '이전 프레임 (,)', onclick: () => this.stepFrame(-1) }, '◀ 이전'),
      h('button.btn.small', { title: '다음 프레임 (.)', onclick: () => this.stepFrame(1) }, '다음 ▶'),
      h('button.btn.small', { onclick: () => { c.skip = {}; this.changed(); } }, '모두 넣기'),
      h('button.btn.small', { onclick: () => { c.dur = {}; this.changed(); } }, '시간 모두 원래대로')));
    const list = h('div.cp-flist#cpFrameList');
    const n = Math.min(L.ms.length, 200);
    const cur = this.anim ? this.anim.slotAt(c, L, this.curT() + 0.01) : null;
    for (let k = 0; k < n; k++) {
      const on = !(c.skip && c.skip[k]);
      const chk = h('input', { type: 'checkbox', checked: on, title: '이 조각에 이 프레임 넣기' });
      chk.addEventListener('change', () => {
        const skip = { ...(c.skip || {}) };
        if (chk.checked) delete skip[k]; else skip[k] = true;
        if (Object.keys(skip).length >= L.ms.length) { chk.checked = true; toast('프레임이 하나는 있어야 해요', 'info'); return; }
        c.skip = skip;
        this.changed();
      });
      const ms = h('input.num', { type: 'number', min: 1, value: c.dur && c.dur[k] > 0 ? c.dur[k] : '', placeholder: Math.round(L.ms[k]), title: `이 조각에서 이 프레임 시간 (비우면 원래 ${Math.round(L.ms[k])}ms)`, style: { width: '64px' } });
      ms.addEventListener('change', () => {
        const v = Math.round(+ms.value);
        c.dur = { ...(c.dur || {}) };
        if (v > 0 && v !== Math.round(L.ms[k])) c.dur[k] = v; else delete c.dur[k];
        this.changed();
      });
      const cv = document.createElement('canvas');
      const s2 = Math.min(24 / L.h, 40 / L.w);
      cv.width = Math.max(1, Math.round(L.w * s2)); cv.height = Math.max(1, Math.round(L.h * s2));
      const g = cv.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(L.anim.canvas(k), 0, 0, cv.width, cv.height);
      const fsel = this.frameSel && this.frameSel.clip === c.id ? this.frameSel : null;
      const row = h('div.cp-frow' + (on ? '' : '.off') + (fsel && fsel.k === k ? '.sel' : '') + (fsel && fsel.multi && fsel.ks && fsel.ks.has(k) ? '.pick' : '') + (cur && cur.k === k ? '.now' : ''), { 'data-k': k },
        chk, h('span.n', k + 1), cv, ms, h('span.muted', 'ms'));
      row.addEventListener('click', e => {
        if (e.target === chk || e.target === ms) return;
        if (!on) return;
        const j = clipSeq(c, L).ks.indexOf(k);
        if (j >= 0) this.pickFrame(c, k, c.start + clipSeq(c, L).cum[j], { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
      });
      list.append(row);
    }
    out.push(list);
    if (L.ms.length > n) out.push(h('div.note', `… 외 ${L.ms.length - n}프레임 (타임라인에서 우클릭해서 고칠 수 있어요)`));
    const pk = this.pickedFrames();
    if (pk && pk.c === c) out.push(h('div.fix-box', `고른 프레임 ${pk.ks.length}개: ${frameList(pk.ks)} — Ctrl+C 복사 → Ctrl+V 재생 위치에 새 조각으로, Delete 이 조각에서 빼기`));
    out.push(h('div.note', '체크를 끄면 이 조각에서만 그 프레임을 빼요(원본·다른 조각은 그대로). 시간도 이 조각에서만 바뀌어요. 타임라인의 프레임 칸을 누르면 그 프레임으로 가고, Shift+누르기 = 여기까지 여러 개, Ctrl+누르기 = 하나씩 넣고 빼기. 우클릭하면 시간·빼기 메뉴가 나와요.'));
    return out;
  }
  trackPanel(tr) {
    const out = [h('h3', '고른 줄')];
    const nm = h('input', { value: tr.name });
    nm.addEventListener('change', () => { tr.name = nm.value.trim() || tr.name; this.changed(); });
    const vis = h('input', { type: 'checkbox', checked: tr.visible });
    vis.addEventListener('change', () => { tr.visible = vis.checked; this.changed(); });
    const lock = h('input', { type: 'checkbox', checked: tr.locked });
    lock.addEventListener('change', () => { tr.locked = lock.checked; this.changed(); });
    const opv = h('span.muted.mono', `${tr.opacity ?? 100}%`);
    const op = h('input', { type: 'range', min: 0, max: 100, value: tr.opacity ?? 100 });
    op.addEventListener('input', () => { tr.opacity = +op.value; opv.textContent = `${tr.opacity}%`; this.anim.reset(); this.d.viewer.draw(); this.changedSoon(); });
    const bl = h('select', h('option', { value: 'normal', selected: tr.blend !== 'add' }, '보통'), h('option', { value: 'add', selected: tr.blend === 'add' }, '더하기 (빛·불꽃이 밝게)'));
    bl.addEventListener('change', () => { tr.blend = bl.value; this.changed(); });
    const hs = h('select',
      h('option', { value: '', selected: !tr.hit || tr.hit === 'auto' }, '원래 항목 따라 (효과 = 공격, 그 밖 = 피격)'),
      h('option', { value: 'atk', selected: tr.hit === 'atk' }, '이 줄은 공격'),
      h('option', { value: 'hurt', selected: tr.hit === 'hurt' }, '이 줄은 피격'),
      h('option', { value: 'none', selected: tr.hit === 'none' }, '판정 없음'));
    hs.addEventListener('change', () => { tr.hit = hs.value || null; this.changed(); });
    out.push(h('div.kv',
      h('label', '이름'), nm,
      h('label', '판정'), hs,
      h('label', '보이기'), h('label.chk', vis, '보임 (끄면 내보내기에서도 빠짐)'),
      h('label', '잠그기'), h('label.chk', lock, '잠금 (못 옮기게)'),
      h('label', '투명도'), h('div.row.gap', op, opv),
      h('label', '섞는 방식'), bl));
    return out;
  }
}

const TH_W = 190; // 줄 이름 칸 너비 (CSS .cp-th 와 같게)

// 프레임 번호 목록을 짧게: [0,1,2,5] → "1~3, 6번"
export function frameList(ks) {
  const a = [...ks].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i < a.length; i++) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j > i ? `${a[i] + 1}~${a[j] + 1}` : `${a[i] + 1}`);
    i = j;
  }
  return out.join(', ') + '번';
}

function $sel(q, v) { const e = document.querySelector(q); if (e) e.value = v; }
export function closeMenus() { document.querySelectorAll('.cp-menu').forEach(m => m.remove()); }
function placeMenu(m, ev) {
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(ev.clientX, innerWidth - r.width - 8) + 'px';
  m.style.top = Math.min(ev.clientY, innerHeight - r.height - 8) + 'px';
}
// 메뉴 밖을 누르거나 Esc 면 닫기 (끌기 손잡이는 기본 동작을 막아서 mousedown 이 안 오므로 pointerdown 으로)
document.addEventListener('pointerdown', e => { if (!e.target.closest || !e.target.closest('.cp-menu')) closeMenus(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenus(); });
