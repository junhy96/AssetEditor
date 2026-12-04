// 프레임 효과: 투명도·알파 올리기·알파 딱 자르기·색 빼기(마스킹)·색 입히기·좌우 뒤집기·1칸 외곽선·정수배 확대.
// 원본은 안 바꾸고, 미리보기와 새로 만드는 PNG·유니티 파일에만 쓴다. 브라우저·Node 양쪽에서 쓰는 순수 함수.

export const ADJ_DEFAULT = {
  opacity: 100,      // 투명도 % (100 = 그대로)
  alphaBoost: 100,   // 알파 올리기 % (반투명한 픽셀을 더 진하게, 100 = 그대로)
  alphaCut: 0,       // 알파 딱 자르기 (0~255): 이보다 옅으면 지우고 나머지는 꽉 채움, 0 = 안 함
  keyOn: false,      // 색 빼기 (마스킹): 이 색과 가까운 픽셀을 투명하게
  key: '#ff00ff',
  keyTol: 0,         // 허용 범위 (0~255, RGB 각 채널 차이)
  tintOn: false,     // 색 입히기
  tint: '#ffffff',
  tintAmt: 50,       // 세기 %
  flipX: false,      // 좌우 뒤집기
  outlineOn: false,  // 1칸 외곽선 (둘레에 1칸 여백이 생김)
  outline: '#000000',
  scale: 1,          // 정수배 확대 (도트가 안 뭉개지게)
};

const hex = s => { const m = /^#?([0-9a-f]{6})$/i.exec(s || ''); const n = m ? parseInt(m[1], 16) : 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };

export function adjActive(a) {
  if (!a) return false;
  const d = ADJ_DEFAULT;
  return a.opacity !== d.opacity || a.alphaBoost !== d.alphaBoost || a.alphaCut > 0 || a.keyOn || (a.tintOn && a.tintAmt > 0) || a.flipX || a.outlineOn || (a.scale || 1) > 1;
}

export function adjSize(a, w, h) {
  if (!adjActive(a)) return { w, h };
  const m = a.outlineOn ? 2 : 0, s = Math.max(1, a.scale | 0);
  return { w: (w + m) * s, h: (h + m) * s };
}

// 효과를 차례로 적용: 색 빼기 → 알파 올리기 → 알파 자르기 → 색 입히기 → 뒤집기 → 외곽선 → 투명도 → 확대
export function applyAdjust(src, w, h, a) {
  if (!adjActive(a)) return src;
  let d = new Uint8ClampedArray(src);
  const n = w * h;
  if (a.keyOn) {
    const [kr, kg, kb] = hex(a.key), t = a.keyTol | 0;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      if (Math.abs(d[j] - kr) <= t && Math.abs(d[j + 1] - kg) <= t && Math.abs(d[j + 2] - kb) <= t) d[j + 3] = 0;
    }
  }
  if (a.alphaBoost !== 100) {
    const k = a.alphaBoost / 100;
    for (let j = 3; j < d.length; j += 4) if (d[j]) d[j] = Math.min(255, Math.round(d[j] * k));
  }
  if (a.alphaCut > 0) {
    const t = a.alphaCut;
    for (let j = 3; j < d.length; j += 4) d[j] = d[j] < t ? 0 : 255;
  }
  if (a.tintOn && a.tintAmt > 0) {
    const [tr, tg, tb] = hex(a.tint), k = Math.min(100, a.tintAmt) / 100;
    for (let j = 0; j < d.length; j += 4) {
      if (!d[j + 3]) continue;
      d[j] = d[j] + (tr - d[j]) * k; d[j + 1] = d[j + 1] + (tg - d[j + 1]) * k; d[j + 2] = d[j + 2] + (tb - d[j + 2]) * k;
    }
  }
  if (a.flipX) {
    const o = new Uint8ClampedArray(d.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const s = (y * w + x) * 4, t = (y * w + (w - 1 - x)) * 4;
      o[t] = d[s]; o[t + 1] = d[s + 1]; o[t + 2] = d[s + 2]; o[t + 3] = d[s + 3];
    }
    d = o;
  }
  let W = w, H = h;
  if (a.outlineOn) {
    // 둘레 1칸 여백을 두고, 비어 있는 칸 중 위아래좌우에 그림이 있는 칸을 외곽선 색으로
    const [or, og, ob] = hex(a.outline);
    W = w + 2; H = h + 2;
    const o = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < h; y++) o.set(d.subarray(y * w * 4, (y + 1) * w * 4), ((y + 1) * W + 1) * 4);
    const filled = (x, y) => x >= 0 && y >= 0 && x < W && y < H && o[(y * W + x) * 4 + 3] > 0;
    const add = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (o[(y * W + x) * 4 + 3]) continue;
      if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) add.push(y * W + x);
    }
    for (const p of add) { const j = p * 4; o[j] = or; o[j + 1] = og; o[j + 2] = ob; o[j + 3] = 255; }
    d = o;
  }
  if (a.opacity !== 100) {
    const k = Math.max(0, Math.min(100, a.opacity)) / 100;
    for (let j = 3; j < d.length; j += 4) d[j] = Math.round(d[j] * k);
  }
  const s = Math.max(1, a.scale | 0);
  if (s > 1) {
    const SW = W * s, SH = H * s, o = new Uint8ClampedArray(SW * SH * 4);
    for (let y = 0; y < SH; y++) {
      const sy = (y / s) | 0;
      for (let x = 0; x < SW; x++) {
        const si = (sy * W + ((x / s) | 0)) * 4, di = (y * SW + x) * 4;
        o[di] = d[si]; o[di + 1] = d[si + 1]; o[di + 2] = d[si + 2]; o[di + 3] = d[si + 3];
      }
    }
    d = o;
  }
  return d;
}
