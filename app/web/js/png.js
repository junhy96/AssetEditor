// PNG 읽기/쓰기 — 픽셀 값을 바꾸지 않고 정확하게 (브라우저 캔버스는 반투명 색이 살짝 바뀔 수 있음)
// 모든 색 형식(회색/RGB/팔레트/알파), 1~16비트, 인터레이스(Adam7) 지원.

export async function inflate(u8) {
  const ds = new DecompressionStream('deflate');
  const stream = new Blob([u8]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function deflate(u8) {
  const cs = new CompressionStream('deflate');
  const stream = new Blob([u8]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function unfilter(raw, off, stride, rows, bpp) {
  const out = new Uint8Array(stride * rows);
  for (let y = 0; y < rows; y++) {
    const ft = raw[off++];
    const ro = y * stride, po = ro - stride;
    if (ft === 0) {
      out.set(raw.subarray(off, off + stride), ro);
    } else if (ft === 1) {
      for (let i = 0; i < stride; i++) out[ro + i] = raw[off + i] + (i >= bpp ? out[ro + i - bpp] : 0);
    } else if (ft === 2) {
      if (y === 0) out.set(raw.subarray(off, off + stride), ro);
      else for (let i = 0; i < stride; i++) out[ro + i] = raw[off + i] + out[po + i];
    } else if (ft === 3) {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? out[ro + i - bpp] : 0;
        const b = y > 0 ? out[po + i] : 0;
        out[ro + i] = raw[off + i] + ((a + b) >> 1);
      }
    } else if (ft === 4) {
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? out[ro + i - bpp] : 0;
        const b = y > 0 ? out[po + i] : 0;
        const c = y > 0 && i >= bpp ? out[po + i - bpp] : 0;
        const p = a + b - c;
        const pa = p > a ? p - a : a - p, pb = p > b ? p - b : b - p, pc = p > c ? p - c : c - p;
        out[ro + i] = raw[off + i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
    } else {
      throw new Error('PNG 줄 필터가 이상해요 (' + ft + ')');
    }
    off += stride;
  }
  return { rows: out, next: off };
}

// 한 줄(rows 안 ro 위치)을 RGBA 로 바꿔 dst 에 x 좌표 목록대로 넣는다
function convertRow(src, ro, pw, ct, depth, plte, trns, dst, dstRowIndex, xStart, xStep) {
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  let di = (dstRowIndex + xStart) * 4;
  const dstep = xStep * 4;
  if (depth === 8) {
    if (ct === 6) {
      for (let x = 0, s = ro; x < pw; x++, s += 4, di += dstep) {
        dst[di] = src[s]; dst[di + 1] = src[s + 1]; dst[di + 2] = src[s + 2]; dst[di + 3] = src[s + 3];
      }
    } else if (ct === 2) {
      const tr = trns && trns.length >= 6 ? [trns[1], trns[3], trns[5]] : null;
      for (let x = 0, s = ro; x < pw; x++, s += 3, di += dstep) {
        const r = src[s], g = src[s + 1], b = src[s + 2];
        dst[di] = r; dst[di + 1] = g; dst[di + 2] = b;
        dst[di + 3] = tr && r === tr[0] && g === tr[1] && b === tr[2] ? 0 : 255;
      }
    } else if (ct === 0) {
      const tv = trns && trns.length >= 2 ? trns[1] : -1;
      for (let x = 0, s = ro; x < pw; x++, s++, di += dstep) {
        const v = src[s];
        dst[di] = dst[di + 1] = dst[di + 2] = v; dst[di + 3] = v === tv ? 0 : 255;
      }
    } else if (ct === 4) {
      for (let x = 0, s = ro; x < pw; x++, s += 2, di += dstep) {
        const v = src[s];
        dst[di] = dst[di + 1] = dst[di + 2] = v; dst[di + 3] = src[s + 1];
      }
    } else if (ct === 3) {
      for (let x = 0, s = ro; x < pw; x++, s++, di += dstep) {
        const idx = src[s];
        dst[di] = plte[idx * 3]; dst[di + 1] = plte[idx * 3 + 1]; dst[di + 2] = plte[idx * 3 + 2];
        dst[di + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
    return;
  }
  if (depth === 16) {
    const bpp = ch * 2;
    for (let x = 0, s = ro; x < pw; x++, s += bpp, di += dstep) {
      if (ct === 6) { dst[di] = src[s]; dst[di + 1] = src[s + 2]; dst[di + 2] = src[s + 4]; dst[di + 3] = src[s + 6]; }
      else if (ct === 2) {
        dst[di] = src[s]; dst[di + 1] = src[s + 2]; dst[di + 2] = src[s + 4];
        let a = 255;
        if (trns && trns.length >= 6) {
          const r = (src[s] << 8) | src[s + 1], g = (src[s + 2] << 8) | src[s + 3], b = (src[s + 4] << 8) | src[s + 5];
          if (r === ((trns[0] << 8) | trns[1]) && g === ((trns[2] << 8) | trns[3]) && b === ((trns[4] << 8) | trns[5])) a = 0;
        }
        dst[di + 3] = a;
      } else if (ct === 0) {
        const v16 = (src[s] << 8) | src[s + 1];
        dst[di] = dst[di + 1] = dst[di + 2] = src[s];
        dst[di + 3] = trns && trns.length >= 2 && v16 === ((trns[0] << 8) | trns[1]) ? 0 : 255;
      } else if (ct === 4) { dst[di] = dst[di + 1] = dst[di + 2] = src[s]; dst[di + 3] = src[s + 2]; }
    }
    return;
  }
  // 1, 2, 4 비트 (회색 또는 팔레트)
  const mask = (1 << depth) - 1;
  for (let x = 0; x < pw; x++, di += dstep) {
    const bit = x * depth;
    const v = (src[ro + (bit >> 3)] >> (8 - depth - (bit & 7))) & mask;
    if (ct === 3) {
      dst[di] = plte[v * 3]; dst[di + 1] = plte[v * 3 + 1]; dst[di + 2] = plte[v * 3 + 2];
      dst[di + 3] = trns && v < trns.length ? trns[v] : 255;
    } else {
      const g = Math.round((v * 255) / mask);
      dst[di] = dst[di + 1] = dst[di + 2] = g;
      dst[di + 3] = trns && trns.length >= 2 && v === ((trns[0] << 8) | trns[1]) ? 0 : 255;
    }
  }
}

export function isPNG(u8) {
  return u8.length > 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47;
}

export async function decodePNG(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (!isPNG(u8)) throw new Error('PNG 가 아니에요');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 8, w = 0, h = 0, depth = 8, ct = 6, interlace = 0, plte = null, trns = null;
  const idats = [];
  let idatLen = 0;
  while (p + 8 <= u8.length) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(u8[p + 4], u8[p + 5], u8[p + 6], u8[p + 7]);
    const d = u8.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = dv.getUint32(p + 8); h = dv.getUint32(p + 12); depth = u8[p + 16]; ct = u8[p + 17]; interlace = u8[p + 20];
    } else if (type === 'PLTE') plte = d;
    else if (type === 'tRNS') trns = d;
    else if (type === 'IDAT') { idats.push(d); idatLen += d.length; }
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (!w || !h) throw new Error('PNG 머리 정보가 없어요');
  const all = new Uint8Array(idatLen);
  let o = 0;
  for (const d of idats) { all.set(d, o); o += d.length; }
  const raw = await inflate(all);
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
  if (!ch) throw new Error('모르는 PNG 색 형식');
  const bitsPP = ch * depth;
  const bpp = Math.max(1, bitsPP >> 3);
  const data = new Uint8ClampedArray(w * h * 4);
  if (!interlace) {
    const stride = Math.ceil((w * bitsPP) / 8);
    const { rows } = unfilter(raw, 0, stride, h, bpp);
    for (let y = 0; y < h; y++) convertRow(rows, y * stride, w, ct, depth, plte, trns, data, y * w, 0, 1);
  } else {
    const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];
    let off = 0;
    for (const [x0, y0, dx, dy] of passes) {
      const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
      if (pw <= 0 || ph <= 0) continue;
      const stride = Math.ceil((pw * bitsPP) / 8);
      const { rows, next } = unfilter(raw, off, stride, ph, bpp);
      off = next;
      for (let r = 0; r < ph; r++) {
        const y = y0 + r * dy;
        convertRow(rows, r * stride, pw, ct, depth, plte, trns, data, y * w, x0, dx);
      }
    }
  }
  return { w, h, data };
}

// ------------------------------------------------------------ 쓰기
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes, start, end) {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

// RGBA 8비트 PNG 로 저장. 줄마다 None/Sub/Up 중 작은 것을 골라 압축이 잘 되게.
export async function encodePNG(w, h, rgba) {
  const stride = w * 4;
  const raw = new Uint8Array((stride + 1) * h);
  const cand = [new Uint8Array(stride), new Uint8Array(stride), new Uint8Array(stride)];
  for (let y = 0; y < h; y++) {
    const ro = y * stride;
    let s0 = 0, s1 = 0, s2 = 0;
    for (let i = 0; i < stride; i++) {
      const x = rgba[ro + i];
      const a = i >= 4 ? rgba[ro + i - 4] : 0;
      const b = y > 0 ? rgba[ro - stride + i] : 0;
      const v1 = (x - a) & 255, v2 = (x - b) & 255;
      cand[0][i] = x; cand[1][i] = v1; cand[2][i] = v2;
      s0 += x < 128 ? x : 256 - x; s1 += v1 < 128 ? v1 : 256 - v1; s2 += v2 < 128 ? v2 : 256 - v2;
    }
    let best = 0, bs = s0;
    if (s1 < bs) { best = 1; bs = s1; }
    if (s2 < bs) { best = 2; }
    const o = y * (stride + 1);
    raw[o] = best;
    raw.set(cand[best], o + 1);
  }
  const z = await deflate(raw);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const total = parts.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of parts) { out.set(a, off); off += a.length; }
  return out;
}

// RGBA 버퍼에서 사각형 잘라내기
export function crop(src, sw, sh, x, y, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) {
    const sy = y + r;
    if (sy < 0 || sy >= sh) continue;
    const x0 = Math.max(0, x), x1 = Math.min(sw, x + w);
    if (x1 <= x0) continue;
    out.set(src.subarray((sy * sw + x0) * 4, (sy * sw + x1) * 4), (r * w + (x0 - x)) * 4);
  }
  return out;
}

// dst 안에 src 를 그대로 덮어 붙이기 (합성 없음)
export function blit(dst, dw, dh, src, sw, sh, dx, dy) {
  for (let r = 0; r < sh; r++) {
    const y = dy + r;
    if (y < 0 || y >= dh) continue;
    const x0 = Math.max(0, dx), x1 = Math.min(dw, dx + sw);
    if (x1 <= x0) continue;
    dst.set(src.subarray((r * sw + (x0 - dx)) * 4, (r * sw + (x1 - dx)) * 4), (y * dw + x0) * 4);
  }
}
