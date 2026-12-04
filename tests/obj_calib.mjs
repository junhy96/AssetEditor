// 오브젝트 모음 판단 보정용: 칸으로 잘린 시트마다 "칸끼리 얼마나 비슷한가"를 숫자로 찍는다.
// 사용법: node tests/obj_calib.mjs <팩 폴더> [팩이름]
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { decodePNG } from '../app/web/js/png.js';
import { alphaMask, analyzeSheet, opaqueRatio, hashRGBA, findObjects, imageSig } from '../app/web/js/detect.js';
import { prepare, hintsFor, buildItems, siblingCells, cellSpread } from '../app/web/js/classify.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = process.argv[2];
const name = process.argv[3] || root.split(/[\\/]/).filter(Boolean).pop();
const py = spawnSync('py', ['-3', '-c', `
import sys, json
sys.path.insert(0, ${JSON.stringify(join(here, '..', 'app'))})
import scanner
sys.stdout.buffer.write(json.dumps(scanner.scan_folder(sys.argv[1]), ensure_ascii=False).encode('utf-8'))
`, root], { encoding: 'utf8', maxBuffer: 1 << 28 });
const scan = JSON.parse(py.stdout);
const ctx = prepare({ ...scan, name });
const analyses = new Map();
const masks = new Map();
for (const f of ctx.files) {
  if (f.k !== 'image' || f.e !== '.png') continue;
  const im = await decodePNG(new Uint8Array(readFileSync(join(root, f.p))));
  const mask = alphaMask(im.data, im.w, im.h);
  masks.set(f.p, { mask, w: im.w, h: im.h });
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
const rows = [];
for (const it of items) {
  if (!['sheet', 'objects', 'tiles', 'single'].includes(it.kind)) continue;
  const an = analyses.get(it.main.p);
  if (!an || !an.sheet || an.sheet.mode !== 'grid' || !an.objects) continue;
  const c = cellSpread(an.sheet, an.objects);
  if (!c) continue;
  rows.push(`${it.kind.padEnd(7)} ${it.group.padEnd(10)} 칸${String(c.cells).padStart(3)} 덩어리/칸 ${c.perCell.toFixed(1)} 위치겹침 ${c.iou.toFixed(2)} 크기차이 ${c.cv.toFixed(2)}  ${it.main.p}`);
}
console.log(`## ${name} (칸 나뉜 그림 ${rows.length}개)`);
rows.sort();
console.log(rows.join('\n'));
