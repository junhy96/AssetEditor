// 그림 속 한 부분(예: 큰 판에 그려진 차 한 대)을 팩의 다른 그림들에서 픽셀로 찾는다. AI 없이 정확한 픽셀 비교.
// 브라우저와 Node 양쪽에서 쓰는 순수 함수.
//
// 생각: 누른 부분의 "그림이 있는 픽셀"(투명 아닌 것)만 모양으로 삼는다. 투명한 자리는 비교하지 않으므로
// 다른 그림 안에서 주변에 다른 것이 붙어 있어도 찾는다. 템플릿 안에서 가장 드문 색 하나를 기준점으로
// 대상 그림을 한 번 훑고, 기준점 색이 같은 자리에서만 나머지 픽셀을 맞춰 본다(빠름).

function u32(data) {
  if (data.byteOffset % 4 === 0) return new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
  const c = new Uint8Array(data);
  return new Uint32Array(c.buffer);
}

// src(RGBA, W×H)의 box 부분으로 템플릿을 만든다. flip=true 면 좌우로 뒤집은 모양.
function build(src, W, box, flip) {
  const s = u32(src);
  const dx = [], dy = [], val = [];
  const count = new Map();
  for (let y = 0; y < box.h; y++) {
    for (let x = 0; x < box.w; x++) {
      const i = (box.y + y) * W + box.x + x;
      if (!src[i * 4 + 3]) continue; // 투명한 자리는 비교하지 않음
      const v = s[i];
      const tx = flip ? box.w - 1 - x : x;
      dx.push(tx); dy.push(y); val.push(v);
      count.set(v, (count.get(v) || 0) + 1);
    }
  }
  // 기준점: 템플릿 안에서 가장 드문 색 (대상 그림에서도 드물 가능성이 큼)
  let ai = 0, best = Infinity;
  for (let i = 0; i < val.length; i++) { const c = count.get(val[i]); if (c < best) { best = c; ai = i; } }
  // 맞춰 볼 순서: 고르게 흩어진 표본 먼저 (틀린 자리를 빨리 버리려고)
  const n = val.length;
  const order = [];
  const step = Math.max(1, Math.floor(n / 24));
  for (let i = 0; i < n; i += step) order.push(i);
  const seen = new Set(order);
  for (let i = 0; i < n; i++) if (!seen.has(i)) order.push(i);
  return { w: box.w, h: box.h, n, dx: Int32Array.from(order.map(i => dx[i])), dy: Int32Array.from(order.map(i => dy[i])), val: Uint32Array.from(order.map(i => val[i])), ax: dx[ai], ay: dy[ai], av: val[ai], flip };
}

export function makeTemplate(src, W, H, box) {
  const a = build(src, W, box, false);
  const b = build(src, W, box, true);
  // 좌우 대칭이면 뒤집은 것은 따로 찾을 필요 없음
  let same = a.n === b.n;
  if (same) {
    const key = t => { const m = new Map(); for (let i = 0; i < t.n; i++) m.set(t.dy[i] * t.w + t.dx[i], t.val[i]); return m; };
    const ka = key(a), kb = key(b);
    for (const [k, v] of ka) if (kb.get(k) !== v) { same = false; break; }
  }
  return { w: box.w, h: box.h, n: a.n, list: same ? [a] : [a, b] };
}

// 대상 그림(data, W×H)에서 템플릿을 찾는다. tol = 틀려도 되는 픽셀 비율(겹친 장식 등 작은 차이 허용).
// 결과: [{x, y, w, h, miss, flip}]
export function findTemplate(tpl, data, W, H, { tol = 0.03, maxHits = 50 } = {}) {
  if (W < tpl.w || H < tpl.h || !tpl.n) return [];
  const u = u32(data);
  const hits = [];
  for (const t of tpl.list) {
    const maxMiss = Math.floor(t.n * tol);
    const { ax, ay, av, dx, dy, val, n } = t;
    for (let p = u.indexOf(av); p !== -1 && hits.length < maxHits; p = u.indexOf(av, p + 1)) {
      const py = (p / W) | 0, px = p - py * W;
      const x0 = px - ax, y0 = py - ay;
      if (x0 < 0 || y0 < 0 || x0 + t.w > W || y0 + t.h > H) continue;
      let miss = 0;
      for (let i = 0; i < n; i++) {
        if (u[(y0 + dy[i]) * W + x0 + dx[i]] !== val[i] && ++miss > maxMiss) break;
      }
      if (miss <= maxMiss) hits.push({ x: x0, y: y0, w: t.w, h: t.h, miss, flip: t.flip });
    }
  }
  return hits;
}

// 누른 자리(px, py) 의 덩어리 상자 고르기: 상자 안이면 그것, 아니면 3px 안의 가장 가까운 것
export function boxAt(objs, px, py) {
  let best = null, bd = 4;
  for (const o of objs || []) {
    const dx = px < o.x ? o.x - px : px >= o.x + o.w ? px - (o.x + o.w - 1) : 0;
    const dy = py < o.y ? o.y - py : py >= o.y + o.h ? py - (o.y + o.h - 1) : 0;
    const d = Math.max(dx, dy);
    if (d < bd || (d === bd && best && o.w * o.h < best.w * best.h)) { bd = d; best = o; }
    if (d === 0 && best === o) break;
  }
  return best;
}
