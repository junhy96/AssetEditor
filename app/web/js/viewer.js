// 미리보기 화면: 정수배 확대(도트가 안 뭉개지게), 바둑판 배경, 끌어서 이동, 애니메이션 재생
import { toCanvas } from './images.js';

export const ZOOMS = [1 / 8, 1 / 6, 1 / 4, 1 / 3, 1 / 2, 1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32];

export class Viewer {
  constructor(host) {
    this.host = host;
    this.cv = document.createElement('canvas');
    this.cv.className = 'viewer-canvas';
    host.append(this.cv);
    this.g = this.cv.getContext('2d');
    this.zoom = 4;
    this.autoFit = true;
    this.panX = 0;
    this.panY = 0;
    this.bg = 'checker';
    this.showGrid = true;
    this.mode = 'anim'; // anim | sheet
    this.anim = null;
    this.sheetImg = null; // {w,h,data, canvas}
    this.grid = null; // 시트 칸 목록 (cells, frames)
    this.frame = 0;
    this.playing = false;
    this.fps = 12;
    this.useFileTiming = true;
    this.loop = 'loop'; // loop | once | pingpong
    this.dir = 1;
    this.listeners = new Set();
    this.marks = []; // 그림 위에 그릴 표시 상자 [{x,y,w,h,color}] (지금 보이는 그림 기준 좌표)
    this.pickMode = false; // true 면 누른 자리를 onPick 으로 알림 (같은 그림 찾기)
    this.onPick = null;
    this.overlay = null; // (g, r) => 그림 위에 더 그리기 (겹치기: 기준점·고른 조각 상자)
    this.overlay2 = null; // (g, r) => 그 위에 한 번 더 (판정 박스)
    this.onion = { on: false, n: 1 }; // 어니언 스킨: 앞(빨강)·뒤(초록) 프레임을 비쳐 보기
    this._onionCache = new Map();
    this.dragHook = null; // {down(p, e) → true 면 끌기를 가져감, move(p, e), up(p, e)} (겹치기: 조각 옮기기)
    this._tick = this._tick.bind(this);
    this._bind();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what) { this.listeners.forEach(f => f(what, this)); }

  // 내용 바꾸기 --------------------------------------------------------
  setContent({ anim = null, image = null, cells = null, frames = null, mode = null, keepView = false } = {}) {
    this.stop();
    this.anim = anim;
    this._onionCache.clear();
    this.sheetImg = image ? { ...image, canvas: toCanvas(image.data, image.w, image.h) } : null;
    this.cells = cells;
    this.frames = frames;
    this.mode = mode || (anim ? 'anim' : 'sheet');
    this.frame = 0;
    this.dir = 1;
    this.marks = [];
    if (!keepView) { this.panX = 0; this.panY = 0; this.autoFit = true; }
    if (this.autoFit) this.fit();
    this.draw();
    this.emit('content');
  }

  updateAnim(anim, cells, frames) {
    this.anim = anim;
    this._onionCache.clear();
    this.cells = cells;
    this.frames = frames;
    if (this.frame >= (anim ? anim.count : 1)) this.frame = 0;
    if (this.autoFit) this.fit();
    this.draw();
    this.emit('frame');
  }

  clear() { this.setContent({}); }

  contentSize() {
    if (this.mode === 'anim' && this.anim) return [this.anim.w, this.anim.h];
    if (this.sheetImg) return [this.sheetImg.w, this.sheetImg.h];
    return [0, 0];
  }

  // 화면 크기 --------------------------------------------------------
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const r = this.host.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (this.cv.width !== w || this.cv.height !== h) {
      this.cv.width = w;
      this.cv.height = h;
      this.cv.style.width = r.width + 'px';
      this.cv.style.height = r.height + 'px';
      this._pattern = null;
      if (this.autoFit) this.fit();
      this.draw();
    }
  }

  fit() {
    const [w, h] = this.contentSize();
    if (!w || !h) return;
    const pad = 48 * (window.devicePixelRatio || 1);
    const W = this.cv.width - pad, H = this.cv.height - pad;
    let z = 1;
    for (const c of ZOOMS) if (w * c <= W && h * c <= H) z = c;
    if (w > W || h > H) {
      z = ZOOMS[0];
      for (const c of ZOOMS) if (c <= 1 && w * c <= W && h * c <= H) z = c;
    }
    this.zoom = Math.min(z, 16);
    this.panX = 0;
    this.panY = 0;
    this.autoFit = true;
    this.emit('zoom');
  }

  setZoom(z, cx = null, cy = null) {
    const old = this.zoom;
    z = Math.max(ZOOMS[0], Math.min(ZOOMS[ZOOMS.length - 1], z));
    if (cx !== null) {
      const mx = cx - this.cv.width / 2, my = cy - this.cv.height / 2;
      const px = (mx - this.panX) / old, py = (my - this.panY) / old;
      this.panX = Math.round(mx - px * z);
      this.panY = Math.round(my - py * z);
    } else {
      this.panX = Math.round(this.panX * z / old);
      this.panY = Math.round(this.panY * z / old);
    }
    this.zoom = z;
    this.autoFit = false;
    this.draw();
    this.emit('zoom');
  }

  zoomStep(d, cx = null, cy = null) {
    let i = ZOOMS.findIndex(z => z >= this.zoom - 1e-9);
    if (i < 0) i = ZOOMS.length - 1;
    if (ZOOMS[i] > this.zoom + 1e-9 && d < 0) i++;
    this.setZoom(ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, i + d))], cx, cy);
  }

  // 그리기 --------------------------------------------------------
  checker() {
    if (this._pattern) return this._pattern;
    const s = Math.max(4, Math.round(8 * (window.devicePixelRatio || 1)));
    const c = document.createElement('canvas');
    c.width = c.height = s * 2;
    const g = c.getContext('2d');
    const light = this.bg === 'checker' ? ['#cfcfd4', '#f2f2f5'] : ['#2a2a30', '#34343b'];
    g.fillStyle = light[1]; g.fillRect(0, 0, s * 2, s * 2);
    g.fillStyle = light[0]; g.fillRect(0, 0, s, s); g.fillRect(s, s, s, s);
    this._pattern = this.g.createPattern(c, 'repeat');
    return this._pattern;
  }

  setBg(bg) { this.bg = bg; this._pattern = null; this.draw(); }

  rect() {
    const [w, h] = this.contentSize();
    const z = this.zoom;
    const dw = Math.round(w * z), dh = Math.round(h * z);
    const x = Math.round((this.cv.width - dw) / 2 + this.panX);
    const y = Math.round((this.cv.height - dh) / 2 + this.panY);
    return { x, y, w: dw, h: dh, z, sw: w, sh: h };
  }

  draw() {
    const g = this.g, W = this.cv.width, H = this.cv.height;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#18181c';
    g.fillRect(0, 0, W, H);
    const [sw, sh] = this.contentSize();
    if (!sw || !sh) return;
    const r = this.rect();
    // 배경
    if (this.bg === 'checker' || this.bg === 'checker-dark') g.fillStyle = this.checker();
    else g.fillStyle = { black: '#000', white: '#fff', gray: '#7f7f7f', green: '#00b140', magenta: '#ff00ff' }[this.bg] || '#7f7f7f';
    g.fillRect(r.x, r.y, r.w, r.h);
    g.imageSmoothingEnabled = false;
    if (this.mode === 'anim' && this.anim && this.anim.layout) {
      // 여러 줄을 나란히: 칸 사이 틈은 바탕색으로 비워 두고 칸마다 번호
      const L = this.anim.layout, z = r.z, dpr = window.devicePixelRatio || 1;
      g.fillStyle = '#18181c';
      for (let c = 1; c < L.cols; c++) g.fillRect(r.x + Math.round((c * (L.cw + L.gap) - L.gap) * z), r.y, Math.round(L.gap * z), r.h);
      for (let rr = 1; rr < L.rows; rr++) g.fillRect(r.x, r.y + Math.round((rr * (L.ch + L.gap) - L.gap) * z), r.w, Math.round(L.gap * z));
      g.drawImage(this.anim.canvas(this.frame), r.x, r.y, r.w, r.h);
      L.labels.forEach((lab, k) => {
        if (!lab) return;
        const x = r.x + Math.round((k % L.cols) * (L.cw + L.gap) * z);
        const y = r.y + Math.round(Math.floor(k / L.cols) * (L.ch + L.gap) * z);
        const w = Math.round(L.cw * z), hh = Math.round(L.ch * z);
        if (this.showGrid) {
          g.strokeStyle = 'rgba(80,200,255,.55)';
          g.lineWidth = Math.max(1, Math.round(dpr));
          g.strokeRect(x + 0.5, y + 0.5, w - 1, hh - 1);
        }
        const fs = Math.round(11 * dpr);
        g.font = `bold ${fs}px "Segoe UI", sans-serif`;
        const tw = g.measureText(lab).width + 8 * dpr;
        g.fillStyle = 'rgba(10,12,20,.8)';
        g.fillRect(x + 1, y + 1, tw, fs + 5 * dpr);
        g.fillStyle = '#ffd27a';
        g.fillText(lab, x + 1 + 4 * dpr, y + 1 + fs + 1 * dpr);
      });
    } else if (this.mode === 'anim' && this.anim) {
      this.drawOnion(g, r);
      g.drawImage(this.anim.canvas(this.frame), r.x, r.y, r.w, r.h);
      if (this.showGrid) {
        g.strokeStyle = 'rgba(255,170,60,.55)';
        g.lineWidth = 1;
        g.setLineDash([4, 4]);
        g.strokeRect(r.x - 0.5, r.y - 0.5, r.w + 1, r.h + 1);
        g.setLineDash([]);
      }
    } else if (this.sheetImg) {
      g.drawImage(this.sheetImg.canvas, r.x, r.y, r.w, r.h);
      if (this.showGrid && this.cells) this.drawCells(r);
    }
    this.drawMarks(r);
    if (this.overlay) { try { this.overlay(g, r); } catch (e) { console.error(e); } }
    if (this.overlay2) { try { this.overlay2(g, r); } catch (e) { console.error(e); } }
  }

  // 어니언 스킨: 앞 프레임은 빨갛게, 뒤 프레임은 초록으로 옅게 (멀수록 더 옅게). 반복이면 처음·끝이 이어짐
  onionCanvas(i, color) {
    const key = i + '|' + color;
    if (this._onionCache.has(key)) return this._onionCache.get(key);
    const src = this.anim.canvas(i);
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    const g = c.getContext('2d');
    g.drawImage(src, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = color;
    g.globalAlpha = 0.55;
    g.fillRect(0, 0, c.width, c.height);
    if (this._onionCache.size > 60) this._onionCache.clear();
    this._onionCache.set(key, c);
    return c;
  }
  drawOnion(g, r) {
    if (!this.onion.on || !this.anim || this.anim.layout) return;
    const n = this.count();
    if (n < 2) return;
    const wrap = this.loop !== 'once';
    for (let d = this.onion.n; d >= 1; d--) {
      for (const [dir, color] of [[-1, '#ff3b4d'], [1, '#2fd37a']]) {
        let i = this.frame + dir * d;
        if (i < 0 || i >= n) { if (!wrap) continue; i = ((i % n) + n) % n; }
        if (i === this.frame) continue;
        g.globalAlpha = 0.38 / d;
        g.drawImage(this.onionCanvas(i, color), r.x, r.y, r.w, r.h);
      }
    }
    g.globalAlpha = 1;
  }

  drawMarks(r) {
    if (!this.marks || !this.marks.length) return;
    const g = this.g, dpr = window.devicePixelRatio || 1;
    for (const m of this.marks) {
      const x = r.x + Math.round(m.x * r.z), y = r.y + Math.round(m.y * r.z);
      const w = Math.max(2, Math.round(m.w * r.z)), hh = Math.max(2, Math.round(m.h * r.z));
      const lw = Math.max(2, Math.round(2 * dpr));
      g.lineWidth = lw + 2;
      g.strokeStyle = 'rgba(0,0,0,.7)';
      g.strokeRect(x - lw, y - lw, w + 2 * lw, hh + 2 * lw);
      g.lineWidth = lw;
      g.strokeStyle = m.color || '#ff4fd8';
      g.strokeRect(x - lw, y - lw, w + 2 * lw, hh + 2 * lw);
    }
  }

  drawCells(r) {
    const g = this.g, z = r.z;
    const dpr = window.devicePixelRatio || 1;
    const frames = this.frames || [];
    const fIndex = new Map(frames.map((f, i) => [f.x + ',' + f.y, i]));
    g.lineWidth = Math.max(1, Math.round(dpr));
    for (const c of this.cells) {
      const x = r.x + Math.round(c.x * z), y = r.y + Math.round(c.y * z);
      const w = Math.round(c.w * z), hh = Math.round(c.h * z);
      const fi = fIndex.get(c.x + ',' + c.y);
      const used = fi !== undefined;
      g.strokeStyle = used ? 'rgba(80,200,255,.85)' : 'rgba(160,160,170,.35)';
      g.strokeRect(x + 0.5, y + 0.5, w - 1, hh - 1);
      if (used && this.mode === 'sheet' && fi === this.frame) {
        g.strokeStyle = '#ffb02e';
        g.lineWidth = Math.max(2, Math.round(2 * dpr));
        g.strokeRect(x + 1, y + 1, w - 2, hh - 2);
        g.lineWidth = Math.max(1, Math.round(dpr));
      }
      if (used && w > 22 * dpr && hh > 16 * dpr) {
        const fs = Math.round(10 * dpr);
        g.font = `${fs}px "Segoe UI", sans-serif`;
        const label = String(fi + 1);
        const tw = g.measureText(label).width + 6 * dpr;
        g.fillStyle = 'rgba(10,12,20,.75)';
        g.fillRect(x + 1, y + 1, tw, fs + 4 * dpr);
        g.fillStyle = '#9fe2ff';
        g.fillText(label, x + 1 + 3 * dpr, y + 1 + fs);
      }
    }
  }

  // 재생 --------------------------------------------------------
  count() { return this.anim ? this.anim.count : 0; }

  setFrame(i) {
    const n = this.count();
    if (!n) return;
    this.frame = ((i % n) + n) % n;
    this.draw();
    this.emit('frame');
  }

  frameDur() {
    const c = this.anim && this.anim.customDuration ? this.anim.customDuration(this.frame) : null;
    if (c) return c;
    if (this.useFileTiming && this.anim) {
      const d = this.anim.duration(this.frame);
      if (d) return d;
    }
    return 1000 / Math.max(0.5, this.fps);
  }

  play() {
    if (this.count() < 2) return;
    if (this.loop === 'once' && this.frame >= this.count() - 1) this.frame = 0;
    this.playing = true;
    this.last = performance.now();
    this.acc = 0;
    requestAnimationFrame(this._tick);
    this.emit('play');
  }

  stop() {
    if (!this.playing) return;
    this.playing = false;
    this.emit('play');
  }

  toggle() { this.playing ? this.stop() : this.play(); }

  advance() {
    const n = this.count();
    if (this.loop === 'pingpong') {
      if (n < 2) return;
      let nx = this.frame + this.dir;
      if (nx >= n || nx < 0) { this.dir = -this.dir; nx = this.frame + this.dir; }
      this.frame = nx;
    } else if (this.loop === 'once') {
      if (this.frame >= n - 1) { this.stop(); return; }
      this.frame++;
    } else this.frame = (this.frame + 1) % n;
  }

  _tick(now) {
    if (!this.playing) return;
    const dt = now - this.last;
    this.last = now;
    this.acc += dt;
    if (this.acc > 2000) this.acc = 0;
    let changed = false;
    let guard = 0;
    while (this.playing && this.acc >= this.frameDur() && guard++ < 50) {
      this.acc -= this.frameDur();
      this.advance();
      changed = true;
    }
    if (changed) { this.draw(); this.emit('frame'); }
    if (this.playing) requestAnimationFrame(this._tick);
  }

  // 마우스 --------------------------------------------------------
  _bind() {
    const cv = this.cv;
    let drag = null;
    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture(e.pointerId);
      if (e.button === 0 && this.dragHook && this.dragHook.down(this.pixelAt(e, true), e)) { drag = { hook: true }; return; }
      drag = { x: e.clientX, y: e.clientY, px: this.panX, py: this.panY, moved: false };
    });
    cv.addEventListener('pointermove', e => {
      const dpr = window.devicePixelRatio || 1;
      if (drag && drag.hook) { this.dragHook.move(this.pixelAt(e, true), e); return; }
      if (drag) {
        const dx = (e.clientX - drag.x) * dpr, dy = (e.clientY - drag.y) * dpr;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (drag.moved) {
          this.panX = Math.round(drag.px + dx);
          this.panY = Math.round(drag.py + dy);
          this.autoFit = false;
          this.draw();
        }
      }
      this._hover(e);
    });
    cv.addEventListener('pointerup', e => {
      if (drag && drag.hook) { drag = null; this.dragHook && this.dragHook.up(this.pixelAt(e, true), e); return; }
      if (drag && !drag.moved) this._click(e);
      drag = null;
    });
    cv.addEventListener('dblclick', e => {
      if (this.mode === 'sheet' && this.frames && this.onDblFrame) {
        const p = this.pixelAt(e);
        const i = p.inside ? this.frames.findIndex(f => p.x >= f.x && p.x < f.x + f.w && p.y >= f.y && p.y < f.y + f.h) : -1;
        if (i >= 0) { this.setFrame(i); this.onDblFrame(i); return; }
      }
      this.fit();
      this.draw();
    });
    cv.addEventListener('wheel', e => {
      e.preventDefault();
      const dpr = window.devicePixelRatio || 1;
      const b = cv.getBoundingClientRect();
      this.zoomStep(e.deltaY < 0 ? 1 : -1, (e.clientX - b.left) * dpr, (e.clientY - b.top) * dpr);
    }, { passive: false });
    cv.addEventListener('pointerleave', () => this.emit('hover-out'));
  }

  // exact: 소수점 그대로 (끌기용)
  pixelAt(e, exact = false) {
    const dpr = window.devicePixelRatio || 1;
    const b = this.cv.getBoundingClientRect();
    const r = this.rect();
    const fx = ((e.clientX - b.left) * dpr - r.x) / r.z, fy = ((e.clientY - b.top) * dpr - r.y) / r.z;
    const x = exact ? fx : Math.floor(fx), y = exact ? fy : Math.floor(fy);
    return { x, y, inside: fx >= 0 && fy >= 0 && fx < r.sw && fy < r.sh };
  }

  _hover(e) {
    const p = this.pixelAt(e);
    this.hoverPos = p.inside ? p : null;
    this.emit('hover');
  }

  _click(e) {
    // 같은 그림 찾기: 찾기 버튼이 켜져 있거나 Alt+클릭
    if (this.onPick && (this.pickMode || e.altKey)) {
      const p = this.pixelAt(e);
      if (p.inside) this.onPick(p);
      return;
    }
    if (this.mode !== 'sheet' || !this.frames) return;
    const p = this.pixelAt(e);
    if (!p.inside) return;
    const i = this.frames.findIndex(f => p.x >= f.x && p.x < f.x + f.w && p.y >= f.y && p.y < f.y + f.h);
    if (i >= 0) this.setFrame(i);
  }
}
