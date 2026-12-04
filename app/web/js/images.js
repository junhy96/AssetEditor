// 그림 읽기 + 메모리 캐시. PNG 는 직접 해독(정확한 픽셀), 나머지는 브라우저로 해독.
import { decodePNG, isPNG } from './png.js';
import { fetchBytes } from './api.js';

const cache = new Map(); // key -> {promise, bytes, t}
let total = 0;
const LIMIT = 400 * 1024 * 1024;

function touch(key) { const e = cache.get(key); if (e) e.t = performance.now(); }

function evict() {
  if (total <= LIMIT) return;
  const arr = [...cache.entries()].filter(([, e]) => e.bytes).sort((a, b) => a[1].t - b[1].t);
  for (const [k, e] of arr) {
    if (total <= LIMIT * 0.7) break;
    cache.delete(k);
    total -= e.bytes;
  }
}

export async function decodeAny(bytes, mime) {
  if (isPNG(bytes)) {
    try { return await decodePNG(bytes); } catch (e) { console.warn('PNG 직접 해독 실패, 브라우저로', e); }
  }
  const bmp = await createImageBitmap(new Blob([bytes], { type: mime || '' }));
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const d = g.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close && bmp.close();
  return { w: d.width, h: d.height, data: d.data };
}

export function getRGBA(packId, path) {
  const key = packId + '|' + path;
  const e = cache.get(key);
  if (e) { touch(key); return e.promise; }
  const ent = { t: performance.now(), bytes: 0 };
  ent.promise = (async () => {
    const bytes = await fetchBytes(packId, path);
    const img = await decodeAny(bytes);
    ent.bytes = img.w * img.h * 4;
    total += ent.bytes;
    evict();
    return img;
  })();
  ent.promise.catch(() => cache.delete(key));
  cache.set(key, ent);
  return ent.promise;
}

export function clearImages() { cache.clear(); total = 0; }

// RGBA → 캔버스
export function toCanvas(data, w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, w); c.height = Math.max(1, h);
  if (w && h) c.getContext('2d').putImageData(new ImageData(data instanceof Uint8ClampedArray ? data : new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), w, h), 0, 0);
  return c;
}

// 목록용 작은 그림 (가장 가까운 픽셀로 축소/정수배 확대)
export function thumbURL(data, w, h, rect = null, size = 32) {
  const r = rect || { x: 0, y: 0, w, h };
  if (!r.w || !r.h) return '';
  const src = toCanvas(data, w, h);
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  const s = Math.max(r.w, r.h) <= size ? Math.floor(size / Math.max(r.w, r.h)) : size / Math.max(r.w, r.h);
  const dw = Math.max(1, Math.round(r.w * s)), dh = Math.max(1, Math.round(r.h * s));
  g.drawImage(src, r.x, r.y, r.w, r.h, Math.floor((size - dw) / 2), Math.floor((size - dh) / 2), dw, dh);
  return c.toDataURL('image/png');
}
