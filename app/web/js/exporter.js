// 정리해서 내보내기: 어떤 파일을 어디로 복사/생성할지 계획을 세우고 실행한다.
import { safeName, pad } from './util.js';
import { post, postRaw } from './api.js';
import { encodePNG } from './png.js';
import { isGenericDir, GENERIC_STEM } from './classify.js';
import { unityFiles, singleMeta, spritesMeta } from './unity.js';
import { adjActive } from './adjust.js';
import { atlasJSON } from './hitbox.js';

const GROUP_DIR = {
  sprite: 'sprites', tileset: 'tilesets', background: 'backgrounds', ui: 'ui', audio: 'audio', props: 'props',
  font: 'fonts', doc: '_license', preview: '_preview', other: 'other', fx: 'fx',
};

export const DEFAULT_OPTS = {
  sheetFrames: true,   // 시트 → 프레임 PNG
  aseExport: true,     // Aseprite → PNG (태그/레이어별)
  seqStrip: false,     // 낱장 묶음 → 한 줄 시트
  uiSlice: false,      // UI 아이콘 묶음 칸마다 자르기
  strips: true,        // 프레임 뽑을 때 한 줄 시트도 같이
  writeInfo: true,     // _sorted_info.json
  objSlice: true,      // 오브젝트 모음 → 오브젝트마다 자른 PNG
  unity: true,         // 유니티 .anim + 시트 PNG + .meta (_unity 폴더)
  ppu: 100,            // 유니티 Pixels Per Unit
};

// 내보낼 분류 폴더와 뜻이 같은 원본 폴더 이름은 빼서 "backgrounds/Backgrounds/" 같은 겹침을 막는다
const SAME_AS_GROUP = {
  background: /^(backgrounds?|bgs?|backdrops?|parallax)$/i,
  audio: /^(audio|sounds?|sfx|se|music|bgm|musics)$/i,
  ui: /^(ui|gui|hud|icons?|interface)$/i,
  tileset: /^(tiles?|tilesets?|tilemaps?)$/i,
  font: /^(fonts?)$/i,
  fx: /^(fx|vfx|effects?)$/i,
  props: /^(props?|objects?|decor(ations?)?)$/i,
  other: /^(others?|misc|etc)$/i,
};

// "Part 1", "Vol 2" 처럼 번호 붙은 묶음 폴더는 내보낼 때 살린다 (팩 안 미리보기 GIF 와 짝이 맞게)
const NUMBERED_SET = /^(part|vol(?:ume)?|set|pack|batch|chapter|page) ?\d+$/i;

function dirParts(p, group) {
  const a = p.split('/');
  a.pop();
  const same = SAME_AS_GROUP[group];
  return a.filter(d => d && (NUMBERED_SET.test(d.trim()) || !isGenericDir(d)) && !(same && same.test(d.trim()))).map(d => safeName(d));
}

function stemOf(n) { return n.replace(/\.[^.]+$/, ''); }

export function isAnimRole(it) {
  return (it.role === 'anim' || ['sheet', 'sequence', 'aseprite'].includes(it.group)) && it.group !== 'fx' && it.role !== 'fx' && it.role !== 'ui';
}

export function destDir(it) {
  const ch = safeName(it.char || '캐릭터');
  const ac = safeName(it.action || it.name);
  // 부위별로 나눈 판(머리·왼팔 따로)은 그 동작 폴더 안 separated/ 로
  if (it.part) return `characters/${ch}/${ac}/separated`;
  // UI 팩의 Aseprite 원본
  if (it.kind === 'aseprite' && it.role === 'ui') return 'ui/_aseprite';
  if (isAnimRole(it)) return `characters/${ch}/${ac}`;
  if (it.group === 'fx' || it.role === 'fx') {
    if (it.fxOf) return `characters/${ch}/${safeName(it.fxOf)}`;
    const parts = dirParts(it.main.p, 'fx');
    // 파일 이름이 뜻 없으면 (sprite-sheet.png) 폴더 구조가 곧 이름 → 원래 폴더 모양 그대로
    if (GENERIC_STEM.test((it.main.stem || '').trim())) return ['fx', ...parts].join('/');
    if (parts.length && parts[parts.length - 1].toLowerCase() === ac.toLowerCase()) parts.pop();
    return ['fx', ...parts, ac].join('/');
  }
  const base = GROUP_DIR[it.group] || 'other';
  if (['doc', 'preview', 'font', 'tileset'].includes(it.group)) return base;
  const extra = dirParts(it.main.p, it.group);
  return [base, ...extra].join('/');
}

// 계획 세우기 ---------------------------------------------------------
// 결과: {ops: [...], tops: Map(최상위폴더 → 개수), genCount}
export function planExport(S, opts) {
  const ops = [];
  const used = new Set();
  const uniq = p => {
    let q = p, i = 2;
    const m = p.match(/^(.*?)(\.[^./]+)?$/);
    while (used.has(q.toLowerCase())) q = `${m[1]} (${i++})${m[2] || ''}`;
    used.add(q.toLowerCase());
    return q;
  };
  // 색·상태 묶음은 안의 파일마다 원래 자리로 내보낸다
  const items = S.items.filter(it => it.include).flatMap(it => (it.kind === 'variants' ? it.members : [it]));
  const info = [];
  let genCount = 0;

  for (const it of items) {
    const dir = destDir(it);
    const rec = { name: it.name, group: it.group, kind: it.kind, character: it.char, action: it.action, source: it.main.p, files: [] };
    const copy = (src, dst) => { const d = uniq(dst); ops.push({ t: 'copy', src, dst: d }); rec.files.push(d); return d; };
    const fileName = f => safeName(f.n);

    if (it.kind === 'sequence') {
      const sub = `${dir}/${safeName(it.name || it.action)}_frames`;
      it.files.forEach(f => copy(f.p, `${sub}/${fileName(f)}`));
      rec.frameCount = it.files.length;
      rec.frameSize = [it.w, it.h];
      rec.fps = it.fps || 12;
      if (opts.seqStrip) {
        const dst = uniq(`${dir}/${safeName(it.name || it.action)}_strip.png`);
        ops.push({ t: 'gen', item: it, what: 'seq-strip', dst });
        rec.files.push(dst);
        genCount++;
      }
    } else {
      copy(it.main.p, `${dir}/${fileName(it.main)}`);
      if (it.atlas) copy(it.atlas, `${dir}/${safeName(it.atlas.split('/').pop())}`);
      (it.main.extras || []).forEach(x => copy(x, `${dir}/${safeName(x.split('/').pop())}`));
      (it.pages || []).forEach(p => copy(p, `${dir}/${safeName(p.split('/').pop())}`));
    }

    if (it.kind === 'sheet') {
      rec.grid = { ...it.grid };
      rec.frameCount = it.frameCount;
      rec.frameSize = [it.grid.cellW, it.grid.cellH];
      rec.fps = it.fps || 12;
      const want = it.group === 'ui' ? opts.uiSlice : opts.sheetFrames;
      const atlasTags = it._atlas && it._atlas.frames.length && it._atlas.tags.length;
      if (it.rowMode) rec.rowMode = true;
      if (atlasTags) rec.atlasTags = it._atlas.tags;
      // 누락 검사 결과: 프레임 PNG 로 자를 때 어느 프레임에도 안 들어가는 픽셀 (원본 시트는 그대로 복사됨)
      if (it.loss && !(it._atlas && it._atlas.frames.length)) rec.lostPixels = { count: it.loss.n, faint: it.loss.faint, edge: it.loss.edge, gap: it.loss.gap, unusedCells: it.loss.cell, box: it.loss.box };
      // 짝 프레임 데이터(json)가 있으면 칸 대신 그 정보가 정답: 프레임 원래 크기·시간·반복 방식
      if (it._atlas && it._atlas.frames.length) {
        const fr = it._atlas.frames;
        delete rec.grid;
        rec.atlas = it.atlas;
        rec.frameSize = [Math.max(...fr.map(f => f.sw || f.w)), Math.max(...fr.map(f => f.sh || f.h))];
        if (fr.some(f => f.dur)) rec.durations = fr.map(f => f.dur || null);
        if (it._atlas.loop) rec.loop = it._atlas.loop;
        if (it._atlas.pivot) rec.pivot = it._atlas.pivot;
        const empty = fr.filter(f => f.empty).length;
        if (empty) rec.emptyFrames = empty;
      }
      if (want && it.frameCount >= 2) {
        const stem = safeName(stemOf(it.main.n));
        if (it.rowMode && !atlasTags) {
          // 줄마다 따로: 이름_row01/, 이름_row01_strip.png …
          ops.push({ t: 'gen', item: it, what: 'sheet-rows', dir, stem, uniq, rec });
        } else if (atlasTags) {
          ops.push({ t: 'gen', item: it, what: 'atlas-tags', dir, stem, uniq, rec });
        } else {
          ops.push({ t: 'gen', item: it, what: 'sheet-frames', dir: `${dir}/${stem}_frames`, stem, uniq });
          rec.framesDir = `${dir}/${stem}_frames`;
        }
        genCount += it.frameCount;
      }
    }
    if (it.kind === 'aseprite' && it.main.ase) {
      const a = it.main.ase;
      rec.canvas = [a.width, a.height];
      rec.frameCount = a.frameCount;
      rec.durations = a.durations;
      rec.tags = a.tags;
      rec.layers = a.layers.map(L => ({ name: L.name, visible: L.visible, type: L.type }));
      if (opts.aseExport && (it.aseMode || 'auto') !== 'none') {
        ops.push({ t: 'gen', item: it, what: 'ase', dir, stem: safeName(stemOf(it.main.n)), uniq, rec });
        genCount += a.frameCount + (a.tags.length || 1);
      }
    }
    // 한 장 그림에 효과를 넣었으면 원본 옆에 효과 넣은 그림도 하나 더
    if (it.kind === 'single' && it.edit && adjActive(it.edit.adj)) {
      const dst = uniq(`${dir}/${safeName(stemOf(it.main.n))}_효과.png`);
      ops.push({ t: 'gen', item: it, what: 'single-edit', dst });
      rec.files.push(dst);
      genCount++;
    }
    if (it.kind === 'gif' && opts.sheetFrames && it.frameCount >= 2) {
      const stem = safeName(stemOf(it.main.n));
      ops.push({ t: 'gen', item: it, what: 'anim-frames', dir: `${dir}/${stem}_frames`, parent: dir, stem, uniq });
      genCount += it.frameCount;
    }
    if (it.kind === 'tiles') rec.tileSize = [it.grid.cellW, it.grid.cellH];
    if (it.edit) rec.edit = it.edit; // 고친 효과·프레임 시간 (새로 만드는 파일에만 들어감)
    // 유니티 애니메이션: 움직이는 것만 (UI 는 움직임 이름이 있는 시트만, 소개 그림은 빼고)
    const animated = (it.kind === 'sheet' && (it.frameCount || 0) >= 2 && (it.group !== 'ui' || it.uiAnim)) ||
      (it.kind === 'sequence' && it.files.length >= 2) || (it.kind === 'aseprite' && it.main.ase && it.main.ase.frameCount >= 2) ||
      (it.kind === 'gif' && (it.frameCount || 0) >= 2);
    if (opts.unity && animated && it.group !== 'preview') {
      ops.push({ t: 'gen', item: it, what: 'unity', dir: `_unity/${dir}`, uniq, rec });
      genCount += 3;
    }
    // 오브젝트 모음: 상자 위치를 적고(유니티에서 같은 자리로 자를 때), 오브젝트마다 딱 맞게 자른 PNG
    if (it.kind === 'objects' && it.objects) {
      // cut: 상자가 옆 오브젝트와 겹쳐서, 상자째가 아니라 제 모양대로 잘랐다는 표시
      rec.objects = it.objects.map(o => ({ x: o.x, y: o.y, w: o.w, h: o.h, ...(o.cut ? { cut: true } : {}) }));
      rec.objectCount = it.objects.length;
      if (opts.objSlice) {
        const stem = safeName(stemOf(it.main.n));
        rec.objectsDir = `${dir}/${stem}_objects`;
        ops.push({ t: 'gen', item: it, what: 'objects', dir: rec.objectsDir, stem, uniq, rec });
        genCount += it.objects.length;
      }
    }
    info.push(rec);
  }

  // 라이선스 글 모음 + 정리 안내
  const tops = new Map();
  for (const o of ops) {
    const top = (o.dst || o.dir).split('/')[0];
    tops.set(top, (tops.get(top) || 0) + (o.t === 'copy' ? 1 : 0));
  }
  return { ops, info, tops, genCount, copyCount: ops.filter(o => o.t === 'copy').length };
}

// 유니티 프로젝트로 보내기 계획 ------------------------------------------
// 애니메이션 → 시트+.meta+.anim, 그림 → 원본(효과 넣었으면 효과 넣은 것)+도트용 .meta,
// 타일셋·소품 모음·정지 시트 → 칸·오브젝트마다 스프라이트로 자른 .meta, 소리·폰트 → 그대로, 문서 → _license
export function isAnimatedItem(it) {
  return ((it.kind === 'sheet' && (it.frameCount || 0) >= 2 && (it.group !== 'ui' || it.uiAnim)) ||
    (it.kind === 'sequence' && it.files.length >= 2) || (it.kind === 'aseprite' && it.main.ase && it.main.ase.frameCount >= 2) ||
    (it.kind === 'gif' && (it.frameCount || 0) >= 2)) && it.group !== 'preview';
}
export function planUnityProject(S, opts) {
  const ops = [];
  const used = new Set();
  const uniq = p => {
    let q = p, i = 2;
    const m = p.match(/^(.*?)(\.[^./]+)?$/);
    while (used.has(q.toLowerCase())) q = `${m[1]} (${i++})${m[2] || ''}`;
    used.add(q.toLowerCase());
    return q;
  };
  const items = S.items.filter(it => it.include).flatMap(it => (it.kind === 'variants' ? it.members : [it]));
  let genCount = 0;
  const count = { anim: 0, image: 0, sliced: 0, audio: 0, doc: 0, skipped: 0 };
  for (const it of items) {
    const dir = destDir(it).replace(/^_preview/, 'preview');
    const name = safeName(it.main.n);
    if (isAnimatedItem(it)) {
      ops.push({ t: 'gen', item: it, what: 'unity', dir, uniq, rec: {} });
      genCount += 3; count.anim++;
      continue;
    }
    if (it.kind === 'doc') { ops.push({ t: 'copy', src: it.main.p, dst: uniq(`_license/${name}`) }); count.doc++; continue; }
    if (['audio', 'font'].includes(it.kind)) {
      if (opts.unityAudio !== false) { ops.push({ t: 'copy', src: it.main.p, dst: uniq(`${dir}/${name}`) }); count.audio++; } else count.skipped++;
      continue;
    }
    if (it.main.k !== 'image' || it.group === 'preview' || ['aseprite', 'gif', 'sequence'].includes(it.kind)) { count.skipped++; continue; }
    const edited = it.kind === 'single' && it.edit && adjActive(it.edit.adj);
    const stem = safeName(stemOf(it.main.n));
    const dst = uniq(`${dir}/${edited ? stem + '.png' : name}`);
    if (edited) ops.push({ t: 'gen', item: it, what: 'single-edit', dst });
    else ops.push({ t: 'copy', src: it.main.p, dst });
    ops.push({ t: 'gen', item: it, what: 'u-meta', dst, edited });
    genCount++;
    // 상자가 옆 오브젝트와 겹치는 오브젝트는 한 장 위 상자(스프라이트)로 자르면 옆 그림이 섞인다 → 제 모양대로 잘라 따로 PNG
    const cutN = it.kind === 'objects' && !edited && it.objects ? it.objects.filter(o => o.cut).length : 0;
    if (cutN) { ops.push({ t: 'gen', item: it, what: 'u-objcut', dir: `${dir}/${stem}_objects`, stem, uniq }); genCount += cutN * 2; }
    if (['tiles', 'objects', 'sheet'].includes(it.kind) && !edited) count.sliced++; else count.image++;
  }
  return { ops, info: [], tops: new Map(), genCount, copyCount: ops.filter(o => o.t === 'copy').length, unityProject: true, count };
}

function gridRects(w, h, g) {
  const cw = g.cellW, ch = g.cellH, ox = g.offX || 0, oy = g.offY || 0, gx = g.gapX || 0, gy = g.gapY || 0;
  const cols = g.cols || Math.max(1, Math.floor((w - ox + gx) / (cw + gx)));
  const rows = g.rows || Math.max(1, Math.floor((h - oy + gy) / (ch + gy)));
  const out = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = ox + c * (cw + gx), y = oy + r * (ch + gy);
    if (x + cw <= w && y + ch <= h) out.push({ x, y, w: cw, h: ch });
  }
  return out;
}

// 실행 ---------------------------------------------------------
// deps: { animFor(item) → Promise<anim>, getAseDoc(item) → Promise<AseDoc>, aseDefaults(item, doc) }
export async function runExport(S, plan, opts, outDir, packFolderName, deps, onProgress) {
  const begin = plan.unityProject
    ? await post('/api/export/begin', { pack: S.pack.id, mode: 'unity', unityProject: opts.unityProject, subdir: opts.unitySubdir || 'AssetSorter', packName: packFolderName })
    : await post('/api/export/begin', { pack: S.pack.id, outDir, packName: packFolderName, mode: opts.overwrite ? 'overwrite' : 'new' });
  const eid = begin.exportId;
  const errors = [];
  let done = 0;
  const total = plan.copyCount + plan.genCount + 3;
  const tick = (n = 1, msg) => { done += n; onProgress && onProgress(Math.min(1, done / total), msg); };

  const writePNG = async (dst, w, h, data) => {
    const png = await encodePNG(w, h, data);
    await postRaw('/api/export/write', png, { exportId: eid, dst });
  };
  const writeText = async (dst, text) => {
    await postRaw('/api/export/write', new TextEncoder().encode(text), { exportId: eid, dst });
  };

  // 1) 복사 (50개씩)
  const copies = plan.ops.filter(o => o.t === 'copy');
  for (let i = 0; i < copies.length; i += 50) {
    const batch = copies.slice(i, i + 50);
    const r = await post('/api/export/copy', { exportId: eid, items: batch.map(o => ({ src: o.src, dst: o.dst })) });
    errors.push(...(r.errors || []));
    tick(batch.length, '원본 복사 중…');
  }

  // 2) 그림 만들기
  const strip = (frames, w, h) => {
    const out = new Uint8ClampedArray(frames.length * w * h * 4);
    const W = frames.length * w;
    frames.forEach((d, k) => {
      for (let y = 0; y < h; y++) out.set(d.subarray(y * w * 4, (y + 1) * w * 4), (y * W + k * w) * 4);
    });
    return { w: W, h, data: out };
  };
  const frameFiles = async (anim, idxs, dir, stem, uniq, label) => {
    const datas = [];
    const width = Math.max(3, String(idxs.length - 1).length);
    for (let k = 0; k < idxs.length; k++) {
      const d = anim.rgba(idxs[k]);
      datas.push(d);
      await writePNG(uniq(`${dir}/${stem}_${pad(k, width)}.png`), anim.w, anim.h, d);
      tick(1, label);
    }
    return datas;
  };

  for (const o of plan.ops.filter(op => op.t === 'gen')) {
    const it = o.item;
    try {
      if (o.what === 'sheet-rows') {
        const full = await deps.animFull(it);
        o.rec.exported = [];
        for (let r = 0; r < full.rows; r++) {
          const anim = await deps.sheetRowAnim(it, r);
          if (!anim.frames.some(f => !f.empty)) continue;
          const nm = `${o.stem}_row${pad(r + 1, 2)}`;
          const datas = await frameFiles(anim, [...Array(anim.count).keys()], `${o.dir}/${nm}`, nm, o.uniq, `${it.name} 줄 ${r + 1} 만드는 중…`);
          let stripPath = null;
          if (opts.strips) {
            const s = strip(datas, anim.w, anim.h);
            stripPath = o.uniq(`${o.dir}/${nm}_strip.png`);
            await writePNG(stripPath, s.w, s.h, s.data);
          }
          o.rec.exported.push({ part: `줄 ${r + 1}`, frames: anim.count, folder: `${o.dir}/${nm}`, strip: stripPath, size: [anim.w, anim.h] });
        }
      } else if (o.what === 'atlas-tags') {
        const { AtlasAnim } = await import('./anim.js');
        const full = await deps.animFull(it);
        o.rec.exported = [];
        const covered = new Set();
        const parts = it._atlas.tags.map(t => {
          const fr = [];
          for (let f = t.from; f <= t.to; f++) { fr.push(f); covered.add(f); }
          return { name: t.name, frames: fr, direction: t.direction };
        });
        if (covered.size < it._atlas.frames.length) parts.push({ name: 'all', frames: [...Array(it._atlas.frames.length).keys()] });
        for (const p of parts) {
          const anim = deps.wrapEdit(it, new AtlasAnim(full.img, it._atlas.frames, p.frames));
          const nm = `${o.stem}_${safeName(p.name)}`;
          const datas = await frameFiles(anim, [...Array(anim.count).keys()], `${o.dir}/${nm}`, nm, o.uniq, `${it.name} 태그 ${p.name} 만드는 중…`);
          let stripPath = null;
          if (opts.strips) {
            const s = strip(datas, anim.w, anim.h);
            stripPath = o.uniq(`${o.dir}/${nm}_strip.png`);
            await writePNG(stripPath, s.w, s.h, s.data);
          }
          o.rec.exported.push({ part: p.name, frames: p.frames, durations: [...Array(anim.count).keys()].map(k => anim.duration(k)), direction: p.direction || 'forward', folder: `${o.dir}/${nm}`, strip: stripPath, size: [anim.w, anim.h] });
        }
      } else if (o.what === 'sheet-frames' || o.what === 'anim-frames') {
        const anim = await deps.animFull(it);
        const idxs = [...Array(anim.count).keys()];
        const datas = await frameFiles(anim, idxs, o.dir, o.stem, o.uniq, `${it.name} 프레임 만드는 중…`);
        if (opts.strips && o.what === 'anim-frames') {
          const s = strip(datas, anim.w, anim.h);
          await writePNG(o.uniq(`${o.parent}/${o.stem}_strip.png`), s.w, s.h, s.data);
        }
      } else if (o.what === 'u-meta') {
        // 유니티 .meta: 도트용 설정 + (타일·소품·정지 시트면) 칸·오브젝트마다 스프라이트
        const seed = `${opts.unityProject || S.pack.name}|${o.dst}`;
        const ppu = opts.ppu || 100;
        let w = it.main.w, h = it.main.h;
        if (o.edited) { const im = await deps.editedImageOf(it); w = im.w; h = im.h; }
        const stem = o.dst.split('/').pop().replace(/\.[^.]+$/, '').replace(/\s+/g, '_');
        let meta;
        const keep = !o.edited && it.kind === 'objects' && it.objects && it.objects.length > 1 ? it.objects.map((b, k) => ({ b, k })).filter(x => !x.b.cut) : [];
        if (keep.length) {
          // 겹치는 오브젝트(cut)는 빼고 (따로 PNG 로 나감 — u-objcut). 이름 번호는 툴의 오브젝트 번호 그대로
          meta = await spritesMeta({ seed, names: keep.map(x => `${stem}_obj${x.k + 1}`), rects: keep.map(({ b }) => ({ x: b.x, y: b.y, w: b.w, h: b.h })), texW: w, texH: h, ppu, pivot: 'bottom' });
        } else if (!o.edited && ['tiles', 'sheet'].includes(it.kind) && it.grid && !(it._atlas && it._atlas.frames.length)) {
          const rects = gridRects(w, h, it.grid);
          meta = rects.length > 1 ? await spritesMeta({ seed, names: rects.map((_, k) => `${stem}_${k}`), rects, texW: w, texH: h, ppu, pivot: 'center' }) : await singleMeta({ seed, texW: w, texH: h, ppu });
        } else {
          meta = await singleMeta({ seed, texW: w, texH: h, ppu, pivot: 'center' });
        }
        await writeText(`${o.dst}.meta`, meta);
        tick(1);
      } else if (o.what === 'u-objcut') {
        // 상자가 겹치는 오브젝트: 제 모양대로 잘라 PNG + 스프라이트 .meta (번호는 툴의 오브젝트 번호)
        const anim = await deps.animFull(it);
        const ppu = opts.ppu || 100;
        for (let k = 0; k < anim.count; k++) {
          const b = anim.boxes[k];
          if (!b.cut) continue;
          const dst = o.uniq(`${o.dir}/${o.stem}_obj${k + 1}.png`);
          await writePNG(dst, b.w, b.h, anim.objectRGBA(k));
          await writeText(`${dst}.meta`, await singleMeta({ seed: `${opts.unityProject || S.pack.name}|${dst}`, texW: b.w, texH: b.h, ppu, pivot: 'bottom' }));
          tick(2, `${it.name} 겹친 오브젝트 따로 자르는 중…`);
        }
      } else if (o.what === 'single-edit') {
        const im = await deps.editedImageOf(it);
        await writePNG(o.dst, im.w, im.h, im.data);
        tick(1, `${it.name} 효과 넣은 그림 만드는 중…`);
      } else if (o.what === 'unity') {
        // 유니티: 애니메이션 조각마다 시트 PNG + .meta + .anim
        const parts = await deps.unityParts(it);
        o.rec.unity = [];
        for (const p of parts) {
          const frames = [...Array(p.anim.count).keys()].map(k => p.anim.rgba(k));
          const png = o.uniq(`${o.dir}/${safeName(p.name).replace(/\s+/g, '_')}.png`);
          const stemOut = png.replace(/\.png$/i, '');
          const nm = stemOut.split('/').pop();
          // 프레임마다 판정·이벤트 (고친 것 먼저, 없으면 자동)
          const hits = deps.hitFrames ? deps.hitFrames(it, p.anim) : null;
          const u = await unityFiles({ name: nm, frames, w: p.anim.w, h: p.anim.h, durations: p.durations, loopMode: p.loop, pivot: p.pivot, ppu: opts.ppu || 100, seed: `${opts.unityProject || S.pack.name}|${stemOut}`,
            frameEvents: opts.unityEvents && hits ? hits.map(x => x.events) : null });
          await writePNG(png, u.png.w, u.png.h, u.png.data);
          await writeText(`${png}.meta`, u.meta);
          // 같은 이름 JSON: 시트 칸·프레임 시간·기준점·판정·이벤트 (겹치기 결과와 같은 양식 → 이 툴에서 다시 열거나 겹치기에 넣을 수 있음)
          const W = p.anim.w, H = p.anim.h;
          const origin = p.pivot === 'bottom' ? { x: Math.round(W / 2), y: H } : { x: Math.round(W / 2), y: Math.round(H / 2) };
          const entries = frames.map((_, k) => ({ rect: u.info.rects[k], ms: p.durations[k], boxes: hits ? hits[k].boxes : [], events: hits ? hits[k].events : [] }));
          await writeText(`${stemOut}.json`, JSON.stringify(atlasJSON({ name: nm, image: `${nm}.png`, sheetW: u.png.w, sheetH: u.png.h, frameW: W, frameH: H, entries, origin, loop: p.loop }), null, 1));
          const clip = o.uniq(`${stemOut}.anim`);
          await writeText(clip, u.anim);
          o.rec.unity.push({ clip, sheet: png, frames: u.info.frames, seconds: Math.round(u.info.seconds * 1000) / 1000, durations: p.durations, loop: p.loop, pivot: p.pivot, ppu: opts.ppu || 100 });
          tick(1, `${it.name} 유니티 애니메이션 만드는 중…`);
        }
        tick(Math.max(0, 3 - parts.length));
      } else if (o.what === 'objects') {
        const anim = await deps.animFull(it);
        const width = Math.max(2, String(anim.count).length);
        o.rec.objectFiles = [];
        for (let k = 0; k < anim.count; k++) {
          const b = anim.boxes[k];
          const dst = o.uniq(`${o.dir}/${o.stem}_obj${pad(k + 1, width)}.png`);
          await writePNG(dst, b.w, b.h, anim.objectRGBA(k));
          o.rec.objectFiles.push(dst);
          tick(1, `${it.name} 오브젝트 자르는 중…`);
        }
      } else if (o.what === 'seq-strip') {
        const anim = await deps.animFull(it);
        const datas = [...Array(anim.count).keys()].map(i => anim.rgba(i));
        const s = strip(datas, anim.w, anim.h);
        await writePNG(o.dst, s.w, s.h, s.data);
        tick(1, `${it.name} 한 줄 시트 만드는 중…`);
      } else if (o.what === 'ase') {
        const doc = await deps.getAseDoc(it);
        deps.aseDefaults(it, doc);
        const mode = it.aseMode;
        const vis = it.aseVis || doc.visible;
        const parts = [];
        if (mode === 'tags' && doc.tags.length) {
          const covered = new Set();
          doc.tags.forEach(t => {
            const fr = [];
            for (let f = t.from; f <= t.to; f++) { fr.push(f); covered.add(f); }
            parts.push({ name: t.name, frames: fr, vis, direction: t.direction });
          });
          // 태그가 모든 프레임을 덮지 않으면 빠지는 프레임이 없게 "전체"도 같이
          if (covered.size < doc.count) parts.push({ name: 'all', frames: [...Array(doc.count).keys()], vis });
        } else if (mode === 'layers') {
          for (const r of doc.layerRanges()) {
            if (!r.frames.length) continue;
            const v = doc.layers.map((L, i) => r.members.includes(i) || isAncestor(doc, i, r.members));
            const fr = [];
            for (let f = r.from; f <= r.to; f++) fr.push(f);
            parts.push({ name: r.name, frames: fr, vis: v });
          }
        } else {
          parts.push({ name: null, frames: [...Array(doc.count).keys()], vis });
        }
        const { AseAnim } = await import('./anim.js');
        o.rec.exported = [];
        for (const p of parts) {
          const anim = deps.wrapEdit(it, new AseAnim(doc, p.frames, p.vis));
          const nm = p.name ? `${o.stem}_${safeName(p.name)}` : o.stem;
          const dir = `${o.dir}/${nm}`;
          const datas = await frameFiles(anim, [...Array(anim.count).keys()], dir, nm, o.uniq, `${it.name} (Aseprite) 프레임 만드는 중…`);
          let stripPath = null;
          if (opts.strips) {
            const s = strip(datas, anim.w, anim.h);
            stripPath = o.uniq(`${o.dir}/${nm}_strip.png`);
            await writePNG(stripPath, s.w, s.h, s.data);
            tick(1);
          }
          o.rec.exported.push({ part: p.name || '전체', frames: p.frames, durations: [...Array(anim.count).keys()].map(k => anim.duration(k)), direction: p.direction || 'forward', folder: dir, strip: stripPath, size: [anim.w, anim.h] });
        }
        o.rec.exportMode = mode;
      }
    } catch (e) {
      console.error(e);
      errors.push(`${it.main.p}: ${e.message}`);
    }
  }

  if (plan.unityProject) {
    const end = await post('/api/export/end', { exportId: eid });
    tick(3, '끝!');
    return { ...end, errors, unity: begin.unity };
  }
  // 3) 안내 파일들
  const lic = S.pack.license;
  const memo = S.pack.memo || '';
  const lines = [];
  lines.push(`# ${S.pack.name} — 정리 결과`, '');
  lines.push(`정리한 날: ${new Date().toLocaleString('ko-KR')}`);
  lines.push(`원본: ${S.pack.source}`);
  lines.push('만든 도구: 에셋 정리 도우미 (원본 파일은 바꾸지 않고 복사만 했어요)', '');
  lines.push('## 라이선스 요약 (자동 요약이라 틀릴 수 있어요 — 꼭 원문을 확인하세요)');
  if (lic && lic.found && !lic.items.some(i => i.level !== 'unknown')) {
    lines.push('⚠ 읽어보기 문서는 있지만 사용 조건이 적혀 있지 않았어요. 판매 페이지(itch.io 등)의 라이선스 설명을 꼭 확인하세요.');
    lines.push('문서: ' + lic.docs.join(', ') + '  (→ _license 폴더에 복사됨)');
  } else if (lic && lic.found) {
    if (lic.names.length) lines.push('라이선스 종류: ' + lic.names.join(', '));
    for (const x of lic.items) lines.push(`- ${x.label}: ${x.value}${x.evidence ? `  ← "${x.evidence}"` : ''}`);
    lines.push('원문 파일: ' + lic.docs.join(', ') + '  (→ _license 폴더에 복사됨)');
  } else {
    lines.push('⚠ 팩 안에 라이선스 문서가 없었어요. 판매 페이지(itch.io 등)의 라이선스 설명을 꼭 확인하세요.');
  }
  if (memo.trim()) lines.push('', '## 직접 적어 둔 라이선스 메모', memo.trim());
  lines.push('', '## 폴더 안내');
  lines.push('characters/캐릭터/동작/  — 캐릭터 애니메이션 (원본 시트·Aseprite, 프레임별 PNG, 한 줄 시트)');
  lines.push('fx/ — 효과, sprites/ — 낱장 그림, tilesets/ — 타일, backgrounds/ — 배경, ui/ — UI·아이콘');
  lines.push('props/ — 소품·오브젝트 모음 (원본 시트 + "이름_objects" 폴더에 오브젝트마다 자른 PNG, 자른 위치는 _sorted_info.json)');
  lines.push('audio/ — 소리, fonts/ — 폰트, _license/ — 라이선스·읽어보기 원문, _preview/ — 팩 소개 그림, other/ — 기타');
  lines.push('_sorted_info.json — 프레임 크기·수·속도 같은 정보 (다른 툴에서 읽기용)');
  await writeText('README_정리.txt', '\ufeff' + lines.join('\r\n') + '\r\n');
  if (plan.ops.some(o => o.what === 'unity')) {
    const u = [
      '# 유니티로 넣기', '',
      '1. 이 _unity 폴더를 유니티 프로젝트의 Assets 안으로 통째로 끌어다 놓으세요 (.meta 파일도 같이 들어가야 해요).',
      '2. 애니메이션마다 세 파일이 있어요:',
      '   - 이름.png      : 프레임을 칸칸이 모은 시트 (도트용: 포인트 필터·압축 없음·밉맵 없음, 프레임마다 스프라이트로 잘림)',
      '   - 이름.png.meta : 위 설정과 스프라이트 자르기 정보',
      '   - 이름.anim     : 애니메이션. 프레임마다 시간이 따로 들어 있어요 (툴에서 고친 시간 포함).',
      '3. 쓰는 법: .anim 을 장면(Scene)의 오브젝트에 끌어다 놓으면 SpriteRenderer·Animator 가 자동으로 붙어요.',
      '   (또는 SpriteRenderer 가 있는 오브젝트에 Animator 를 붙이고 컨트롤러에 .anim 을 넣으세요)',
      `4. PPU(1유닛에 들어가는 픽셀): ${opts.ppu || 100}. 다르게 쓰려면 PNG 를 골라 Inspector 에서 Pixels Per Unit 을 바꾸세요.`,
      '5. 기준점: 캐릭터 동작은 발밑(아래 가운데), 효과·그 밖은 가운데 (툴 오른쪽 "유니티로 내보낼 때"에서 바꿀 수 있어요).',
      '6. 반복: 툴에서 "반복/한 번만/왕복"을 고를 수 있어요. 왕복은 프레임을 거꾸로 이어 붙여서 만들어요.',
      '', '같은 경로로 다시 내보내면 파일 번호(guid)가 같게 만들어져서, 유니티에서 이미 쓰던 연결이 안 끊겨요.',
    ];
    await writeText('_unity/README_유니티.txt', '\ufeff' + u.join('\r\n') + '\r\n');
  }
  tick(1, '안내 파일 쓰는 중…');
  if (memo.trim()) await writeText('_license/LICENSE_메모.txt', '﻿' + memo.trim() + '\r\n');
  if (opts.writeInfo) {
    const infoJson = {
      tool: 'AssetSorter', version: 1, pack: S.pack.name, source: S.pack.source, date: new Date().toISOString(),
      license: lic, memo, items: plan.info,
    };
    await writeText('_sorted_info.json', JSON.stringify(infoJson, null, 1));
  }
  tick(1);
  const end = await post('/api/export/end', { exportId: eid });
  tick(1, '끝!');
  return { ...end, errors };
}

function isAncestor(doc, i, members) {
  // i 가 members 중 하나의 조상(그룹)인가
  for (const m of members) {
    let L = doc.layers[m];
    while (L && L.parent !== null && L.parent !== undefined) {
      if (L.parent === i) return true;
      L = doc.layers[L.parent];
    }
  }
  return false;
}
