// 사용법: node tests/test_detect.mjs <폴더>
// 폴더 안 PNG 마다 자동 칸 찾기 결과를 글자로만 찍는다 (그림은 안 봄).
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { decodePNG } from './pngdecode.mjs';
import { alphaMask, analyzeSheet, nameHints } from '../app/web/js/detect.js';

const root = process.argv[2];
const expected = JSON.parse(process.argv[3] || '{}');
function walk(d, out = []) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.png$/i.test(n)) out.push(p);
  }
  return out;
}
for (const p of walk(root)) {
  const rel = relative(root, p).replace(/\\/g, '/');
  const { w, h, rgba } = decodePNG(p);
  const mask = alphaMask(rgba, w, h);
  const name = rel.split('/').pop();
  const hints = { ...nameHints(name) };
  if (expected[rel]) hints.expected = expected[rel];
  const t0 = performance.now();
  const r = analyzeSheet(mask, w, h, hints);
  const ms = (performance.now() - t0).toFixed(0);
  console.log(`${rel.padEnd(70)} ${w}x${h} -> ${r.mode} ${r.cols}x${r.rows} cell ${r.cellW}x${r.cellH} frames=${r.frameCount}${hints.expected ? ' (기대 ' + hints.expected + ')' : ''} | ${r.reason} ${ms}ms`);
}
