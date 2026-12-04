// png.js 가 Pillow 와 같은 픽셀을 내는지, 저장→다시 읽기가 똑같은지 확인
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { decodePNG, encodePNG } from '../app/web/js/png.js';

const dir = process.argv[2];
let bad = 0;
for (const n of readdirSync(dir).filter(n => n.endsWith('.png'))) {
  const buf = readFileSync(join(dir, n));
  const ref = readFileSync(join(dir, n + '.rgba'));
  const { w, h, data } = await decodePNG(new Uint8Array(buf));
  let diff = 0;
  for (let i = 0; i < ref.length; i++) {
    // 16비트 회색은 Pillow 가 반올림, 우리는 위 바이트 → 1 차이 허용
    if (Math.abs(ref[i] - data[i]) > (n.includes('16') ? 1 : 0)) diff++;
  }
  const enc = await encodePNG(w, h, data);
  const back = await decodePNG(enc);
  let rt = 0;
  for (let i = 0; i < data.length; i++) if (back.data[i] !== data[i]) rt++;
  console.log(`${n.padEnd(24)} ${w}x${h} 정답과 다른 값 ${diff}  저장→읽기 차이 ${rt}`);
  if (diff || rt) bad++;
}
// 실제 팩 PNG 는 다른 해독기와 비교
if (process.argv[3]) {
  const { decodePNG: simple } = await import('./pngdecode.mjs');
  const walk = (d, o = []) => { for (const n of readdirSync(d, { withFileTypes: true })) { const p = join(d, n.name); if (n.isDirectory()) walk(p, o); else if (/\.png$/i.test(n.name)) o.push(p); } return o; };
  let cnt = 0, t0 = performance.now();
  for (const p of walk(process.argv[3])) {
    const a = await decodePNG(new Uint8Array(readFileSync(p)));
    const b = simple(p);
    let d = 0;
    for (let i = 0; i < b.rgba.length; i++) if (a.data[i] !== b.rgba[i]) d++;
    if (d) { console.log('다름', p, d); bad++; }
    cnt++;
  }
  console.log(`팩 PNG ${cnt}개 비교 끝 (${(performance.now() - t0).toFixed(0)}ms)`);
}
console.log(bad ? `실패 ${bad}` : '모두 통과');
