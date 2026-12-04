// 사용법: node tests/test_classify.mjs <팩 폴더> [팩이름]
// 서버의 scanner 로 훑고, 브라우저와 같은 분류 로직을 돌려 결과를 글자로 찍는다.
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { decodePNG as decodeApp } from '../app/web/js/png.js';
import { alphaMask, analyzeSheet, opaqueRatio, rowInfo, hashRGBA, findObjects, imageSig } from '../app/web/js/detect.js';
import { prepare, hintsFor, buildItems, siblingCells, applyRowModes, groupVariants, listFolder, GROUPS } from '../app/web/js/classify.js';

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
// 팩 종류·칸 크기 시험: KIND=fx|ui|char|tiles|props|bg|auto, CELL=32 또는 32x48
const cellEnv = process.env.CELL ? process.env.CELL.split(/x/i).map(Number) : null;
const pack = { ...scan, name, userKind: process.env.KIND || 'auto', userCell: cellEnv ? [cellEnv[0], cellEnv[1] || cellEnv[0]] : null };
const ctx = prepare(pack);
const analyses = new Map();
const masks = new Map();
for (const f of ctx.files) {
  if (f.k !== 'image' || f.e !== '.png') continue; // JPG 등은 시험에서 크기만
  const im = await decodeApp(new Uint8Array(readFileSync(join(root, f.p))));
  const w = im.w, h = im.h, rgba = im.data;
  const mask = alphaMask(rgba, w, h);
  masks.set(f.p, { mask, w, h });
  analyses.set(f.p, { sheet: analyzeSheet(mask, w, h, { ...hintsFor(f, ctx), rgba }), opaque: opaqueRatio(mask), hash: hashRGBA(rgba, w, h), objects: opaqueRatio(mask) < 0.9 ? findObjects(mask, w, h, { merge: 2 }) : null, sig: imageSig(rgba, w, h) });
}
for (let pass = 0; pass < 2; pass++) {
  for (const { f, cells } of siblingCells(ctx, analyses)) {
    const m = masks.get(f.p);
    const r = analyzeSheet(m.mask, m.w, m.h, { ...hintsFor(f, ctx, cells) });
    if (r.confidence > analyses.get(f.p).sheet.confidence) analyses.get(f.p).sheet = r;
  }
}
const items0 = buildItems(ctx, analyses);
applyRowModes(items0, p => masks.get(p) || null, rowInfo);
const items = process.env.NOVARIANTS ? items0 : groupVariants(items0);
for (const g of GROUPS) {
  const list = items.filter(i => i.group === g.key);
  if (!list.length) continue;
  console.log(`\n== ${g.label} (${list.length})`);
  for (const it of list) {
    let extra = '';
    if (it.kind === 'sheet') extra = `칸 ${it.grid.cellW}x${it.grid.cellH} 프레임 ${it.frameCount}${it.rowMode ? ` [줄마다 따로 ${it.rowInfo.rows}줄 ${it.rowInfo.variants ? '같은모양' : '길이다름'}]` : ''} [${it.detect.reason}]`;
    if (it.kind === 'sequence') extra = `낱장 ${it.files.length}장 · 이름 ${it.name}${it.part ? ' (부위 ' + it.part + ')' : ''}`;
    if (it.kind === 'aseprite') extra = `${it.main.ase.frameCount}프레임 태그 ${it.main.ase.tags.length} 레이어 ${it.main.ase.layers.length}`;
    if (it.kind === 'tiles') extra = `타일 ${it.grid.cellW}`;
    if (it.kind === 'objects') extra = `오브젝트 ${it.objects.length}개 (가장 큰 것 ${Math.max(...it.objects.map(o => o.w))}×${Math.max(...it.objects.map(o => o.h))})`;
    if (it.kind === 'variants') {
      const mk = new Map();
      for (const m of it.members) { const k = m.kind === 'sheet' ? `sheet ${m.grid.cellW}x${m.grid.cellH}×${m.frameCount} [${m.detect && m.detect.reason}]` : m.kind; mk.set(k, (mk.get(k) || 0) + 1); }
      extra = `${it.axes.map(a => a.label + ' ' + a.values.length + '(' + a.values.map(v => v || '기본').slice(0, 6).join(',') + (a.values.length > 6 ? '…' : '') + ')').join(' × ')} = 파일 ${it.members.length} | 폴더 ${listFolder(it)} | 안: ${[...mk].map(([k, n]) => k + ' ' + n).join(', ')}`;
    }
    console.log(`  [${it.kind}] ${it.main.p}  → ${it.char} › ${it.action}${it.fxOf ? ' (FX of ' + it.fxOf + ')' : ''}  ${extra}`);
  }
}
console.log('\n라이선스:', JSON.stringify(scan.license.items.map(i => i.label + '=' + i.value)));
