// 번호 낱장 묶음 보정용: 묶음마다 앞뒤 그림이 얼마나 닮았는지(모양·색·크기)를 숫자로 찍는다.
// 사용법: node tests/seq_calib.mjs <팩 폴더> [팩이름]
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { decodePNG } from '../app/web/js/png.js';
import { alphaMask, analyzeSheet, opaqueRatio, hashRGBA, findObjects, imageSig, sigSimilarity } from '../app/web/js/detect.js';
import { prepare, hintsFor, buildItems, siblingCells } from '../app/web/js/classify.js';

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
const ctx = prepare({ ...scan, name, userKind: 'auto' });
const analyses = new Map();
const masks = new Map();
for (const f of ctx.files) {
  if (f.k !== 'image' || f.e !== '.png') continue;
  const im = await decodePNG(new Uint8Array(readFileSync(join(root, f.p))));
  const mask = alphaMask(im.data, im.w, im.h);
  masks.set(f.p, { mask, w: im.w, h: im.h });
  const op = opaqueRatio(mask);
  analyses.set(f.p, { sheet: analyzeSheet(mask, im.w, im.h, hintsFor(f, ctx)), opaque: op, hash: hashRGBA(im.data, im.w, im.h), objects: op < 0.9 ? findObjects(mask, im.w, im.h, { merge: 2 }) : null, sig: imageSig(im.data, im.w, im.h) });
}
for (let pass = 0; pass < 2; pass++) {
  for (const { f, cells } of siblingCells(ctx, analyses)) {
    const m = masks.get(f.p);
    const r = analyzeSheet(m.mask, m.w, m.h, { ...hintsFor(f, ctx, cells) });
    if (r.confidence > analyses.get(f.p).sheet.confidence) analyses.get(f.p).sheet = r;
  }
}
const items = buildItems(ctx, analyses);
const med = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };
const rows = [];
for (const it of items) {
  if (it.kind !== 'sequence') continue;
  const sims = [];
  for (let k = 1; k < it.files.length; k++) {
    const s = sigSimilarity(analyses.get(it.files[k - 1].p)?.sig, analyses.get(it.files[k].p)?.sig);
    if (s) sims.push(s);
  }
  if (!sims.length) continue;
  rows.push({ p: it.files[0].p, n: it.files.length, group: it.group, shape: med(sims.map(s => s.shape)), color: med(sims.map(s => s.color)), size: med(sims.map(s => s.size)), minShape: Math.min(...sims.map(s => s.shape)) });
}
console.log(`## ${name}: 번호 묶음 ${rows.length}개`);
for (const r of rows.sort((a, b) => a.shape - b.shape)) {
  console.log(`  모양 ${r.shape.toFixed(2)} 색 ${r.color.toFixed(2)} 크기 ${r.size.toFixed(2)} (모양 최소 ${r.minShape.toFixed(2)}) ${String(r.n).padStart(3)}장 [${r.group}] ${r.p}`);
}
