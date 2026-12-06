// 판정 상자·이벤트: 프레임마다 공격(atk)·피격(hurt) 상자와 이벤트 이름(hit·fx·sound·end·직접 쓴 이름).
//  - 자동: 그림이 있는 자리(불투명한 부분을 감싸는 상자)를 그 항목의 기본 종류로. 효과(FX)는 공격, 그 밖은 피격.
//    공격이면 "타격(hit)" 이벤트를 상자가 가장 커지는 쪽(최대 넓이의 절반을 처음 넘는 프레임)에 둔다.
//  - 다시 열어 넣은 AssetSorter JSON 에 상자·이벤트가 적혀 있으면 그게 자동값.
//  - 고친 프레임만 edit.hit.boxes[원본 프레임 번호] / edit.hit.events[원본 프레임 번호] 에 저장 (빈 배열 = "없음"으로 고침).
import { h } from './util.js';

export const HIT = {
  atk: { label: '공격', color: '#ff4f5e' },
  hurt: { label: '피격', color: '#3ddc84' },
};
export const EVENT_LABEL = { hit: '타격', fx: '효과', sound: '소리', move: '움직임', end: '끝' };
export const evLabel = e => EVENT_LABEL[e] || e;

// 불투명한 부분을 감싸는 상자 (없으면 null)
export function bboxOf(data, w, h, thr = 16) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[row + x * 4 + 3] > thr) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// 자동값 (프레임 k 마다) — 애니메이션 객체에 붙여 기억 (효과·시간을 고치면 애니메이션이 새로 만들어져서 저절로 다시 셈)
// imp(k): 다시 열어 넣은 JSON 의 그 프레임 {boxes, events} (없으면 null)
export function autoHit(anim, kind, imp = null) {
  const key = kind + (imp ? '|imp' : '');
  if (!anim._hitAuto) anim._hitAuto = new Map();
  if (anim._hitAuto.has(key)) return anim._hitAuto.get(key);
  const n = anim.count, boxes = [], events = [];
  if (imp && [...Array(n).keys()].some(k => imp(k))) {
    for (let k = 0; k < n; k++) {
      const f = imp(k);
      boxes.push(f && f.boxes ? f.boxes.map(b => ({ ...b })) : []);
      events.push(f && f.events ? f.events.slice() : []);
    }
  } else if (kind === 'none') {
    for (let k = 0; k < n; k++) { boxes.push([]); events.push([]); }
  } else {
    const areas = [];
    for (let k = 0; k < n; k++) {
      const bb = bboxOf(anim.rgba(k), anim.w, anim.h);
      boxes.push(bb ? [{ type: kind, ...bb }] : []);
      areas.push(bb ? bb.w * bb.h : 0);
      events.push([]);
    }
    if (kind === 'atk' && n > 1) {
      const max = Math.max(...areas);
      const k = areas.findIndex(a => a > 0 && a >= max * 0.5);
      if (k >= 0) events[k].push('hit');
    }
  }
  const v = { boxes, events };
  anim._hitAuto.set(key, v);
  return v;
}

// 프레임 k 의 판정 (고친 것 먼저, 없으면 자동)
export function hitAt(edit, anim, k, kind, imp = null) {
  const H = (edit && edit.hit) || {};
  const kk = H.auto || kind;
  const auto = autoHit(anim, kk, imp);
  const src = anim.srcIndex ? anim.srcIndex(k) : k;
  const eb = H.boxes && H.boxes[src], ee = H.events && H.events[src];
  return {
    boxes: eb !== undefined ? eb : (auto.boxes[k] || []),
    events: ee !== undefined ? ee : (auto.events[k] || []),
    editedBoxes: eb !== undefined, editedEvents: ee !== undefined, kind: kk, src,
  };
}
export function hitEdited(edit) {
  const H = edit && edit.hit;
  return !!H && (!!H.auto || Object.keys(H.boxes || {}).length > 0 || Object.keys(H.events || {}).length > 0);
}
export function hitStore(edit) {
  if (!edit.hit) edit.hit = {};
  if (!edit.hit.boxes) edit.hit.boxes = {};
  if (!edit.hit.events) edit.hit.events = {};
  return edit.hit;
}

// 미리보기에 상자 그리기. ox, oy = 그림 왼쪽 위가 화면 그림 좌표에서 어디인지(겹치기는 기준점 자리)
export function drawBoxes(g, r, boxes, { ox = 0, oy = 0, sel = -1, events = [] } = {}) {
  const dpr = window.devicePixelRatio || 1, z = r.z;
  g.save();
  boxes.forEach((b, i) => {
    const c = (HIT[b.type] || HIT.hurt).color;
    const x = r.x + (ox + b.x) * z, y = r.y + (oy + b.y) * z, w = b.w * z, hh = b.h * z;
    g.fillStyle = c + '26';
    g.fillRect(x, y, w, hh);
    g.lineWidth = Math.max(1, Math.round((i === sel ? 2 : 1.2) * dpr));
    g.strokeStyle = c;
    g.strokeRect(x + 0.5, y + 0.5, w - 1, hh - 1);
    const fs = Math.round(10 * dpr);
    g.font = `bold ${fs}px "Segoe UI", sans-serif`;
    const lab = (HIT[b.type] || HIT.hurt).label;
    g.fillStyle = 'rgba(10,12,20,.75)';
    g.fillRect(x, y - fs - 3 * dpr, g.measureText(lab).width + 6 * dpr, fs + 3 * dpr);
    g.fillStyle = c;
    g.fillText(lab, x + 3 * dpr, y - 3 * dpr);
    if (i === sel) {
      const hs = Math.max(4, Math.round(4 * dpr));
      g.fillStyle = '#fff';
      for (const [hx, hy] of [[x, y], [x + w, y], [x, y + hh], [x + w, y + hh]]) g.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
    }
  });
  if (events.length) {
    const fs = Math.round(12 * dpr);
    g.font = `bold ${fs}px "Segoe UI", sans-serif`;
    const t = '▲ ' + events.map(evLabel).join(' · ');
    g.fillStyle = 'rgba(10,12,20,.8)';
    g.fillRect(r.x, r.y - fs - 8 * dpr, g.measureText(t).width + 10 * dpr, fs + 6 * dpr);
    g.fillStyle = '#ffd27a';
    g.fillText(t, r.x + 5 * dpr, r.y - 6 * dpr);
  }
  g.restore();
}

// 누른 자리의 상자와 잡은 곳(가운데 = 옮기기, 모서리 = 크기)
export function boxAt(boxes, px, py, z) {
  const tol = Math.max(1.5, 5 / z);
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i];
    const corners = { nw: [b.x, b.y], ne: [b.x + b.w, b.y], sw: [b.x, b.y + b.h], se: [b.x + b.w, b.y + b.h] };
    for (const [m, [cx, cy]] of Object.entries(corners)) if (Math.abs(px - cx) <= tol && Math.abs(py - cy) <= tol) return { i, mode: m };
  }
  for (let i = boxes.length - 1; i >= 0; i--) {
    const b = boxes[i];
    if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return { i, mode: 'move' };
  }
  return null;
}
// 끌기: 처음 상자 b0 에서 dx, dy 만큼
export function dragBox(b0, mode, dx, dy) {
  const b = { ...b0 };
  if (mode === 'move') { b.x = Math.round(b0.x + dx); b.y = Math.round(b0.y + dy); return b; }
  let x0 = b0.x, y0 = b0.y, x1 = b0.x + b0.w, y1 = b0.y + b0.h;
  if (mode.includes('w')) x0 = Math.round(b0.x + dx); else x1 = Math.round(x1 + dx);
  if (mode.includes('n')) y0 = Math.round(b0.y + dy); else y1 = Math.round(y1 + dy);
  b.x = Math.min(x0, x1); b.y = Math.min(y0, y1);
  b.w = Math.max(1, Math.abs(x1 - x0)); b.h = Math.max(1, Math.abs(y1 - y0));
  return b;
}

// 내보내는 JSON (Aseprite·TexturePacker 와 같은 모양 + 판정·기준점). 다시 열면 이 툴이 그대로 읽어서 겹치기에 쓸 수 있다.
// entries: [{rect:{x,y,w,h}, ms, boxes, events}] (프레임 차례대로. 같은 그림이면 같은 rect), frameW/H = 칸 크기, origin = 기준점(칸 안 픽셀)
export function atlasJSON({ name, image, sheetW, sheetH, frameW, frameH, entries, origin, loop = 'loop' }) {
  const frames = entries.map((e, i) => {
    const f = {
      filename: `${name} ${i}`, frame: { x: e.rect.x, y: e.rect.y, w: e.rect.w, h: e.rect.h }, rotated: false, trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: frameW, h: frameH }, sourceSize: { w: frameW, h: frameH }, duration: Math.round(e.ms * 1000) / 1000,
    };
    if (e.boxes && e.boxes.length) f.boxes = e.boxes.map(b => ({ type: b.type, x: b.x, y: b.y, w: b.w, h: b.h }));
    if (e.events && e.events.length) f.events = e.events.slice();
    if (e.blank) f.blank = true;
    return f;
  });
  return {
    frames,
    meta: {
      app: 'AssetSorter', version: '1', image, format: 'RGBA8888', size: { w: sheetW, h: sheetH }, scale: '1',
      frameTags: [{ name, from: 0, to: Math.max(0, frames.length - 1), direction: loop === 'pingpong' ? 'pingpong' : 'forward' }],
      origin: origin ? { x: origin.x, y: origin.y } : null,
      pivot: origin ? { x: Math.round(origin.x / frameW * 1e4) / 1e4, y: Math.round((1 - origin.y / frameH) * 1e4) / 1e4 } : null,
      loop,
      note: 'frames[].boxes: 판정 상자(type atk=공격, hurt=피격, 칸 왼쪽 위 기준 픽셀), frames[].events: 그 프레임이 시작할 때의 이벤트, meta.origin: 기준점(칸 왼쪽 위 기준 픽셀)',
    },
  };
}

// 오른쪽 칸: 지금 프레임 판정·이벤트 고치기
// ctx: { it, anim, k, kind, imp, onChange(), selBox, setSel(i), goFrame(k) }
export function hitPanel(ctx) {
  const { it, anim, k, kind, imp } = ctx;
  const cur = hitAt(it.edit, anim, k, kind, imp);
  const out = [];
  out.push(h('h3', `판정·이벤트 — ${k + 1}번 프레임${cur.editedBoxes || cur.editedEvents ? ' ✎' : ' (자동)'}`));
  out.push(h('div.note', '미리보기에서 상자를 끌면 옮겨지고, 모서리를 끌면 크기가 바뀌어요. 고친 프레임만 기억하고 나머지는 자동이에요. ← → 로 프레임을 넘기며 고치세요.'));
  const H = (it.edit && it.edit.hit) || {};
  const autoSel = h('select',
    h('option', { value: '', selected: !H.auto }, `기본 (${HIT[kind] ? HIT[kind].label : '없음'})`),
    h('option', { value: 'hurt', selected: H.auto === 'hurt' }, '피격 (몸)'),
    h('option', { value: 'atk', selected: H.auto === 'atk' }, '공격 (효과·무기)'),
    h('option', { value: 'none', selected: H.auto === 'none' }, '없음'));
  autoSel.addEventListener('change', () => { ctx.setAuto(autoSel.value || null); });
  out.push(h('div.kv', h('label', '자동 상자 종류'), autoSel));
  const set = boxes => ctx.setBoxes(boxes);
  const boxes = cur.boxes.map(b => ({ ...b }));
  const list = h('div.hit-list');
  if (!boxes.length) list.append(h('div.muted', '이 프레임엔 상자가 없어요.'));
  boxes.forEach((b, i) => {
    const typeSel = h('select', ...Object.entries(HIT).map(([v, x]) => h('option', { value: v, selected: b.type === v }, x.label)));
    typeSel.addEventListener('change', () => { boxes[i].type = typeSel.value; set(boxes); });
    const num = key => {
      const e = h('input.num', { type: 'number', value: b[key], style: { width: '52px' } });
      e.addEventListener('change', () => { const v = Math.round(+e.value); if (!Number.isFinite(v)) return; boxes[i][key] = key === 'w' || key === 'h' ? Math.max(1, v) : v; set(boxes); });
      return e;
    };
    const row = h('div.hit-row' + (i === ctx.selBox ? '.on' : ''), { onclick: e => { if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT') ctx.setSel(i); } },
      h('span.hit-dot', { style: { background: (HIT[b.type] || HIT.hurt).color } }), typeSel,
      'x', num('x'), 'y', num('y'), 'w', num('w'), 'h', num('h'),
      h('button.btn.small', { title: '이 상자 지우기', onclick: () => { boxes.splice(i, 1); set(boxes); } }, '✕'));
    list.append(row);
  });
  out.push(list);
  const add = type => {
    const bb = bboxOf(anim.rgba(k), anim.w, anim.h) || { x: 0, y: 0, w: anim.w, h: anim.h };
    const b = type === 'atk'
      ? { type, x: Math.round(bb.x + bb.w * 0.5), y: Math.round(bb.y + bb.h * 0.2), w: Math.max(4, Math.round(bb.w * 0.5)), h: Math.max(4, Math.round(bb.h * 0.5)) }
      : { type, ...bb };
    boxes.push(b);
    set(boxes);
    ctx.setSel(boxes.length - 1);
  };
  out.push(h('div.btn-row', { style: { flexWrap: 'wrap' } },
    h('button.btn.small', { onclick: () => add('atk') }, '＋ 공격 상자'),
    h('button.btn.small', { onclick: () => add('hurt') }, '＋ 피격 상자'),
    k > 0 ? h('button.btn.small', { title: '앞 프레임 상자를 그대로 가져와요', onclick: () => set(hitAt(it.edit, anim, k - 1, kind, imp).boxes.map(b => ({ ...b }))) }, '앞 프레임에서 복사') : null,
    cur.editedBoxes ? h('button.btn.small', { onclick: () => ctx.resetBoxes() }, '이 프레임 자동으로') : null,
    h('button.btn.small', { onclick: () => ctx.resetAll() }, '모든 프레임 자동으로')));
  // 이벤트
  out.push(h('h3', '이벤트 (이 프레임이 시작할 때)'));
  const evs = cur.events.slice();
  const setEv = v => ctx.setEvents(v);
  const chips = h('div.row', { style: { gap: '4px', flexWrap: 'wrap' } });
  if (!evs.length) chips.append(h('span.muted', '없음'));
  evs.forEach((e, i) => chips.append(h('span.ev-chip', evLabel(e), h('b', { title: '빼기', onclick: () => { evs.splice(i, 1); setEv(evs); } }, ' ✕'))));
  out.push(chips);
  const inp = h('input', { placeholder: '이벤트 이름 (영어 권장, 예: hit, spawn_fx)', style: { flex: 1 } });
  const addEv = name => { name = String(name || '').trim(); if (!name || evs.includes(name)) return; evs.push(name); setEv(evs); };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') addEv(inp.value); });
  out.push(h('div.row.gap', { style: { marginTop: '6px' } }, inp, h('button.btn.small', { onclick: () => addEv(inp.value) }, '넣기')));
  out.push(h('div.row', { style: { gap: '4px', flexWrap: 'wrap', marginTop: '4px' } },
    ...Object.keys(EVENT_LABEL).map(e => h('button.btn.small', { onclick: () => addEv(e) }, `+ ${EVENT_LABEL[e]}(${e})`)),
    cur.editedEvents ? h('button.btn.small', { onclick: () => ctx.resetEvents() }, '자동으로') : null));
  // 전체 이벤트 목록
  const all = [];
  for (let j = 0; j < anim.count; j++) { const x = hitAt(it.edit, anim, j, kind, imp); if (x.events.length) all.push([j, x.events]); }
  if (all.length) {
    out.push(h('div.note', '이벤트가 있는 프레임: ', ...all.map(([j, e]) => h('span.link', { style: { marginRight: '8px' }, onclick: () => ctx.goFrame(j) }, `${j + 1}번 ${e.map(evLabel).join('·')}`))));
  }
  out.push(h('div.note', '내보낼 때 상자·이벤트는 시트 옆 JSON(이름.json)의 프레임마다 들어가요. 유니티 .anim 이벤트는 내보내기 창에서 켤 수 있어요.'));
  return out;
}
