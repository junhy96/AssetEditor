// 스프라이트 시트 칸(프레임) 자동 찾기 — 브라우저와 Node 양쪽에서 쓰는 순수 함수 모음.
//
// 생각: 진짜 칸 경계에서는 왼쪽 픽셀과 오른쪽 픽셀이 "둘 다 불투명"인 줄이 거의 없다.
// 잘못된 경계(그림 한가운데)는 그런 줄이 많다. 그래서 칸 너비 후보마다 경계를 그어 보고
// 가로지르는 줄 수를 세어, 깨끗한 후보 중 가장 작은 칸(= 가장 많은 프레임)을 고른다.

// 칸 경계 찾기용 마스크: 불투명도 threshold(8/255 ≈ 3%) 이상만 1 (압축 잡티에 속지 않으려고).
// 그보다 옅지만 0 은 아닌 픽셀(빛 번짐 끝자락 등)은 따로 m.faint 에 적어 둔다 — 있을 때만 만든다.
// "이 칸이 비었나" 와 "빠진 픽셀이 있나" 는 옅은 픽셀까지 그림으로 친다.
export function alphaMask(rgba, w, h, threshold = 8) {
  const m = new Uint8Array(w * h);
  let faint = null, fn = 0;
  for (let i = 0, j = 3; i < m.length; i++, j += 4) {
    const a = rgba[j];
    if (a >= threshold) m[i] = 1;
    else if (a > 0) {
      if (!faint) faint = new Uint8Array(w * h);
      faint[i] = 1;
      fn++;
    }
  }
  if (faint) { m.faint = faint; m.faintN = fn; }
  return m;
}

// 이름에서 칸 정보 힌트 찾기: "Idle (32x32).png", "run_strip8.png", "walk-8f.png", "attack_sheet_6.png"
export function nameHints(name) {
  const stem = name.replace(/\.[^.]+$/, '');
  const hints = {};
  let m = stem.match(/(?:^|[^0-9])(\d{1,4})\s*[x×X]\s*(\d{1,4})(?![0-9])/);
  if (m) {
    const a = +m[1], b = +m[2];
    if (a >= 4 && b >= 4 && a <= 1024 && b <= 1024) { hints.cellW = a; hints.cellH = b; }
  }
  m = stem.match(/strip\s*(\d{1,3})$/i) || stem.match(/[_\-\s](\d{1,3})\s*f(?:rames?)?$/i) ||
      stem.match(/sheet[_\-\s]?(\d{1,3})$/i);
  if (m && +m[1] >= 2) hints.count = +m[1];
  return hints;
}

function divisors(n, lo, hi) {
  const out = [];
  for (let d = lo; d <= hi; d++) if (n % d === 0) out.push(d);
  return out;
}

// 한 축(가로면 axis='x')에 대해 칸 크기 후보를 평가한다.
function axisInfo(mask, w, h, axis) {
  const len = axis === 'x' ? w : h;
  const other = axis === 'x' ? h : w;
  // 각 줄(열 또는 행)에 내용이 있는지
  const has = new Uint8Array(len);
  // 경계 b 에서 (b-1, b) 가 둘 다 불투명한 개수
  const cross = new Uint32Array(len + 1);
  if (axis === 'x') {
    for (let y = 0; y < h; y++) {
      const r = y * w;
      for (let x = 0; x < w; x++) {
        if (mask[r + x]) {
          has[x] = 1;
          if (x > 0 && mask[r + x - 1]) cross[x]++;
        }
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const r = y * w;
      for (let x = 0; x < w; x++) {
        if (mask[r + x]) {
          has[y] = 1;
          if (y > 0 && mask[r - w + x]) cross[y]++;
        }
      }
    }
  }
  // 앞쪽 누적합으로 띠(band) 안에 내용이 있는지 빨리 확인
  const pre = new Uint32Array(len + 1);
  for (let i = 0; i < len; i++) pre[i + 1] = pre[i] + has[i];
  return { len, other, has, cross, pre };
}

// size 칸 크기로 잘랐을 때 깨끗한지 검사. 결과: null(안 됨) 또는 {n, score}
function testSize(info, size, strict) {
  const { len, other, cross, pre } = info;
  const n = Math.floor(len / size);
  if (n < 2) return null;
  const rem = len - n * size;
  if (rem >= size) return null;
  // 나누어떨어지지 않고 남는 줄에 그림이 있으면 그 칸 크기는 틀린 것 (잘라 내면 그 그림이 빠짐)
  if (rem > 0 && pre[len] - pre[n * size] > 0) return null;
  let total = 0, worst = 0;
  for (let k = 1; k < n; k++) {
    const c = cross[k * size];
    total += c;
    if (c > worst) worst = c;
  }
  // 나머지가 있으면 마지막 경계도 본다
  if (rem > 0) {
    const c = cross[n * size];
    total += c;
    if (c > worst) worst = c;
  }
  const nb = n - 1 + (rem > 0 ? 1 : 0);
  const perLimit = Math.max(1, Math.floor(other * (strict ? 0.04 : 0.08)));
  if (worst > perLimit) return null;
  if (total > Math.max(1, other * nb * (strict ? 0.01 : 0.025))) return null;
  // 띠 안이 텅 빈 칸: 뒤쪽(끝)에 몰린 빈 띠는 봐주고, 중간의 빈 띠는 안 됨
  let lastFilled = -1;
  const filled = [];
  for (let k = 0; k < n; k++) {
    const f = pre[(k + 1) * size] - pre[k * size] > 0;
    filled.push(f);
    if (f) lastFilled = k;
  }
  if (lastFilled < 0) return null;
  for (let k = 0; k <= lastFilled; k++) if (!filled[k]) return null;
  // 앞 띠가 비었으면(= 칸이 너무 작음) 탈락
  return { n, used: lastFilled + 1, size, rem, total, worst };
}

// 한 축의 깨끗한 칸 크기 후보 전부. 첫 번째가 "추천".
function bestAxis(info, opts) {
  const { len } = info;
  const minCell = opts.minCell || 6;
  const maxN = opts.maxN || 160;
  const lo = Math.max(minCell, Math.ceil(len / maxN));
  const hi = Math.floor(len / 2);
  const divs = [];
  const nons = [];
  for (let d = lo; d <= hi; d++) {
    if (len % d === 0) {
      const r = testSize(info, d, false);
      if (r) divs.push(r);
    } else {
      // 나머지가 조금 남는 크기 (아이콘 묶음처럼 끝에 몇 픽셀 남는 경우)
      const r = testSize(info, d, true);
      if (r && r.rem <= Math.max(4, d * 0.15)) nons.push({ ...r, nonDiv: true });
    }
  }
  const all = [...divs, ...nons].sort((a, b) => a.size - b.size);
  // 추천: 나누어떨어지는 가장 작은 칸. 단, 나머지 있는 칸이 그보다 2배 가까이 작으면 그쪽.
  let pick = divs[0] || null;
  const n0 = nons[0];
  if (n0 && (!pick || pick.size / n0.size >= 1.9)) pick = n0;
  if (pick) {
    const i = all.indexOf(pick);
    all.splice(i, 1);
    all.unshift(pick);
  }
  return all;
}

// 칸 안에 그림이 있나 (아주 옅은 픽셀도 그림으로 침 → 사라지는 마지막 프레임이 안 잘림)
function cellFilled(mask, w, x0, y0, cw, ch) {
  const fa = mask.faint;
  for (let y = y0; y < y0 + ch; y++) {
    const r = y * w;
    for (let x = x0; x < x0 + cw; x++) if (mask[r + x] || (fa && fa[r + x])) return true;
  }
  return false;
}

// 격자 정보를 받아 프레임 목록을 만든다.
export function gridFrames(mask, w, h, g) {
  const cw = g.cellW, ch = g.cellH;
  const ox = g.offX || 0, oy = g.offY || 0, gx = g.gapX || 0, gy = g.gapY || 0;
  const cols = g.cols || Math.max(1, Math.floor((w - ox + gx) / (cw + gx)));
  const rows = g.rows || Math.max(1, Math.floor((h - oy + gy) / (ch + gy)));
  const cells = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = ox + c * (cw + gx), y = oy + r * (ch + gy);
      if (x + cw > w || y + ch > h) continue;
      const empty = mask ? !cellFilled(mask, w, x, y, cw, ch) : false;
      cells.push({ x, y, w: cw, h: ch, empty, row: r, col: c });
    }
  }
  let frames;
  if (g.row !== undefined && g.row !== null) {
    // 한 줄만: 그 줄의 끝쪽 빈 칸은 뺀다
    const rc = cells.filter(c => c.row === g.row);
    let last = rc.length - 1;
    while (last >= 0 && rc[last].empty) last--;
    frames = rc.slice(0, last + 1);
  } else {
    let last = cells.length - 1;
    while (last >= 0 && cells[last].empty) last--;
    frames = cells.slice(0, last + 1);
  }
  if (g.skipEmpty) frames = frames.filter(f => !f.empty);
  if (g.count && g.count > 0) frames = frames.slice(0, g.count);
  return { cols, rows, cells, frames };
}

// 내보낼 때 잘라 내는 프레임 칸들 (줄마다 따로면 줄마다 모아서)
export function exportCells(mask, w, h, grid, rowMode) {
  const g = { ...grid, cellW: Math.max(1, Math.min(w, grid.cellW | 0)), cellH: Math.max(1, Math.min(h, grid.cellH | 0)) };
  if (!rowMode) return gridFrames(mask, w, h, { ...g, row: null }).frames;
  const all = gridFrames(mask, w, h, { ...g, row: null, count: 0 });
  const out = [];
  for (let r = 0; r < all.rows; r++) {
    const fr = gridFrames(mask, w, h, { ...g, row: r }).frames;
    if (fr.some(f => !f.empty)) out.push(...fr);
  }
  return out;
}

// 누락 검사: 칸으로 잘랐을 때 어느 프레임에도 안 들어가는 픽셀(아주 옅은 것 포함)을 센다.
// framesMask 로 프레임을 정하고(예전 방식 비교용), mask(+faint)로 픽셀을 센다.
// 결과: null(빠진 것 없음) 또는 {n, faint, edge, gap, cell, box}
//   edge = 칸 격자 밖 가장자리(칸 크기로 나누어떨어지지 않고 남는 부분, 여백)
//   gap  = 칸 사이 틈,  cell = 칸 안인데 안 쓰는 칸(쓸 프레임 수 밖, 끝의 빈 칸으로 친 곳)
export function sheetLoss(mask, w, h, grid, rowMode = false, framesMask = mask) {
  const cw = Math.max(1, Math.min(w, grid.cellW | 0)), ch = Math.max(1, Math.min(h, grid.cellH | 0));
  const ox = grid.offX || 0, oy = grid.offY || 0, gx = grid.gapX || 0, gy = grid.gapY || 0;
  const cols = grid.cols || Math.max(1, Math.floor((w - ox + gx) / (cw + gx)));
  const rows = grid.rows || Math.max(1, Math.floor((h - oy + gy) / (ch + gy)));
  const cover = new Uint8Array(w * h);
  for (const f of exportCells(framesMask, w, h, grid, rowMode)) {
    const x0 = Math.max(0, f.x), x1 = Math.min(w, f.x + f.w);
    for (let y = Math.max(0, f.y); y < Math.min(h, f.y + f.h); y++) cover.fill(1, y * w + x0, y * w + x1);
  }
  const fa = mask.faint;
  let n = 0, faint = 0, edge = 0, gap = 0, cell = 0, minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      if (cover[i]) continue;
      const s = mask[i];
      if (!s && !(fa && fa[i])) continue;
      n++;
      if (!s) faint++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const lx = x - ox, ly = y - oy;
      const c = Math.floor(lx / (cw + gx)), r = Math.floor(ly / (ch + gy));
      if (lx < 0 || ly < 0 || c >= cols || r >= rows || (c + 1) * (cw + gx) - gx > w - ox || (r + 1) * (ch + gy) - gy > h - oy) edge++;
      else if (lx - c * (cw + gx) >= cw || ly - r * (ch + gy) >= ch) gap++;
      else cell++;
    }
  }
  return n ? { n, faint, edge, gap, cell, box: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 } } : null;
}

// 오브젝트 모음(맵 소품 시트): 투명한 바탕 위에 떨어져 놓인 덩어리를 하나씩 찾는다.
// 픽셀 사이 빈틈이 merge px 이하인 픽셀끼리 한 조각 (대각선 포함). merge 0 = 맞닿은 픽셀만.
// 줄마다 이어진 구간을 위 merge+1 줄의 가까운 구간과 이어 붙이는 방식.
// 결과: [{x0, y0, x1, y1, px}] (순서 없음). 구간이 너무 많으면 null.
function pixelGroups(on, w, h, merge) {
  // R 픽셀(가로·세로·대각선 중 큰 쪽) 안에 있는 픽셀끼리 한 조각 = 빈틈이 merge px 이하
  const R = Math.max(0, merge | 0) + 1;
  const parent = [];
  const RY = [], RX0 = [], RX1 = [];
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  const recent = []; // 바로 위 R 줄의 구간 id (줄마다 왼쪽부터)
  for (let y = 0; y < h; y++) {
    const cur = [];
    const r = y * w;
    let x = 0;
    while (x < w) {
      if (!on(r + x)) { x++; continue; }
      const x0 = x;
      while (x < w && on(r + x)) x++;
      const x1 = x - 1;
      const id = parent.length;
      parent.push(id); RY.push(y); RX0.push(x0); RX1.push(x1);
      // 같은 줄 왼쪽 구간과 빈틈이 merge 이하
      for (let k = cur.length - 1; k >= 0 && RX1[cur[k]] >= x0 - R; k--) join(cur[k], id);
      // 위 R 줄에서 [x0-R, x1+R] 과 겹치는 구간
      for (const row of recent) {
        let lo = 0, hi = row.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (RX1[row[mid]] < x0 - R) lo = mid + 1; else hi = mid; }
        for (let k = lo; k < row.length && RX0[row[k]] <= x1 + R; k++) join(row[k], id);
      }
      cur.push(id);
    }
    if (parent.length > 3e6) return null;
    recent.push(cur);
    if (recent.length > R) recent.shift();
  }
  const comp = new Map();
  for (let id = 0; id < parent.length; id++) {
    const root = find(id);
    let c = comp.get(root);
    if (!c) { c = { x0: RX0[id], y0: RY[id], x1: RX1[id], y1: RY[id], px: 0 }; comp.set(root, c); }
    if (RX0[id] < c.x0) c.x0 = RX0[id];
    if (RX1[id] > c.x1) c.x1 = RX1[id];
    if (RY[id] < c.y0) c.y0 = RY[id];
    if (RY[id] > c.y1) c.y1 = RY[id];
    c.px += RX1[id] - RX0[id] + 1;
  }
  return [...comp.values()];
}

// 오브젝트 모음(맵 소품 시트): 투명한 바탕 위에 떨어져 놓인 덩어리를 하나씩 찾는다.
// 1) 픽셀 사이 빈틈이 merge px 이하인 픽셀끼리 한 오브젝트 (대각선 포함, 아주 옅은 픽셀도) — 풀잎 가닥, 떨어진 그림자 등.
// 2) 상자가 다른 오브젝트 상자와 겹쳐도 합치지 않는다. 그런 오브젝트에는 cut: true 를 붙이고,
//    자를 때 상자째가 아니라 제 모양대로 자른다 (objectCrop) — 옆 오브젝트 픽셀이 섞이지 않게.
//    (2026-12-10 고침: 전에는 "상자 사이 빈틈이 merge 이하"면 합쳐서, 촘촘히 놓인 소품이 줄줄이 커진 상자에 먹혀
//     시트 절반이 한 덩어리가 됐다 — SSW2 dec_props 풀 무더기 259조각 → 1개. 가지처럼 상자가 서로 겹치는 소품도 뭉쳤다.)
// 모든 픽셀이 어떤 오브젝트에든 들어가므로 빠지는 픽셀이 없다.
// 결과: [{x, y, w, h, px, cut?, m?}] 읽는 순서(위 줄부터, 줄 안에서는 왼쪽부터). cut 이면 m = 자를 때 쓸 merge.
// 결과.merged = 상자가 겹치는 것끼리 합친 상자들 (같은 모양) — "이 그림이 소품 모음인가" 판단(classify.js)에만 쓴다.
//   판단은 2026-12-10 전과 같은 덩어리 수로 해서, 자르는 방식을 고쳐도 다른 그림의 분류가 바뀌지 않게.
// 너무 크거나 조각이 너무 많으면 null.
export function findObjects(mask, w, h, { merge = 2, maxObjects = 4000 } = {}) {
  if (w * h > 36e6) return null;
  const fa = mask.faint;
  let boxes = pixelGroups(i => mask[i] || (fa && fa[i]), w, h, merge);
  if (!boxes || boxes.length > maxObjects * 5) return null;
  // 6픽셀 안 되는 티끌이 다른 오브젝트 상자 안에 있거나 빈틈 merge 이하로 붙어 있으면 그 오브젝트에 붙인다 (가장 작은 상자).
  // 붙인 오브젝트는 parts 에 원래 덩어리와 티끌 상자를 적어 둔다 (모양대로 자를 때 같이 남기려고).
  const mg = Math.max(0, merge | 0);
  const bigs = boxes.filter(b => b.px >= 6), specks = boxes.filter(b => b.px < 6);
  if (bigs.length && specks.length && bigs.length * specks.length <= 2e7) {
    for (const s of specks) {
      let host = null, area = Infinity;
      for (const b of bigs) {
        const near = s.x0 - (b.x1 + 1) <= mg && b.x0 - (s.x1 + 1) <= mg && s.y0 - (b.y1 + 1) <= mg && b.y0 - (s.y1 + 1) <= mg;
        const a = (b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1);
        if (near && a < area) { area = a; host = b; }
      }
      if (!host) continue;
      if (!host.parts) host.parts = [[host.x0, host.y0, host.x1, host.y1]];
      host.parts.push([s.x0, s.y0, s.x1, s.y1]);
      host.x0 = Math.min(host.x0, s.x0); host.y0 = Math.min(host.y0, s.y0);
      host.x1 = Math.max(host.x1, s.x1); host.y1 = Math.max(host.y1, s.y1);
      host.px += s.px;
      s.dead = true;
    }
    boxes = boxes.filter(b => !b.dead);
  }
  // 상자가 겹치는 오브젝트 표시 (모양대로 잘라야 함)
  boxes.sort((a, b) => a.x0 - b.x0);
  for (let i = 0; i < boxes.length; i++) {
    const a = boxes[i];
    for (let k = i + 1; k < boxes.length && boxes[k].x0 <= a.x1; k++) {
      const b = boxes[k];
      if (b.y0 <= a.y1 && a.y0 <= b.y1) a.cut = b.cut = true;
    }
  }
  // 판단용: 겹치는 상자끼리 합치기 (더 합칠 게 없을 때까지 — 합쳐서 커진 상자가 다른 상자와 또 겹칠 수 있음)
  let merged = boxes.map(b => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, px: b.px }));
  for (let changed = boxes.some(b => b.cut); changed;) {
    changed = false;
    merged.sort((a, b) => a.x0 - b.x0);
    for (let i = 0; i < merged.length; i++) {
      const a = merged[i];
      if (a.dead) continue;
      for (let k = i + 1; k < merged.length; k++) {
        const b = merged[k];
        if (b.dead) continue;
        if (b.x0 > a.x1) break;
        if (b.y0 <= a.y1 && a.y0 <= b.y1) {
          if (b.x1 > a.x1) a.x1 = b.x1;
          if (b.y0 < a.y0) a.y0 = b.y0;
          if (b.y1 > a.y1) a.y1 = b.y1;
          a.px += b.px;
          b.dead = true;
          changed = true;
        }
      }
    }
    merged = merged.filter(b => !b.dead);
  }
  if (merged.length > maxObjects) return null;
  const out = readingOrder(boxes).map(b => {
    const o = { x: b.x0, y: b.y0, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1, px: b.px };
    if (b.cut) { o.cut = true; o.m = mg; if (b.parts) o.parts = b.parts; }
    return o;
  });
  out.merged = readingOrder(merged).map(b => ({ x: b.x0, y: b.y0, w: b.x1 - b.x0 + 1, h: b.y1 - b.y0 + 1, px: b.px }));
  return out;
}

// 읽는 순서: 세로 가운데가 지금 줄 범위 안이면 같은 줄, 줄 안에서는 왼쪽부터
function readingOrder(boxes) {
  const sorted = [...boxes].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const lines = [];
  for (const b of sorted) {
    const cy = (b.y0 + b.y1) / 2;
    const L = lines.length ? lines[lines.length - 1] : null;
    if (L && cy <= L.y1) { L.items.push(b); if (b.y1 > L.y1) L.y1 = b.y1; }
    else lines.push({ y0: b.y0, y1: b.y1, items: [b] });
  }
  const out = [];
  for (const L of lines) {
    L.items.sort((a, b) => a.x0 - b.x0);
    out.push(...L.items);
  }
  return out;
}

// 오브젝트 하나를 제 모양대로 잘라 낸 RGBA (상자 크기). 상자 안을 같은 규칙(빈틈 merge px 이하)으로 다시 묶어
// 상자와 꼭 맞는 묶음(box.parts 가 있으면 그 상자들과 꼭 맞는 묶음들 — 붙인 티끌 포함) = 그 오브젝트만 남기고,
// 상자 안에 들어온 옆 오브젝트 픽셀은 지운다.
// 맞는 묶음이 없으면(옛 규칙으로 합친 상자, 손으로 정한 상자 등) 상자 안을 그대로 돌려준다.
export function objectCrop(rgba, W, H, box, merge = 2) {
  const { x: bx, y: by, w: bw, h: bh } = box;
  const out = new Uint8ClampedArray(bw * bh * 4);
  for (let y = 0; y < bh; y++) {
    const sy = by + y;
    if (sy < 0 || sy >= H) continue;
    const x0 = Math.max(0, bx), x1 = Math.min(W, bx + bw);
    if (x1 > x0) out.set(rgba.subarray((sy * W + x0) * 4, (sy * W + x1) * 4), (y * bw + (x0 - bx)) * 4);
  }
  const R = Math.max(0, merge | 0) + 1;
  // 상자 안 그림 픽셀을 다시 묶는다 (구간마다 묶음 id 를 남겨, 맞는 묶음만 고를 수 있게)
  const on = i => out[i * 4 + 3] > 0;
  const parent = [], RY = [], RX0 = [], RX1 = [];
  const find = a => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[b] = a; };
  const recent = [];
  for (let y = 0; y < bh; y++) {
    const cur = [];
    let x = 0;
    while (x < bw) {
      if (!on(y * bw + x)) { x++; continue; }
      const x0 = x;
      while (x < bw && on(y * bw + x)) x++;
      const id = parent.length;
      parent.push(id); RY.push(y); RX0.push(x0); RX1.push(x - 1);
      for (let k = cur.length - 1; k >= 0 && RX1[cur[k]] >= x0 - R; k--) join(cur[k], id);
      for (const row of recent) for (const q of row) if (RX1[q] >= x0 - R && RX0[q] <= x - 1 + R) join(q, id);
      cur.push(id);
    }
    recent.push(cur);
    if (recent.length > R) recent.shift();
  }
  const ext = new Map();
  for (let id = 0; id < parent.length; id++) {
    const r = find(id);
    let e = ext.get(r);
    if (!e) ext.set(r, e = [RX0[id], RY[id], RX1[id], RY[id]]);
    if (RX0[id] < e[0]) e[0] = RX0[id];
    if (RY[id] < e[1]) e[1] = RY[id];
    if (RX1[id] > e[2]) e[2] = RX1[id];
    if (RY[id] > e[3]) e[3] = RY[id];
  }
  const want = (box.parts && box.parts.length ? box.parts.map(p => [p[0] - bx, p[1] - by, p[2] - bx, p[3] - by]) : [[0, 0, bw - 1, bh - 1]])
    .map(p => p.join(','));
  const keep = new Set();
  for (const [r, e] of ext) if (want.includes(e.join(','))) keep.add(r);
  if (!keep.size || keep.size === ext.size) return out;
  for (let id = 0; id < parent.length; id++) {
    if (keep.has(find(id))) continue;
    const row = RY[id] * bw;
    out.fill(0, (row + RX0[id]) * 4, (row + RX1[id] + 1) * 4);
  }
  return out;
}

// 줄 분석: 줄마다 다른 애니메이션(또는 색만 다른 판)인지 짐작
// variants: 위아래 줄의 같은 칸 모양이 거의 같고, 옆 칸끼리는 다름 → 같은 동작의 색·종류만 다른 판
// rowsEndEarly: 여러 줄이 중간에서 끝남 → 줄마다 길이가 다른 동작들
export function rowInfo(mask, w, h, grid) {
  const g = gridFrames(mask, w, h, { ...grid, row: null, count: 0, skipEmpty: false });
  const { rows, cols, cells } = g;
  const at = (c, r) => cells.find(x => x.col === c && x.row === r);
  const perRow = [];
  for (let r = 0; r < rows; r++) {
    let n = 0, last = -1;
    for (let c = 0; c < cols; c++) { const k = at(c, r); if (k && !k.empty) { n++; last = c; } }
    perRow.push({ filled: n, last });
  }
  const contentRows = perRow.map((p, i) => (p.filled ? i : -1)).filter(i => i >= 0);
  const iou = (a, b) => {
    let i = 0, u = 0;
    for (let y = 0; y < a.h; y++) {
      const ra = (a.y + y) * w, rb = (b.y + y) * w;
      for (let x = 0; x < a.w; x++) {
        const p = mask[ra + a.x + x], q = mask[rb + b.x + x];
        if (p && q) i++;
        if (p || q) u++;
      }
    }
    return u ? i / u : 1;
  };
  let vs = 0, vn = 0, hs = 0, hn = 0;
  const step = Math.max(1, Math.floor((rows * cols) / 160));
  let k = 0;
  for (let r = 0; r + 1 < rows; r++) for (let c = 0; c < cols; c++) {
    if (k++ % step) continue;
    const a = at(c, r), b = at(c, r + 1);
    if (a && b && (!a.empty || !b.empty)) { vs += iou(a, b); vn++; }
  }
  k = 0;
  for (let r = 0; r < rows; r++) for (let c = 0; c + 1 < cols; c++) {
    if (k++ % step) continue;
    const a = at(c, r), b = at(c + 1, r);
    if (a && b && (!a.empty || !b.empty)) { hs += iou(a, b); hn++; }
  }
  const same = vn ? vs / vn : 0, side = hn ? hs / hn : 0;
  const lastContent = contentRows.length ? contentRows[contentRows.length - 1] : -1;
  const endEarly = perRow.filter((p, i) => i < lastContent && p.filled && p.last < cols - 1).length;
  const variants = rows >= 2 && cols >= 2 && contentRows.length >= 2 && same >= 0.97 && same - side >= 0.1;
  const rowsEndEarly = rows >= 3 && cols >= 3 && endEarly >= 2 && perRow.every(p => !p.filled || p.filled >= 2);
  return { rows, cols, perRow, same, side, variants, rowsEndEarly, rowMode: variants || rowsEndEarly };
}

// 메인: 시트 분석
// hints: {cellW, cellH, count(기대 프레임 수), allowSquare}
export function analyzeSheet(mask, w, h, hints = {}) {
  const res = (g, reason, confidence) => {
    const gf = gridFrames(mask, w, h, g);
    return {
      mode: gf.frames.length >= 2 ? 'grid' : 'single',
      cellW: g.cellW, cellH: g.cellH, offX: g.offX || 0, offY: g.offY || 0,
      gapX: g.gapX || 0, gapY: g.gapY || 0, cols: gf.cols, rows: gf.rows,
      frameCount: gf.frames.length, emptyInside: gf.frames.filter(f => f.empty).length,
      sameFrames: sameShapes(mask, w, gf.frames),
      reason, confidence,
    };
  };
  const single = { mode: 'single', cellW: w, cellH: h, offX: 0, offY: 0, gapX: 0, gapY: 0, cols: 1, rows: 1, frameCount: 1, emptyInside: 0 };

  if (w < 2 || h < 2) return { ...single, reason: '너무 작음', confidence: 1 };

  // 1) 이름에 칸 크기가 적혀 있으면 그대로
  if (hints.cellW && hints.cellH && hints.cellW <= w && hints.cellH <= h &&
      (hints.cellW < w || hints.cellH < h)) {
    return res({ cellW: hints.cellW, cellH: hints.cellH }, '파일 이름에 칸 크기가 적혀 있음', 0.95);
  }

  const ix = axisInfo(mask, w, h, 'x');
  const iy = axisInfo(mask, w, h, 'y');
  const cx = bestAxis(ix, {});
  const cy = bestAxis(iy, {});

  // 2) 이름에 프레임 수가 적혀 있으면 (strip8 등)
  if (hints.count >= 2) {
    const n = hints.count;
    if (w % n === 0 && (w / n) >= 4 && w >= h) return res({ cellW: w / n, cellH: h, count: n }, '파일 이름의 프레임 수', 0.9);
    if (h % n === 0 && (h / n) >= 4) return res({ cellW: w, cellH: h / n, count: n }, '파일 이름의 프레임 수', 0.9);
  }

  // 3) 힌트 칸 크기 (같은 이름 Aseprite 캔버스, 같은 동작의 다른 시트 칸 크기)
  for (const c of hints.cells || []) {
    const [cw, ch] = c;
    if (!(cw >= 4 && ch >= 4) || cw > w || ch > h || (cw === w && ch === h)) continue;
    if (w % cw !== 0 || h % ch !== 0) continue;
    const okx = cw === w || testSize(ix, cw, false);
    const oky = ch === h || testSize(iy, ch, false);
    if (okx && oky) {
      const r = res({ cellW: cw, cellH: ch }, c[2] || '힌트 칸 크기와 맞음', 0.92);
      if (r.frameCount >= 2) return r;
    }
  }

  // 나누어떨어지는 후보 + 추천 후보(나머지가 있어도)
  const pickX = cx[0], pickY = cy[0];
  const optsX = [{ size: w, n: 1, used: 1 }, ...cx.filter(c => !c.nonDiv || c === pickX).slice(0, 40)];
  const optsY = [{ size: h, n: 1, used: 1 }, ...cy.filter(c => !c.nonDiv || c === pickY).slice(0, 40)];

  // 4) 기대 프레임 수(같은 동작의 Aseprite 등)가 있으면 그 수에 맞는 조합 우선
  if (hints.expected >= 2) {
    let best = null;
    for (const ax of optsX) {
      for (const ay of optsY) {
        if (ax.n === 1 && ay.n === 1) continue;
        const g = gridFrames(mask, w, h, { cellW: ax.size, cellH: ay.size });
        const nonEmpty = g.frames.filter(f => !f.empty).length;
        const diff = Math.abs(g.frames.length - hints.expected);
        const diff2 = Math.abs(nonEmpty - hints.expected);
        const d = Math.min(diff, diff2);
        // 같은 점수면: 빈틈 분석이 추천한 크기 → 한 줄짜리 → 칸이 작은 것
        const score = d * 1000 + (ax === pickX || (ax.n === 1 && !pickX) ? 0 : 10) +
          (ay === pickY || (ay.n === 1 && !pickY) ? 0 : 10) + (g.rows === 1 ? 0 : 1) + ax.size * ay.size / (w * h);
        if (d <= 1 && (!best || score < best.score)) best = { score, ax, ay, exact: d === 0 };
      }
    }
    if (best) {
      return res({ cellW: best.ax.size, cellH: best.ay.size },
        best.exact ? '같은 이름 Aseprite 의 프레임 수와 맞음' : '빈틈 분석 (프레임 수 거의 맞음)', best.exact ? 0.95 : 0.8);
    }
  }

  // 4) 빈틈(투명 경계) 분석: 가장 작은 깨끗한 칸
  const bx = cx[0], by = cy[0];
  if (bx || by) {
    const cellW = bx ? bx.size : w;
    const cellH = by ? by.size : h;
    const r = res({ cellW, cellH }, '투명한 빈틈으로 칸을 찾음', 0.75);
    if (r.frameCount >= 2) return r;
  }

  // 5) 빈틈이 없을 때: 프레임이 딱 붙은 띠일 수 있음 (칸 사이에 투명한 틈이 없음)
  //    같은 이름 식구 중에 이 그림의 정수배 크기(여러 프레임짜리)가 있으면 이 그림은 한 칸짜리로 봄
  if (!hints.singleFrame) {
    //  a) 이름이 같고 끝 낱말(상태)만 다른 한 칸짜리 짝 그림 크기로 나눠서, 칸끼리 모양이 닮았으면 그 칸
    for (const c of hints.touch || []) {
      const [cw, ch, why] = c;
      if (w % cw || h % ch) continue;
      const gf = gridFrames(mask, w, h, { cellW: cw, cellH: ch });
      if (gf.frames.length >= 2 && framesAlike(mask, w, gf.frames) >= 0.5) return res({ cellW: cw, cellH: ch }, why, 0.92);
    }
    //  b) 이름에 움직임 낱말(Press·Idle·Run …)이 있으면: 똑같이 나눴을 때 칸끼리 모양·색이 닮은 나눔
    if (hints.animName && hints.rgba) {
      const t = touchingGuess(mask, w, h, hints.rgba, hints.fam || []);
      if (t) {
        const r = res({ cellW: t.cw, cellH: t.ch }, `프레임이 붙은 띠로 추정 (칸끼리 ${Math.round(t.col * 100)}% 닮음)`, 0.7);
        if (r.frameCount >= 2) return r;
      }
    }
  }

  // 6) 빈틈이 없을 때: 정사각형 칸이 줄지어 있다고 가정
  if (hints.allowSquare !== false) {
    if (w % h === 0 && w / h >= 2 && w / h <= 64 && h <= 512) {
      return res({ cellW: h, cellH: h }, '정사각형 칸이 가로로 이어진 것으로 추정', 0.5);
    }
    if (h % w === 0 && h / w >= 2 && h / w <= 64 && w <= 512) {
      return res({ cellW: w, cellH: w }, '정사각형 칸이 세로로 이어진 것으로 추정', 0.5);
    }
  }
  return { ...single, reason: '한 장짜리로 보임', confidence: 0.6 };
}

// 이웃한 칸끼리 그림 모양(불투명한 자리)이 얼마나 겹치나: 겹친 넓이 ÷ 합친 넓이의 가운데값 (0~1)
// 애니메이션 프레임은 같은 자리에 비슷한 모양이라 높고, 서로 다른 그림을 아무 데서나 자르면 낮다.
export function framesAlike(mask, w, frames) {
  const fr = frames.filter(f => !f.empty).slice(0, 64);
  if (fr.length < 2) return 0;
  const v = [];
  for (let k = 1; k < fr.length; k++) {
    const a = fr[k - 1], b = fr[k];
    let inter = 0, uni = 0;
    const cw = Math.min(a.w, b.w), ch = Math.min(a.h, b.h);
    for (let y = 0; y < ch; y++) {
      const ra = (a.y + y) * w + a.x, rb = (b.y + y) * w + b.x;
      for (let x = 0; x < cw; x++) {
        const p = mask[ra + x], q = mask[rb + x];
        if (p || q) { uni++; if (p && q) inter++; }
      }
    }
    v.push(uni ? inter / uni : 0);
  }
  v.sort((x, y) => x - y);
  return v[v.length >> 1];
}

// 이웃한 칸끼리 같은 자리 픽셀이 (색까지) 거의 같은 비율의 가운데값 (0~1). 긴 기차·벽처럼 모양만 비슷한 한 장 그림을 걸러 냄
export function colorAlike(rgba, w, frames, least = false) {
  const v = [];
  for (let k = 1; k < Math.min(frames.length, 33); k++) {
    const a = frames[k - 1], b = frames[k];
    let same = 0, tot = 0;
    for (let y = 0; y < a.h; y++) {
      for (let x = 0; x < a.w; x++) {
        const i = ((a.y + y) * w + a.x + x) * 4, j = ((b.y + y) * w + b.x + x) * 4;
        if (rgba[i + 3] <= 8 && rgba[j + 3] <= 8) continue;
        tot++;
        if (Math.abs(rgba[i + 3] - rgba[j + 3]) < 40 && Math.abs(rgba[i] - rgba[j]) + Math.abs(rgba[i + 1] - rgba[j + 1]) + Math.abs(rgba[i + 2] - rgba[j + 2]) < 60) same++;
      }
    }
    v.push(tot ? same / tot : 0);
  }
  v.sort((x, y) => x - y);
  return v.length ? (least ? v[0] : v[v.length >> 1]) : 0;
}

// 두 칸의 같은 자리 픽셀이 (색까지) 거의 같은 비율. mirror 면 b 를 좌우로 뒤집어 비교
function pxAlike(rgba, w, a, b, mirror) {
  let same = 0, tot = 0;
  for (let y = 0; y < a.h; y++) {
    for (let x = 0; x < a.w; x++) {
      const i = ((a.y + y) * w + a.x + x) * 4, j = ((b.y + y) * w + b.x + (mirror ? b.w - 1 - x : x)) * 4;
      if (rgba[i + 3] <= 8 && rgba[j + 3] <= 8) continue;
      tot++;
      if (Math.abs(rgba[i + 3] - rgba[j + 3]) < 40 && Math.abs(rgba[i] - rgba[j]) + Math.abs(rgba[i + 1] - rgba[j + 1]) + Math.abs(rgba[i + 2] - rgba[j + 2]) < 60) same++;
    }
  }
  return tot ? same / tot : 0;
}

// 투명한 틈 없이 프레임이 붙은 가로(세로) 띠: n 등분해서 칸끼리 모양·색이 닮은 나눔 → {cw, ch, n, sim, col} 또는 null
// prefer: 이름 식구의 크기 [[w,h]…] — 그 크기로 나눠지면 먼저 (칸 모양 제한 없이). 단서 없이 짐작할 때는 3칸 이상만
// (2칸은 좌우 대칭인 한 장 그림을 반으로 자르기 쉬움)
export function touchingGuess(mask, w, h, rgba, prefer = []) {
  const cands = [];
  const tryAxis = horiz => {
    const len = horiz ? w : h, other = horiz ? h : w;
    for (let n = 2; n <= 64; n++) {
      if (len % n) continue;
      const s = len / n;
      if (s < 4) break;
      const pref = prefer.some(p => (horiz ? p[0] === s && p[1] === h : p[1] === s && p[0] === w));
      const asp = s / other;
      if (!pref && (n < 3 || n > 32 || s < 6 || asp < 0.4 || asp > 2.5)) continue;
      const frames = [...Array(n).keys()].map(k => (horiz ? { x: k * s, y: 0, w: s, h } : { x: 0, y: k * s, w, h: s }));
      const sim = framesAlike(mask, w, frames);
      if (sim < 0.6) continue;
      const col = colorAlike(rgba, w, frames);
      if (col < 0.6) continue;
      if (!pref) {
        // 칸이 전부 똑같으면(무늬가 되풀이되는 띠·바) 애니메이션이 아님
        if (colorAlike(rgba, w, frames, true) >= 0.97) continue;
        // 첫 칸과 끝 칸이 거울에 비친 듯 같으면(상자·칸의 왼쪽 끝 ↔ 오른쪽 끝) 좌우 대칭인 한 장 그림
        const a = frames[0], b = frames[frames.length - 1];
        //    (색칠 때문에 거울 비교가 조금 덜 맞아도, 그냥 비교보다 훨씬 잘 맞으면 같은 경우로 봄)
        if (horiz) {
          const mi = pxAlike(rgba, w, a, b, true), st = pxAlike(rgba, w, a, b, false);
          if ((mi >= 0.85 && st < 0.7) || (st < 0.5 && mi >= st + 0.25)) continue;
        }
      }
      cands.push({ cw: horiz ? s : w, ch: horiz ? h : s, n, sim, col, asp, pref });
    }
  };
  if (w >= 1.6 * h || prefer.length) tryAxis(true);
  if (h >= 1.6 * w || prefer.length) tryAxis(false);
  if (!cands.length) return null;
  // 식구 크기 → 정사각형에 가까운 칸 → 같으면 많이 나눈 쪽
  cands.sort((a, b) => (b.pref ? 1 : 0) - (a.pref ? 1 : 0) || Math.abs(Math.log(a.asp)) - Math.abs(Math.log(b.asp)) || b.n - a.n);
  return cands[0];
}

// 칸마다 모양(투명 영역)이 완전히 같은가 — 같은 슬롯·장식이 나란히 놓인 한 장 그림을 가려낼 때 씀
function sameShapes(mask, w, frames) {
  const fr = frames.filter(f => !f.empty).slice(0, 64);
  if (fr.length < 2) return false;
  const a = fr[0];
  for (let k = 1; k < fr.length; k++) {
    const b = fr[k];
    for (let y = 0; y < a.h; y++) {
      const ra = (a.y + y) * w + a.x, rb = (b.y + y) * w + b.x;
      for (let x = 0; x < a.w; x++) if (mask[ra + x] !== mask[rb + x]) return false;
    }
  }
  return true;
}

// 그림 모양 지문: 번호 붙은 낱장이 "한 애니메이션의 프레임"인지 "서로 다른 그림 모음(아이콘 등)"인지 가릴 때 쓴다.
//  occ  = 그림을 32×32 칸으로 줄였을 때 그림이 있는 칸 (모양)
//  hist = 그림 픽셀의 색 분포 (빨강·초록·파랑을 4단계씩 = 64칸, 합 1)
//  box  = 그림이 차지하는 상자 크기
export function imageSig(rgba, w, h) {
  const G = 32;
  const occ = new Uint8Array(G * G);
  const hist = new Float32Array(64);
  let n = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(G - 1, Math.floor(y * G / h));
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (rgba[i + 3] < 8) continue;
      occ[gy * G + Math.min(G - 1, Math.floor(x * G / w))] = 1;
      hist[(rgba[i] >> 6) * 16 + (rgba[i + 1] >> 6) * 4 + (rgba[i + 2] >> 6)]++;
      n++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (n) for (let k = 0; k < 64; k++) hist[k] /= n;
  return { occ, hist, n, bw: x1 >= 0 ? x1 - x0 + 1 : 0, bh: y1 >= 0 ? y1 - y0 + 1 : 0 };
}

// 두 그림이 얼마나 닮았나: shape = 모양 겹침(0~1), color = 색 분포 겹침(0~1), size = 상자 크기 비(0~1)
export function sigSimilarity(a, b) {
  if (!a || !b || !a.n || !b.n) return null;
  let i = 0, u = 0;
  for (let k = 0; k < a.occ.length; k++) { const p = a.occ[k], q = b.occ[k]; if (p && q) i++; if (p || q) u++; }
  let c = 0;
  for (let k = 0; k < 64; k++) c += Math.min(a.hist[k], b.hist[k]);
  const aa = a.bw * a.bh, bb = b.bw * b.bh;
  return { shape: u ? i / u : 1, color: c, size: Math.min(aa, bb) / Math.max(1, Math.max(aa, bb)) };
}

// 픽셀이 완전히 같은 그림 찾기용 지문 (FNV-1a). 크기도 같이 넣는다.
export function hashRGBA(data, w, h) {
  let x = (0x811c9dc5 ^ w ^ (h << 16)) >>> 0;
  if (data.byteOffset % 4 === 0) {
    const u = new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
    const step = u.length > 4e6 ? 7 : 1;
    for (let i = 0; i < u.length; i += step) { x ^= u[i]; x = Math.imul(x, 16777619); }
  } else {
    for (let i = 0; i < data.length; i++) { x ^= data[i]; x = Math.imul(x, 16777619); }
  }
  return (x >>> 0).toString(16) + ':' + w + 'x' + h;
}

// 내용이 있는 영역(투명 아닌 부분)의 경계 상자
export function contentBox(mask, w, h, x0 = 0, y0 = 0, cw = w, ch = h) {
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = y0; y < y0 + ch; y++) {
    const r = y * w;
    for (let x = x0; x < x0 + cw; x++) {
      if (mask[r + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

// 불투명 픽셀 비율 (배경/타일 판단용)
export function opaqueRatio(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) n += mask[i];
  return mask.length ? n / mask.length : 0;
}
