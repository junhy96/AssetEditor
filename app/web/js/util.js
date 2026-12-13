// 작은 도우미들
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// h('div.cls#id', {attr}, child, ...)
export function h(tag, attrs, ...kids) {
  const m = tag.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement(m[1] || 'div');
  (m[2].match(/[.#][\w-]+/g) || []).forEach(t => {
    if (t[0] === '.') el.classList.add(t.slice(1)); else el.id = t.slice(1);
  });
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  const add = c => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) c.forEach(add);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  kids.forEach(add);
  return el;
}

export function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 ** 3) return (n / 1024 / 1024).toFixed(1) + ' MB';
  return (n / 1024 ** 3).toFixed(2) + ' GB';
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// 윈도우 파일/폴더 이름으로 쓸 수 있게
export function safeName(s, fallback = '이름없음') {
  let t = String(s || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(t)) t = '_' + t;
  return t.slice(0, 120) || fallback;
}

export function pad(n, w = 3) { return String(n).padStart(w, '0'); }

export function toast(msg, kind = 'info', ms = 3500) {
  const box = document.getElementById('toasts');
  const el = h('div.toast.' + kind, msg);
  box.append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, ms);
}

export function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

// (x, y) 를 품은 상자 중 가장 작은 것의 번호 (없으면 -1). 소품 오브젝트 상자는 서로 겹칠 수 있어서 큰 상자보다 안쪽 것을 고른다.
export function rectAt(list, x, y, ok = null) {
  let best = -1, area = Infinity;
  (list || []).forEach((f, i) => {
    if (!f || (ok && !ok(f)) || x < f.x || x >= f.x + f.w || y < f.y || y >= f.y + f.h) return;
    if (f.w * f.h < area) { area = f.w * f.h; best = i; }
  });
  return best;
}
