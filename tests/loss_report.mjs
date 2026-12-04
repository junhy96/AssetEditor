// 누락 검사 보고: 팩의 시트들을 칸으로 자를 때 어느 프레임에도 안 들어가는 픽셀이 있는지 숫자로만 보여 준다.
// "예전 방식"(아주 옅은 픽셀을 빈칸으로 치던 때)과 "지금 방식"을 같이 센다.
// 사용법: node tests/loss_report.mjs <팩 폴더> [팩이름]
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { decodePNG as decodeApp } from '../app/web/js/png.js';
import { alphaMask, analyzeSheet, opaqueRatio, rowInfo, hashRGBA, sheetLoss, exportCells, findObjects, imageSig } from '../app/web/js/detect.js';
import { prepare, hintsFor, buildItems, siblingCells, applyRowModes } from '../app/web/js/classify.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = process.argv[2];
const name = process.argv[3] || root.split(/[\\/]/).filter(Boolean).pop();
const py = spawnSync('py', ['-3', '-c', `
import sys, json
sys.path.insert(0, ${JSON.stringify(join(here, '..', 'app'))})
import scanner
r = scanner.scan_folder(sys.argv[1])
sys.stdout.buffer.write(json.dumps(r, ensure_ascii=False).encode('utf-8'))
`, root], { encoding: 'utf8', maxBuffer: 1 << 28 });
if (py.status) { console.error(py.stderr); process.exit(1); }
const scan = JSON.parse(py.stdout);

// 같은 팩을 두 번 분류: 예전 마스크(옅은 픽셀 정보 없음) / 지금 마스크
async function run(oldWay) {
  const ctx = prepare({ ...scan, name });
  const analyses = new Map();
  const masks = new Map();
  for (const f of ctx.files) {
    if (f.k !== 'image' || f.e !== '.png') continue;
    const im = await decodeApp(new Uint8Array(readFileSync(join(root, f.p))));
    const full = alphaMask(im.data, im.w, im.h);
    const mask = oldWay ? Uint8Array.from(full) : full; // 예전: faint 없음
    masks.set(f.p, { mask, full, w: im.w, h: im.h });
    analyses.set(f.p, { sheet: analyzeSheet(mask, im.w, im.h, hintsFor(f, ctx)), opaque: opaqueRatio(mask), hash: hashRGBA(im.data, im.w, im.h), objects: opaqueRatio(mask) < 0.9 ? findObjects(mask, im.w, im.h, { merge: 2 }) : null, sig: imageSig(im.data, im.w, im.h) });
  }
  for (let pass = 0; pass < 2; pass++) {
    for (const { f, cells } of siblingCells(ctx, analyses)) {
      const m = masks.get(f.p);
      const r = analyzeSheet(m.mask, m.w, m.h, { ...hintsFor(f, ctx, cells) });
      if (r.confidence > analyses.get(f.p).sheet.confidence) analyses.get(f.p).sheet = r;
    }
  }
  const items = buildItems(ctx, analyses);
  applyRowModes(items, p => masks.get(p) || null, rowInfo);
  const out = new Map();
  for (const it of items) {
    if (it.kind !== 'sheet' || !it.grid || it.atlas) continue;
    const m = masks.get(it.main.p);
    if (!m) continue;
    // 빠진 픽셀은 항상 옅은 것까지 센다(full). 프레임은 그때 방식의 마스크로 정한다.
    const loss = sheetLoss(m.full, m.w, m.h, it.grid, !!it.rowMode, m.mask);
    const frames = exportCells(m.mask, m.w, m.h, it.grid, !!it.rowMode).length;
    out.set(it.main.p, { loss, frames, group: it.group, faintAll: m.full.faintN || 0 });
  }
  return out;
}

const before = await run(true);
const after = await run(false);
let sheets = 0, lossB = 0, lossA = 0, pxB = 0, pxA = 0, faintB = 0, faintA = 0, moreFrames = 0, framesGained = 0, withFaint = 0;
const rows = [];
for (const [p, a] of after) {
  const b = before.get(p);
  sheets++;
  if (a.faintAll) withFaint++;
  if (b && b.loss) { lossB++; pxB += b.loss.n; faintB += b.loss.faint; }
  if (a.loss) { lossA++; pxA += a.loss.n; faintA += a.loss.faint; }
  if (b && a.frames > b.frames) { moreFrames++; framesGained += a.frames - b.frames; }
  if ((b && b.loss) || a.loss || (b && a.frames !== b.frames)) rows.push({ p, b, a });
}
console.log(`## ${name}`);
console.log(`칸으로 자르는 시트 ${sheets}개 (아주 옅은 픽셀이 있는 그림 ${withFaint}개)`);
console.log(`예전 방식: 픽셀이 빠지는 시트 ${lossB}개, 빠진 픽셀 ${pxB}개 (그중 아주 옅은 것 ${faintB}개)`);
console.log(`지금 방식: 픽셀이 빠지는 시트 ${lossA}개, 빠진 픽셀 ${pxA}개 (그중 아주 옅은 것 ${faintA}개)`);
console.log(`프레임이 늘어난 시트 ${moreFrames}개 (되살린 프레임 ${framesGained}장)`);
for (const { p, b, a } of rows.slice(0, 25)) {
  const d = L => (L ? `${L.n}px(옅음 ${L.faint}, 가장자리 ${L.edge}, 틈 ${L.gap}, 안쓰는칸 ${L.cell})` : '0');
  console.log(`  ${p} [${a.group}] 프레임 ${b ? b.frames : '?'}→${a.frames} | 예전 ${d(b && b.loss)} | 지금 ${d(a.loss)}`);
}
if (rows.length > 25) console.log(`  … 외 ${rows.length - 25}개`);
