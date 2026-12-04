// Aseprite 합성 결과를 팩에 든 "Aseprite 로 뽑은 시트"와 픽셀 비교 (숫자만 출력)
// 사용법: node tests/test_ase.mjs <aseprite> <sheet.png> <칸W> <칸H> [프레임수]
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AseDoc } from '../app/web/js/aseprite.js';
import { decodePNG, crop } from '../app/web/js/png.js';

const here = dirname(fileURLToPath(import.meta.url));
const [asePath, sheetPath, cwS, chS, nS] = process.argv.slice(2);
const py = spawnSync('py', ['-3', '-c', `
import sys, json
sys.path.insert(0, ${JSON.stringify(join(here, '..', 'app'))})
import aseprite
d = aseprite.parse(open(sys.argv[1],'rb').read())
sys.stdout.buffer.write(json.dumps(d).encode())
`, asePath], { encoding: 'utf8', maxBuffer: 1 << 28 });
if (py.status) { console.error(py.stderr); process.exit(1); }
const doc = await new AseDoc(JSON.parse(py.stdout)).init();
const W = doc.w, H = doc.h;
// 모든 프레임 합친 내용 상자
let x0 = W, y0 = H, x1 = -1, y1 = -1;
const frames = [];
for (let f = 0; f < doc.count; f++) {
  const r = doc.render(f);
  frames.push(r);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (r[(y * W + x) * 4 + 3]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
}
if (+cwS === W && +chS === H) { x0 = 0; y0 = 0; }
const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
const sheet = await decodePNG(new Uint8Array(readFileSync(sheetPath)));
const cw = +cwS, ch = +chS;
const cols = Math.floor(sheet.w / cw);
const n = +(nS || doc.count);
console.log(`aseprite ${W}x${H} ${doc.count}프레임, 합친 내용 상자 ${bw}x${bh} @(${x0},${y0}), 시트 칸 ${cw}x${ch}`);
// 칸 크기와 상자 크기가 같으면 잘라서 비교, 아니면 칸 크기로 캔버스 가운데/왼쪽 위 기준 비교
let total = 0, same = 0, alphaDiff = 0, maxd = 0;
for (let f = 0; f < Math.min(n, doc.count); f++) {
  const a = crop(frames[f], W, H, x0, y0, cw, ch);
  const b = crop(sheet.data, sheet.w, sheet.h, (f % cols) * cw, Math.floor(f / cols) * ch, cw, ch);
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] === 0 && b[i + 3] === 0) continue;
    total++;
    const d = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]), Math.abs(a[i + 3] - b[i + 3]));
    if (d === 0) same++;
    if (a[i + 3] !== b[i + 3]) alphaDiff++;
    if (d > maxd) maxd = d;
  }
}
console.log(`비교한 불투명 픽셀 ${total}, 완전히 같은 픽셀 ${(100 * same / Math.max(1, total)).toFixed(2)}%, 알파 다른 픽셀 ${alphaDiff}, 최대 차이 ${maxd}`);
