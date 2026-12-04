// 격자 시트의 줄(row)끼리 모양이 얼마나 비슷한지 숫자로만 본다.
// 사용법: node tests/row_stats.mjs <png> <칸W> <칸H>
import { decodePNG } from './pngdecode.mjs';
import { alphaMask } from '../app/web/js/detect.js';

const [p, cwS, chS] = process.argv.slice(2);
const { w, h, rgba } = decodePNG(p);
const m = alphaMask(rgba, w, h);
const cw = +cwS, ch = +chS, cols = Math.floor(w / cw), rows = Math.floor(h / ch);
const cell = (c, r) => { const a = new Uint8Array(cw * ch); for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) a[y * cw + x] = m[(r * ch + y) * w + c * cw + x]; return a; };
const filled = a => a.some(v => v);
const iou = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { if (a[k] && b[k]) i++; if (a[k] || b[k]) u++; } return u ? i / u : 1; };
const perRow = [];
for (let r = 0; r < rows; r++) { let n = 0, last = -1; for (let c = 0; c < cols; c++) if (filled(cell(c, r))) { n++; last = c; } perRow.push(`${n}/${last + 1}`); }
let same = 0, nb = 0, cross = 0, nc = 0;
for (let r = 0; r + 1 < rows; r++) for (let c = 0; c < cols; c++) { same += iou(cell(c, r), cell(c, r + 1)); nb++; }
for (let r = 0; r < rows; r++) for (let c = 0; c + 1 < cols; c++) { cross += iou(cell(c, r), cell(c + 1, r)); nc++; }
console.log(`${p.split(/[\\/]/).slice(-2).join('/')} ${w}x${h} 칸 ${cw}x${ch} = ${cols}x${rows} | 줄별 채운 칸 ${perRow.join(' ')} | 위아래 같은 칸 모양 겹침 ${(same / nb).toFixed(2)} | 옆 칸끼리 겹침 ${(cross / nc).toFixed(2)}`);
