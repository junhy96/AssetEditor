// 에셋 정리 도우미 — 화면 전체
import { $, $$, h, fmtBytes, debounce, toast, safeName, rectAt } from './util.js';
import * as api from './api.js';
import { getRGBA, clearImages, thumbURL } from './images.js';
import { alphaMask, analyzeSheet, opaqueRatio, gridFrames, rowInfo, hashRGBA, sheetLoss, findObjects, imageSig } from './detect.js';
import { prepare, hintsFor, buildItems, siblingCells, applyRowModes, folderLabel, groupVariants, listFolder, GROUPS, groupLabel, PACK_KINDS, guessPackKind } from './classify.js';
import { AseDoc } from './aseprite.js';
import { makeTemplate, findTemplate, boxAt } from './find.js';
import { SheetAnim, SeqAnim, AseAnim, DecodedAnim, AtlasAnim, MultiRowAnim, GridAnim, StillAnim, ObjectsAnim, EditedAnim, decodeAnimated, parseAtlas } from './anim.js';
import { ADJ_DEFAULT, adjActive, adjSize, applyAdjust } from './adjust.js';
import { Viewer } from './viewer.js';
import { planExport, planUnityProject, runExport, DEFAULT_OPTS, destDir, isAnimRole } from './exporter.js';
import { Composer, writeComp, frameList } from './compose.js';
import { HIT, hitAt, hitEdited, hitStore, drawBoxes, boxAt as hitBoxAt, dragBox, hitPanel, evLabel } from './hitbox.js';
import { encodePNG } from './png.js';

const S = {
  settings: { recent: [], options: {} }, defaultOut: '', pack: null, ctx: null, items: [], sel: null,
  tab: 'kind', filter: '', closed: new Set(), aseDocs: new Map(), loadToken: 0, viewTok: 0, viewMode: {},
};
window.__S = S; // 문제 찾기용
let viewer;
let composer; // 겹치기 (여러 애니메이션을 줄로 겹쳐 만들기)

const ROLE_LABEL = { license: '라이선스', credits: '크레딧·제작자', readme: '읽어보기·설명', other: '문서' };
const KIND_GLYPH = { audio: '♪', font: 'A', doc: '≡', data: '{}', other: '…', aseprite: '◈', sequence: '⧉' };
const OTHER_EXPLAIN = {
  '.psd': '포토샵 원본 파일이에요. 이 툴에서는 미리보기가 안 돼요.', '.psb': '포토샵 큰 원본 파일이에요.',
  '.kra': 'Krita 원본 파일이에요.', '.pdn': 'Paint.NET 원본 파일이에요.', '.xcf': 'GIMP 원본 파일이에요.',
  '.unitypackage': '유니티 패키지예요. 유니티에서 Assets ▸ Import Package 로 직접 가져오세요.',
  '.tmx': 'Tiled 맵 파일이에요.', '.tsx': 'Tiled 타일셋 정보 파일이에요.', '.json': '데이터(JSON) 파일이에요.',
  '.xml': '데이터(XML) 파일이에요.', '.svg': '벡터 그림 파일이에요.', '.zip': '안에 든 zip 이에요. (한 번 풀어서 같이 보여 줘요)',
};

// ------------------------------------------------------------------ 시작
async function boot() {
  viewer = new Viewer($('#viewer'));
  window.__viewer = viewer; // 시험용
  viewer.on(onViewerEvent);
  composer = makeComposer();
  window.__composer = composer; // 시험용
  bindTop();
  bindViewerControls();
  bindDrop();
  bindKeys();
  try {
    const st = await api.get('/api/state');
    S.settings = st.settings;
    S.defaultOut = st.defaultOut;
    S.library = st.library || { items: [], total: 0 };
    S.comps = st.settings.comps || {};
    S.fixes = st.settings.fixes || {}; // 직접 고친 보는 방식·칸 크기 (팩 이름 → 파일 경로 → 고친 것)
  } catch (e) { toast(e.message, 'err', 8000); }
  renderRecent();
  renderLibrary();
  renderInspector();
  // 툴과 연결 확인: 끊기면 화면 위에 안내 (다시 이어지면 지움)
  const ping = () => api.get('/api/ping').then(() => connLost(false)).catch(() => connLost(true));
  ping();
  setInterval(ping, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); });
  // 창을 닫을 때(새로 고침 포함) 알림 → 툴이 곧 같이 꺼짐 (새로 고침이면 새 화면이 바로 소식을 보내서 안 꺼짐)
  window.addEventListener('pagehide', () => api.beacon('/api/bye'));
  const q = new URLSearchParams(location.search);
  if (q.get('open')) {
    await openPath(q.get('open'));
    if (q.get('tab')) setTab(q.get('tab'));
    if (q.get('select')) {
      const key = q.get('select').toLowerCase();
      let it = S.items.find(i => i.main.p.toLowerCase().includes(key));
      if (!it) {
        const v = S.items.find(i => i.kind === 'variants' && i.members.some(m => m.main.p.toLowerCase().includes(key)));
        if (v) { const m = v.members.find(x => x.main.p.toLowerCase().includes(key)); v.cur = m.vVals.slice(); it = v; }
      }
      if (it && it.kind === 'variants' && q.get('all')) it.cur = it.axes.map(() => '*');
      if (it && q.get('mode')) S.viewMode[it.id] = q.get('mode');
      if (it) await select(it);
    }
    if (q.get('play') && viewer.count() > 1) viewer.play();
    // 시험용: ?insp=edit 오른쪽 "시간·효과" 탭 열기
    if (q.get('insp') === 'edit') { S.inspTab = 'edit'; renderInspector(); }
    // 시험용: ?panel=edit 오른쪽 "프레임 시간·효과"로 내리기, &menu=번호 그 프레임 우클릭 메뉴 열기
    if (q.get('panel') === 'edit') { viewer.stop(); setTimeout(() => { const p = $('#editPanel'); if (p) p.scrollIntoView({ block: 'start' }); }, 300); }
    if (q.get('menu')) {
      viewer.stop();
      const k = Math.max(0, +q.get('menu') - 1);
      setTimeout(() => {
        const fr = document.querySelectorAll('#film .fr')[k];
        if (fr && S.shown) { const b = fr.getBoundingClientRect(); frameMenu({ preventDefault() {}, clientX: b.left + 10, clientY: b.top - 260 }, S.shown, k); }
      }, 600);
    }
    // 시험용: ?pick=x,y 로 같은 그림 찾기, &pickgo=번호 로 그 결과로 가기
    if (q.get('pick')) {
      const [px, py] = q.get('pick').split(',').map(Number);
      await pickAndFind({ x: px, y: py, inside: true });
      if (q.get('pickgo')) { const r = S.find && S.find.results[+q.get('pickgo') - 1]; if (r) await goFind(r); }
    }
    if (q.get('export')) openExportDialog();
    if (q.get('unity')) openUnityDialog(q.get('unity')); // 시험용: ?unity=<유니티 프로젝트 경로>
  }
  // 시험용: ?compose=1 겹치기 열기, &comp=이름 그 겹치기, &compadd=경로조각,경로조각 목록에서 찾아 새 줄로 넣기, &compexport=1 내보내기 창
  if (q.get('compose')) {
    await enterCompose();
    if (q.get('comp')) { const c = Object.values(S.comps).find(x => x.name === q.get('comp')); if (c) await composer.openComp(c.id); else { composer.createComp(q.get('comp')); await composer.show(); } }
    for (const key of (q.get('compadd') || '').split(',').filter(Boolean)) {
      const it = S.items.find(i => i.main && i.main.p.toLowerCase().includes(key.toLowerCase()));
      if (!it) continue;
      const parts = await itemParts(it.id);
      if (parts.length) await composer.addSrc(parts[parts.def || 0].src, { t: 0 });
    }
    if (q.get('compexport')) openCompExportDialog();
  }
}

// ------------------------------------------------------------------ 연결 끊김 안내
function connLost(lost) {
  let b = document.getElementById('connLost');
  if (!lost) { if (b) b.remove(); return; }
  if (b) return;
  b = h('div#connLost.conn-lost', '툴과 연결이 끊겼어요. 이 창을 닫고 ', h('b', '에셋 정리 도우미'), '를 다시 실행해 주세요. (내보내던 중이었다면 다시 내보내야 해요)');
  document.body.append(b);
}

// ------------------------------------------------------------------ 바쁨 표시
function busy(text, frac = null) {
  if (L.on) return; // 팩 여는 중에는 단계 화면이 대신 보여 줌
  $('#busy').classList.remove('hidden', 'steps');
  $('#busyText').textContent = text;
  $('#busyBar').parentElement.style.visibility = frac === null ? 'hidden' : 'visible';
  if (frac !== null) $('#busyBar').style.width = Math.round(frac * 100) + '%';
}
function unbusy() { loadEnd(); $('#busy').classList.add('hidden'); }

// ------------------------------------------------------------------ 팩 여는 중 화면 (단계 목록 + 전체 진행 막대)
// 단계마다 걸리는 시간이 달라서 전체 막대는 대충의 무게(w)로 나눠 채운다.
const LOAD_STAGES = {
  upload: { label: 'zip 올리기', w: 2 },
  unzip: { label: 'zip 풀기', w: 3 },
  scan: { label: '파일 목록 읽기 (크기·문서·데이터 종류)', w: 2 },
  img: { label: '그림 읽고 분석하기 (칸·투명 빈틈 찾기)', w: 4 },
  cells: { label: '칸 크기 맞추기 (같은 폴더끼리 비교)', w: 0.4 },
  atlas: { label: '프레임 데이터(json) 읽기', w: 1.2 },
  sort: { label: '종류 나누기·색/상태 묶기·목록 만들기', w: 0.6 },
};
const L = { on: false, title: '', steps: [], t0: 0, timer: 0, stopPoll: null };
const nf = n => Number(n || 0).toLocaleString('ko-KR');
const secs = ms => (ms / 1000).toFixed(1) + '초';
const shortPath = p => (p && p.length > 70 ? '…' + p.slice(-69) : p || '');

function loadStart(title, keys) {
  loadEnd();
  L.on = true;
  L.title = title;
  L.t0 = performance.now();
  L.steps = keys.map(k => {
    const [key, label] = Array.isArray(k) ? k : [k, null];
    return { key, label: label || LOAD_STAGES[key].label, w: LOAD_STAGES[key].w, state: 'wait', n: 0, total: 0, note: '', item: '', t0: 0, t1: 0 };
  });
  $('#busy').classList.remove('hidden');
  $('#busy').classList.add('steps');
  L.timer = setInterval(loadRender, 150);
  loadRender();
}
// 그 단계를 시작(또는 진행 숫자 갱신). 앞 단계들은 끝난 것으로 본다.
function loadStep(key, patch = {}) {
  if (!L.on) return;
  const i = L.steps.findIndex(s => s.key === key);
  if (i < 0) return;
  const now = performance.now();
  L.steps.forEach((s, j) => {
    if (j < i && (s.state === 'wait' || s.state === 'run')) { s.state = 'done'; s.t1 = s.t1 || now; s.t0 = s.t0 || now; }
  });
  const s = L.steps[i];
  if (s.state === 'wait') { s.state = 'run'; s.t0 = now; }
  Object.assign(s, patch);
}
function loadDone(key, note) {
  loadStep(key, note != null ? { note } : {});
  const s = L.steps.find(x => x.key === key);
  if (s && s.state === 'run') { s.state = 'done'; s.t1 = performance.now(); s.item = ''; }
}
function loadSkip(key, note) {
  loadStep(key, { note });
  const s = L.steps.find(x => x.key === key);
  if (s) { s.state = 'skip'; s.t1 = performance.now(); s.item = ''; }
}
function loadEnd() {
  if (L.timer) clearInterval(L.timer);
  if (L.stopPoll) L.stopPoll();
  L.timer = 0; L.stopPoll = null; L.on = false;
  $('#busy').classList.remove('steps');
}
function loadRender() {
  if (!L.on) return;
  const now = performance.now();
  // 건너뛴 단계(이미 풀어 둔 zip 등)는 막대 몫에서 뺀다
  const tot = L.steps.reduce((a, s) => a + (s.state === 'skip' ? 0 : s.w), 0) || 1;
  let got = 0;
  let cur = null;
  for (const s of L.steps) {
    if (s.state === 'done') got += s.w;
    else if (s.state === 'run') { got += s.w * (s.total ? Math.min(1, s.n / s.total) : 0); cur = s; }
  }
  const frac = got / tot;
  $('#busyTitle').textContent = '팩 여는 중 · ' + L.title;
  $('#busyTime').textContent = `${Math.round(frac * 100)}% · ${Math.floor((now - L.t0) / 1000)}초`;
  $('#busyText').textContent = cur ? `지금: ${cur.label}` : '';
  $('#busyBar').parentElement.style.visibility = 'visible';
  $('#busyBar').style.width = (frac * 100).toFixed(1) + '%';
  const ol = $('#busySteps');
  ol.textContent = '';
  for (const s of L.steps) {
    const ic = { wait: '○', run: '◐', done: '✓', skip: '✓' }[s.state];
    let num = '';
    if (s.state === 'run') num = s.total ? `${nf(s.unit === 'MB' ? s.n / 1048576 | 0 : s.n)} / ${nf(s.unit === 'MB' ? s.total / 1048576 | 0 : s.total)}${s.unit ? ' ' + s.unit : ''}` : (s.n ? nf(s.n) + '개' : '');
    else if (s.state === 'done') num = (s.total ? nf(s.unit === 'MB' ? s.total / 1048576 | 0 : s.total) + (s.unit ? ' ' + s.unit : '개') + ' · ' : '') + secs(s.t1 - s.t0);
    const li = h('li.' + s.state, h('span.ic', ic), h('span', s.label), h('span.num', num));
    if (s.note) li.append(h('span.sub', s.note));
    if (s.state === 'run') {
      if (s.total) li.append(h('div.mini', h('div', { style: { width: (Math.min(1, s.n / s.total) * 100).toFixed(1) + '%' } })));
      if (s.item) li.append(h('span.sub', shortPath(s.item)));
    }
    ol.append(li);
  }
}
// 서버가 하는 일(zip 풀기·파일 훑기)은 서버에 물어봐서 보여 준다.
function pollServer(job) {
  let stop = false;
  let tm = 0;
  const tick = async () => {
    if (stop) return;
    try {
      const r = await api.get('/api/progress', { job });
      const p = r.p;
      if (p && !stop) {
        if (p.cached) { const u = L.steps.find(x => x.key === 'unzip'); if (u && u.state !== 'skip') loadSkip('unzip', '전에 풀어 둔 것을 그대로 써요'); }
        if (p.stage === 'unzip') loadStep('unzip', { n: p.n, total: p.total, unit: 'MB', item: p.item });
        else if (p.stage === 'unzip-inner') loadStep('unzip', { note: '안에 든 zip 도 푸는 중', item: p.item });
        else if (p.stage === 'cached') loadSkip('unzip', '전에 풀어 둔 것을 그대로 써요');
        else if (p.stage === 'list') loadStep('scan', { note: `파일 찾는 중… ${nf(p.n)}개`, item: p.item });
        else if (p.stage === 'scan') loadStep('scan', { n: p.n, total: p.total, note: '', item: p.item });
        else if (p.stage === 'license') loadStep('scan', { n: p.n, total: p.total, note: '라이선스 문서 요약하는 중', item: '' });
        else if (p.stage === 'send') loadStep('scan', { n: p.n, total: p.total, note: '결과 받는 중', item: '' });
      }
    } catch { /* 물어보기 실패는 무시 */ }
    if (!stop) tm = setTimeout(tick, 250);
  };
  tm = setTimeout(tick, 150);
  L.stopPoll = () => { stop = true; clearTimeout(tm); };
}
const newJob = () => Math.random().toString(36).slice(2, 12);
const breathe = () => new Promise(r => setTimeout(r, 20)); // 화면이 한 번 그려질 틈

async function pool(list, n, fn) {
  let i = 0;
  const run = async () => { while (i < list.length) { const k = i++; await fn(list[k], k); } };
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, run));
}

// ------------------------------------------------------------------ 팩 열기
async function openPath(p) {
  p = (p || '').trim().replace(/^"|"$/g, '');
  if (!p) return;
  const isZip = /\.zip$/i.test(p);
  loadStart(p.split(/[\\/]/).pop(), [...(isZip ? ['unzip'] : []), 'scan', 'img', 'cells', 'atlas', 'sort']);
  try {
    const t0 = performance.now();
    const job = newJob();
    pollServer(job);
    loadStep(isZip ? 'unzip' : 'scan');
    const r = await api.post('/api/open', { path: p, job });
    if (L.stopPoll) L.stopPoll();
    console.log(`[시간] 서버에서 팩 훑기 ${((performance.now() - t0) / 1000).toFixed(1)}초`);
    await loadPack(r.pack);
  } catch (e) {
    toast('못 열었어요: ' + e.message, 'err', 7000);
  } finally { unbusy(); }
}

async function pick(what) {
  try {
    const r = await api.post('/api/pick', { what });
    if (r.path) await openPath(r.path);
  } catch (e) { toast(e.message, 'err'); }
}

async function uploadZip(file) {
  loadStart(file.name, ['upload', 'unzip', 'scan', 'img', 'cells', 'atlas', 'sort']);
  try {
    const job = newJob();
    loadStep('upload', { n: 0, total: file.size, unit: 'MB', note: '툴 작업 폴더로 복사 (원본은 그대로)' });
    const r = await api.uploadWithProgress('/api/upload', file, { name: file.name, job }, f => {
      loadStep('upload', { n: Math.round(f * file.size) });
      if (f >= 1 && !L.stopPoll) { loadStep('unzip'); pollServer(job); }
    });
    if (L.stopPoll) L.stopPoll();
    await loadPack(r.pack);
  } catch (e) {
    toast('못 열었어요: ' + e.message, 'err', 7000);
  } finally { unbusy(); }
}

async function readAllEntries(dirEntry, prefix, out) {
  const reader = dirEntry.createReader();
  for (;;) {
    const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
    if (!batch.length) break;
    for (const e of batch) {
      if (e.isDirectory) {
        if (e.name === '__MACOSX' || e.name.startsWith('.')) continue;
        await readAllEntries(e, prefix + e.name + '/', out);
      } else {
        out.push({ entry: e, path: prefix + e.name });
      }
      if (out.length > 30000) throw new Error('파일이 너무 많아요 (3만 개 넘음)');
    }
  }
}

async function uploadFolder(dirEntry) {
  loadStart(dirEntry.name, [['upload', '폴더 올리기 (툴 작업 폴더로 복사)'], 'scan', 'img', 'cells', 'atlas', 'sort']);
  try {
    const list = [];
    loadStep('upload', { note: '파일 세는 중…' });
    await readAllEntries(dirEntry, '', list);
    const files = list.filter(x => !/\.meta$/i.test(x.path) && !/(^|\/)(thumbs\.db|\.ds_store|desktop\.ini)$/i.test(x.path));
    const b = await api.post('/api/upload-begin', { name: dirEntry.name });
    let done = 0;
    await pool(files, 6, async x => {
      const file = await new Promise((res, rej) => x.entry.file(res, rej));
      await api.postRaw('/api/upload-part', file, { uploadId: b.uploadId, path: x.path });
      done++;
      loadStep('upload', { n: done, total: files.length, note: '', item: x.path });
    });
    const job = newJob();
    loadStep('scan');
    pollServer(job);
    const r = await api.post('/api/upload-end', { uploadId: b.uploadId, job });
    if (L.stopPoll) L.stopPoll();
    toast('폴더를 끌어다 놓으면 툴 작업 폴더로 복사해서 열어요. 원본 경로를 쓰려면 "폴더 열기"를 쓰세요.', 'info', 6000);
    await loadPack(r.pack);
  } catch (e) {
    toast('못 열었어요: ' + e.message, 'err', 7000);
  } finally { unbusy(); }
}

// ------------------------------------------------------------------ 팩 종류 묻기
// 팩을 열 때(붙여넣기·끌어다 놓기·고르기) 어떤 그림 팩인지·칸 크기를 한 번 묻는다. 고른 값은 팩마다 기억.
const parseCell = t => {
  const m = String(t || '').trim().match(/^(\d{1,4})\s*(?:[x×*]\s*(\d{1,4}))?$/i);
  if (!m) return null;
  const w = +m[1], hh = +(m[2] || m[1]);
  return w >= 2 && hh >= 2 && w <= 2048 && hh <= 2048 ? [w, hh] : null;
};
const kindLabel = k => (PACK_KINDS.find(x => x.key === k) || PACK_KINDS[0]).label;

function askPackKind(pack, cur = null) {
  return new Promise(resolve => {
    const guess = guessPackKind(pack.name);
    let kind = (cur && cur.kind) || guess;
    const cnt = {};
    for (const f of pack.files || []) cnt[f.k] = (cnt[f.k] || 0) + 1;
    const stat = [['image', '그림'], ['aseprite', 'Aseprite'], ['audio', '소리'], ['font', '폰트'], ['doc', '문서']]
      .filter(([k]) => cnt[k]).map(([k, l]) => `${l} ${cnt[k].toLocaleString('ko-KR')}`).join(' · ');
    const card = $('#modalCard');
    card.textContent = '';
    const opts = h('div.kind-list');
    const draw = () => {
      opts.textContent = '';
      for (const k of PACK_KINDS) {
        opts.append(h('div.kind-opt' + (k.key === kind ? '.on' : ''), { onclick: () => { kind = k.key; draw(); }, ondblclick: () => { kind = k.key; done(); } },
          h('b', k.label, k.key === guess && k.key !== 'auto' ? h('span.guess', '← 이름으로 짐작') : null), h('small', k.hint)));
      }
    };
    draw();
    const cellIn = h('input', { value: cur && cur.cell ? `${cur.cell[0]}x${cur.cell[1]}` : '', placeholder: '예: 16, 32, 32x48', style: { width: '140px' } });
    const cellNote = h('span.note', { style: { marginLeft: '8px' } }, '');
    cellIn.addEventListener('input', () => { cellNote.textContent = cellIn.value.trim() && !parseCell(cellIn.value) ? '숫자로 적어 주세요 (예: 32 또는 32x48)' : ''; });
    const remember = h('input', { type: 'checkbox', checked: true });
    const neverAsk = h('input', { type: 'checkbox', checked: S.settings.askKind === false });
    const go = h('button.btn.primary', '이대로 정리하기');
    S.askingKind = true; // 바깥을 눌러도 안 닫힘 (고르기 전에 정리가 멈추지 않게)
    const done = () => {
      S.askingKind = false;
      document.removeEventListener('keydown', onKey, true);
      $('#modal').classList.add('hidden');
      const choice = { kind, cell: parseCell(cellIn.value) };
      const pk = { ...(S.settings.packKinds || {}) };
      if (remember.checked) pk[pack.name] = choice; else delete pk[pack.name];
      S.settings.packKinds = pk;
      S.settings.askKind = !neverAsk.checked;
      api.post('/api/settings', { packKinds: pk, askKind: S.settings.askKind }).then(r => { S.settings = r.settings; }).catch(() => {});
      resolve(choice);
    };
    const onKey = e => {
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(); }
    };
    document.addEventListener('keydown', onKey, true);
    go.onclick = done;
    card.append(
      h('h2', '이 팩은 어떤 그림인가요?'),
      h('div.note', h('b', pack.name), stat ? ` · ${stat}` : ''),
      h('div.note', '고른 종류가 이 팩의 기본값이 돼요. 파일 이름·폴더에 뚜렷한 낱말(예: fx, idle, tiles)이 있으면 그쪽을 따르고, 나중에 팩 요약에서 바꿀 수 있어요.'),
      opts,
      h('div.row.gap', { style: { alignItems: 'center' } }, h('label', '칸·타일 크기 (알면)'), cellIn, cellNote),
      h('div.note', '팩 설명에 "32x32" 처럼 적혀 있으면 넣어 주세요. 시트 칸·타일을 찾을 때 가장 먼저 맞춰 봐요. 모르면 비워 두세요.'),
      h('div', { style: { marginTop: '8px' } }, h('label.chk', remember, '이 팩은 다음에 열 때 다시 묻지 않기')),
      h('div', { style: { marginTop: '4px' } }, h('label.chk', neverAsk, '앞으로 팩을 열 때 묻지 않기 (항상 자동 — 팩 요약에서 다시 켤 수 있어요)')),
      h('div.modal-foot', go));
    $('#modal').classList.remove('hidden');
    setTimeout(() => go.focus(), 30);
  });
}

// 이 팩의 종류·칸 크기: 주소(?kind=) → 기억해 둔 값 → (묻기가 켜져 있으면) 창으로 묻기 → 자동
async function resolvePackKind(pack, force = false) {
  const q = new URLSearchParams(location.search);
  if (!force && q.get('kind')) return { kind: q.get('kind'), cell: parseCell(q.get('cell')) };
  const saved = (S.settings.packKinds || {})[pack.name];
  if (!force && saved) return saved;
  if (!force && S.settings.askKind === false) return { kind: 'auto', cell: null };
  const busyWas = !$('#busy').classList.contains('hidden');
  $('#busy').classList.add('hidden');
  const t0 = performance.now();
  const c = await askPackKind(pack, saved || null);
  if (L.on) L.t0 += performance.now() - t0; // 고르는 동안은 여는 시간에서 뺌
  if (busyWas) $('#busy').classList.remove('hidden');
  return c;
}

// 번호 낱장: 직접 나누기·묶기 (팩마다 기억하고 다시 정리)
async function setSeqOverride(firstPath, how) {
  if (!S.pack) return;
  const all = { ...(S.settings.seqOverride || {}) };
  const mine = { ...(all[S.pack.name] || {}) };
  mine[firstPath] = how;
  all[S.pack.name] = mine;
  S.settings.seqOverride = all;
  try { const r = await api.post('/api/settings', { seqOverride: all }); S.settings = r.settings; } catch { /* */ }
  S.pack._kindChosen = true;
  toast(how === 'split' ? '따로따로 그림으로 나눠서 다시 정리해요.' : '애니메이션으로 묶어서 다시 정리해요.', 'info');
  await loadPack(S.pack);
}

// 팩 요약에서 종류 다시 고르기 → 다시 정리
async function rechoosePackKind() {
  if (!S.pack) return;
  const c = await resolvePackKind(S.pack, true);
  S.pack.userKind = c.kind;
  S.pack.userCell = c.cell;
  S.pack._kindChosen = true;
  await loadPack(S.pack);
}

async function loadPack(pack) {
  if (!pack._kindChosen) {
    const c = await resolvePackKind(pack);
    pack.userKind = c.kind;
    pack.userCell = c.cell;
  }
  pack._kindChosen = false;
  pack.seqOverride = (S.settings.seqOverride || {})[pack.name] || {};
  const token = ++S.loadToken;
  viewer.stop();
  viewer.clear();
  clearImages();
  S.aseDocs.clear();
  S.pack = pack;
  S.sel = null;
  S.shown = null;
  S.items = [];
  S.viewMode = {};
  S.folderState = new Map();
  S.variant = null;
  const tStart = performance.now();
  const lap = msg => console.log(`[시간] ${msg} ${((performance.now() - tStart) / 1000).toFixed(1)}초`);
  if (!L.on) loadStart(pack.name, ['img', 'cells', 'atlas', 'sort']);
  if (pack.cached) loadSkip('unzip', '전에 풀어 둔 것을 그대로 써요');
  loadDone('scan');
  const ctx = prepare(pack);
  S.ctx = ctx;
  const imgs = ctx.files.filter(f => f.k === 'image');
  const analyses = new Map();
  const masks = new Map();
  let n = 0;
  loadStep('img', { n: 0, total: imgs.length, unit: '장' });
  await pool(imgs, 8, async f => {
    loadStep('img', { item: f.p });
    try {
      if ((f.w || 0) * (f.h || 0) <= 40e6) {
        const img = await getRGBA(pack.id, f.p);
        f.w = img.w; f.h = img.h;
        if (f.e !== '.gif' && !f.apng) {
          const mask = alphaMask(img.data, img.w, img.h);
          masks.set(f.p, mask);
          const opaque = opaqueRatio(mask);
          analyses.set(f.p, { sheet: analyzeSheet(mask, img.w, img.h, { ...hintsFor(f, ctx), rgba: img.data }), opaque, hash: hashRGBA(img.data, img.w, img.h),
            objects: opaque < 0.9 ? findObjects(mask, img.w, img.h, { merge: 2 }) : null, sig: imageSig(img.data, img.w, img.h) });
        }
      }
    } catch (e) {
      console.warn(f.p, e);
      f.error = '그림을 못 읽었어요: ' + e.message;
    }
    n++;
    loadStep('img', { n });
  });
  if (token !== S.loadToken) return;
  loadDone('img');
  loadStep('cells');
  await breathe();
  // 같은 동작·같은 폴더·팩 전체의 칸 크기를 힌트로 한 번 더 (두 번 돌려서 고친 결과가 다시 다수결에 반영되게)
  lap('그림 읽기·분석 끝');
  for (let pass = 0; pass < 2; pass++) {
    for (const { f, cells } of siblingCells(ctx, analyses)) {
      const m = masks.get(f.p);
      if (!m) continue;
      const r = analyzeSheet(m, f.w, f.h, hintsFor(f, ctx, cells));
      if (r.confidence > analyses.get(f.p).sheet.confidence) analyses.get(f.p).sheet = r;
    }
  }
  lap('칸 크기 다시 맞추기 끝');
  loadDone('cells');
  loadStep('atlas', { note: '먼저 종류 나누는 중' });
  await breathe();
  const items = buildItems(ctx, analyses);
  // 직접 고쳐 둔 보는 방식·칸 크기 입히기 (자동 판단보다 먼저)
  const fixedN = applyFixes(items, masks, pack);
  applyRowModes(items, p => { const f = ctx.byPath.get(p); const m = masks.get(p); return m && f ? { mask: m, w: f.w, h: f.h } : null; }, rowInfo);
  if (fixedN) restoreFixedRowModes(items, pack);
  resetUndo(items);
  // 누락 검사: 칸으로 자를 때 어느 프레임에도 안 들어가는 픽셀이 있나
  for (const it of items) {
    if (it.kind !== 'sheet' || !it.grid || it.atlas) continue;
    const m = masks.get(it.main.p);
    if (m) it.loss = sheetLoss(m, it.main.w, it.main.h, it.grid, !!it.rowMode);
  }
  // 아틀라스(json/xml) 프레임 수·태그 미리 읽기
  // (효과 팩은 시트마다 json 이 있어 수천 개일 수 있음 → 8개씩 동시에 읽음)
  const withAtlas = items.filter(i => i.atlas && i.kind === 'sheet');
  let na = 0;
  if (withAtlas.length) loadStep('atlas', { n: 0, total: withAtlas.length, unit: '개', note: '' });
  else loadSkip('atlas', '짝 프레임 데이터 없음');
  await pool(withAtlas, 8, async it => {
    loadStep('atlas', { item: it.atlas });
    try {
      it._atlas = parseAtlas((await api.get('/api/text', { pack: pack.id, path: it.atlas })).text);
      if (it._atlas.frames.length) it.frameCount = it._atlas.frames.length;
    } catch { it._atlas = { frames: [], tags: [] }; }
    na++;
    loadStep('atlas', { n: na });
  });
  if (token !== S.loadToken) return;
  lap('프레임 데이터 읽기 끝');
  if (withAtlas.length) loadDone('atlas');
  loadStep('sort', { note: variantsOn() ? '같은 그림 색·상태 묶는 중' : '목록 만드는 중' });
  await breathe();
  // 목록 작은 그림은 화면에 보이는 줄만 그때그때 만든다 (큰 팩에서 빨리 열리게)
  for (const it of items) it.fps = 12;
  // 전에 이 팩에서 고쳐 둔 효과·프레임 시간
  const savedEdits = (S.settings.edits || {})[pack.name] || {};
  for (const it of items) {
    const e = savedEdits[it.main.p];
    if (e) it.edit = { ...e, adj: { ...ADJ_DEFAULT, ...(e.adj || {}) }, dur: { ...(e.dur || {}) } };
  }
  masks.clear();
  lap('항목 만들기 끝');
  S.rawItems = items;
  S.items = variantsOn() ? groupVariants(items) : items;
  unbusy();
  $('#search').value = '';
  S.filter = '';
  renderAll();
  // 처음 고를 것: 캐릭터 애니메이션 하나, 없으면 팩 요약
  showPackSummary();
  // 겹치기 중에 다른 팩을 열었으면 (그 팩 그림을 섞으려고) 겹친 모습을 다시 보여 줌
  if (S.compMode) { showViewParts({ transport: true, film: true }); composer.rebuild(false); }
  toast(`${pack.name}: ${items.length}개 항목으로 정리했어요`, 'ok');
  // 열면서 보관함에 들어갔을 수 있음 (폴더는 뒤에서 복사하니 조금 뒤에 다시 확인)
  refreshLibrary();
  if (pack.library && pack.library.pending) { setTimeout(refreshLibrary, 4000); setTimeout(refreshLibrary, 15000); }
}

// ------------------------------------------------------------------ 목록 작은 그림 (보일 때 만들기)
const THUMB = 32;
let thumbObs = null;
const thumbQueue = [];
let thumbBusy = 0;

function thumbObserver() {
  if (!thumbObs) {
    thumbObs = new IntersectionObserver(entries => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        thumbObs.unobserve(e.target);
        thumbQueue.push(e.target);
      }
      pumpThumbs();
    }, { root: $('#list'), rootMargin: '300px 0px' });
  }
  return thumbObs;
}

function pumpThumbs() {
  while (thumbBusy < 6 && thumbQueue.length) {
    const el = thumbQueue.shift();
    const it = S.items.find(i => i.id === el.dataset.tid);
    if (!it || !el.isConnected) continue;
    thumbBusy++;
    makeThumb(it).then(c => { if (c) drawThumb(el, c); }).catch(() => {}).finally(() => { thumbBusy--; pumpThumbs(); });
  }
}

function drawThumb(el, src) {
  const g = el.getContext('2d');
  g.clearRect(0, 0, THUMB, THUMB);
  g.drawImage(src, 0, 0);
  el.classList.add('has');
}

// RGBA 의 rect 부분을 32×32 안에 가장 가까운 픽셀로 맞춰 그린 작은 캔버스
function thumbCanvas(data, w, h, rect) {
  const r = rect || { x: 0, y: 0, w, h };
  if (!r.w || !r.h) return null;
  const part = document.createElement('canvas');
  part.width = r.w; part.height = r.h;
  const pd = new ImageData(r.w, r.h);
  for (let y = 0; y < r.h; y++) pd.data.set(data.subarray(((r.y + y) * w + r.x) * 4, ((r.y + y) * w + r.x + r.w) * 4), y * r.w * 4);
  part.getContext('2d').putImageData(pd, 0, 0);
  const c = document.createElement('canvas');
  c.width = THUMB; c.height = THUMB;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  const m = Math.max(r.w, r.h);
  const s = m <= THUMB ? Math.floor(THUMB / m) : THUMB / m;
  const dw = Math.max(1, Math.round(r.w * s)), dh = Math.max(1, Math.round(r.h * s));
  g.drawImage(part, Math.floor((THUMB - dw) / 2), Math.floor((THUMB - dh) / 2), dw, dh);
  return c;
}

// 시트의 첫 번째 "내용 있는" 칸
function firstFilledCell(img, grid) {
  const cw = grid.cellW, ch = grid.cellH, ox = grid.offX || 0, oy = grid.offY || 0, gx = grid.gapX || 0, gy = grid.gapY || 0;
  for (let y = oy; y + ch <= img.h; y += ch + gy) {
    for (let x = ox; x + cw <= img.w; x += cw + gx) {
      for (let yy = y; yy < y + ch; yy++) {
        const row = yy * img.w;
        for (let xx = x; xx < x + cw; xx++) if (img.data[(row + xx) * 4 + 3]) return { x, y, w: cw, h: ch };
      }
    }
  }
  return { x: ox, y: oy, w: Math.min(cw, img.w), h: Math.min(ch, img.h) };
}

async function makeThumb(it) {
  if (it._thumb) return it._thumb;
  if (it.kind === 'variants') { it._thumb = await makeThumb(defMember(it)); return it._thumb; }
  const P = S.pack.id;
  try {
    if (it.kind === 'aseprite') {
      const doc = await getAseDoc(it);
      aseDefaults(it, doc);
      let fi = 0;
      for (let k = 0; k < doc.count; k++) { const d = doc.render(k, it.aseVis); if (d.some((v, i) => i % 4 === 3 && v)) { fi = k; break; } }
      const d = doc.render(fi, it.aseVis);
      it._thumb = thumbCanvas(d, doc.w, doc.h, contentRect(d, doc.w, doc.h));
    } else if (['sheet', 'tiles', 'single', 'gif', 'sequence'].includes(it.kind) || it.main.k === 'image') {
      const f = it.main;
      if ((f.w || 0) * (f.h || 0) > 40e6) return null;
      const img = await getRGBA(P, f.p);
      let rect = null;
      if (it.kind === 'sheet' && it.grid && !(it._atlas && it._atlas.frames.length)) rect = firstFilledCell(img, it.grid);
      else if (it.kind === 'sheet' && it._atlas && it._atlas.frames.length) { const a = it._atlas.frames[0]; rect = { x: a.x, y: a.y, w: a.w, h: a.h }; }
      it._thumb = thumbCanvas(img.data, img.w, img.h, rect);
    }
  } catch (e) {
    if (it.kind === 'aseprite') it.error = e.message;
    return null;
  }
  return it._thumb || null;
}

function contentRect(data, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3]) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// ------------------------------------------------------------------ 애니메이션 만들기
function getAseDoc(it) {
  const key = it.main.p;
  if (!S.aseDocs.has(key)) {
    const pr = api.get('/api/ase', { pack: S.pack.id, path: key }).then(r => new AseDoc(r.ase).init());
    pr.catch(() => S.aseDocs.delete(key));
    S.aseDocs.set(key, pr);
  }
  return S.aseDocs.get(key);
}

function aseDefaults(it, doc) {
  if (!it.aseVis) it.aseVis = doc.visible.slice();
  if (!it._ranges) it._ranges = doc.layerRanges();
  if (!it.aseMode) it.aseMode = doc.tags.length ? 'tags' : (doc.looksLayerPerAction() ? 'layers' : 'all');
  if (!it.aseRange) it.aseRange = { type: 'all' };
}

function aseRangeFrames(it, doc) {
  const r = it.aseRange || { type: 'all' };
  const span = (a, b) => { const o = []; for (let f = a; f <= b; f++) o.push(f); return o; };
  if (r.type === 'tag' && doc.tags[r.index]) {
    const t = doc.tags[r.index];
    const fr = span(t.from, t.to);
    return /reverse/.test(t.direction) ? fr.reverse() : fr;
  }
  if (r.type === 'layer') {
    const L = it._ranges.find(x => x.index === r.index);
    if (L && L.from >= 0) return span(L.from, L.to);
  }
  return span(0, doc.count - 1);
}

// 시트 재생 범위: 전체 / 줄 하나 / 아틀라스 태그 하나
function sheetPick(it) {
  const r = it.sheetRange || { type: 'all' };
  if (r.type === 'tag' && it._atlas && it._atlas.tags[r.index]) {
    const t = it._atlas.tags[r.index];
    const o = [];
    for (let f = t.from; f <= t.to; f++) o.push(f);
    return { tag: /reverse/.test(t.direction) ? o.reverse() : o, row: null };
  }
  if (r.type === 'row') return { tag: null, row: r.index };
  if (r.type === 'allrows') return { tag: null, row: null, allrows: true };
  return { tag: null, row: null };
}

// 내보내기용: 범위 제한 없는 전체 애니메이션 (캐시 안 함)
async function animFull(it) {
  if (it.kind === 'objects') return animFor(it);
  if (it.kind === 'sheet' || it.kind === 'tiles') {
    const img = await getRGBA(S.pack.id, it.main.p);
    if (it._atlas && it._atlas.frames.length) return wrapEdit(it, new AtlasAnim(img, it._atlas.frames));
    return wrapEdit(it, new SheetAnim(img, it.grid, null));
  }
  return animFor(it);
}

async function sheetRowAnim(it, row) {
  const img = await getRGBA(S.pack.id, it.main.p);
  return wrapEdit(it, new SheetAnim(img, it.grid, row));
}

async function animFor(it) {
  if (it._anim) return it._anim;
  const P = S.pack.id;
  if (it.kind === 'objects') {
    const img = await getRGBA(P, it.main.p);
    if (!it.objects) it.objects = objectsOf(img, it.objMerge ?? 2);
    it._anim = new ObjectsAnim(img, it.objects, it.objFit !== false);
    return it._anim;
  }
  if (it.kind === 'sheet' || it.kind === 'tiles') {
    const img = await getRGBA(P, it.main.p);
    if (it.atlas && it.kind === 'sheet' && !it._atlas) {
      try { it._atlas = parseAtlas((await api.get('/api/text', { pack: P, path: it.atlas })).text); } catch (e) { it._atlas = { frames: [], tags: [] }; }
    }
    const pick = sheetPick(it);
    if (it._atlas && it._atlas.frames.length) {
      it._anim = new AtlasAnim(img, it._atlas.frames, pick.tag);
      it.frameCount = it._atlas.frames.length;
    } else if (it.kind === 'sheet' && pick.allrows) {
      it._anim = new MultiRowAnim(img, it.grid);
      it.frameCount = it._anim.totalCount;
    } else {
      it._anim = new SheetAnim(img, it.grid, it.kind === 'sheet' ? pick.row : null);
      it.frameCount = it._anim.totalCount;
    }
    if (it.kind === 'sheet' && !(it._atlas && it._atlas.frames.length)) {
      const before = it.loss ? it.loss.n : 0;
      it.loss = sheetLoss(it._anim.mask, img.w, img.h, it.grid, !!it.rowMode);
      updateLossUI(it, (it.loss ? it.loss.n : 0) !== before);
    }
  } else if (it.kind === 'sequence') {
    const imgs = await Promise.all(it.files.map(f => getRGBA(P, f.p)));
    it._anim = new SeqAnim(imgs, it.files.map(f => f.n));
  } else if (it.kind === 'aseprite') {
    const doc = await getAseDoc(it);
    aseDefaults(it, doc);
    it._anim = new AseAnim(doc, aseRangeFrames(it, doc), it.aseVis);
  } else if (it.kind === 'gif') {
    const bytes = await api.fetchBytes(P, it.main.p);
    const fr = await decodeAnimated(bytes, it.main.e === '.gif' ? 'image/gif' : 'image/png');
    if (fr) it._anim = new DecodedAnim(fr);
    else { const img = await getRGBA(P, it.main.p); it._anim = new DecodedAnim([{ ...img, dur: null }]); }
    it.frameCount = it._anim.count;
  }
  ensureWrap(it);
  return it._anim;
}

// ------------------------------------------------------------------ 고친 것(효과·프레임 시간) 입히기
const EDIT_KINDS = ['sheet', 'sequence', 'aseprite', 'gif'];
function editOf(it) {
  if (!it.edit) it.edit = {};
  // 같은 묶음을 계속 쓴다 (새로 만들면 오른쪽 칸에서 고친 값이 끊김) — 빠진 값만 기본값으로 채움
  if (!it.edit.adj) it.edit.adj = { ...ADJ_DEFAULT };
  else for (const k of Object.keys(ADJ_DEFAULT)) if (!(k in it.edit.adj)) it.edit.adj[k] = ADJ_DEFAULT[k];
  if (!it.edit.dur) it.edit.dur = {};
  return it.edit;
}
function hasEdit(it) { const e = it.edit; return !!e && (adjActive(e.adj) || (e.dur && Object.keys(e.dur).length > 0)); }
function wrapEdit(it, anim) {
  if (!anim || anim instanceof EditedAnim || anim.layout || !EDIT_KINDS.includes(it.kind) || !hasEdit(it)) return anim;
  return new EditedAnim(anim, it.edit);
}
function ensureWrap(it) {
  if (!it._anim || !EDIT_KINDS.includes(it.kind)) return;
  const base = it._anim instanceof EditedAnim ? it._anim.base : it._anim;
  it._baseAnim = base;
  it._anim = wrapEdit(it, base);
}
const saveEdits = debounce(() => api.post('/api/settings', { edits: S.settings.edits }).then(r => { S.settings = r.settings; }).catch(() => {}), 800);
function storeEdit(it) {
  if (!S.pack) return;
  const all = S.settings.edits = S.settings.edits || {};
  const mine = all[S.pack.name] = all[S.pack.name] || {};
  const e = it.edit;
  record(it);
  if (!e || (!hasEdit(it) && !e.loop && !e.pivot && !hitEdited(e))) delete mine[it.main.p];
  else mine[it.main.p] = { adj: e.adj, dur: e.dur, loop: e.loop || null, pivot: e.pivot || null, hit: hitEdited(e) ? e.hit : null };
  if (!Object.keys(mine).length) delete all[S.pack.name];
  saveEdits();
}
// 한 장 그림에 효과 입힌 모습 (효과가 없으면 원래 그림 그대로)
function editedImage(it, img) {
  if (!it.edit || !adjActive(it.edit.adj)) return img;
  const s = adjSize(it.edit.adj, img.w, img.h);
  return { w: s.w, h: s.h, data: applyAdjust(img.data, img.w, img.h, it.edit.adj) };
}
async function editedImageOf(it) { return editedImage(it, await getRGBA(S.pack.id, it.main.p)); }

// 고친 것을 바로 미리보기에 (그림 다시 읽기 없이 감싸개만 새로)
function refreshEdit(it) {
  storeEdit(it);
  const row = document.querySelector(`#list .item[data-id="${it.id}"]`);
  if (row) row.replaceWith(itemRow(it));
  if (it.kind === 'single') { if (S.shown === it) { S._keepSingleView = it; renderCenterItem(it); } return; }
  if (!it._anim) return;
  ensureWrap(it);
  if (S.shown !== it) return;
  const a = it._anim;
  if (viewer.anim !== a) {
    const sheetView = it.kind === 'sheet' && !(it._atlas && it._atlas.frames.length);
    viewer.updateAnim(a, sheetView ? a.cells : null, sheetView ? a.frames : null);
    buildFilm(a, S.viewTok);
    updateTransport();
    updateVInfo();
  }
}
const frameDefault = (it, k) => {
  const b = it._baseAnim || it._anim;
  return Math.round((b && b.duration(k)) || 1000 / Math.max(0.5, viewer.fps || it.fps || 12));
};
function fillTimeBox(it) {
  const box = $('#timeBox');
  if (!box || !it._anim) return;
  const e = editOf(it), a = it._anim;
  box.textContent = '';
  const n = Math.min(a.count, 240);
  for (let k = 0; k < n; k++) {
    const src = a.srcIndex(k);
    const inp = h('input', { type: 'number', min: 1, value: e.dur[src] || '', placeholder: frameDefault(it, k), title: `${k + 1}번 프레임 (원본 ${src + 1}번)` });
    inp.addEventListener('input', debounce(() => {
      const v = Math.round(+inp.value);
      if (v > 0) e.dur[src] = v; else delete e.dur[src];
      inp.classList.toggle('set', v > 0);
      refreshEdit(it);
    }, 250));
    if (e.dur[src]) inp.classList.add('set');
    box.append(h('label.tcell', h('span', k + 1), inp));
  }
  if (a.count > n) box.append(h('div.note', `… 외 ${a.count - n}프레임 (필름 줄 우클릭으로 고칠 수 있어요)`));
}

// 필름 줄·미리보기 우클릭 메뉴: 그 프레임 시간 바꾸기
let ctxMenu = null;
function closeMenu() { if (ctxMenu) { ctxMenu.remove(); ctxMenu = null; } }
function frameMenu(ev, it, k) {
  ev.preventDefault();
  closeMenu();
  const a = it && it._anim;
  if (!a || !EDIT_KINDS.includes(it.kind) || a.layout || it.kind === 'objects') return;
  const e = editOf(it);
  const src = a.srcIndex(k), def = frameDefault(it, k), cur = e.dur[src] || def;
  const inp = h('input.num', { type: 'number', min: 1, value: cur });
  const set = v => { if (v > 0) e.dur[src] = Math.round(v); else delete e.dur[src]; refreshEdit(it); fillTimeBox(it); closeMenu(); };
  inp.addEventListener('keydown', x => { if (x.key === 'Enter') set(+inp.value); if (x.key === 'Escape') closeMenu(); });
  const item = (label, fn) => h('div.ctx-item', { onclick: fn }, label);
  ctxMenu = h('div.ctx-menu',
    h('div.ctx-title', `${k + 1}번 프레임 시간 (지금 ${cur}ms${e.dur[src] ? ', 고침' : ''})`),
    h('div.row.gap', { style: { padding: '4px 10px' } }, inp, 'ms', h('button.btn.small', { onclick: () => set(+inp.value) }, '적용')),
    item('2배로 길게', () => set(cur * 2)),
    item('절반으로 짧게', () => set(Math.max(1, cur / 2))),
    k > 0 ? item('앞 프레임과 같게', () => set(a.duration(k - 1) || frameDefault(it, k - 1))) : null,
    item('이 프레임부터 끝까지 이 시간으로', () => { for (let j = k; j < a.count; j++) e.dur[a.srcIndex(j)] = cur; refreshEdit(it); fillTimeBox(it); closeMenu(); }),
    item(`원래 시간으로 (${def}ms)`, () => set(0)),
    h('div.ctx-sep'),
    item('효과 넣기… (오른쪽 칸)', () => { closeMenu(); const p = $('#editPanel'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
  document.body.append(ctxMenu);
  const r = ctxMenu.getBoundingClientRect();
  ctxMenu.style.left = Math.min(ev.clientX, innerWidth - r.width - 8) + 'px';
  ctxMenu.style.top = Math.min(ev.clientY, innerHeight - r.height - 8) + 'px';
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
}
document.addEventListener('mousedown', e => { if (ctxMenu && !ctxMenu.contains(e.target)) closeMenu(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

function editPanel(it) {
  const e = editOf(it), A = e.adj;
  const upd = debounce(() => refreshEdit(it), 120);
  const single = it.kind === 'single';
  const out = [];
  if (single) out.push(h('div.note', '한 장 그림에 효과를 넣으면, 내보낼 때 원본은 그대로 복사하고 옆에 효과 넣은 그림(이름_효과.png)을 하나 더 만들어요.'));
  else {
  out.push(h('h3', '프레임 시간'));
  out.push(h('div.note', '프레임마다 보여 줄 시간(ms). 비워 두면 원래 시간(파일에 적힌 시간, 없으면 속도 FPS)이에요. 아래 타임라인에서 칸 오른쪽 끝을 끌거나, 프레임을 우클릭해도 바꿀 수 있어요. 유니티 .anim 에 이 시간이 그대로 들어가요.'));
  out.push(h('div.time-grid#timeBox', h('div.note', '불러오는 중…')));
  animFor(it).then(() => fillTimeBox(it)).catch(() => {});
  const allIn = h('input.num', { type: 'number', min: 1, placeholder: 'ms' });
  out.push(h('div.row.gap', { style: { marginTop: '6px', flexWrap: 'wrap' } }, '보이는 프레임 모두', allIn, 'ms',
    h('button.btn.small', { onclick: () => { const v = Math.round(+allIn.value); if (!(v > 0) || !it._anim) return; for (let k = 0; k < it._anim.count; k++) e.dur[it._anim.srcIndex(k)] = v; refreshEdit(it); fillTimeBox(it); } }, '적용'),
    h('button.btn.small', { onclick: () => { e.dur = {}; refreshEdit(it); fillTimeBox(it); } }, '모두 원래 시간으로')));
  }

  out.push(h('h3', '효과'));
  const val = h('span');
  const slider = (key, min, max, step, label, unit, note) => {
    const v = h('span.muted.mono', `${A[key]}${unit}`);
    const i = h('input', { type: 'range', min, max, step, value: A[key] });
    i.addEventListener('input', () => { A[key] = +i.value; v.textContent = `${A[key]}${unit}`; upd(); });
    return h('div.fx-row', h('label', label), h('div.row.gap', i, v), note ? h('small.muted', note) : null);
  };
  const check = (key, label, ...extra) => {
    const c = h('input', { type: 'checkbox', checked: !!A[key] });
    c.addEventListener('change', () => { A[key] = c.checked; upd(); });
    return h('div.fx-row', h('div.row.gap', h('label.chk', c, label), ...extra));
  };
  const color = key => { const c = h('input', { type: 'color', value: A[key] }); c.addEventListener('input', () => { A[key] = c.value; upd(); }); return c; };
  const tol = h('input', { type: 'range', min: 0, max: 128, step: 1, value: A.keyTol, title: '허용 범위 (비슷한 색도 같이 빼기)' });
  tol.addEventListener('input', () => { A.keyTol = +tol.value; upd(); });
  const keyColor = color('key');
  out.push(
    slider('opacity', 0, 100, 1, '투명도', '%', '100 = 그대로, 낮출수록 흐려져요'),
    slider('alphaBoost', 100, 400, 10, '알파 올리기', '%', '반투명한 픽셀(빛 번짐·그림자)을 더 진하게'),
    slider('alphaCut', 0, 255, 1, '알파 딱 자르기', '', '이 값보다 옅은 픽셀은 지우고 나머지는 꽉 채워요 (0 = 안 함)'),
    check('keyOn', '색 빼기 (마스킹)', keyColor, tol, h('button.btn.small', {
      title: '첫 프레임 왼쪽 위 픽셀 색을 뺄 색으로',
      onclick: async () => {
        const d = single ? (await getRGBA(S.pack.id, it.main.p)).data : (it._baseAnim || await animFor(it)).rgba(0);
        if (!d[3]) { toast('왼쪽 위가 이미 투명해요. 배경색이 칠해진 그림에서 써 주세요.', 'info'); return; }
        A.key = '#' + [d[0], d[1], d[2]].map(x => x.toString(16).padStart(2, '0')).join('');
        keyColor.value = A.key; A.keyOn = true; renderInspector(); refreshEdit(it);
      },
    }, '배경색 집기')),
    check('tintOn', '색 입히기', color('tint'), (() => { const r = h('input', { type: 'range', min: 0, max: 100, value: A.tintAmt, title: '세기' }); r.addEventListener('input', () => { A.tintAmt = +r.value; upd(); }); return r; })()),
    check('outlineOn', '1칸 외곽선 (둘레에 1칸 여백이 생겨요)', color('outline')),
    check('flipX', '좌우 뒤집기'),
    h('div.fx-row', h('div.row.gap', h('label', '확대'), (() => {
      const s = h('select', [1, 2, 3, 4].map(n => h('option', { value: n, selected: (A.scale || 1) === n }, `×${n}`)));
      s.addEventListener('change', () => { A.scale = +s.value; upd(); });
      return s;
    })(), h('small.muted', '정수배라 도트가 안 뭉개져요'))),
    h('div.btn-row', h('button.btn.small', { onclick: () => { e.adj = { ...ADJ_DEFAULT }; refreshEdit(it); renderInspector(); } }, '효과 모두 끄기')),
    val);

  if (single) return out;
  out.push(h('h3', '유니티로 내보낼 때'));
  const loopSel = h('select',
    h('option', { value: '', selected: !e.loop }, '자동 (파일 설정, 없으면 반복)'),
    h('option', { value: 'loop', selected: e.loop === 'loop' }, '반복'),
    h('option', { value: 'once', selected: e.loop === 'once' }, '한 번만'),
    h('option', { value: 'pingpong', selected: e.loop === 'pingpong' }, '왕복 (끝까지 갔다가 거꾸로)'));
  loopSel.addEventListener('change', () => { e.loop = loopSel.value || null; storeEdit(it); });
  const pivSel = h('select',
    h('option', { value: '', selected: !e.pivot }, '자동 (캐릭터는 발밑, 그 밖은 가운데)'),
    h('option', { value: 'center', selected: e.pivot === 'center' }, '가운데'),
    h('option', { value: 'bottom', selected: e.pivot === 'bottom' }, '발밑 (아래 가운데)'));
  pivSel.addEventListener('change', () => { e.pivot = pivSel.value || null; storeEdit(it); });
  out.push(h('div.kv', h('label', '반복'), loopSel, h('label', '기준점'), pivSel));
  out.push(h('div.note', '효과·시간은 미리보기와 새로 만드는 PNG·유니티 파일에 들어가요. 원본 복사본은 그대로예요. 고친 내용은 이 팩에 기억돼요.'));
  return out;
}

// 유니티 .anim 으로 만들 애니메이션 조각들 (시트 줄·아틀라스 태그·Aseprite 태그 …), 고친 것 입힌 채로
async function unityParts(it) {
  const P = S.pack.id;
  const fps = it.fps || 12;
  const stem = (it.main.stem || it.name || 'anim').trim();
  const e = it.edit || {};
  const pivot = e.pivot || (isAnimRole(it) ? 'bottom' : 'center');
  const loop = e.loop || (it._atlas && /once|none|clamp/i.test(String(it._atlas.loop || '')) ? 'once' : 'loop');
  const parts = [];
  const add = (name, anim) => { const w = wrapEdit(it, anim); if (w && w.count >= 2) parts.push({ name, anim: w, loop, pivot }); };
  if (it.kind === 'sheet') {
    const img = await getRGBA(P, it.main.p);
    if (it._atlas && it._atlas.frames.length) {
      const fr = it._atlas.frames;
      if (it._atlas.tags.length) {
        const cov = new Set();
        for (const t of it._atlas.tags) {
          const idx = []; for (let i = t.from; i <= t.to; i++) { idx.push(i); cov.add(i); }
          add(`${stem}_${t.name}`, new AtlasAnim(img, fr, /reverse/.test(t.direction) ? idx.reverse() : idx));
        }
        if (cov.size < fr.length) add(`${stem}_all`, new AtlasAnim(img, fr));
      } else add(stem, new AtlasAnim(img, fr));
    } else if (it.rowMode) {
      const probe = new SheetAnim(img, it.grid, null);
      for (let r = 0; r < probe.rows; r++) {
        const a = new SheetAnim(img, it.grid, r);
        if (a.frames.some(f => !f.empty)) add(`${stem}_row${String(r + 1).padStart(2, '0')}`, a);
      }
    } else add(stem, new SheetAnim(img, it.grid, null));
  } else if (it.kind === 'aseprite') {
    const doc = await getAseDoc(it);
    aseDefaults(it, doc);
    const vis = it.aseVis || doc.visible;
    const span = (a, b) => { const o = []; for (let f = a; f <= b; f++) o.push(f); return o; };
    if (doc.tags.length) {
      const cov = new Set();
      for (const t of doc.tags) { const fr = span(t.from, t.to); fr.forEach(f => cov.add(f)); add(`${stem}_${t.name}`, new AseAnim(doc, /reverse/.test(t.direction) ? fr.reverse() : fr, vis)); }
      if (cov.size < doc.count) add(`${stem}_all`, new AseAnim(doc, span(0, doc.count - 1), vis));
    } else add(stem, new AseAnim(doc, span(0, doc.count - 1), vis));
  } else if (it.kind === 'sequence' || it.kind === 'gif') {
    const a = await animFor(it);
    add(it.kind === 'sequence' ? (it.name || stem) : stem, a instanceof EditedAnim ? a.base : a);
  }
  // 기본 속도(FPS)로 정해지는 시간은 반올림하지 않음 (12fps = 정확히 1/12초 → 유니티 샘플 12 와 딱 맞음)
  return parts.map(p => ({ ...p, durations: [...Array(p.anim.count).keys()].map(k => p.anim.duration(k) || 1000 / fps) }));
}

// ------------------------------------------------------------------ 겹치기 (여러 애니메이션을 줄로 겹쳐 만들기)
const packIds = new Map();
function makeComposer() {
  return new Composer({
    viewer,
    film: $('#film'),
    comps: () => S.comps || (S.comps = {}),
    saveComps: () => api.post('/api/settings', { comps: S.comps }).then(r => { S.settings = r.settings; }).catch(e => toast('겹치기 저장 실패: ' + e.message, 'err')),
    refreshPanel: () => { if (S.compMode) renderInspector(); },
    itemParts: id => itemParts(id),
    openSource: src => openSource(src),
    exportDialog: () => openCompExportDialog(),
    copyClip: cut => copyForCompose(cut),
    fxOf: src => {
      if (!S.pack || !src.pack || libNorm(src.pack.source) !== libNorm(S.pack.source)) return undefined;
      const it = (S.rawItems || []).find(i => i.main && i.main.p === src.p);
      return it ? hitKindOf(it) === 'atk' : undefined;
    },
    packCtx: {
      packId: async pack => {
        if (S.pack && pack && libNorm(pack.source) === libNorm(S.pack.source)) return S.pack.id;
        const k = libNorm(pack && pack.source);
        if (!packIds.has(k)) {
          const pr = api.post('/api/pack/ensure', { source: pack.source, name: pack.name }).then(r => r.id);
          pr.catch(() => packIds.delete(k));
          packIds.set(k, pr);
        }
        return packIds.get(k);
      },
      edit: (packName, path) => (S.settings.edits && S.settings.edits[packName] && S.settings.edits[packName][path]) || null,
    },
  });
}

async function enterCompose() {
  closeMenu();
  viewer.stop();
  S.compMode = true;
  $('#btnCompose').classList.add('on');
  $('#viewWrap').classList.add('comp-mode');
  showViewParts({ transport: true, film: true });
  $('#vInfo').textContent = '';
  composer.store.forget(); // 그사이 고친 프레임 시간·효과를 다시 읽게
  composer.anim = null;
  await composer.show();
  viewer.loop = (composer.comp.loop || 'loop') === 'once' ? 'once' : 'loop';
  $('#tLoop').value = viewer.loop;
  renderInspector();
}

function exitCompose(goTo = null) {
  if (!S.compMode) { if (goTo) select(goTo); return; }
  S.compMode = false;
  viewer.stop();
  composer.unhookViewer();
  $('#btnCompose').classList.remove('on');
  $('#viewWrap').classList.remove('comp-mode');
  $('#film').className = 'film';
  $('#film').textContent = '';
  S._tl = null;
  viewer.clear();
  if (goTo) { select(goTo); return; }
  if (S.shown && S.pack && (S.items.includes(S.shown) || S.shown.variantOf)) renderCenter(S.shown);
  else if (S.pack) showPackSummary();
  else { $('#viewWrap').classList.add('hidden'); $('#empty').classList.remove('hidden'); }
  renderInspector();
}

// 겹치기 조각이 가리키는 원래 항목을 크게 보기
function openSource(src) {
  if (!S.pack || !src.pack || libNorm(src.pack.source) !== libNorm(S.pack.source)) {
    toast(`다른 팩(${src.pack ? src.pack.name : '?'})의 그림이에요. 그 팩을 열면 볼 수 있어요.`, 'info', 5000);
    return;
  }
  let it = S.items.find(i => i.main && i.main.p === src.p);
  if (!it) { const v = S.items.find(i => i.kind === 'variants' && i.members.some(m => m.main.p === src.p)); if (v) { const m = v.members.find(x => x.main.p === src.p); v.cur = m.vVals.slice(); it = v; } }
  if (!it) { toast('목록에서 그 파일을 못 찾았어요: ' + src.p, 'info'); return; }
  exitCompose(it);
}

// 항목을 겹치기에 넣을 수 있는 부분들: [{label, src}] (.def = 기본으로 고를 번호)
async function itemParts(id) {
  let it = S.items.find(i => i.id === id) || (S.rawItems || []).find(i => i.id === id);
  if (!it || !S.pack) return [];
  if (it.kind === 'variants') it = (S.shown && S.shown.variantOf === it.id) ? S.shown : defMember(it);
  const pack = { source: S.pack.source, name: S.pack.name };
  const e = it.edit || {};
  const nm = it.name || it.main.stem;
  const base = { pack, p: it.main.p, fps: it.fps || 12, pivot: e.pivot || (isAnimRole(it) ? 'bottom' : 'center'), fx: hitKindOf(it) === 'atk' };
  const out = [];
  let def = 0;
  const span = (a, b) => { const o = []; for (let f = a; f <= b; f++) o.push(f); return o; };
  try {
    if (it.kind === 'sheet') {
      if (it.atlas && !it._atlas) await animFor(it);
      if (it._atlas && it._atlas.frames.length) {
        // 이 툴이 내보낸 JSON 이면 기준점(origin)을 그대로 붙이는 점으로 (다시 합칠 때 자리가 맞게)
        if (it._atlas.origin && !e.pivot) base.pivot = { x: it._atlas.origin.x, y: it._atlas.origin.y };
        out.push({ label: `전체 (${it._atlas.frames.length}프레임)`, src: { ...base, kind: 'atlas', atlas: it.atlas, pick: null, label: nm } });
        it._atlas.tags.forEach((t, i) => {
          const idx = span(t.from, t.to);
          out.push({ label: `태그: ${t.name} (${idx.length}프레임)`, src: { ...base, kind: 'atlas', atlas: it.atlas, pick: /reverse/.test(t.direction) ? idx.reverse() : idx, label: `${nm} ${t.name}` } });
          if (it.sheetRange && it.sheetRange.type === 'tag' && it.sheetRange.index === i) def = out.length - 1;
        });
      } else {
        const img = await getRGBA(S.pack.id, it.main.p);
        const probe = new SheetAnim(img, it.grid, null);
        out.push({ label: `차례대로 전부 (${probe.totalCount}프레임)`, src: { ...base, kind: 'sheet', grid: { ...it.grid }, row: null, label: nm } });
        if (probe.rows >= 2) for (let r = 0; r < probe.rows; r++) {
          const a = new SheetAnim(img, it.grid, r);
          const n = a.frames.filter(f => !f.empty).length;
          if (!n) continue;
          out.push({ label: `${r + 1}번째 줄 (${n}프레임)`, src: { ...base, kind: 'sheet', grid: { ...it.grid }, row: r, label: `${nm} 줄${r + 1}` } });
          if ((it.sheetRange && it.sheetRange.type === 'row' && it.sheetRange.index === r) || (it.rowMode && def === 0 && !(it.sheetRange && it.sheetRange.type === 'all'))) def = out.length - 1;
        }
      }
    } else if (it.kind === 'aseprite') {
      const doc = await getAseDoc(it);
      aseDefaults(it, doc);
      const vis = (it.aseVis || doc.visible).slice();
      out.push({ label: `전체 (${doc.count}프레임)`, src: { ...base, kind: 'aseprite', frames: span(0, doc.count - 1), vis, label: nm } });
      doc.tags.forEach((t, i) => {
        const fr = span(t.from, t.to);
        out.push({ label: `태그: ${t.name} (${fr.length}프레임)`, src: { ...base, kind: 'aseprite', frames: /reverse/.test(t.direction) ? fr.reverse() : fr, vis, label: `${nm} ${t.name}` } });
        if (it.aseRange && it.aseRange.type === 'tag' && it.aseRange.index === i) def = out.length - 1;
      });
    } else if (it.kind === 'sequence') {
      out.push({ label: `전체 (${it.files.length}프레임)`, src: { ...base, kind: 'sequence', files: it.files.map(f => f.p), label: nm } });
    } else if (it.kind === 'gif') {
      if (!it.frameCount) await animFor(it);
      out.push({ label: `전체 (${it.frameCount || '?'}프레임)`, src: { ...base, kind: 'gif', label: nm } });
    } else if (it.kind === 'single' || it.kind === 'tiles') {
      out.push({ label: '그림 한 장', src: { ...base, kind: 'still', label: nm, pivot: e.pivot || 'center' } });
    } else if (it.kind === 'objects') {
      await animFor(it);
      (it.objects || []).forEach((b, k) => out.push({ label: `${k + 1}번 오브젝트 (${b.w}×${b.h})`, src: { ...base, kind: 'object', box: { x: b.x, y: b.y, w: b.w, h: b.h }, ...(b.cut ? { cut: true, merge: b.m ?? 2, ...(b.parts ? { parts: b.parts } : {}) } : {}), label: `${nm} ${k + 1}`, pivot: 'bottom' } }));
      if (S.shown === it && viewer.anim === it._anim) def = Math.min(out.length - 1, viewer.frame);
      out.push({ label: '그림 전체 한 장', src: { ...base, kind: 'still', label: nm, pivot: 'center' } });
    }
  } catch (err) {
    console.error(err);
    toast('넣을 부분을 못 만들었어요: ' + err.message, 'err');
  }
  out.def = Math.max(0, def);
  return out;
}

// 오른쪽 칸: 목록에서 고른 것을 겹치기에 넣기 (작은 미리보기 + 부분 고르기)
function compAddCard(it) {
  if (!it) return h('div.cp-add.muted', '왼쪽 목록에서 애니메이션·그림을 고르면 여기서 넣을 수 있어요. 목록에서 아래 타임라인 줄로 끌어다 놓아도 돼요. 다른 팩을 열어서 섞어도 돼요.');
  const card = h('div.cp-add');
  const cv = h('canvas.cp-prev', { width: 96, height: 96 });
  const body = h('div', { style: { flex: 1, minWidth: 0 } }, h('b', it.name), h('div.muted', { style: { fontSize: '11px' } }, S.pack ? S.pack.name : ''), h('div.note', '불러오는 중…'));
  card.append(h('div.row', { style: { gap: '10px', alignItems: 'flex-start' } }, cv, body));
  itemParts(it.id).then(parts => {
    body.lastChild.remove();
    if (!parts.length) { body.append(h('div.note', '이건 겹치기에 못 넣어요 (그림·애니메이션만 돼요).')); return; }
    const sel = h('select', { style: { width: '100%' } }, parts.map((p, i) => h('option', { value: i, selected: i === parts.def }, p.label)));
    let token = 0;
    const preview = async () => {
      const my = ++token;
      const L = await composer.store.load(parts[+sel.value].src);
      if (!L || my !== token) return;
      const g = cv.getContext('2d');
      let k = 0, last = performance.now(), acc = 0;
      const s = Math.max(1 / 8, Math.min(4, Math.floor(96 / Math.max(L.w, L.h)) || 96 / Math.max(L.w, L.h)));
      const step = now => {
        if (my !== token || !cv.isConnected) return;
        acc += now - last; last = now;
        while (acc >= L.ms[k] && L.ms.length > 1) { acc -= L.ms[k]; k = (k + 1) % L.ms.length; }
        g.clearRect(0, 0, 96, 96);
        g.imageSmoothingEnabled = false;
        const w = L.w * s, hh = L.h * s;
        g.drawImage(L.anim.canvas(k), Math.round((96 - w) / 2), Math.round((96 - hh) / 2), Math.round(w), Math.round(hh));
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    sel.addEventListener('change', preview);
    preview();
    const tr = composer.selTrack();
    body.append(parts.length > 1 ? sel : h('div.muted', parts[0].label),
      h('div.row', { style: { gap: '4px', marginTop: '6px', flexWrap: 'wrap' } },
        h('button.btn.small.primary', { onclick: () => composer.addSrc(parts[+sel.value].src, { t: composer.curT() }) }, '＋ 새 줄로 넣기'),
        tr ? h('button.btn.small', { title: `"${tr.name}" 줄의 재생 위치에 넣어요`, onclick: () => composer.addSrc(parts[+sel.value].src, { trackId: tr.id, t: composer.curT() }) }, `＋ "${tr.name}" 줄에`) : null),
      h('div.muted', { style: { fontSize: '11px', marginTop: '4px' } }, '아래 타임라인의 빨간 선(재생 위치)에 넣어요.'));
  });
  card.append(h('div.btn-row', { style: { marginTop: '6px' } }, h('button.btn.small', { onclick: () => exitCompose(it) }, '이 항목 크게 보기 (겹치기 닫기)')));
  return card;
}

// 겹치기 내보내기: 폴더로(합친 PNG·프레임·json + 유니티 파일) / 유니티 프로젝트로(합친 .anim, 줄 나눈 프리팹)
async function openCompExportDialog(mode = null) {
  const comp = composer.comp, ca = composer.anim;
  if (!comp || !ca) return;
  const opts = { ...DEFAULT_OPTS, ...(S.settings.options || {}) };
  mode = mode || localStorage.getItem('assetsorter.compExportMode') || 'folder';
  const card = $('#modalCard');
  card.textContent = '';
  $('#modal').classList.remove('hidden');
  const nameIn = h('input', { value: safeName(comp.name), style: { width: '100%' } });
  const flat = h('input', { type: 'checkbox', checked: localStorage.getItem('assetsorter.compFlat') !== '0' });
  const layers = h('input', { type: 'checkbox', checked: localStorage.getItem('assetsorter.compLayers') !== '0' });
  const ppu = h('input.num', { type: 'number', min: 1, value: opts.ppu || 100, style: { width: '70px' } });
  const uev = h('input', { type: 'checkbox', checked: !!opts.unityEvents });
  const finalPath = h('div.path');
  const startBtn = h('button.btn.primary', mode === 'unity' ? '유니티 프로젝트에 넣기' : '내보내기 시작');
  const prog = h('div', { style: { display: 'none', marginTop: '14px' } }, h('div.note#exMsg', '준비 중…'), h('div.bar', h('div#exBar')));
  const tabs = h('div.insp-tabs', { style: { margin: '4px 0 10px' } },
    h('button' + (mode === 'folder' ? '.on' : ''), { onclick: () => { localStorage.setItem('assetsorter.compExportMode', 'folder'); openCompExportDialog('folder'); } }, '📁 폴더로 내보내기'),
    h('button' + (mode === 'unity' ? '.on' : ''), { onclick: () => { localStorage.setItem('assetsorter.compExportMode', 'unity'); openCompExportDialog('unity'); } }, '🎮 유니티 프로젝트로 보내기'));
  const visTracks = comp.tracks.filter(t => t.visible);
  const nClips = visTracks.reduce((s, t) => s + t.clips.length, 0);
  card.append(h('h2', '겹치기 내보내기'), tabs,
    h('div.note', `"${comp.name}" · 보이는 줄 ${visTracks.length}개 · 조각 ${nClips}개 · 길이 ${(ca.end / 1000).toFixed(2)}초 (숨긴 줄은 빠져요)`));
  let cur = null, projects = [];
  const outIn = h('input', { value: S.settings.outDir || S.defaultOut, style: { flex: 1 } });
  const subIn = h('input', { value: opts.unitySubdir || 'AssetSorter', style: { width: '100%' } });
  const show = () => {
    const nm = safeName(nameIn.value);
    if (mode === 'unity') {
      const sub = (subIn.value || 'AssetSorter').split(/[\\/]+/).filter(Boolean).join('\\');
      finalPath.textContent = cur ? '→ ' + [cur.root, 'Assets', sub, nm].join('\\') + '\\' : '';
      startBtn.disabled = !cur;
    } else finalPath.textContent = '→ ' + outIn.value.replace(/[\\/]+$/, '') + '\\' + nm + '\\';
  };
  if (mode === 'unity') {
    try { projects = (await api.get('/api/unity/projects')).items || []; } catch { /* */ }
    cur = projects[0] || null;
    const sel = h('select', { style: { flex: 1 } });
    const fill = () => {
      sel.textContent = '';
      if (!projects.length) sel.append(h('option', { value: '' }, '찾은 유니티 프로젝트가 없어요 — "다른 프로젝트…"로 골라 주세요'));
      projects.forEach((pj, i) => sel.append(h('option', { value: i, selected: pj === cur }, `${pj.name}  (유니티 ${pj.version || '?'})${pj.open ? ' · 지금 열려 있음' : ''}`)));
    };
    sel.addEventListener('change', () => { cur = projects[+sel.value] || null; show(); });
    const pickBtn = h('button.btn', { onclick: async () => {
      const r = await api.post('/api/pick', { what: 'unity', initial: cur ? cur.root : '' });
      if (!r.path) return;
      try {
        const c = (await api.post('/api/unity/check', { path: r.path })).info;
        const i = projects.findIndex(x => x.root.toLowerCase() === c.root.toLowerCase());
        if (i >= 0) cur = projects[i]; else { projects.unshift(c); cur = c; }
        fill(); show();
      } catch (e) { toast(e.message, 'err', 6000); }
    } }, '다른 프로젝트…');
    fill();
    card.append(h('div.kv', { style: { marginTop: '10px' } },
      h('label', '유니티 프로젝트'), h('div.row.gap', sel, pickBtn),
      h('label', 'Assets 안 폴더'), subIn,
      h('label', '폴더 이름'), nameIn), finalPath);
  } else {
    card.append(h('div.kv', { style: { marginTop: '10px' } },
      h('label', '내보낼 곳'), h('div.row.gap', outIn, h('button.btn', { onclick: async () => { const r = await api.post('/api/pick', { what: 'outdir', initial: outIn.value }); if (r.path) { outIn.value = r.path; show(); } } }, '바꾸기…')),
      h('label', '폴더 이름'), nameIn), finalPath);
  }
  card.append(
    h('h3', { style: { marginTop: '14px', fontSize: '13px' } }, '무엇을 만들까요'),
    h('label.opt', flat, h('div', '한 장으로 합친 애니메이션', h('small',
      '겹친 모습 그대로: 이름.png(같은 크기 칸 시트) + 이름.json(프레임마다 시간·판정·이벤트·기준점, Aseprite 와 같은 모양) + 이름.png.meta + 이름.anim. 폴더로든 유니티로든 같은 묶음이고, 이 툴에서 다시 열면 한 애니메이션이 되어 다른 겹치기에 또 넣을 수 있어요. 빈 시간은 유니티에서 스프라이트 None.'))),
    h('label.opt', layers, h('div', '줄 나눈 유니티 프리팹', h('small', '줄마다 자식 오브젝트(SpriteRenderer)를 둔 프리팹 + .anim + .controller. 장면에 끌어다 놓으면 바로 재생되고, 줄마다 따로 숨기거나 옮길 수 있어요. (조각 크기·뒤집기·위치는 그림에 넣어 둬요)'))),
    h('div.row.gap', { style: { margin: '8px 0' } }, 'PPU (1유닛에 들어가는 픽셀 수)', ppu, h('small.muted', '도트 게임은 보통 16·32, 유니티 기본 100')),
    h('label.chk', { title: '받는 스크립트(OnAnimEvent(string))가 없으면 유니티가 경고해요. 판정·이벤트는 늘 JSON 에 들어가요.' }, uev, '합친 .anim 에 이벤트 넣기 (OnAnimEvent)'),
    prog,
    h('div.modal-foot', h('button.btn', { onclick: closeModal }, '닫기'), startBtn));
  [nameIn, outIn, subIn].forEach(x => x.addEventListener('input', show));
  show();
  startBtn.addEventListener('click', async () => {
    if (!flat.checked && !layers.checked) { toast('만들 것을 하나 이상 골라 주세요', 'info'); return; }
    if (mode === 'unity' && !cur) return;
    localStorage.setItem('assetsorter.compFlat', flat.checked ? '1' : '0');
    localStorage.setItem('assetsorter.compLayers', layers.checked ? '1' : '0');
    const nm = safeName(nameIn.value);
    const P = Math.max(1, Math.round(+ppu.value) || 100);
    startBtn.disabled = true;
    prog.style.display = 'block';
    try {
      const begin = mode === 'unity'
        ? await api.post('/api/export/begin', { pack: S.pack ? S.pack.id : null, mode: 'unity', unityProject: cur.root, subdir: subIn.value.trim() || 'AssetSorter', packName: nm })
        : await api.post('/api/export/begin', { pack: S.pack ? S.pack.id : null, outDir: outIn.value, packName: nm, mode: 'new' });
      const eid = begin.exportId;
      let n = 0;
      const io = {
        seed: mode === 'unity' ? `${cur.root}|${subIn.value.trim() || 'AssetSorter'}|${nm}` : `folder|${nm}`,
        writePNG: async (dst, w, hh, data) => { await api.postRaw('/api/export/write', await encodePNG(w, hh, data), { exportId: eid, dst }); n++; $('#exBar').style.width = Math.min(95, n * 3) + '%'; },
        writeText: async (dst, text) => { await api.postRaw('/api/export/write', new TextEncoder().encode(text), { exportId: eid, dst }); n++; },
        tick: msg => { $('#exMsg').textContent = msg; },
      };
      api.post('/api/settings', { options: { ...(S.settings.options || {}), unityEvents: uev.checked } }).then(r => { S.settings = r.settings; }).catch(() => {});
      const res = await writeComp(composer.anim, { flat: flat.checked, layers: layers.checked, ppu: P, unityEvents: uev.checked }, io);
      if (mode !== 'unity') await io.writeText('_sorted_info.json', JSON.stringify({ tool: 'AssetSorter', kind: 'composition', name: comp.name, date: new Date().toISOString() }, null, 1));
      const end = await api.post('/api/export/end', { exportId: eid });
      $('#exBar').style.width = '100%';
      $('#exMsg').textContent = '';
      prog.append(...[h('div', { style: { marginTop: '10px', fontSize: '15px' } }, `✔ ${mode === 'unity' ? '넣었어요' : '끝났어요'}! 파일 ${end.files}개 (${fmtBytes(end.bytes)})`),
        h('div.path', end.dir),
        ...res.notes.map(x => h('div.note', x)),
        mode === 'unity' ? h('div.note', (cur.open ? '유니티 창을 누르면 가져와져요. ' : '') + '프리팹(.prefab)이나 합친 .anim 을 장면에 끌어다 놓으면 바로 재생돼요.') : null,
        h('div.btn-row', h('button.btn.primary', { onclick: () => api.post('/api/reveal', { path: end.dir }) }, '폴더 열기'))].filter(Boolean));
      startBtn.textContent = '다시 내보내기';
      startBtn.disabled = false;
      toast((mode === 'unity' ? '유니티 프로젝트에 넣었어요: ' : '내보내기 끝: ') + end.dir, 'ok', 6000);
    } catch (e) {
      console.error(e);
      prog.append(h('div.lic-warn', { style: { marginTop: '10px' } }, '내보내기 실패: ' + e.message));
      startBtn.disabled = false;
    }
  });
}

// ------------------------------------------------------------------ 전체 그리기
function renderAll() {
  renderTop();
  renderList();
  renderInspector();
  $('#empty').classList.toggle('hidden', !!S.pack);
}

// 문서는 있어도 조건이 하나도 안 적혀 있으면 "없음"과 같게 본다
function licKnown(lic) { return !!(lic && lic.found && lic.items.some(i => i.level !== 'unknown')); }

function licShort(lic, memo) {
  const hasMemo = memo && memo.trim();
  if (!lic || !lic.found) return hasMemo ? { cls: 'warn', text: '라이선스: 문서 없음 (메모 있음)' } : { cls: 'warn', text: '⚠ 라이선스 문서 없음' };
  if (!licKnown(lic)) return hasMemo ? { cls: 'warn', text: '라이선스: 조건 못 찾음 (메모 있음)' } : { cls: 'warn', text: '⚠ 라이선스 조건을 못 찾음' };
  const g = k => lic.items.find(i => i.key === k) || {};
  const c = g('commercial'), cr = g('credit'), rd = g('redistribute'), ai = g('ai');
  const parts = [];
  parts.push(c.level === 'ok' ? '상업 사용 O' : c.level === 'bad' ? '상업 사용 X' : '상업 사용 ?');
  if (cr.level === 'ok') parts.push('크레딧 선택');
  else if (cr.level === 'warn') parts.push('크레딧 필수');
  else if (cr.level === 'info') parts.push('크레딧 부탁');
  if (rd.level === 'bad') parts.push('재배포 X');
  if (ai.level === 'bad') parts.push('AI 학습 X');
  return { cls: c.level === 'ok' ? 'ok' : c.level === 'bad' ? 'bad' : 'warn', text: '라이선스: ' + parts.join(' · ') };
}

function renderTop() {
  const p = S.pack;
  $('#packChip').classList.toggle('hidden', !p);
  $('#licChip').classList.toggle('hidden', !p);
  $('#btnExport').disabled = !p || !S.items.some(i => i.include);
  if (!p) return;
  $('#packName').textContent = p.name;
  $('#packCount').textContent = `· ${S.items.length}개`;
  $('#packChip').title = `${p.source}\n클릭하면 팩 요약`;
  const l = licShort(p.license, p.memo);
  const chip = $('#licChip');
  chip.className = 'lic-chip ' + l.cls;
  chip.textContent = l.text;
}

// ------------------------------------------------------------------ 보관함
const libNorm = p => String(p || '').replace(/\//g, '\\').toLowerCase();
function libEntryFor(src) {
  const n = libNorm(src);
  return ((S.library && S.library.items) || []).find(e => libNorm(e.source) === n || libNorm(e.path) === n) || null;
}
async function refreshLibrary() {
  try { const r = await api.get('/api/library'); S.library = r.library; } catch { /* */ }
  renderLibrary();
  if (S.pack && !S.sel) renderInspector();
}
function renderLibrary() {
  const L = S.library || { items: [], total: 0 };
  const menu = $('#libMenu');
  menu.textContent = '';
  const day = t => new Date(t * 1000).toLocaleDateString('ko-KR');
  const row = e => h('div.menu-item', { onclick: () => { menu.classList.add('hidden'); openPath(e.path); }, title: e.path },
    h('div.grow', h('div', e.name), h('div.muted', { style: { fontSize: '11px' } },
      `${fmtBytes(e.size || 0)} · ${day(e.added)} 넣음 · 원본 ${e.sourceExists ? '있음' : '없음 (보관함 것만 남음)'}`)),
    h('span.x', {
      title: '보관함에서 지우기',
      onclick: async ev => {
        ev.stopPropagation();
        const warn = e.sourceExists ? '' : '\n원본이 이미 없어서, 지우면 이 팩을 다시 열 수 없어요.';
        if (!confirm(`"${e.name}" 을(를) 보관함에서 지울까요?\n툴 안에 복사해 둔 것만 지우고, 다운로드의 원본은 그대로예요.${warn}`)) return;
        const r = await api.post('/api/library/remove', { id: e.id });
        S.library = r.library;
        renderLibrary();
        if (S.pack && !S.sel) renderInspector();
      },
    }, '✕'));
  menu.append(h('div.muted', { style: { padding: '6px 8px', fontSize: '12px' } }, `보관함 ${L.items.length}개 · ${fmtBytes(L.total || 0)} — 직접 지울 때까지 남아요`));
  if (!L.items.length) menu.append(h('div.muted', { style: { padding: '8px' } }, '아직 비어 있어요. 팩을 열면 자동으로 들어가요.'));
  L.items.forEach(e => menu.append(row(e)));
  const box = $('#libEmpty');
  box.textContent = '';
  if (L.items.length) {
    box.append(h('h3', `보관함 (${L.items.length}개 · ${fmtBytes(L.total || 0)})`));
    L.items.slice(0, 5).forEach(e => box.append(row(e)));
  }
}
// 팩 요약: 보관함에 들어 있나
function libraryLine(p) {
  const e = libEntryFor(p.source);
  const L = p.library;
  const auto = h('label.chk', { style: { marginTop: '4px' } }, (() => {
    const c = h('input', { type: 'checkbox', checked: S.settings.autoLibrary !== false });
    c.addEventListener('change', () => { S.settings.autoLibrary = c.checked; api.post('/api/settings', { autoLibrary: c.checked }).then(r => { S.settings = r.settings; }).catch(() => {}); });
    return c;
  })(), '팩을 열 때 자동으로 보관함에 넣기 (500MB 넘는 팩은 빼고)');
  const add = h('button.btn.small', {
    onclick: async () => {
      busy('보관함에 복사하는 중…');
      try { const r = await api.post('/api/library/add', { source: p.source, type: p.sourceType, name: p.name }); S.library = r.library; toast('보관함에 넣었어요. 이제 원본을 지워도 열려요.', 'ok'); }
      catch (err) { toast('보관함에 못 넣었어요: ' + err.message, 'err', 7000); }
      finally { unbusy(); renderLibrary(); renderInspector(); }
    },
  }, '보관함에 넣기');
  let msg;
  if (e) msg = h('div.note.ok-note', `보관함: 들어 있음 ✓ (${fmtBytes(e.size || 0)}) — 다운로드의 원본을 지워도 "보관함 ▾"이나 "최근"에서 열려요.`);
  else if (p.fromLibrary) msg = h('div.note.ok-note', '보관함에서 열었어요 (원본은 없어요).');
  else if (L && L.pending) msg = h('div.note', `보관함에 넣는 중… (폴더 ${fmtBytes(L.size || 0)} 복사) `, h('span.link', { onclick: () => refreshLibrary() }, '다시 확인'));
  else if (L && L.tooBig) msg = h('div.note.warn', `팩이 커서(${fmtBytes(L.tooBig)}) 자동으로 안 넣었어요. `, add);
  else msg = h('div.note', '보관함에 없어요. 다운로드의 원본을 지우면 못 열어요. ', add);
  return [msg, auto];
}

function renderRecent() {
  const rec = (S.settings.recent || []).slice(0, 10);
  const menu = $('#recentMenu');
  menu.textContent = '';
  const row = r => h('div.menu-item', { onclick: () => { menu.classList.add('hidden'); openPath(r.source); } },
    h('div.grow', h('div', r.name, libEntryFor(r.source) ? h('span.badge.edited', { style: { marginLeft: '6px' }, title: '보관함에 있어서 원본을 지워도 열려요' }, '보관함') : null), h('div.muted', { style: { fontSize: '11px' } }, r.source)),
    h('span.x', { title: '목록에서 빼기', onclick: async e => { e.stopPropagation(); await api.post('/api/recent-remove', { source: r.source }); S.settings.recent = S.settings.recent.filter(x => x.source !== r.source); renderRecent(); } }, '✕'));
  if (!rec.length) menu.append(h('div.muted', { style: { padding: '8px' } }, '아직 연 팩이 없어요'));
  rec.forEach(r => menu.append(row(r)));
  const box = $('#recentEmpty');
  box.textContent = '';
  if (rec.length) {
    box.append(h('h3', '최근에 연 팩'));
    rec.slice(0, 5).forEach(r => box.append(row(r)));
  }
}

// ------------------------------------------------------------------ 왼쪽 목록
function itemMeta(it) {
  if (it.kind === 'variants') return it.axes.map(a => `${a.label} ${a.values.length}`).join(' × ') + ` · 파일 ${it.members.length}`;
  const f = it.main;
  const wh = f.w ? `${f.w}×${f.h}` : '';
  switch (it.kind) {
    case 'sheet': return it._atlas && it._atlas.frames.length ? `${it.frameCount}프레임 · 아틀라스` : `${it.frameCount}프레임 · 칸 ${it.grid.cellW}×${it.grid.cellH}`;
    case 'tiles': return `타일 ${it.grid.cellW}×${it.grid.cellH} · ${wh}`;
    case 'objects': return `오브젝트 ${(it.objects || []).length}개 · ${wh}`;
    case 'sequence': return `낱장 ${it.files.length}장 · ${it.w}×${it.h}`;
    case 'aseprite': {
      const a = f.ase;
      if (!a) return f.error || 'Aseprite';
      return `${a.frameCount}프레임 · ${a.width}×${a.height}` + (a.tags.length ? ` · 태그 ${a.tags.length}` : '');
    }
    case 'gif': return `움직이는 그림 · ${wh}`;
    case 'single': return wh;
    case 'audio': return `${f.e.slice(1).toUpperCase()} · ${fmtBytes(f.s)}`;
    case 'font': return `${f.e.slice(1).toUpperCase()} 폰트`;
    case 'doc': return ROLE_LABEL[f.role] || '문서';
    default: return `${(f.e || '').slice(1).toUpperCase() || '파일'} · ${fmtBytes(f.s)}`;
  }
}

function itemBadges(it) {
  const b = [];
  if (it.fxOf) b.push(h('span.badge.fx', { title: `"${it.fxOf}" 동작에 딸린 효과` }, 'FX'));
  if (it.part) b.push(h('span.badge', { title: '부위별로 나눈 판 (머리·팔·다리를 따로 그린 것)' }, '부위'));
  if (it.rowMode && it.rowInfo) b.push(h('span.badge', { title: it.rowInfo.variants ? '줄마다 같은 동작의 색·종류만 다른 판' : '줄마다 다른 동작' }, `${it.rowInfo.rows}줄`));
  if (it._atlas && it._atlas.tags && it._atlas.tags.length) b.push(h('span.badge', { title: '짝 json 에 적힌 태그 수' }, `태그 ${it._atlas.tags.length}`));
  if (it.variants && it.variants.some(v => /pivot/i.test(v))) b.push(h('span.badge', { title: '기준점(피벗)을 맞춘 판' }, 'pivoted'));
  if (it.kind === 'aseprite' && it.main.ase) {
    const hid = it.main.ase.layers.filter(L => !L.visible).length;
    if (hid) b.push(h('span.badge.hidden-layer', { title: '숨겨 둔 레이어가 있어요' }, `숨김 ${hid}`));
  }
  if (it.error || it.main.error) b.push(h('span.badge.warn', { title: it.error || it.main.error }, '!'));
  if (hasEdit(it)) b.push(h('span.badge.edited', { title: '효과나 프레임 시간을 고쳤어요 (미리보기·새로 만드는 파일에 들어감)' }, '고침'));
  const fixedN = it.kind === 'variants' ? it.members.filter(m => m.fixed).length : (it.fixed ? 1 : 0);
  if (fixedN) b.push(h('span.badge.edited', { title: '보는 방식·칸 크기를 직접 고쳤어요 (다음에 열어도 그대로)' }, it.kind === 'variants' ? `✎${fixedN}` : '✎'));
  if (it.kind === 'sheet' && it.detect && it.detect.confidence < 0.7) b.push(h('span.badge.warn', { title: '칸 나눔이 확실하지 않아요. 오른쪽에서 고쳐 주세요.' }, '칸?'));
  const lossN = it.kind === 'variants' ? it.members.reduce((a, m) => a + (m.loss ? m.loss.n : 0), 0) : (it.loss ? it.loss.n : 0);
  if (lossN) b.push(h('span.badge.warn', { title: `칸으로 자르면 어느 프레임에도 안 들어가는 픽셀이 ${lossN.toLocaleString('ko-KR')}개 있어요. 원본 파일은 그대로 복사돼요. 오른쪽 "칸 나누기"에서 확인하세요.` }, '빠짐'));
  return b;
}

function thumbEl(it) {
  const pictured = ['sheet', 'tiles', 'single', 'gif', 'sequence', 'aseprite', 'variants'].includes(it.kind) || it.main.k === 'image';
  if (!pictured) return h('div.thumb', KIND_GLYPH[it.kind] || '▫');
  const c = h('canvas.thumb', { width: THUMB, height: THUMB, 'data-tid': it.id });
  if (it._thumb) drawThumb(c, it._thumb);
  else thumbObserver().observe(c);
  return c;
}

function itemRow(it, extraClass = '') {
  const row = h('div.item' + extraClass, { 'data-id': it.id, onclick: () => select(it) },
    h('input', { type: 'checkbox', checked: it.include, title: '내보내기에 넣기', onclick: e => e.stopPropagation(),
      onchange: e => { undoBatch(() => { setInclude(it, e.target.checked); record(it); }); row.classList.toggle('off', !it.include); renderTop(); } }),
    thumbEl(it),
    h('div.txt', h('div.nm', { title: it.main.p }, it.name), h('div.meta', itemMeta(it))),
    ...itemBadges(it));
  if (!it.include) row.classList.add('off');
  if (S.sel === it) row.classList.add('sel');
  if (it.main && it.main.k === 'image') {
    row.draggable = true;
    row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/x-asset-item', it.id); e.dataTransfer.effectAllowed = 'copy'; });
  }
  return row;
}

function groupHead(key, label, arr) {
  const closed = S.closed.has(key);
  const allOn = arr.every(i => i.include);
  return h('div.grp-head' + (closed ? '.closed' : ''), {
    onclick: () => { closed ? S.closed.delete(key) : S.closed.add(key); renderList(); },
  },
  h('span.arrow', '▾'),
  h('input', { type: 'checkbox', checked: allOn, title: '이 묶음 전부 내보내기에 넣기/빼기', onclick: e => e.stopPropagation(),
    onchange: e => { arr.forEach(i => setInclude(i, e.target.checked)); renderList(); renderTop(); } }),
  h('span', label), h('span.cnt', arr.length));
}

function matches(it) {
  const f = S.filter.trim().toLowerCase();
  if (!f) return true;
  if (it.kind === 'variants') return (it.name + ' ' + (it.folderPath || '')).toLowerCase().includes(f) || it.members.some(m => m.main.p.toLowerCase().includes(f));
  return (it.name + ' ' + it.main.p + ' ' + (it.char || '') + ' ' + (it.action || '')).toLowerCase().includes(f);
}

function renderList() {
  const list = $('#list');
  const scroll = list.scrollTop;
  // 지난 목록의 작은 그림 대기열 비우기
  if (thumbObs) thumbObs.disconnect();
  thumbQueue.length = 0;
  list.textContent = '';
  if (!S.pack) {
    list.append(h('div.note', { style: { padding: '14px' } }, '팩을 열면 여기에 종류별로 정리돼요.'));
    return;
  }
  const chars = new Set(S.items.map(i => i.char));
  if (S.tab === 'kind') {
    for (const g of GROUPS) {
      const arr = S.items.filter(it => it.group === g.key && matches(it));
      if (!arr.length) continue;
      const head = groupHead(g.key, g.label, arr);
      head.title = g.hint;
      list.append(head);
      if (S.closed.has(g.key)) continue;
      let last = null;
      const sub = ['sheet', 'sequence', 'aseprite'].includes(g.key);
      // 애니메이션 아닌 묶음도 많으면 폴더별 소제목 (예: UI → "Buttons", "Panels")
      // 항목이 40개 넘으면 소제목은 처음에 접혀 있고, 눌러야 펼쳐짐. 찾기 글자가 있으면 모두 펼침.
      const fcount = new Map();
      // 이름이 같은 항목이 둘 이상이면(예: 효과 폴더마다 "ring") 적어도 폴더 소제목으로 구분
      const dupName = new Set(arr.map(it => it.name)).size < arr.length;
      if (!sub && (arr.length > 8 || dupName)) arr.forEach(it => { const k = listFolder(it) || '(맨 위)'; fcount.set(k, (fcount.get(k) || 0) + 1); });
      const byFolder = fcount.size > 1;
      const defClosed = arr.length > 40;
      const searching = !!S.filter.trim();
      let hide = false;
      for (const it of arr) {
        if (sub) {
          const key = it.char + '|' + it.action;
          if (key !== last) {
            list.append(h('div.sub-head', chars.size > 1 ? [h('span', it.char), ' › '] : null, h('b', it.action)));
            last = key;
          }
        } else if (byFolder) {
          const key = listFolder(it) || '(맨 위)';
          if (key !== last) {
            const fk = g.key + '|' + key;
            const closed = !searching && (S.folderState.has(fk) ? S.folderState.get(fk) : defClosed);
            list.append(h('div.sub-head.fold' + (closed ? '.closed' : ''), {
              title: closed ? '눌러서 펼치기' : '눌러서 접기',
              onclick: () => { S.folderState.set(fk, !closed); renderList(); },
            }, h('span.arrow', '▾'), h('b', key), h('span', `· ${fcount.get(key)}`)));
            last = key;
            hide = closed;
          }
          if (hide) continue;
        }
        list.append(itemRow(it));
      }
    }
  } else {
    const anims = S.items.filter(it => ['sheet', 'sequence', 'aseprite', 'fx'].includes(it.group) && matches(it));
    const byChar = new Map();
    anims.forEach(it => { if (!byChar.has(it.char)) byChar.set(it.char, []); byChar.get(it.char).push(it); });
    if (!anims.length) list.append(h('div.note', { style: { padding: '14px' } }, '캐릭터 애니메이션이 없어요.'));
    for (const [ch, arr] of byChar) {
      list.append(groupHead('char:' + ch, ch, arr));
      if (S.closed.has('char:' + ch)) continue;
      const byAct = new Map();
      arr.forEach(it => { const a = it.fxOf || it.action; if (!byAct.has(a)) byAct.set(a, []); byAct.get(a).push(it); });
      const acts = [...byAct.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      for (const a of acts) {
        const its = byAct.get(a).sort((x, y) => order(x) - order(y));
        list.append(h('div.sub-head', h('b', a), h('span', `· ${its.length}`)));
        its.forEach(it => list.append(itemRow(it)));
      }
    }
  }
  list.scrollTop = scroll;
}
const order = it => ({ aseprite: 0, sheet: 1, sequence: 2, gif: 3 }[it.kind] ?? 4) + (it.group === 'fx' ? 10 : 0);

function setTab(t) {
  S.tab = t;
  $$('.left-tabs .tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  renderList();
}

function visibleItems() {
  return $$('#list .item').map(el => S.items.find(i => i.id === el.dataset.id)).filter(Boolean);
}

// ------------------------------------------------------------------ 색·상태 묶음 도우미
function variantsOn() { return localStorage.getItem('assetsorter.variants') !== '0'; }
function setInclude(it, v) {
  it.include = v;
  if (it.kind === 'variants') it.members.forEach(m => { m.include = v; });
}
function memberOf(v, vals) { return v.members.find(m => m.vVals.every((x, i) => x === vals[i])) || null; }
// 축마다 '*'(모두) 이면 첫 값으로 바꿔 한 판 고르기
function defMember(v) {
  const vals = v.cur.map((c, i) => (c === '*' ? v.axes[i].values[0] : c));
  return memberOf(v, vals) || v.members.find(m => m.vVals.every((x, i) => v.cur[i] === '*' || x === v.cur[i])) || v.members[0];
}
const valLabel = x => x || '기본';
async function memberAnim(m) {
  if (m.kind === 'single') return new StillAnim(await getRGBA(S.pack.id, m.main.p));
  return animFor(m);
}

// ------------------------------------------------------------------ 판정 상자·이벤트
// 기본 종류: 효과(FX)는 공격, 그 밖은 피격. 다시 연 AssetSorter JSON 에 상자가 적혀 있으면 그게 자동값.
function hitKindOf(it) { return it.group === 'fx' || it.role === 'fx' ? 'atk' : 'hurt'; }
// 내보낼 때: 애니메이션의 프레임마다 판정
function hitFrames(it, anim) { const kind = hitKindOf(it), imp = hitImpOf(it, anim); return [...Array(anim.count).keys()].map(k => hitAt(it.edit, anim, k, kind, imp)); }
function hitImpOf(it, anim) {
  const fr = it._atlas && it._atlas.frames;
  if (!fr || !fr.some(f => f.boxes || f.events)) return null;
  return k => { const f = fr[anim.srcIndex ? anim.srcIndex(k) : k]; return f && (f.boxes || f.events) ? f : null; };
}
// 지금 보는 항목·애니메이션 (판정을 그릴 수 있을 때만)
function hitTarget() {
  if (S.compMode) return null;
  const it = S.shown, a = viewer.anim;
  if (!it || !a || a.layout || viewer.mode !== 'anim' || !EDIT_KINDS.includes(it.kind)) return null;
  return { it, a, k: viewer.frame, kind: hitKindOf(it), imp: hitImpOf(it, a) };
}
// 미리보기 위 판정 그리기 (보통 화면·겹치기 모두)
function hitOverlay(g, r) {
  if (!S.showHit) return;
  if (S.compMode) {
    const ca = composer.anim;
    if (!ca || viewer.anim !== ca) return;
    const hh = ca.hitSeg(viewer.frame);
    drawBoxes(g, r, hh.boxes, { ox: ca.ox, oy: ca.oy, events: hh.events });
    return;
  }
  const T = hitTarget();
  if (!T) return;
  const hh = hitAt(T.it.edit, T.a, T.k, T.kind, T.imp);
  drawBoxes(g, r, hh.boxes, { sel: S.inspTab === 'hit' ? (S.hitSel ?? -1) : -1, events: hh.events });
}
// 판정 탭이면 미리보기에서 상자를 끌어 고침
function hitMode() {
  const editing = !S.compMode && S.inspTab === 'hit' && !!hitTarget();
  if (editing) { S.showHit = true; $('#chkHit').checked = true; }
  if (S.compMode) return;
  viewer.dragHook = editing ? {
    down: p => {
      const T = hitTarget();
      if (!T) return false;
      viewer.stop();
      const boxes = hitAt(T.it.edit, T.a, T.k, T.kind, T.imp).boxes.map(b => ({ ...b }));
      const hit = hitBoxAt(boxes, p.x, p.y, viewer.zoom);
      if (!hit) return false;
      S.hitSel = hit.i;
      S._hitDrag = { T, boxes, i: hit.i, mode: hit.mode, b0: { ...boxes[hit.i] }, p0: p, moved: false };
      viewer.draw();
      return true;
    },
    move: p => {
      const d = S._hitDrag;
      if (!d) return;
      const dx = p.x - d.p0.x, dy = p.y - d.p0.y;
      if (!d.moved && Math.abs(dx) + Math.abs(dy) < 0.5) return;
      d.moved = true;
      d.boxes[d.i] = dragBox(d.b0, d.mode, dx, dy);
      // 끄는 동안만 임시로 보여 줌
      const H = hitStore(editOf(d.T.it));
      H.boxes[d.T.a.srcIndex ? d.T.a.srcIndex(d.T.k) : d.T.k] = d.boxes;
      viewer.draw();
    },
    up: () => {
      const d = S._hitDrag;
      S._hitDrag = null;
      if (d && d.moved) { storeEdit(d.T.it); refreshHitPanel(); markTimelineHits(); } else refreshHitPanel();
    },
  } : null;
}
function setHitBoxes(it, a, k, boxes) {
  const H = hitStore(editOf(it));
  H.boxes[a.srcIndex ? a.srcIndex(k) : k] = boxes.map(b => ({ type: b.type, x: b.x, y: b.y, w: b.w, h: b.h }));
  storeEdit(it);
  viewer.draw(); refreshHitPanel(); markTimelineHits();
}
function hitPanelFor(it) {
  const T = hitTarget();
  if (!T || T.it !== it) return [h('div.note', '애니메이션을 "애니메이션" 보기로 고르면 프레임마다 판정을 볼 수 있어요. (색 모두·모든 줄 함께 보기에서는 안 돼요)')];
  const src = T.a.srcIndex ? T.a.srcIndex(T.k) : T.k;
  return hitPanel({
    it, anim: T.a, k: T.k, kind: T.kind, imp: T.imp, selBox: S.hitSel ?? -1,
    setSel: i => { S.hitSel = i; viewer.draw(); refreshHitPanel(); },
    setBoxes: boxes => setHitBoxes(it, T.a, T.k, boxes),
    setEvents: evs => { hitStore(editOf(it)).events[src] = evs.slice(); storeEdit(it); viewer.draw(); refreshHitPanel(); markTimelineHits(); },
    resetBoxes: () => { delete hitStore(editOf(it)).boxes[src]; storeEdit(it); viewer.draw(); refreshHitPanel(); markTimelineHits(); },
    resetEvents: () => { delete hitStore(editOf(it)).events[src]; storeEdit(it); viewer.draw(); refreshHitPanel(); markTimelineHits(); },
    resetAll: () => { if (!confirm('이 애니메이션의 판정·이벤트를 모두 자동으로 되돌릴까요?')) return; const H = hitStore(editOf(it)); H.boxes = {}; H.events = {}; storeEdit(it); viewer.draw(); renderInspector(); markTimelineHits(); },
    setAuto: v => { const H = hitStore(editOf(it)); if (v) H.auto = v; else delete H.auto; storeEdit(it); viewer.draw(); renderInspector(); markTimelineHits(); },
    goFrame: j => { viewer.stop(); viewer.setFrame(j); },
  });
}
function refreshHitPanel() {
  const p = $('#hitPanel');
  const t = editTarget();
  if (p && t) p.replaceChildren(...hitPanelFor(t));
}
// 타임라인 칸에 이벤트(▲)·고친 판정(✎) 표시
function markTimelineHits() {
  const film = $('#film');
  if (!film.classList.contains('timeline2')) return;
  const T = hitTarget();
  film.querySelectorAll('.tl-ev').forEach(e => e.remove());
  if (!T) return;
  film.querySelectorAll('.fr').forEach((fr, k) => {
    if (k >= T.a.count) return;
    const x = hitAt(T.it.edit, T.a, k, T.kind, T.imp);
    if (!x.events.length && !x.editedBoxes) return;
    fr.append(h('span.tl-ev', { title: x.events.map(evLabel).join(', ') + (x.editedBoxes ? ' (판정 고침)' : '') }, (x.events.length ? '▲' + x.events.map(evLabel).join('·') : '') + (x.editedBoxes ? ' ✎' : '')));
  });
}

// ------------------------------------------------------------------ 되돌리기 (Ctrl+Z) · 다시 하기 (Ctrl+Shift+Z / Ctrl+Y)
// 항목마다 "마지막으로 본 상태"를 들고 있다가, 고친 뒤(storeEdit·storeFix·이름·종류·내보내기 체크) 바뀐 것만 한 걸음으로 쌓는다.
// 같은 항목을 0.8초 안에 잇달아 고치면(숫자 칸 입력·슬라이더) 한 걸음으로 합치고, 묶음 전부 바꾸기는 undoBatch 로 한 걸음.
function stateOf(it) {
  return JSON.stringify({ kind: it.kind, grid: it.grid || null, rowMode: !!it.rowMode, objMerge: it.objMerge ?? null, group: it.group || null, role: it.role ?? null,
    uiAnim: !!it.uiAnim, char: it.char || null, action: it.action || null, include: !!it.include, sheetRange: it.sheetRange || null, detect: it.detect || null,
    fixed: !!it.fixed, edit: it.edit || null });
}
function resetUndo(items) {
  S.undo = { stack: [], redo: [], shadow: new Map(), batch: null, muted: false };
  for (const it of items) if (it.main) S.undo.shadow.set(it, stateOf(it));
}
function record(it) {
  const U = S.undo;
  if (!U || U.muted || !it) return;
  if (it.kind === 'variants') { it.members.forEach(record); return; }
  if (!it.main) return;
  const now = stateOf(it), prev = U.shadow.get(it);
  U.shadow.set(it, now);
  if (prev === undefined || prev === now) return;
  U.redo = [];
  if (U.batch) { if (!U.batch.some(x => x.it === it)) U.batch.push({ it, prev }); return; }
  const t = performance.now(), top = U.stack[U.stack.length - 1];
  if (top && t - top.t < 800 && top.items.length === 1 && top.items[0].it === it) { top.t = t; return; } // 잇단 입력은 한 걸음
  U.stack.push({ t, items: [{ it, prev }] });
  if (U.stack.length > 200) U.stack.shift();
}
async function undoBatch(fn) {
  const U = S.undo;
  if (!U) return fn();
  const outer = !U.batch;
  if (outer) U.batch = [];
  try { return await fn(); } finally {
    if (outer) { const b = U.batch; U.batch = null; if (b.length) U.stack.push({ t: 0, items: b }); }
  }
}
async function restoreState(it, json) {
  const st = JSON.parse(json);
  const objRedo = st.kind === 'objects' && (it.kind !== 'objects' || (st.objMerge ?? 2) !== (it.objMerge ?? 2) || !it.objects);
  Object.assign(it, { kind: st.kind, grid: st.grid ? { ...st.grid } : st.grid, rowMode: st.rowMode, objMerge: st.objMerge ?? undefined, group: st.group, role: st.role,
    uiAnim: st.uiAnim, char: st.char, action: st.action, include: st.include, sheetRange: st.sheetRange ? { ...st.sheetRange } : undefined, detect: st.detect });
  if (st.edit) it.edit = JSON.parse(JSON.stringify(st.edit)); else delete it.edit;
  it._anim = null;
  it._baseAnim = null;
  if (objRedo) it.objects = objectsOf(await getRGBA(S.pack.id, it.main.p), it.objMerge ?? 2);
  if (['sheet', 'tiles', 'objects'].includes(it.kind) || EDIT_KINDS.includes(it.kind)) await animFor(it);
  // 다시 열 때 쓰는 기억(고친 것·효과)도 맞춰 둠
  if (st.fixed) storeFix(it); else if (it.fixed) forgetFixes([it]);
  it.fixed = st.fixed;
  if (it.detect && st.detect) it.detect = st.detect;
  storeEdit(it);
}
async function undoApp(redo = false) {
  const U = S.undo;
  if (!U) return;
  const from = redo ? U.redo : U.stack, to = redo ? U.stack : U.redo;
  const step = from.pop();
  if (!step) { toast(redo ? '다시 할 게 없어요' : '되돌릴 게 없어요', 'info', 1500); return; }
  const back = [];
  U.muted = true;
  try {
    for (const { it, prev } of step.items) {
      back.push({ it, prev: stateOf(it) });
      await restoreState(it, prev);
      U.shadow.set(it, stateOf(it));
    }
  } finally { U.muted = false; }
  to.push({ t: 0, items: back });
  // 보던 프레임·재생 상태는 그대로 (판정을 프레임마다 고치다 되돌려도 그 자리에)
  const fr = viewer.frame, wasPlaying = viewer.playing;
  renderList();
  renderInspector();
  if (S.shown) {
    await renderCenter(S.variant || S.shown);
    viewer.stop();
    if (fr < viewer.count()) viewer.setFrame(fr);
    if (wasPlaying) viewer.play();
    if (S.inspTab === 'hit') refreshHitPanel();
  }
  toast(`${redo ? '다시 했어요' : '되돌렸어요'}${step.items.length > 1 ? ` (${step.items.length}개)` : ''}`, 'info', 1500);
}

// ------------------------------------------------------------------ 복사 (Ctrl+C) → 겹치기에 붙여넣기 (Ctrl+V)
// 보통 화면: 지금 고른 항목(보이는 부분)을 복사. 겹치기: 고른 조각을 복사(없으면 목록에서 고른 항목).
async function copyForCompose(cut = false) {
  // 겹치기: 조각 안에서 프레임을 여러 개 골랐으면 그 프레임만 새 조각으로 복사
  const pk = S.compMode && !cut ? composer.pickedFrames() : null;
  if (pk) {
    const L = composer.store.get(pk.c.src);
    const skip = { ...(pk.c.skip || {}) };
    if (L) for (let k = 0; k < L.ms.length; k++) if (!pk.ks.includes(k)) skip[k] = true;
    const clip = JSON.parse(JSON.stringify(pk.c));
    clip.skip = skip;
    clip.repeat = 1;
    S.clip = { type: 'clip', clip, label: `${pk.c.src.label} 프레임 ${frameList(pk.ks)}` };
    toast(`복사했어요: ${S.clip.label} (${pk.ks.length}개) — Ctrl+V 로 재생 위치에 새 조각으로 붙어요`, 'ok', 3000);
    return true;
  }
  // 보통 화면: 타임라인에서 프레임을 여러 개 골랐으면 그 프레임만
  const it0 = S.shown;
  if (!S.compMode && S.fsel && S.fsel.it === it0 && S.fsel.ks.size > 1 && it0 && viewer.anim && !viewer.anim.layout) {
    const parts = await itemParts(it0.id);
    const p = parts[parts.def || 0];
    if (p) {
      const L = await composer.store.load(p.src);
      const n = viewer.anim.count;
      if (L && L.ms.length === n) {
        const skip = {};
        for (let k = 0; k < n; k++) if (!S.fsel.ks.has(k)) skip[k] = true;
        S.clip = { type: 'clip', clip: { src: p.src, skip, x: 0, y: 0, scale: 1, flipX: false, repeat: 1 }, label: `${it0.name} 프레임 ${frameList(S.fsel.ks)}` };
        toast(`복사했어요: ${S.clip.label} (${S.fsel.ks.size}개) — 겹치기에서 Ctrl+V (여기서 Ctrl+V 하면 겹치기가 열려요)`, 'ok', 3500);
        return true;
      }
      toast('이 보기(모든 줄 함께 등)에서는 프레임만 복사할 수 없어서 통째로 복사해요.', 'info', 3500);
    }
  }
  if (S.compMode && composer.sel.clip) {
    const f = composer.findClip();
    if (!f) return false;
    S.clip = { type: 'clip', clip: JSON.parse(JSON.stringify(f.c)), label: f.c.src.label };
    if (cut) composer.removeClip(f.c.id);
    toast(`${cut ? '잘라 냈어요' : '복사했어요'}: 조각 "${S.clip.label}" — 겹치기에서 Ctrl+V 로 붙여요 (재생 위치에)`, 'ok', 3000);
    return true;
  }
  const it = S.sel || S.shown;
  if (!it || !S.pack) return false;
  const parts = await itemParts(it.id);
  if (!parts.length) { toast('이건 겹치기에 붙일 수 없어요 (그림·애니메이션만 돼요)', 'info'); return true; }
  const p = parts[parts.def || 0];
  S.clip = { type: 'src', src: p.src, label: `${it.name} · ${p.label}` };
  toast(`복사했어요: ${S.clip.label} — 겹치기에서 Ctrl+V 로 붙여요`, 'ok', 3000);
  return true;
}
async function pasteToCompose() {
  if (!S.clip) { toast('붙일 게 없어요. 목록·조각을 고르고 Ctrl+C 로 먼저 복사하세요.', 'info', 3000); return; }
  if (!S.compMode) await enterCompose();
  const tr = composer.selTrack();
  const t = composer.curT();
  if (S.clip.type === 'clip') {
    const props = {};
    for (const k of ['x', 'y', 'scale', 'flipX', 'repeat', 'pivot', 'hold', 'skip', 'dur']) if (S.clip.clip[k] !== undefined) props[k] = S.clip.clip[k];
    await composer.addSrc(S.clip.clip.src, { trackId: tr && !tr.locked ? tr.id : null, t, props });
  } else await composer.addSrc(S.clip.src, { trackId: tr && !tr.locked ? tr.id : null, t });
  toast(`붙였어요: ${S.clip.label} (${(t / 1000).toFixed(2)}초${tr ? `, "${tr.name}" 줄` : ', 새 줄'})`, 'ok', 2500);
}

// ------------------------------------------------------------------ 직접 고친 것 기억하기
// S.fixes[팩 이름][파일 경로] = {kind, grid, rowMode, objMerge, t}. 다음에 같은 팩을 열면 자동 판단 대신 이걸 씀.
const saveFixes = debounce(() => api.post('/api/settings', { fixes: S.fixes }).then(r => { S.settings = r.settings; }).catch(e => toast('고친 것 저장 실패: ' + e.message, 'err')), 600);
function storeFix(it) {
  if (!S.pack || !it || !it.main || it.kind === 'variants') return;
  const all = S.fixes || (S.fixes = {});
  const mine = all[S.pack.name] || (all[S.pack.name] = {});
  mine[it.main.p] = { kind: it.kind, grid: it.grid ? { ...it.grid } : null, rowMode: !!it.rowMode, objMerge: it.objMerge ?? null, t: Date.now() };
  const first = !it.fixed;
  it.fixed = true;
  record(it);
  // 직접 고친 칸은 확실한 것으로 (목록의 "칸?" 표시를 뗌)
  if ((it.kind === 'sheet' || it.kind === 'tiles') && (!it.detect || it.detect.confidence < 1)) it.detect = { reason: '직접 고친 칸', confidence: 1 };
  saveFixes();
  if (first) refreshFixSlot(it);
}
// 처음 고친 순간 오른쪽 안내 칸과 목록 표시를 바로 보여 줌 (오른쪽 칸 전체를 다시 그리면 입력하던 칸이 끊겨서 그 자리만)
function refreshFixSlot(it) {
  const owner = (it.variantOf && S.items.find(v => v.id === it.variantOf)) || it;
  const row = document.querySelector(`#list .item[data-id="${owner.id}"]`);
  if (row) row.replaceWith(itemRow(owner));
  const slot = $('#fixSlot');
  if (!slot || S.sel !== owner) return;
  const tpl = owner.kind === 'variants' ? owner.members.find(m => m.fixed) : owner;
  if (tpl) slot.replaceChildren(fixBox(tpl, owner.kind === 'variants' ? owner : null));
}
function forgetFixes(list) {
  const mine = S.pack && (S.fixes || {})[S.pack.name];
  if (!mine) return;
  for (const it of list) { delete mine[it.main.p]; it.fixed = false; }
  if (!Object.keys(mine).length) delete S.fixes[S.pack.name];
  saveFixes();
}
function fixCount() { return S.pack ? Object.keys((S.fixes || {})[S.pack.name] || {}).length : 0; }
// 팩을 열 때: 기억해 둔 것 입히기 → 입힌 개수
function applyFixes(items, masks, pack) {
  const mine = (S.fixes || {})[pack.name];
  if (!mine) return 0;
  let n = 0;
  for (const it of items) {
    const f = it.main && mine[it.main.p];
    if (!f) continue;
    const m = masks.get(it.main.p), w = it.main.w, hh = it.main.h;
    if ((f.kind === 'sheet' || f.kind === 'tiles') && f.grid) {
      it.grid = { ...f.grid };
      it.kind = f.kind;
      it.rowMode = !!f.rowMode;
      if (m) it.frameCount = gridFrames(m, w, hh, { ...it.grid, row: null }).frames.length;
      it.detect = { reason: '직접 고친 칸 (기억해 둔 것)', confidence: 1 };
      if (f.kind === 'sheet' && !['sheet', 'fx', 'ui'].includes(it.group)) { it.group = 'sheet'; it.role = 'anim'; }
      if (f.kind === 'sheet' && it.group === 'ui') it.uiAnim = true;
      if (f.kind === 'tiles' && it.group === 'props') it.group = 'tileset';
    } else if (f.kind === 'objects') {
      it.kind = 'objects';
      it.objMerge = f.objMerge ?? 2;
      it.objects = m ? (findObjects(m, w, hh, { merge: it.objMerge, maxObjects: 20000 }) || null) : null;
      if (!['ui', 'fx'].includes(it.group)) { it.group = 'props'; it.role = null; }
    } else if (f.kind === 'single') {
      if (it.kind === 'objects' && it.group === 'props') it.group = 'sprite';
      it.kind = 'single';
    } else continue;
    it.fixed = true;
    n++;
  }
  return n;
}
// 줄마다 따로(rowMode) 는 자동 판단이 다시 켜므로, 고쳐 둔 값으로 되돌림
function restoreFixedRowModes(items, pack) {
  const mine = (S.fixes || {})[pack.name] || {};
  for (const it of items) {
    const f = it.fixed && mine[it.main.p];
    if (!f || it.kind !== 'sheet') continue;
    it.rowMode = !!f.rowMode;
    if (!it.rowMode) it.sheetRange = { type: 'all' };
  }
}
// 비슷한 파일: 같은 크기 (+ 이름 끝 낱말이 같음: …Press, _run)
const tailWord = stem => { const m = (stem || '').match(/(?:[\s_\-]+([^\s_\-]+)|([A-Z][a-z]+|[a-z]+))$/); return m ? (m[1] || m[2]).toLowerCase() : ''; };
const gridEq = (a, b) => !!a && !!b && ['cellW', 'cellH', 'offX', 'offY', 'gapX', 'gapY', 'cols', 'rows', 'count'].every(k => (a[k] || 0) === (b[k] || 0)) && !!a.skipEmpty === !!b.skipEmpty;
function sameAsFix(x, t) {
  if (x.kind !== t.kind) return false;
  if (t.kind === 'sheet' || t.kind === 'tiles') return gridEq(x.grid, t.grid) && !!x.rowMode === !!t.rowMode;
  if (t.kind === 'objects') return (x.objMerge ?? 2) === (t.objMerge ?? 2);
  return true;
}
function similarOf(tpl, exclude = new Set()) {
  const all = S.rawItems || S.items;
  const size = all.filter(x => x !== tpl && !exclude.has(x) && x.main && x.main.k === 'image' && ['single', 'sheet', 'tiles', 'objects'].includes(x.kind) &&
    x.main.w === tpl.main.w && x.main.h === tpl.main.h && x.main.e === tpl.main.e && !sameAsFix(x, tpl));
  const tw = tailWord(tpl.main.stem);
  const tail = tw ? size.filter(x => tailWord(x.main.stem) === tw) : [];
  return { size, tail, tw };
}
async function applyFixTo(list, tpl) { return undoBatch(() => applyFixTo0(list, tpl)); }
async function applyFixTo0(list, tpl) {
  if (!list.length) return;
  busy(`비슷한 파일 ${list.length}개에 똑같이 하는 중…`, 0);
  let i = 0;
  try {
    for (const x of list) {
      if (tpl.kind === 'sheet' || tpl.kind === 'tiles') {
        x.grid = { ...tpl.grid };
        x.rowMode = !!tpl.rowMode;
        x.sheetRange = { type: 'all' };
        if (x.kind !== tpl.kind) await setKindQuiet(x, tpl.kind);
        else { x._anim = null; if (tpl.kind === 'sheet') await animFor(x); }
        x.detect = { reason: `"${tpl.main.n}" 과 똑같이 (직접 고침)`, confidence: 1 };
      } else if (tpl.kind === 'objects') {
        x.objMerge = tpl.objMerge ?? 2;
        x.objects = null;
        await setKindQuiet(x, 'objects');
      } else await setKindQuiet(x, 'single');
      storeFix(x);
      if (++i % 10 === 0) { busy(`비슷한 파일 ${list.length}개에 똑같이 하는 중… (${i})`, i / list.length); await breathe(); }
    }
  } finally { unbusy(); }
  renderList();
  renderInspector();
  if (S.shown && list.includes(S.shown)) renderCenter(S.variant || S.shown);
  toast(`${list.length}개를 "${tpl.main.n}" 과 똑같이 바꿨어요. 다음에 열어도 그대로예요.`, 'ok', 5000);
}
// 오른쪽 칸: 고친 것 기억 안내 + 비슷한 파일에도 / 자동으로 되돌리기
function fixBox(tpl, group = null) {
  const exclude = new Set(group ? group.members : []);
  const { size, tail, tw } = similarOf(tpl, exclude);
  const what = tpl.kind === 'sheet' ? `시트 칸 ${tpl.grid.cellW}×${tpl.grid.cellH}` : tpl.kind === 'tiles' ? `타일 ${tpl.grid.cellW}×${tpl.grid.cellH}` : tpl.kind === 'objects' ? '오브젝트 모음' : '한 장 그림';
  const box = h('div.fix-box', h('div', h('b', '✎ 직접 고친 것'), ` (${what}) — 다음에 이 팩을 열어도 그대로예요.`));
  const btns = h('div.btn-row');
  if (tail.length) btns.append(h('button.btn.small.primary', { title: tail.slice(0, 12).map(x => x.main.p).join('\n') + (tail.length > 12 ? '\n…' : ''), onclick: () => applyFixTo(tail, tpl) }, `같은 크기 + 이름 끝 "…${tw}" ${tail.length}개에도 똑같이`));
  if (size.length > tail.length) btns.append(h('button.btn.small', { title: size.slice(0, 12).map(x => x.main.p).join('\n') + (size.length > 12 ? '\n…' : ''), onclick: () => applyFixTo(size, tpl) }, `같은 크기(${tpl.main.w}×${tpl.main.h}) ${size.length}개 전부에 똑같이`));
  btns.append(h('button.btn.small', {
    onclick: () => {
      forgetFixes(group ? group.members.filter(m => m.fixed) : [tpl]);
      if (confirm('기억해 둔 것을 지웠어요. 자동 판단으로 돌아가려면 팩을 다시 열어야 해요. 지금 다시 열까요?')) openPath(S.pack.source);
      else renderInspector();
    },
  }, '자동으로 되돌리기'));
  box.append(btns);
  if (!tail.length && !size.length) box.append(h('div.note', '같은 크기의 다른 파일은 이미 똑같거나 없어요.'));
  return box;
}

// ------------------------------------------------------------------ 고르기
async function select(it) {
  S.sel = it;
  if (S.items.includes(it) && !['sheet', 'sequence', 'aseprite'].includes(it.group)) {
    const fk = it.group + '|' + (listFolder(it) || '(맨 위)');
    if (!document.querySelector(`#list .item[data-id="${it.id}"]`)) { S.folderState.set(fk, false); S.closed.delete(it.group); renderList(); }
  }
  $$('#list .item').forEach(el => el.classList.toggle('sel', el.dataset.id === it.id));
  const el = document.querySelector(`#list .item[data-id="${it.id}"]`);
  if (el) el.scrollIntoView({ block: 'nearest' });
  renderInspector();
  if (S.compMode) return; // 겹치기 중: 가운데는 겹친 모습 그대로, 오른쪽에 "넣기"
  await renderCenter(it);
}

// 오른쪽은 팩 요약, 가운데는 (아직 아무것도 안 보이면) 첫 애니메이션을 미리 보여 줌
function showPackSummary() {
  if (S.compMode) { S.sel = null; $$('#list .item').forEach(el => el.classList.remove('sel')); renderInspector(); return; }
  S.sel = null;
  $$('#list .item').forEach(el => el.classList.remove('sel'));
  const anim = i => ['sheet', 'sequence', 'aseprite'].includes(i.kind) && !['ui', 'preview'].includes(i.group) && !i.part;
  const first = S.shown && S.items.includes(S.shown) ? null :
    (S.items.find(i => anim(i) && !i.atlas) || S.items.find(anim) || S.items.find(i => ['single', 'tiles', 'gif'].includes(i.kind)));
  if (first) {
    renderCenter(first);
  } else if (!S.shown) {
    $('#viewWrap').classList.add('hidden');
    $('#otherView').classList.add('hidden');
  }
  renderInspector();
}

// ------------------------------------------------------------------ 가운데
function showViewParts({ seg = false, transport = false, film = false, fileTiming = false, range = false }) {
  $('#viewWrap').classList.remove('hidden');
  $('#otherView').classList.add('hidden');
  $('#empty').classList.add('hidden');
  $('#segMode').classList.toggle('hidden', !seg);
  $('#transport').classList.toggle('hidden', !transport);
  $('#film').classList.toggle('hidden', !film);
  $('#tFileTimingWrap').classList.toggle('hidden', !fileTiming);
  $('#tRange').classList.toggle('hidden', !range);
  $('#rowBar').classList.add('hidden');
  // 보기 버튼 이름은 기본값으로 (오브젝트 모음에서 바꿔 씀)
  const [bA, bS] = [$('#segMode button[data-mode="anim"]'), $('#segMode button[data-mode="sheet"]')];
  bA.textContent = '애니메이션'; bA.title = '프레임을 하나씩 보며 재생';
  bS.textContent = '시트 전체'; bS.title = '시트 전체와 칸 나눔 보기';
  viewer.onDblFrame = null;
  viewer.resize();
}

async function renderCenter(it) {
  if (S.compMode) return;
  if (it.kind === 'variants') return renderVariant(it);
  S.variant = null;
  return renderCenterItem(it);
}

// 색·상태 묶음 보기: 하나만 / 색 모두 / 상태 모두 / 전부 (격자로 나란히 같이 재생)
async function renderVariant(v) {
  S.variant = v;
  const allIdx = v.cur.map((c, i) => (c === '*' ? i : -1)).filter(i => i >= 0);
  if (!allIdx.length) {
    const m = memberOf(v, v.cur) || defMember(v);
    await renderCenterItem(m);
    if (S.variant === v) renderVariantBar(v);
    if (S.inspTab === 'edit' && S.sel === v) renderInspector();
    return;
  }
  const tok = ++S.viewTok;
  S.shown = v;
  viewer.stop();
  // "모두"인 축들의 모든 조합 (나머지 축은 고른 값 그대로)
  let combos = [v.cur.slice()];
  for (const i of allIdx) {
    const next = [];
    for (const c of combos) for (const val of v.axes[i].values) { const x = c.slice(); x[i] = val; next.push(x); }
    combos = next;
  }
  if (combos.length > 64) { toast(`한꺼번에 ${combos.length}개는 너무 많아서 앞의 64개만 보여 줘요`); combos = combos.slice(0, 64); }
  const cells = [];
  for (const c of combos) {
    const m = memberOf(v, c);
    if (!m) { cells.push(null); continue; }
    try { cells.push({ anim: await memberAnim(m), label: allIdx.map(i => valLabel(c[i])).join(' · ') }); } catch { cells.push(null); }
  }
  if (tok !== S.viewTok || !cells.some(Boolean)) return;
  // 모두인 축이 2개 이상이면 마지막 축이 가로, 나머지가 세로
  let cols;
  if (allIdx.length >= 2) cols = v.axes[allIdx[allIdx.length - 1]].values.length;
  else { const n = cells.length; cols = n <= 4 ? n : Math.ceil(Math.sqrt(n)); }
  const anim = new GridAnim(cells, cols);
  showViewParts({ transport: true, film: true });
  viewer.fps = v.fps || 12;
  $('#tFps').value = Math.min(60, viewer.fps);
  $('#tFpsN').value = viewer.fps;
  viewer.setContent({ anim, mode: 'anim' });
  buildFilm(anim, tok);
  renderVariantBar(v);
  updateTransport();
  updateVInfo();
  if ($('#tAuto').checked && viewer.count() > 1) viewer.play();
}

function setVariantCur(v, i, val) {
  v.cur[i] = val;
  renderVariant(v);
  if (S.sel === v) renderInspector();
}

function renderVariantBar(v) {
  const bar = $('#rowBar');
  bar.textContent = '';
  const chip = (label, on, onclick, thumbOf = null, title = '') => {
    const c = h('div.chip' + (thumbOf ? '' : '.text') + (on ? '.on' : ''), { onclick, title });
    if (thumbOf) {
      const cv = h('canvas', { width: THUMB, height: THUMB });
      c.append(cv);
      makeThumb(thumbOf).then(t => { if (t) cv.getContext('2d').drawImage(t, 0, 0); });
    }
    c.append(label);
    bar.append(c);
  };
  v.axes.forEach((a, i) => {
    if (i > 0) bar.append(h('span.sep'));
    bar.append(h('span.lbl', a.label));
    chip('모두', v.cur[i] === '*', () => setVariantCur(v, i, '*'), null, `${a.label}을(를) 모두 나란히 같이 보기`);
    // 첫 번째 축(보통 색·종류)은 작은 그림을 붙인다
    for (const val of a.values) {
      let thumbOf = null;
      if (i === 0 && a.values.length <= 12) {
        const want = v.cur.map((c, k) => (k === i ? val : c === '*' ? v.axes[k].values[0] : c));
        thumbOf = memberOf(v, want) || v.members.find(m => m.vVals[i] === val);
      }
      chip(valLabel(val), v.cur[i] === val, () => setVariantCur(v, i, val), thumbOf);
    }
  });
  bar.classList.toggle('hidden', !bar.children.length);
  viewer.resize();
}

async function renderCenterItem(it) {
  const tok = ++S.viewTok;
  S.shown = it;
  viewer.stop();
  const isImg = ['sheet', 'tiles', 'single', 'sequence', 'aseprite', 'gif', 'objects'].includes(it.kind);
  if (!isImg) { renderOther(it); return; }
  try {
    if (it.kind === 'objects') {
      // 오브젝트 모음: 기본은 "시트 전체"에 번호 상자, "애니메이션" 쪽은 하나씩 크게 (필름 줄에서 고르기)
      const anim = await animFor(it);
      if (tok !== S.viewTok) return;
      const mode = S.viewMode[it.id] || 'sheet';
      showViewParts({ seg: true, transport: true, film: true });
      const [bA, bS] = [$('#segMode button[data-mode="anim"]'), $('#segMode button[data-mode="sheet"]')];
      bA.textContent = '하나씩 크게'; bA.title = '고른 오브젝트 하나를 크게 (← → 로 넘기기)';
      bS.textContent = '전체'; bS.title = '시트 전체에 번호 상자 (상자를 두 번 누르면 그 오브젝트를 크게)';
      viewer.onDblFrame = () => $('#segMode button[data-mode="anim"]').click();
      $$('#segMode button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
      viewer.fps = 2; // 재생하면 오브젝트를 천천히 하나씩 넘겨 봄
      $('#tFps').value = 2;
      $('#tFpsN').value = 2;
      viewer.setContent({ anim, image: anim.img, cells: anim.cells, frames: anim.frames, mode });
      buildFilm(anim, tok);
      updateTransport();
      updateVInfo();
      return;
    }
    if (it.kind === 'single') {
      const img = await getRGBA(S.pack.id, it.main.p);
      if (tok !== S.viewTok) return;
      showViewParts({});
      const ed = editedImage(it, img);
      viewer.setContent({ image: ed, mode: 'sheet', keepView: S._keepSingleView === it });
      S._keepSingleView = null;
      $('#vInfo').textContent = `${img.w}×${img.h}` + (ed !== img ? ` · 효과 넣은 모습 ${ed.w}×${ed.h}` : '');
      return;
    }
    if (it.kind === 'tiles') {
      const anim = await animFor(it);
      if (tok !== S.viewTok) return;
      showViewParts({});
      viewer.setContent({ image: anim.img, cells: anim.cells, frames: anim.frames, mode: 'sheet' });
      $('#vInfo').textContent = `${anim.img.w}×${anim.img.h} · 타일 ${anim.w}×${anim.h} · ${anim.cols}×${anim.rows}칸`;
      return;
    }
    const anim = await animFor(it);
    if (tok !== S.viewTok) return;
    const isSheet = it.kind === 'sheet';
    const atlas = isSheet && it._atlas && it._atlas.frames.length;
    const defMode = it.group === 'ui' && !it.uiAnim ? 'sheet' : 'anim';
    const mode = isSheet ? (S.viewMode[it.id] || defMode) : 'anim';
    const sheetRanges = isSheet && (atlas ? it._atlas.tags.length > 0 : anim.rows >= 2);
    showViewParts({ seg: isSheet && !atlas, transport: true, film: true, fileTiming: ['aseprite', 'gif'].includes(it.kind) || !!atlas, range: it.kind === 'aseprite' || sheetRanges });
    $$('#segMode button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
    viewer.fps = it.fps || 12;
    $('#tFps').value = Math.min(60, viewer.fps);
    $('#tFpsN').value = viewer.fps;
    viewer.useFileTiming = $('#tFileTiming').checked;
    if (it.kind === 'aseprite' || sheetRanges) fillRangeSelect(it);
    viewer.setContent({ anim, image: isSheet && !atlas ? anim.img : null, cells: isSheet && !atlas ? anim.cells : null, frames: isSheet && !atlas ? anim.frames : null, mode });
    buildFilm(anim, tok);
    renderRowBar(it);
    updateTransport();
    updateVInfo();
    // 고르면 바로 재생
    if ($('#tAuto').checked && viewer.count() > 1) viewer.play();
  } catch (e) {
    console.error(e);
    if (tok !== S.viewTok) return;
    renderOther(it, '미리보기를 못 만들었어요: ' + e.message);
  }
}

function updateVInfo() {
  const it = S.shown;
  const a = viewer.anim;
  let t = '';
  if (a) t = `프레임 ${a.w}×${a.h}`;
  if (it && it.kind === 'sheet' && a && a.img) t += ` · 시트 ${a.img.w}×${a.img.h}` + (a.cols ? ` · ${a.cols}×${a.rows}칸` : ' · 아틀라스');
  if (it && it.kind === 'objects' && a && a.boxes) {
    const b = a.boxes[viewer.frame];
    const k = viewer.mode === 'anim' ? a.scaleOf(viewer.frame) : 1;
    t = `${a.img.w}×${a.img.h} · 오브젝트 ${a.count}개` + (b ? ` · ${viewer.frame + 1}번 ${b.w}×${b.h} (x ${b.x}, y ${b.y})` : '') + (k > 1 ? ` · ${k}배로 키워 보는 중` : '');
    if (viewer.hoverPos) t += ` · 픽셀 (${viewer.hoverPos.x}, ${viewer.hoverPos.y})`;
  }
  if (viewer.hoverPos) t += ` · 픽셀 (${viewer.hoverPos.x}, ${viewer.hoverPos.y})`;
  $('#vInfo').textContent = t;
}

function fillRangeSelect(it) {
  const sel = $('#tRange');
  sel.textContent = '';
  if (it.kind === 'sheet') {
    const a = it._anim;
    const r = it.sheetRange || { type: 'all' };
    if (it._atlas && it._atlas.frames.length) {
      sel.append(h('option', { value: 'all' }, `전체 (${it._atlas.frames.length}프레임)`));
      it._atlas.tags.forEach((t, i) => sel.append(h('option', { value: 'tag:' + i }, `태그: ${t.name} (${t.from + 1}–${t.to + 1})`)));
    } else if (a) {
      sel.append(h('option', { value: 'all' }, `차례대로 전부 (${a.totalCount}프레임)`));
      if (a.rows >= 2) sel.append(h('option', { value: 'allrows' }, '모든 줄 함께 (색·종류 비교)'));
      for (let i = 0; i < a.rows; i++) {
        const n = a.cells.filter(c => c.row === i && !c.empty).length;
        if (!n) continue;
        sel.append(h('option', { value: 'row:' + i }, `줄 ${i + 1} (${n}프레임)`));
      }
    }
    sel.value = ['all', 'allrows'].includes(r.type) ? r.type : `${r.type}:${r.index}`;
    renderRowBar(it);
    return;
  }
  const doc = it._anim && it._anim.doc;
  if (!doc) return;
  sel.append(h('option', { value: 'all' }, `전체 (${doc.count}프레임)`));
  doc.tags.forEach((t, i) => sel.append(h('option', { value: 'tag:' + i }, `태그: ${t.name} (${t.from + 1}–${t.to + 1})`)));
  (it._ranges || []).forEach(r => {
    if (r.frames.length && (doc.tags.length || it._ranges.length > 1)) sel.append(h('option', { value: 'layer:' + r.index }, `레이어: ${r.name} (${r.from + 1}–${r.to + 1})`));
  });
  const r = it.aseRange || { type: 'all' };
  sel.value = r.type === 'all' ? 'all' : `${r.type}:${r.index}`;
}

// 미리보기 아래 "색·줄 / 태그 고르기" 버튼 줄
function renderRowBar(it) {
  if (S.variant) { renderVariantBar(S.variant); return; }
  const bar = $('#rowBar');
  bar.textContent = '';
  const chips = [];
  const chip = (label, on, onclick, thumb = null, title = '') => {
    const c = h('div.chip' + (thumb ? '' : '.text') + (on ? '.on' : ''), { onclick, title }, thumb ? h('img', { src: thumb, alt: '' }) : null, label);
    chips.push(c);
    return c;
  };
  if (it && it.kind === 'sheet' && !(it._atlas && it._atlas.frames.length) && it._anim && it._anim.rows >= 2 && (it.group !== 'ui' || it.rowMode)) {
    const a = it._anim;
    const r = it.sheetRange || { type: 'all' };
    const variants = it.rowInfo && it.rowInfo.variants;
    const key = JSON.stringify(it.grid);
    if (it._rowThumbKey !== key) {
      it._rowThumbs = {};
      for (let i = 0; i < a.rows; i++) {
        const cells = a.cells.filter(c => c.row === i && !c.empty);
        if (!cells.length) continue;
        const mid = cells[Math.floor(cells.length / 2)];
        it._rowThumbs[i] = thumbURL(a.img.data, a.img.w, a.img.h, mid, 28);
      }
      it._rowThumbKey = key;
    }
    bar.append(h('span.lbl', variants ? '색 고르기' : '줄 고르기'));
    chip('모두 함께', r.type === 'allrows', () => setSheetRange(it, { type: 'allrows' }), null, '모든 줄을 나란히 놓고 같이 재생');
    for (let i = 0; i < a.rows; i++) {
      if (!it._rowThumbs[i]) continue;
      chip(variants ? `색 ${i + 1}` : `줄 ${i + 1}`, r.type === 'row' && r.index === i, () => setSheetRange(it, { type: 'row', index: i }), it._rowThumbs[i]);
    }
    chip('차례대로 전부', r.type === 'all', () => setSheetRange(it, { type: 'all' }), null, '시트 칸을 읽는 순서대로 한 줄로 이어서 재생');
  } else if (it && it.kind === 'sheet' && it._atlas && it._atlas.tags.length) {
    const r = it.sheetRange || { type: 'all' };
    bar.append(h('span.lbl', '태그 고르기'));
    chip('전체', r.type === 'all', () => setSheetRange(it, { type: 'all' }));
    it._atlas.tags.forEach((t, i) => chip(t.name, r.type === 'tag' && r.index === i, () => setSheetRange(it, { type: 'tag', index: i })));
  } else if (it && it.kind === 'aseprite' && it._anim && it._anim.doc) {
    const doc = it._anim.doc;
    const r = it.aseRange || { type: 'all' };
    // 레이어 버튼은 "레이어마다 다른 동작"인 파일에서만 (겹치는 레이어는 눈 모양으로 켜고 끄면 됨)
    const layerParts = doc.looksLayerPerAction() ? (it._ranges || []).filter(x => x.frames.length) : [];
    if (doc.tags.length || layerParts.length > 1) {
      bar.append(h('span.lbl', '부분 고르기'));
      chip('전체', r.type === 'all', () => setAseRange(it, { type: 'all' }));
      doc.tags.forEach((t, i) => chip('태그: ' + t.name, r.type === 'tag' && r.index === i, () => setAseRange(it, { type: 'tag', index: i })));
      if (layerParts.length > 1) layerParts.forEach(x => chip('레이어: ' + x.name, r.type === 'layer' && r.index === x.index, () => setAseRange(it, { type: 'layer', index: x.index })));
    }
  }
  chips.forEach(c => bar.append(c));
  bar.classList.toggle('hidden', !chips.length);
  viewer.resize();
}

async function rebuildAnim(it, keepFrame = false) {
  const old = viewer.frame;
  if (it.kind === 'aseprite') {
    const doc = await getAseDoc(it);
    it._anim = new AseAnim(doc, aseRangeFrames(it, doc), it.aseVis);
  } else if (it.kind === 'sheet' && it._atlas && it._atlas.frames.length) {
    const img = await getRGBA(S.pack.id, it.main.p);
    it._anim = new AtlasAnim(img, it._atlas.frames, sheetPick(it).tag);
  } else if (it.kind === 'sheet') {
    // 칸을 바꿔서 줄 수가 줄었으면 범위를 되돌린다
    const img = await getRGBA(S.pack.id, it.main.p);
    const probe = new SheetAnim(img, it.grid, null);
    const p = sheetPick(it);
    if ((p.row !== null && p.row >= probe.rows) || (p.allrows && probe.rows < 2)) it.sheetRange = { type: 'all' };
    it._anim = null;
    await animFor(it);
  } else if (it.kind === 'tiles') {
    if (it._anim && it._anim.setGrid) it._anim.setGrid(it.grid, null);
    it.frameCount = it._anim.totalCount;
  }
  ensureWrap(it);
  if (S.shown !== it) return;
  if (it.kind === 'sheet') {
    const multi = it._atlas && it._atlas.frames.length ? it._atlas.tags.length > 0 : it._anim.rows >= 2;
    $('#tRange').classList.toggle('hidden', !multi);
    if (multi) fillRangeSelect(it);
  }
  const a = it._anim;
  if (it.kind === 'tiles') {
    viewer.setContent({ image: a.img, cells: a.cells, frames: a.frames, mode: 'sheet', keepView: true });
    $('#vInfo').textContent = `${a.img.w}×${a.img.h} · 타일 ${a.w}×${a.h} · ${a.cols}×${a.rows}칸`;
  } else {
    viewer.updateAnim(a, a.cells || null, a.cells ? a.frames : null);
    if (keepFrame) viewer.setFrame(Math.min(old, a.count - 1));
    buildFilm(a, S.viewTok);
  }
  updateTransport();
  updateVInfo();
  const row = document.querySelector(`#list .item[data-id="${it.id}"] .meta`);
  if (row) row.textContent = itemMeta(it);
}

// 아래 타임라인: 프레임 칸 너비 = 그 프레임 시간. 칸 오른쪽 끝을 끌면 시간이 바뀐다.
function frameMs(anim, k) {
  const c = anim.customDuration ? anim.customDuration(k) : null;
  if (c) return c;
  if (viewer.useFileTiming) { const d = anim.duration(k); if (d) return d; }
  return 1000 / Math.max(0.5, viewer.fps);
}
function buildFilm(anim, tok) {
  const it = S.shown;
  if (it && EDIT_KINDS.includes(it.kind) && !anim.layout && anim.srcIndex) return buildTimeline(anim, tok, it);
  buildStrip(anim, tok);
}
function buildTimeline(anim, tok, it) {
  // 시간 막대: 위 눈금자(초) + 프레임 칸을 틈 없이 이어 붙임. 칸 너비 = 그 프레임 시간 (길면 긴 칸)
  const film = $('#film');
  film.textContent = '';
  film.classList.remove('timeline');
  film.classList.add('timeline2');
  const n = Math.min(anim.count, 600);
  const sc = S.tlScale || 0.6; // 1ms 당 화면 픽셀
  const ms = [...Array(n).keys()].map(k => frameMs(anim, k));
  const starts = [0];
  for (const d of ms) starts.push(starts[starts.length - 1] + d);
  const total = starts[n];
  S._tl = { starts, sc };
  const zoom = f => { S.tlScale = Math.max(0.05, Math.min(6, sc * f)); buildFilm(it._anim || anim, S.viewTok); };
  film.append(h('div.tl-head',
    h('b', `총 ${(total / 1000).toFixed(2)}초`), h('span.muted', ` · ${n}프레임 · 칸 길이 = 시간 (칸 오른쪽 끝을 끌면 바뀌어요, 우클릭 = 메뉴)`),
    h('span.tl-zoom', h('button.btn.small', { title: '타임라인 좁게', onclick: () => zoom(1 / 1.5) }, '−'), h('button.btn.small', { title: '타임라인 넓게', onclick: () => zoom(1.5) }, '+'))));
  const W = Math.ceil(total * sc) + 40;
  const body = h('div.tl2-body');
  const inner = h('div.tl2-inner', { style: { width: W + 'px' } });
  body.append(inner);
  film.append(body);
  // 눈금자 (누르거나 끌면 그 시각 프레임으로)
  const ruler = h('div.tl2-ruler');
  const step = [10, 20, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(x => x * sc >= 56) || 5000;
  for (let t = 0; t <= total + step; t += step) ruler.append(h('span.cp-tick', { style: { left: (t * sc) + 'px' } }, t % 1000 === 0 ? `${t / 1000}초` : (t / 1000).toFixed(t % 100 ? 2 : 1)));
  const frameAtT = t => { let k = 0; while (k + 1 < n && starts[k + 1] <= t) k++; return k; };
  const seekX = ev => { const b = ruler.getBoundingClientRect(); viewer.stop(); viewer.setFrame(frameAtT(Math.max(0, (ev.clientX - b.left) / sc))); };
  ruler.addEventListener('pointerdown', ev => {
    ruler.setPointerCapture(ev.pointerId);
    seekX(ev);
    const mv = e2 => seekX(e2);
    const up = () => { ruler.removeEventListener('pointermove', mv); ruler.removeEventListener('pointerup', up); };
    ruler.addEventListener('pointermove', mv);
    ruler.addEventListener('pointerup', up);
  });
  inner.append(ruler);
  const track = h('div.tl2-track');
  inner.append(track);
  const thumbH = 34;
  for (let k = 0; k < n; k++) {
    const w = ms[k] * sc;
    const src = anim.srcIndex(k);
    const timed = !!(it.edit && it.edit.dur && it.edit.dur[src]);
    const label = h('span.tl-ms', `${Math.round(ms[k])}ms`);
    const fr = h('div.fr' + (timed ? '.timed' : ''), {
      style: { left: (starts[k] * sc) + 'px', width: Math.max(1, w) + 'px' },
      title: `${k + 1}번 프레임 · ${Math.round(ms[k])}ms · 시작 ${(starts[k] / 1000).toFixed(2)}초${timed ? ' (고침)' : ''}`,
      onclick: ev => { viewer.stop(); viewer.setFrame(k); frameClick(it, k, ev); },
      oncontextmenu: ev => { viewer.stop(); viewer.setFrame(k); frameMenu(ev, it, k); },
    });
    if (w >= 10 && n <= 400) {
      const s2 = Math.min(thumbH / anim.h, (w - 4) / anim.w);
      if (s2 > 0) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(anim.w * s2)); c.height = Math.max(1, Math.round(anim.h * s2));
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = false;
        g.drawImage(anim.canvas(k), 0, 0, c.width, c.height);
        fr.append(c);
      }
    }
    if (w >= 46) fr.append(h('div.tl-foot', h('span.tl-no', k + 1), label));
    else if (w >= 14) fr.append(h('div.tl-foot', h('span.tl-no', k + 1)));
    // 오른쪽 끝 손잡이: 끌어서 시간 바꾸기 (10ms 단위)
    const grip = h('div.tl-grip', { title: '끌어서 이 프레임 시간 바꾸기' });
    grip.addEventListener('pointerdown', ev => {
      ev.preventDefault(); ev.stopPropagation();
      grip.setPointerCapture(ev.pointerId);
      const x0 = ev.clientX, w0 = fr.getBoundingClientRect().width;
      let v = Math.round(ms[k]);
      const move = e2 => {
        v = Math.max(10, Math.round((w0 + e2.clientX - x0) / sc / 10) * 10);
        fr.style.width = Math.max(1, v * sc) + 'px';
        label.textContent = `${v}ms`;
        fr.dataset.tip = `${v}ms`;
      };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        delete fr.dataset.tip;
        if (v !== Math.round(ms[k])) { editOf(it).dur[src] = v; refreshEdit(it); fillTimeBox(it); }
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
    });
    grip.addEventListener('click', e2 => e2.stopPropagation());
    fr.append(grip);
    if (k === viewer.frame) fr.classList.add('on');
    track.append(fr);
  }
  inner.append(h('div.tl2-playhead', { style: { left: ((starts[Math.min(viewer.frame, n - 1)] || 0) * sc) + 'px' } }));
  // 고른 프레임 표시 (다른 항목이면 고르기를 풂)
  if (S.fsel && (S.fsel.it !== it || S.fsel.n !== anim.count)) S.fsel = null;
  paintFrameSel();
  markTimelineHits();
  if (anim.count > n) inner.append(h('div.muted', { style: { position: 'absolute', left: (W - 36) + 'px', top: '24px' } }, `… 외 ${anim.count - n}개`));
}
// 보통 타임라인 프레임 고르기: 그냥 누르면 하나, Shift = 앞에 누른 데서 여기까지, Ctrl = 하나씩 넣고 빼기
function frameClick(it, k, ev) {
  const n = (it._anim || viewer.anim).count;
  const old = S.fsel && S.fsel.it === it ? S.fsel : null;
  let ks;
  if (ev.shiftKey && old) { const a = old.anchor, lo = Math.min(a, k), hi = Math.max(a, k); ks = new Set([...Array(hi - lo + 1).keys()].map(i => lo + i)); }
  else if ((ev.ctrlKey || ev.metaKey) && old) { ks = new Set(old.ks); if (ks.has(k) && ks.size > 1) ks.delete(k); else ks.add(k); }
  else ks = new Set([k]);
  S.fsel = { it, n, ks, anchor: ev.shiftKey && old ? old.anchor : k };
  paintFrameSel();
}
function paintFrameSel() {
  const film = $('#film');
  const many = S.fsel && S.fsel.ks.size > 1;
  film.querySelectorAll('.fr').forEach((e, k) => e.classList.toggle('pick', !!many && S.fsel.ks.has(k)));
  const head = film.querySelector('.tl-head');
  if (!head) return;
  let note = head.querySelector('.tl-pick');
  if (!many) { if (note) note.remove(); return; }
  if (!note) { note = h('span.tl-pick'); head.append(note); }
  note.textContent = ` · 고른 프레임 ${S.fsel.ks.size}개 (${frameList(S.fsel.ks)}) — Ctrl+C 복사 → 겹치기에서 Ctrl+V`;
}

function buildStrip(anim, tok) {
  const film = $('#film');
  film.textContent = '';
  film.classList.remove('timeline', 'timeline2');
  S._tl = null;
  const n = Math.min(anim.count, 300);
  let i = 0;
  const step = () => {
    if (tok !== S.viewTok) return;
    const end = Math.min(n, i + 12);
    for (; i < end; i++) {
      const c = document.createElement('canvas');
      c.width = anim.w; c.height = anim.h;
      c.getContext('2d').drawImage(anim.canvas(i), 0, 0);
      const k = i;
      const fr = h('div.fr', { onclick: () => { viewer.stop(); viewer.setFrame(k); }, oncontextmenu: ev => { viewer.stop(); viewer.setFrame(k); frameMenu(ev, S.shown, k); } }, c, h('span', k + 1));
      if (S.shown && S.shown.edit && S.shown.edit.dur && anim.srcIndex && S.shown.edit.dur[anim.srcIndex(k)]) fr.classList.add('timed');
      if (k === viewer.frame) fr.classList.add('on');
      film.append(fr);
    }
    if (i < n) requestAnimationFrame(step);
    else if (anim.count > n) film.append(h('div.muted', { style: { alignSelf: 'center', padding: '0 10px' } }, `… 외 ${anim.count - n}개`));
  };
  step();
}

function updateTransport() {
  const n = viewer.count();
  $('#tFrame').textContent = `${n ? viewer.frame + 1 : 0} / ${n}`;
  const sc = $('#tScrub');
  sc.max = Math.max(0, n - 1);
  sc.value = viewer.frame;
  $('#tPlay').textContent = viewer.playing ? '❚❚' : '▶';
  const film = $('#film');
  const on = film.querySelector('.fr.on');
  if (on) on.classList.remove('on');
  const cur = film.querySelectorAll('.fr')[viewer.frame];
  if (cur && cur.classList) {
    cur.classList.add('on');
    if (!viewer.playing || n < 60) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // 시간 막대의 재생 위치 선
  const ph = film.querySelector('.tl2-playhead');
  if (ph && S._tl) ph.style.left = ((S._tl.starts[viewer.frame] || 0) * S._tl.sc) + 'px';
}

function onViewerEvent(what) {
  if (S.compMode && (what === 'frame' || what === 'play' || what === 'content')) composer.onFrame();
  if (!S.compMode && (what === 'frame' || what === 'content') && S.inspTab === 'hit') { S.hitSel = -1; if (!viewer.playing) refreshHitPanel(); }
  if (what === 'content') { hitMode(); setTimeout(markTimelineHits, 0); }
  if (what === 'frame' || what === 'play' || what === 'content') updateTransport();
  if (what === 'frame' && S.shown && S.shown.kind === 'objects') updateVInfo();
  if (what === 'zoom') {
    const z = viewer.zoom;
    $('#zLabel').textContent = z >= 1 ? `×${z}` : `1/${Math.round(1 / z)}`;
  }
  if (what === 'hover' || what === 'hover-out') updateVInfo();
}

function renderOther(it, err = null) {
  viewer.stop();
  $('#viewWrap').classList.add('hidden');
  $('#empty').classList.add('hidden');
  const box = $('#otherView');
  box.classList.remove('hidden');
  box.textContent = '';
  const f = it.main;
  const url = api.fileURL(S.pack.id, f.p);
  if (err) box.append(h('div.lic-warn', { style: { marginBottom: '12px' } }, err));
  if (it.kind === 'doc') {
    box.append(h('h2', f.n), h('div.path', f.p, ' · ', ROLE_LABEL[f.role] || '문서'));
    const d = (S.pack.docs || []).find(x => x.p === f.p);
    if (f.e === '.pdf') box.append(h('iframe.doc-frame', { src: url }));
    else {
      if (f.url) box.append(h('p', h('a.link', { href: f.url, target: '_blank', rel: 'noopener' }, f.url)));
      box.append(h('div.doc-text', (d && d.text) || '(글자가 없거나 읽을 수 없는 문서예요)'));
    }
    return;
  }
  if (it.kind === 'audio') {
    const card = h('div.audio-card', h('h2', f.n), h('div.path', f.p, ' · ', fmtBytes(f.s)));
    const au = h('audio', { controls: true, src: url, preload: 'auto' });
    const cv = h('canvas', { width: 1600, height: 280 });
    const info = h('div.muted');
    card.append(cv, au, info);
    box.append(card);
    if (/\.(mid|midi|xm|mod|it|s3m)$/i.test(f.e)) { info.textContent = '이 형식(MIDI/트래커)은 브라우저에서 재생이 안 될 수 있어요.'; return; }
    drawWave(url, cv, info);
    return;
  }
  if (it.kind === 'font') {
    const card = h('div', h('h2', f.n), h('div.path', f.p));
    box.append(card);
    if (['.ttf', '.otf', '.woff', '.woff2'].includes(f.e)) {
      const fam = 'pv_' + it.id;
      const ff = new FontFace(fam, `url(${url})`);
      const input = h('input', { value: 'The quick brown fox 0123456789 가나다라 ★', style: { width: '100%', marginTop: '10px' } });
      const sample = h('div.font-sample');
      const draw = () => {
        sample.textContent = '';
        [8, 12, 16, 24, 32, 48, 64].forEach(s => sample.append(h('div', { style: { fontFamily: fam, fontSize: s + 'px' } }, h('span.muted', { style: { fontFamily: 'Segoe UI', fontSize: '11px', marginRight: '10px' } }, s + 'px'), input.value)));
      };
      input.addEventListener('input', draw);
      card.append(input, sample);
      ff.load().then(x => { document.fonts.add(x); draw(); }).catch(e => sample.append(h('div.lic-warn', '폰트를 못 불러왔어요: ' + e.message)));
      draw();
    } else {
      card.append(h('p.note', '비트맵 폰트(글자 그림 + 위치 정보) 파일이에요. 그림 페이지는 함께 내보내요.'));
      (it.pages || []).forEach(p => card.append(h('img', { src: api.fileURL(S.pack.id, p), style: { imageRendering: 'pixelated', maxWidth: '100%', background: '#000', marginTop: '10px', zoom: 2 } })));
      api.get('/api/text', { pack: S.pack.id, path: f.p }).then(r => card.append(h('div.doc-text', { style: { marginTop: '12px' } }, r.text.slice(0, 4000)))).catch(() => {});
    }
    return;
  }
  const card = h('div.info-card', h('h2', f.n), h('div.path', f.p, ' · ', fmtBytes(f.s)),
    h('p', OTHER_EXPLAIN[f.e] || '미리보기를 지원하지 않는 파일이에요. 그대로 복사해서 내보내요.'),
    h('div.btn-row', h('button.btn', { onclick: () => api.post('/api/reveal', { pack: S.pack.id, rel: f.p }).catch(e => toast(e.message, 'err')) }, '탐색기에서 보기')));
  box.append(card);
  if (['data', 'other'].includes(it.kind) && f.s < 2e6 && /\.(json|xml|tsx|tmx|txt|csv|atlas|plist|yaml|yml|ini|cfg|fnt|gpl|hex|ldtk)$/i.test(f.e)) {
    api.get('/api/text', { pack: S.pack.id, path: f.p }).then(r => box.append(h('div.doc-text', { style: { marginTop: '14px' } }, r.text.slice(0, 20000)))).catch(() => {});
  }
}

async function drawWave(url, cv, info) {
  try {
    const buf = await (await fetch(url)).arrayBuffer();
    const ac = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 2, 44100);
    const audio = await ac.decodeAudioData(buf);
    const data = audio.getChannelData(0);
    const g = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    g.fillStyle = '#0f1014'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#4fc3f7';
    const step = Math.max(1, Math.floor(data.length / W));
    for (let x = 0; x < W; x++) {
      let mn = 1, mx = -1;
      for (let i = x * step; i < Math.min(data.length, (x + 1) * step); i++) { const v = data[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
      g.fillRect(x, (1 - mx) * H / 2, 1, Math.max(1, (mx - mn) * H / 2));
    }
    info.textContent = `길이 ${audio.duration.toFixed(2)}초 · ${audio.sampleRate}Hz · ${audio.numberOfChannels}채널`;
  } catch (e) { info.textContent = '소리 모양을 못 그렸어요 (재생은 될 수도 있어요).'; }
}

// ------------------------------------------------------------------ 오른쪽
// 오른쪽 칸 위 탭: "정보" | "시간·효과" (애니메이션) / "효과" (한 장 그림). 묶음이면 지금 보는 파일을 고침.
function editTarget() {
  if (!S.sel) return null;
  const t = S.sel.kind === 'variants' ? (S.shown && S.shown.variantOf === S.sel.id ? S.shown : defMember(S.sel)) : S.sel;
  return t && (EDIT_KINDS.includes(t.kind) || t.kind === 'single') ? t : null;
}
function renderInspector() {
  const box = $('#inspector');
  box.textContent = '';
  if (S.compMode) { box.append(...composer.panel(compAddCard(S.sel))); return; }
  if (!S.pack) { box.append(helpPanel()); return; }
  if (S.find) box.append(findPanel());
  if (!S.sel) { box.append(...summaryPanel()); return; }
  const t = editTarget();
  if (t) {
    const hitOk = t.kind !== 'single';
    const tab = S.inspTab === 'edit' ? 'edit' : (S.inspTab === 'hit' && hitOk ? 'hit' : 'info');
    const btn = (key, label) => h('button' + (tab === key ? '.on' : ''), { onclick: () => { S.inspTab = key; renderInspector(); hitMode(); viewer.draw(); } }, label);
    box.append(h('div.insp-tabs', btn('info', '정보'), btn('edit', t.kind === 'single' ? '효과' : '시간·효과'), hitOk ? btn('hit', '판정') : null,
      hasEdit(t) ? h('span.badge.edited', '고침') : null, t.edit && hitEdited(t.edit) ? h('span.badge.edited', '판정 고침') : null));
    if (tab === 'hit') {
      if (t !== S.sel) box.append(h('div.note', `묶음 안의 지금 보는 파일을 고쳐요: `, h('b', t.main.p.split('/').slice(-2).join('/'))));
      box.append(h('div#hitPanel', ...hitPanelFor(t)));
      return;
    }
    if (tab === 'edit') {
      if (t !== S.sel) box.append(h('div.note', `묶음 안의 지금 보는 파일을 고쳐요: `, h('b', t.main.p.split('/').slice(-2).join('/'))));
      box.append(h('div#editPanel', ...editPanel(t)));
      return;
    }
  }
  box.append(...itemPanel(S.sel));
}

// "겹치기에 넣기": 겹치기를 열고 지금 보는 부분을 새 줄로 넣는다
function compAddButton(it) {
  return h('div.btn-row', { style: { margin: '6px 0' } }, h('button.btn.small', {
    title: '여러 애니메이션·그림을 한 타임라인에 줄로 겹쳐 새 애니메이션을 만들어요',
    onclick: async () => {
      const parts = await itemParts(it.id);
      if (!parts.length) { toast('이건 겹치기에 못 넣어요', 'info'); return; }
      await enterCompose();
      await composer.addSrc(parts[parts.def || 0].src, { t: composer.curT() });
      toast(`"${composer.comp.name}"에 넣었어요. 아래 타임라인에서 시간을, 미리보기에서 자리를 맞추세요.`, 'ok', 5000);
    },
  }, '🎬 겹치기에 넣기'));
}

function helpPanel() {
  return h('div',
    h('h2', '사용 방법'),
    h('ol.note', { style: { paddingLeft: '18px', lineHeight: 1.8 } },
      h('li', 'itch.io 등에서 받은 팩 zip 을 가운데로 끌어다 놓아요. (압축 푼 폴더도 돼요)'),
      h('li', '왼쪽에 종류별로 정리돼요: 시트, 프레임 묶음, Aseprite, 타일셋, 배경, 효과, 소리, 폰트, 문서…'),
      h('li', '항목을 고르면 가운데에서 보고, 애니메이션은 재생해 볼 수 있어요.'),
      h('li', '시트 칸이 틀리면 오른쪽에서 칸 크기를 고쳐요.'),
      h('li', '위의 "정리해서 내보내기"를 누르면 새 폴더에 종류별로 복사해요. 원본은 그대로예요.')),
    h('h3', '단축키'),
    h('div.kv',
      h('label', '스페이스'), h('span', '재생 / 정지'),
      h('label', '← →'), h('span', '프레임 한 칸씩'),
      h('label', '↑ ↓'), h('span', '목록 위/아래 항목'),
      h('label', '+ − 0'), h('span', '확대 / 축소 / 맞춤'),
      h('label', 'G'), h('span', '칸 표시 켜고 끄기'),
      h('label', 'Tab'), h('span', '애니메이션 ↔ 시트 전체')),
  );
}

function summaryPanel() {
  const p = S.pack;
  const out = [];
  out.push(h('h2', p.name));
  out.push(h('div.path', p.sourceType === 'folder' ? '폴더: ' : 'zip: ', p.source));
  out.push(h('div.btn-row',
    h('button.btn.small', { onclick: () => api.post('/api/reveal', { path: p.root }).catch(e => toast(e.message, 'err')) }, '원본(풀린 곳) 열어 보기'),
    h('button.btn.small.primary', { onclick: openExportDialog }, '정리해서 내보내기')));
  // 개수
  out.push(h('h3', '종류별 개수'));
  const st = h('div.stats');
  for (const g of GROUPS) {
    const n = S.items.filter(i => i.group === g.key).length;
    if (!n) continue;
    st.append(h('span.link', { onclick: () => { setTab('kind'); S.closed.clear(); renderList(); const el = [...$$('.grp-head')].find(x => x.textContent.includes(g.label)); el && el.scrollIntoView(); } }, g.label), h('span.n', n));
  }
  out.push(st);
  out.push(h('div.note', `파일 ${p.files.length}개 · 훑는 데 ${p.scanSeconds}초`));
  out.push(...libraryLine(p));
  const nfix = fixCount();
  if (nfix) out.push(h('div.note', `✎ 직접 고친 보는 방식·칸 크기 ${nfix}개를 기억하고 있어요 (다시 열어도 그대로). `,
    h('span.link', { onclick: () => { if (!confirm(`이 팩에서 기억해 둔 ${nfix}개를 모두 잊고 자동 판단으로 다시 열까요?`)) return; forgetFixes((S.rawItems || []).filter(i => i.fixed)); delete (S.fixes || {})[p.name]; saveFixes(); openPath(p.source); } }, '모두 잊고 다시 열기')));
  out.push(h('div.note', '팩 종류: ', h('b', kindLabel(p.userKind)), p.userCell ? ` · 칸 ${p.userCell[0]}×${p.userCell[1]}` : '', ' ',
    h('button.btn.small', { onclick: () => rechoosePackKind() }, '바꾸고 다시 정리'),
    S.settings.askKind === false ? h('span', ' · ', h('span.link', { onclick: () => { S.settings.askKind = true; api.post('/api/settings', { askKind: true }).then(r => { S.settings = r.settings; }); toast('다음에 새 팩을 열 때부터 다시 물어봐요.', 'ok'); renderInspector(); } }, '열 때 묻기 다시 켜기')) : null));
  // 누락 검사 요약
  const sheetsAll = (S.rawItems || []).filter(i => i.kind === 'sheet' && !(i._atlas && i._atlas.frames.length));
  const lossy = sheetsAll.filter(i => i.loss);
  if (sheetsAll.length) {
    out.push(lossy.length
      ? h('div.note.warn', `누락 검사: 칸으로 자를 때 픽셀이 빠지는 시트 ${lossy.length}개 (목록의 "빠짐" 표시). 원본 파일은 그대로 복사돼요.`)
      : h('div.note.ok-note', `누락 검사: 칸으로 자르는 시트 ${sheetsAll.length}개 모두 빠지는 픽셀 없음 ✓`));
  }
  // 라이선스
  out.push(h('h3', '라이선스 요약'));
  out.push(licenseCard());
  // 캐릭터 이름
  const chars = [...new Set(S.items.filter(i => ['sheet', 'sequence', 'aseprite', 'fx'].includes(i.group)).map(i => i.char))];
  if (chars.length) {
    out.push(h('h3', '캐릭터 이름 (내보낼 폴더 이름)'));
    out.push(h('div.note', '팩 이름이 그대로 캐릭터 이름이 된 경우가 많아요. 여기서 바꾸면 그 캐릭터의 항목이 모두 바뀌어요.'));
    chars.forEach(ch => {
      const inp = h('input', { value: ch, style: { width: '100%', marginTop: '4px' } });
      inp.addEventListener('change', () => {
        const v = inp.value.trim();
        if (!v) { inp.value = ch; return; }
        S.items.forEach(i => { if (i.char === ch) i.char = v; });
        renderList(); renderInspector();
      });
      out.push(inp);
    });
  }
  if ((p.warnings || []).length || (p.log || []).length) {
    out.push(h('h3', '알림'));
    [...(p.warnings || []), ...(p.log || [])].forEach(w => out.push(h('div.note.warn', w)));
  }
  return out;
}

function licenseCard() {
  const p = S.pack;
  const lic = p.license || {};
  const card = h('div');
  if (lic.found && !licKnown(lic)) {
    card.append(h('div.lic-warn', '⚠ 읽어보기 문서는 있지만 사용 조건(상업 사용·재배포·크레딧 등)이 적혀 있지 않아요. 받은 곳(itch.io 판매 페이지 등)의 라이선스 설명을 꼭 확인하세요.'));
    const docs = h('div.btn-row');
    lic.docs.forEach(d => docs.append(h('button.btn.small', { onclick: () => { const it = S.items.find(i => i.main.p === d); if (it) select(it); } }, '문서: ' + d.split('/').pop())));
    card.append(docs);
  } else if (lic.found) {
    const c = h('div.lic-card');
    if (lic.names.length) c.append(h('div.lic-names', lic.names.map(n => h('span.badge', n))));
    lic.items.forEach(x => c.append(h('div.lic-row', h('span', x.label), h('span.v.' + x.level, x.value), x.evidence ? h('span.ev', `"${x.evidence}"`) : null)));
    card.append(c);
    card.append(h('div.note', '자동 요약이라 틀릴 수 있어요. 아래 원문을 꼭 확인하세요.'));
    const docs = h('div.btn-row');
    lic.docs.forEach(d => docs.append(h('button.btn.small', { onclick: () => { const it = S.items.find(i => i.main.p === d); if (it) select(it); } }, '원문: ' + d.split('/').pop())));
    card.append(docs);
    if (lic.urls && lic.urls.length) card.append(h('div.note', '글에 적힌 주소: ', lic.urls.map(u => h('div', h('a.link', { href: u, target: '_blank', rel: 'noopener' }, u)))));
  } else {
    card.append(h('div.lic-warn', '⚠ 이 팩 안에는 라이선스·읽어보기 문서가 없어요. 받은 곳(itch.io 판매 페이지 등)의 라이선스 설명을 꼭 확인하세요. 재배포 금지, AI 학습 금지 같은 조건이 페이지에만 적혀 있는 경우가 많아요.'));
  }
  card.append(h('div.note', { style: { marginTop: '10px' } }, '라이선스 메모 — 판매 페이지의 조건을 붙여 두면 다음에 같은 팩을 열 때도 보이고, 내보낼 때 같이 저장돼요.'));
  const ta = h('textarea.memo', { placeholder: '예) 상업 사용 가능, 재배포 금지, AI 학습 금지 — itch.io 페이지 2026-12-03 확인' });
  ta.value = p.memo || '';
  const save = debounce(() => { api.post('/api/memo', { pack: p.name, text: ta.value }).catch(() => {}); }, 500);
  ta.addEventListener('input', () => { p.memo = ta.value; save(); renderTop(); });
  card.append(ta);
  return card;
}

function field(label, el) { return [h('label', label), el]; }

function variantPanel(v) {
  const out = [];
  out.push(h('h2', v.name));
  out.push(h('div.path', `${listFolder(v) || '(맨 위)'} · 파일 ${v.members.length}개를 한 줄로 묶음`));
  out.push(compAddButton(v));
  out.push(h('h3', '분류'));
  const kv = h('div.kv');
  const gsel = h('select', GROUPS.map(g => h('option', { value: g.key, selected: g.key === v.group }, g.label)));
  gsel.addEventListener('change', () => changeGroup(v, gsel.value));
  const inc = h('input', { type: 'checkbox', checked: v.include });
  inc.addEventListener('change', () => { undoBatch(() => { setInclude(v, inc.checked); record(v); }); renderList(); renderTop(); });
  kv.append(...field('종류', gsel), h('label', '내보내기'), h('label.chk', inc, '넣기 (묶음 안 파일 전부)'));
  // 묶음 전부 보는 방식: 한 장 그림 ↔ 시트(칸 나눠 재생). 프레임이 틈 없이 붙은 띠도 나눠 봄
  const kinds = new Set(v.members.map(m => m.kind));
  if ([...kinds].every(x => ['single', 'sheet', 'tiles'].includes(x))) {
    const cur = kinds.size === 1 ? [...kinds][0] : '';
    const ksel = h('select',
      cur ? null : h('option', { value: '', selected: true }, '섞여 있음'),
      h('option', { value: 'single', selected: cur === 'single' }, '한 장 그림'),
      h('option', { value: 'sheet', selected: cur === 'sheet' }, '시트 (칸 나눠 재생)'));
    ksel.addEventListener('change', () => { if (ksel.value) changeKindAll(v, ksel.value); });
    kv.append(...field('보는 방식 (전부)', ksel));
    const sm = v.members.find(m => m.kind === 'sheet' && m.grid);
    if (sm) {
      const wIn = h('input.num', { type: 'number', min: 1, value: sm.grid.cellW, style: { width: '60px' } });
      const hIn = h('input.num', { type: 'number', min: 1, value: sm.grid.cellH, style: { width: '60px' } });
      kv.append(h('label', '칸 크기 (전부)'), h('div.row.gap', wIn, '×', hIn, h('button.btn.small', { onclick: () => { const cw = Math.round(+wIn.value), ch = Math.round(+hIn.value); if (cw > 0 && ch > 0) gridAll(v, cw, ch); } }, '적용')));
    }
  }
  out.push(kv);
  const fx0 = v.members.find(m => m.fixed);
  out.push(h('div#fixSlot', fx0 ? fixBox(fx0, v) : null));
  const sm0 = v.members.find(m => m.kind === 'sheet');
  if (sm0) out.push(h('div.note', `칸 ${sm0.grid.cellW}×${sm0.grid.cellH} · ${sm0.frameCount || '?'}프레임 — ${sm0.detect ? sm0.detect.reason : ''}`));
  out.push(h('h3', '묶음 구성'));
  out.push(h('div.note', v.axes.map(a => `${a.label}: ${a.values.map(valLabel).join(', ')}`).map(t => h('div', t))));
  // 표: 세로 = 첫 축, 가로 = 둘째 축 (나머지 축은 지금 고른 값, 모두면 첫 값)
  const A = v.axes[0], B = v.axes[1] || null;
  const fixed = v.cur.map((c, k) => (c === '*' ? v.axes[k].values[0] : c));
  out.push(h('h3', `${A.label}${B ? ' × ' + B.label : ''} — 칸을 누르면 그 파일을 봐요`));
  if (v.axes.length > 2) out.push(h('div.note', '나머지 ' + v.axes.slice(2).map((a, k) => `${a.label} = ${valLabel(fixed[k + 2])}`).join(', ') + ' 기준이에요. 가운데 아래 버튼으로 바꿀 수 있어요.'));
  const t = h('table.vtable');
  t.append(h('tr', h('th', ''), (B ? B.values : ['']).map(x => h('th', B ? valLabel(x) : ''))));
  for (const a of A.values) {
    const tr = h('tr', h('th', valLabel(a)));
    for (const b of (B ? B.values : [null])) {
      const vals = fixed.slice();
      vals[0] = a;
      if (B) vals[1] = b;
      const m = memberOf(v, vals);
      const cur = v.cur.every((c, k) => c === '*' || c === vals[k]);
      tr.append(m ? h('td.has' + (cur ? '.cur' : ''), { title: m.main.p, onclick: () => { v.cur = vals.slice(); renderVariant(v); renderInspector(); } }, m.kind === 'single' ? '●' : '▶')
        : h('td', '—'));
    }
    t.append(tr);
  }
  out.push(t);
  out.push(h('div.note', '● 한 장 그림, ▶ 움직이는 그림(애니메이션). 가운데 아래 버튼의 "모두"를 누르면 나란히 같이 재생해요.'));
  if (v.cur.every(c => c !== '*')) {
    const m = memberOf(v, v.cur) || defMember(v);
    out.push(h('h3', '지금 보는 파일'));
    out.push(h('div.path', h('span.link', { title: '탐색기에서 보기', onclick: () => api.post('/api/reveal', { pack: S.pack.id, rel: m.main.p }).catch(e => toast(e.message, 'err')) }, m.main.p)));
    out.push(h('div.note', itemMeta(m)));
    out.push(h('div.btn-row', h('button.btn.small', { onclick: () => select(m) }, '이 파일만 자세히 보기 (칸 나누기 등)')));
  }
  out.push(h('h3', '어떻게 묶었나'));
  out.push(h('div.note', v.dupes
    ? '같은 폴더에 픽셀까지 똑같은 그림 파일이 여러 개 있어서 한 줄로 묶었어요. 내보낼 때는 파일마다 그대로 나가요.'
    : '여러 곳에서 되풀이되는 판 폴더(색·종류), 판 모음 폴더(variants 등), 이름 끝 한 마디(상태)만 다른 파일을 한 줄로 묶었어요. 이상하면 왼쪽 아래 "같은 그림 색·상태 묶기"를 끄면 파일마다 한 줄로 돌아가요.'));
  out.push(h('h3', '내보낼 곳'));
  const dm = defMember(v);
  out.push(h('div.path', `파일마다 원래 폴더 그대로 — 예: ${safeName(S.pack.name)}/${destDir(dm)}/${dm.main.n}`));
  return out;
}

function itemPanel(it) {
  if (it.kind === 'variants') return variantPanel(it);
  const f = it.main;
  const out = [];
  out.push(h('h2', it.name));
  const owner = it.variantOf && S.items.find(x => x.id === it.variantOf);
  if (owner) {
    out.push(h('div.btn-row', h('button.btn.small', { onclick: () => { owner.cur = it.vVals.slice(); select(owner); } }, `← "${owner.name}" 묶음으로 돌아가기`)));
  }
  out.push(h('div.path', h('span.link', { title: '탐색기에서 이 파일 보기', onclick: () => api.post('/api/reveal', { pack: S.pack.id, rel: f.p }).catch(e => toast(e.message, 'err')) }, f.p)));
  if (f.k === 'image') out.push(compAddButton(it));
  if (it.error || f.error) out.push(h('div.note.warn', it.error || f.error));

  // 분류
  out.push(h('h3', '분류'));
  const kv = h('div.kv');
  const gsel = h('select', GROUPS.map(g => h('option', { value: g.key, selected: g.key === it.group }, g.label)));
  gsel.addEventListener('change', () => changeGroup(it, gsel.value));
  kv.append(...field('종류', gsel));
  if (f.k === 'image' && it.kind !== 'sequence' && it.kind !== 'gif') {
    const ksel = h('select',
      h('option', { value: 'single', selected: it.kind === 'single' }, '한 장 그림'),
      h('option', { value: 'sheet', selected: it.kind === 'sheet' }, '시트 (칸 나눠 재생)'),
      h('option', { value: 'tiles', selected: it.kind === 'tiles' }, '타일 (칸 나눠 보기)'),
      h('option', { value: 'objects', selected: it.kind === 'objects' }, '오브젝트 모음 (덩어리마다 자르기)'));
    ksel.addEventListener('change', () => changeKind(it, ksel.value));
    kv.append(...field('보는 방식', ksel));
  }
  if (['sheet', 'sequence', 'aseprite', 'fx'].includes(it.group)) {
    const ci = h('input', { value: it.char });
    ci.addEventListener('change', () => { it.char = ci.value.trim() || it.char; record(it); renderList(); renderDest(); });
    const ai = h('input', { value: it.action });
    ai.addEventListener('change', () => { it.action = ai.value.trim() || it.action; record(it); renderList(); renderDest(); });
    kv.append(...field('캐릭터', ci), ...field('동작 이름', ai));
  }
  const inc = h('input', { type: 'checkbox', checked: it.include });
  inc.addEventListener('change', () => { it.include = inc.checked; record(it); renderList(); renderTop(); });
  kv.append(h('label', '내보내기'), h('label.chk', inc, '넣기'));
  out.push(kv);
  out.push(h('div#fixSlot', it.fixed ? fixBox(it) : null));
  const info = [];
  if (f.w) info.push(`${f.w}×${f.h}px`);
  info.push(fmtBytes(it.kind === 'sequence' ? it.files.reduce((s, x) => s + x.s, 0) : f.s));
  if (it.variants && it.variants.length) info.push('변형: ' + it.variants.join(', '));
  out.push(h('div.note', info.join(' · ')));

  // 종류별
  if (it.kind === 'sheet' && !(it._atlas && it._atlas.frames.length)) out.push(...sheetPanel(it));
  if (it.kind === 'sheet' && it._atlas && it._atlas.frames.length) out.push(h('h3', '아틀라스'), h('div.note', `옆의 ${it.atlas.split('/').pop()} 파일에 적힌 프레임 ${it._atlas.frames.length}개를 그대로 써요.`));
  if (it.atlas && !(it._atlas && it._atlas.frames.length)) out.push(h('div.note', `짝 데이터: ${it.atlas.split('/').pop()} (함께 내보내요)`));
  if (it.kind === 'tiles') out.push(...tilePanel(it));
  if (it.kind === 'objects') out.push(...objectsPanel(it));
  if (it.kind === 'sequence') {
    out.push(h('div.note', '번호만 다른 낱장을 한 애니메이션으로 묶었어요. 애니메이션이 아니라 서로 다른 그림(아이콘 모음 등)이면 ',
      h('button.btn.small', { onclick: () => setSeqOverride(it.files[0].p, 'split') }, '따로따로 그림으로 나누기')));
    out.push(h('h3', `프레임 파일 (${it.files.length})`));
    if (!it.sameSize) out.push(h('div.note.warn', '프레임마다 크기가 달라서 아래 가운데를 맞춰 보여 줘요.'));
    const l = h('div.layer-list', { style: { maxHeight: '260px', overflow: 'auto' } });
    it.files.forEach((x, k) => l.append(h('div.layer', h('span.rng', k + 1), h('span.nm', x.n), h('span.rng', `${x.w}×${x.h}`))));
    out.push(l);
  }
  if (it.kind === 'aseprite') out.push(...asePanel(it));
  if (it.kind === 'gif') out.push(h('h3', '움직이는 그림'), h('div.note', `${it.frameCount || '?'}프레임. 내보낼 때 프레임 PNG 로도 뽑을 수 있어요.`));
  if (it.numberedSet) {
    out.push(h('h3', '번호 붙은 그림 모음'), h('div.note', `같은 이름에 번호만 다른 그림 ${it.numberedSet.n}장인데, 애니메이션이 아니라 서로 다른 그림 모음으로 봤어요 (${it.numberedSet.why}). 한 동작의 프레임들이면 `,
      h('button.btn.small', { onclick: () => setSeqOverride(it.numberedSet.key, 'join') }, '애니메이션으로 묶기')));
  }
  if (EDIT_KINDS.includes(it.kind) || it.kind === 'single') {
    out.push(h('div.note', '프레임 시간·효과(투명도·색 빼기·외곽선 …)는 위 ', h('span.link', { onclick: () => { S.inspTab = 'edit'; renderInspector(); } }, it.kind === 'single' ? '효과' : '시간·효과'), ' 탭에서 고쳐요.'));
  }

  // 내보낼 곳
  out.push(h('h3', '내보낼 곳'));
  const dest = h('div.path#destPath');
  out.push(dest);
  setTimeout(renderDest, 0);
  return out;
}

function renderDest() {
  const el = $('#destPath');
  if (!el || !S.sel) return;
  el.textContent = `${safeName(S.pack.name)}/${destDir(S.sel)}/`;
}

function changeGroup(it, g) {
  if (it.kind === 'variants') {
    it.group = g;
    undoBatch(() => { it.members.forEach(m => { m.group = g; m.role = g === 'fx' ? 'fx' : null; record(m); }); });
    renderList(); renderInspector();
    return;
  }
  it.group = g;
  if (g === 'fx') it.role = 'fx';
  else if (['sheet', 'sequence', 'aseprite'].includes(g)) it.role = 'anim';
  else it.role = null;
  record(it);
  if (g === 'sheet' && it.kind === 'single') { changeKind(it, 'sheet'); return; }
  if (g === 'tileset' && it.kind === 'single') { changeKind(it, 'tiles'); return; }
  renderList(); renderInspector(); renderDest();
}

async function changeKind(it, k) {
  await setKindQuiet(it, k);
  storeFix(it);
  renderList();
  renderInspector();
  await renderCenter(it);
  const row = document.querySelector(`#list .item[data-id="${it.id}"] .meta`);
  if (row) row.textContent = itemMeta(it);
}

// 보는 방식만 바꾸기 (화면은 안 그림) — 하나씩 바꿀 때와 묶음 전부 바꿀 때 같이 씀
async function setKindQuiet(it, k) {
  const img = await getRGBA(S.pack.id, it.main.p);
  if ((k === 'sheet' || k === 'tiles') && !it.grid) {
    const mask = alphaMask(img.data, img.w, img.h);
    // 직접 "시트"로 바꿀 때는 틈 없이 붙은 프레임도 나눠 봄
    const r = analyzeSheet(mask, img.w, img.h, { ...hintsFor(it.main, S.ctx), allowSquare: true, animName: k === 'sheet', rgba: img.data });
    const cw = r.mode === 'grid' ? r.cellW : (k === 'tiles' ? 16 : Math.min(img.w, img.h));
    const ch = r.mode === 'grid' ? r.cellH : (k === 'tiles' ? 16 : Math.min(img.w, img.h));
    it.grid = { cellW: cw, cellH: ch, offX: 0, offY: 0, gapX: 0, gapY: 0, cols: 0, rows: 0, count: 0, skipEmpty: false };
    it.detect = { reason: r.reason, confidence: r.confidence };
  }
  if (k === 'objects' && !it.objects) it.objects = objectsOf(img, it.objMerge ?? 2);
  const wasObjects = it.kind === 'objects';
  it.kind = k;
  it._anim = null;
  if (k === 'sheet' && !['sheet', 'fx', 'ui'].includes(it.group)) { it.group = 'sheet'; it.role = 'anim'; }
  // 오브젝트 모음은 "소품" 묶음으로, 거기서 다른 보는 방식으로 바꾸면 알맞은 묶음으로 돌려놓음
  if (k === 'objects' && !['ui', 'fx'].includes(it.group)) { it.group = 'props'; it.role = null; }
  if (wasObjects && k !== 'objects' && it.group === 'props') it.group = k === 'tiles' ? 'tileset' : (k === 'sheet' ? 'sheet' : 'sprite');
  // UI 그림을 직접 시트로 바꾸면 움직이는 것으로 봄 (유니티 .anim 도 만듦)
  if (k === 'sheet' && it.group === 'ui') it.uiAnim = true;
  if (k === 'sheet') { await animFor(it); }
}

// 색·상태 묶음 안 파일 전부 보는 방식 바꾸기 (색만 다른 시트 6장을 한 번에)
// 시트로 바꿀 때는 칸으로 나눠지는 파일만 (같은 묶음의 한 칸짜리 "눌린 모습" 그림은 그대로 둠)
async function changeKindAll(v, k) { return undoBatch(() => changeKindAll0(v, k)); }
async function changeKindAll0(v, k) {
  let changed = 0, kept = 0;
  for (const m of v.members) {
    if (m.kind === k || !['single', 'sheet', 'tiles'].includes(m.kind)) continue;
    if (k === 'sheet') {
      const img = await getRGBA(S.pack.id, m.main.p);
      const r = analyzeSheet(alphaMask(img.data, img.w, img.h), img.w, img.h, { ...hintsFor(m.main, S.ctx), allowSquare: false, animName: true, rgba: img.data });
      if (r.mode !== 'grid' || r.frameCount < 2) { kept++; continue; }
      m.grid = { cellW: r.cellW, cellH: r.cellH, offX: r.offX || 0, offY: r.offY || 0, gapX: r.gapX || 0, gapY: r.gapY || 0, cols: 0, rows: 0, count: 0, skipEmpty: false };
      m.detect = { reason: r.reason, confidence: r.confidence };
    }
    await setKindQuiet(m, k);
    storeFix(m);
    changed++;
  }
  afterGroupChange(v);
  toast(k === 'sheet' ? `${changed}개를 시트로 바꿨어요` + (kept ? ` (칸으로 안 나눠지는 ${kept}개는 한 장 그림 그대로)` : '') : `${changed}개를 한 장 그림으로 바꿨어요`, 'ok', 5000);
}
// 묶음 안 시트 전부 칸 크기 맞추기
async function gridAll(v, cw, ch) { return undoBatch(() => gridAll0(v, cw, ch)); }
async function gridAll0(v, cw, ch) {
  for (const m of v.members) {
    if (m.kind !== 'sheet') continue;
    m.grid = { ...(m.grid || {}), cellW: cw, cellH: ch, offX: 0, offY: 0, gapX: 0, gapY: 0, cols: 0, rows: 0, count: 0 };
    m.detect = { reason: '직접 정한 칸 크기 (묶음 전부)', confidence: 1 };
    m._anim = null;
    await animFor(m);
    storeFix(m);
  }
  afterGroupChange(v);
}
function afterGroupChange(v) {
  const row = document.querySelector(`#list .item[data-id="${v.id}"]`);
  if (row) row.replaceWith(itemRow(v));
  renderInspector();
  if (S.shown === v || (S.shown && S.shown.variantOf === v.id)) renderVariant(v);
}

// ------------------------------------------------------------------ 같은 그림 찾기
// 지금 보이는 그림에서 누른 자리의 덩어리를 떼어, 팩의 모든 그림(Aseprite 프레임 포함)에서 같은 픽셀 모양을 찾는다.
function itemOfPath(p) {
  for (const it of S.rawItems || []) {
    if (it.main && it.main.p === p) return it;
    if (it.kind === 'sequence' && it.files.some(f => f.p === p)) return it;
  }
  return null;
}
function cropThumb(data, W, x, y, w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const im = new ImageData(w, h);
  for (let yy = 0; yy < h; yy++) im.data.set(data.subarray(((y + yy) * W + x) * 4, ((y + yy) * W + x + w) * 4), yy * w * 4);
  c.getContext('2d').putImageData(im, 0, 0);
  return c;
}
function placeOf(it, r) {
  // 찾은 자리가 그 항목의 어디인지 (몇 번 프레임 / 몇 번 오브젝트)
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  if (r.aseFrame !== undefined) return `${r.aseFrame + 1}번 프레임`;
  if (it && it.kind === 'sequence') return `${it.files.findIndex(f => f.p === r.path) + 1}번 프레임`;
  if (it && it.kind === 'objects' && it.objects) {
    const k = rectAt(it.objects, cx, cy);
    if (k >= 0) return `${k + 1}번 오브젝트`;
  }
  if (it && it.kind === 'sheet' && it._atlas && it._atlas.frames.length) {
    const k = it._atlas.frames.findIndex(f => !f.empty && cx >= f.x && cx < f.x + f.w && cy >= f.y && cy < f.y + f.h);
    if (k >= 0) return `${k + 1}번 프레임`;
  }
  if (it && it.kind === 'sheet' && it.grid) {
    const g = it.grid;
    const c = Math.floor((cx - (g.offX || 0)) / (g.cellW + (g.gapX || 0))), rr = Math.floor((cy - (g.offY || 0)) / (g.cellH + (g.gapY || 0)));
    const cols = g.cols || Math.max(1, Math.floor((it.main.w - (g.offX || 0) + (g.gapX || 0)) / (g.cellW + (g.gapX || 0))));
    return `${rr * cols + c + 1}번 프레임 (줄 ${rr + 1}, 칸 ${c + 1})`;
  }
  return `x ${r.x}, y ${r.y}`;
}

async function pickAndFind(p) {
  const it = S.shown;
  if (!it || !S.pack) return;
  // 지금 보이는 그림: "애니메이션" 쪽이면 그 프레임, "전체/시트 전체" 쪽이면 원본 그림
  let src = null, selfAbs = null;
  if (viewer.mode === 'anim' && viewer.anim) {
    const a = viewer.anim;
    src = { w: a.w, h: a.h, data: a.rgba(viewer.frame) };
    if (a.layout || it.kind === 'objects') { toast('나란히 보기·오브젝트 크게 보기에서는 찾을 수 없어요. "전체" 쪽에서 눌러 주세요.', 'err', 5000); return; }
    if (it.kind === 'sheet' && a.frames && a.frames[viewer.frame] && !(it._atlas && it._atlas.frames.length)) selfAbs = { path: it.main.p, ox: a.frames[viewer.frame].x, oy: a.frames[viewer.frame].y };
    if (it.kind === 'aseprite') selfAbs = { path: it.main.p, ox: 0, oy: 0, aseFrame: a.frames ? a.frames[viewer.frame] : viewer.frame };
  } else if (viewer.sheetImg) {
    src = { w: viewer.sheetImg.w, h: viewer.sheetImg.h, data: viewer.sheetImg.data };
    selfAbs = { path: it.main.p, ox: 0, oy: 0 };
  }
  if (!src) return;
  const objs = findObjects(alphaMask(src.data, src.w, src.h), src.w, src.h, { merge: 2, maxObjects: 50000 }) || [];
  const box = boxAt(objs, p.x, p.y);
  if (!box) { toast('투명한 곳이에요. 그림 위를 눌러 주세요.', 'err'); return; }
  viewer.marks = [{ x: box.x, y: box.y, w: box.w, h: box.h, color: '#ff4fd8' }];
  viewer.draw();
  const tpl = makeTemplate(src.data, src.w, src.h, box);
  if (tpl.n < 6) { toast('너무 작은 부분이에요(그림 픽셀 6개 미만). 더 큰 덩어리를 눌러 주세요.', 'err'); return; }
  const thumb = cropThumb(src.data, src.w, box.x, box.y, box.w, box.h);
  const imgs = S.ctx.files.filter(f => f.k === 'image' && f.e !== '.gif' && !f.apng && (f.w || 0) * (f.h || 0) <= 40e6 && (f.w || 0) >= box.w && (f.h || 0) >= box.h);
  const ases = (S.rawItems || []).filter(i => i.kind === 'aseprite' && i.main.ase && i.main.ase.width >= box.w && i.main.ase.height >= box.h);
  const total = imgs.length + ases.length;
  const results = [];
  let done = 0;
  const t0 = performance.now();
  const isSelf = (path, h, aseFrame) => selfAbs && selfAbs.path === path && !h.flip && h.x === selfAbs.ox + box.x && h.y === selfAbs.oy + box.y &&
    (aseFrame === undefined || selfAbs.aseFrame === undefined || selfAbs.aseFrame === aseFrame);
  busy(`같은 그림 찾는 중… 0 / ${total}`, 0);
  try {
    await pool(imgs, 4, async f => {
      try {
        const img = await getRGBA(S.pack.id, f.p);
        for (const hh of findTemplate(tpl, img.data, img.w, img.h, { maxHits: 40 })) {
          if (isSelf(f.p, hh)) continue;
          if (results.length < 300) results.push({ ...hh, path: f.p, thumb: cropThumb(img.data, img.w, hh.x, hh.y, hh.w, hh.h) });
        }
      } catch (e) { console.warn(f.p, e); }
      done++;
      if (done % 10 === 0) busy(`같은 그림 찾는 중… ${done} / ${total}`, done / total);
    });
    for (const ai of ases) {
      try {
        const doc = await getAseDoc(ai);
        aseDefaults(ai, doc);
        for (let k = 0; k < doc.count; k++) {
          const d = doc.render(k, ai.aseVis);
          for (const hh of findTemplate(tpl, d, doc.w, doc.h, { maxHits: 10 })) {
            if (isSelf(ai.main.p, hh, k)) continue;
            // 같은 Aseprite 의 다음 프레임에도 똑같이 있으면 첫 프레임만
            if (results.some(r => r.path === ai.main.p && r.x === hh.x && r.y === hh.y && r.flip === hh.flip)) continue;
            if (results.length < 300) results.push({ ...hh, path: ai.main.p, aseFrame: k, thumb: cropThumb(d, doc.w, hh.x, hh.y, hh.w, hh.h) });
          }
        }
      } catch (e) { console.warn(ai.main.p, e); }
      done++;
      busy(`같은 그림 찾는 중… ${done} / ${total}`, done / total);
    }
  } finally { unbusy(); }
  // 보기 좋은 순서: 파일 이름 → (Aseprite 프레임) → 시트 칸 순서(줄 → 칸) 또는 위→왼쪽
  const orderKey = r => {
    const t = itemOfPath(r.path), cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    if (t && t.kind === 'sheet' && t.grid && !(t._atlas && t._atlas.frames.length)) return Math.floor((cy - (t.grid.offY || 0)) / (t.grid.cellH + (t.grid.gapY || 0))) * 1e6 + cx;
    return r.y * 1e6 + r.x;
  };
  // 다른 파일(따로 잘린 그림)을 먼저, 지금 보는 파일 안의 다른 자리는 뒤로
  const own = r => (r.path === it.main.p ? 1 : 0);
  results.sort((a, b) => own(a) - own(b) || a.path.localeCompare(b.path, undefined, { numeric: true }) || (a.aseFrame || 0) - (b.aseFrame || 0) || orderKey(a) - orderKey(b));
  S.find = { box, from: it, srcName: it.name, thumb, n: tpl.n, results, secs: ((performance.now() - t0) / 1000).toFixed(1), searched: total };
  renderInspector();
}

function findPanel() {
  const F = S.find;
  const files = new Set(F.results.map(r => r.path)).size;
  const head = h('h3', h('span', '🔍 같은 그림 찾기'), h('button.btn.small', { onclick: () => { S.find = null; viewer.marks = []; viewer.draw(); renderInspector(); } }, '닫기'));
  const src = h('div.find-row', { title: '누른 부분' }, F.thumb, h('div.nm', `누른 부분: ${F.srcName}`), h('div.meta', `${F.box.w}×${F.box.h} · 그림 픽셀 ${F.n.toLocaleString('ko-KR')}개`));
  const out = h('div.find-box', head, src);
  if (!F.results.length) {
    out.append(h('div.note', `팩의 그림 ${F.searched}개(Aseprite 포함)에서 같은 모양을 못 찾았어요 (${F.secs}초). 크기를 키우거나 색을 바꾼 판은 못 찾아요.`));
    return out;
  }
  out.append(h('div.note', `${files}개 파일에서 ${F.results.length}곳 찾았어요 (${F.secs}초). 누르면 그 파일로 가서 자리를 표시해요.`));
  const list = h('div.find-list');
  for (const r of F.results) {
    const it = itemOfPath(r.path);
    const same = r.miss ? `거의 같음 (${r.miss}픽셀 다름)` : '똑같음';
    const row = h('div.find-row', { onclick: () => { $$('.find-row.on').forEach(x => x.classList.remove('on')); row.classList.add('on'); goFind(r); } },
      r.thumb,
      h('div.nm', { title: r.path }, r.path.split('/').slice(-2).join('/')),
      h('div.meta', [F.from && r.path === F.from.main.p ? '지금 보는 파일의 다른 자리' : null, placeOf(it, r), r.flip ? '좌우 뒤집힘' : null, same, it ? groupLabel(it.group) : null].filter(Boolean).join(' · ')));
    list.append(row);
  }
  out.append(list);
  return out;
}

async function goFind(r) {
  const it = itemOfPath(r.path);
  if (!it) { toast('이 파일은 목록에 없어요(다른 항목에 붙은 그림).', 'err'); return; }
  const owner = it.variantOf ? S.items.find(v => v.id === it.variantOf) : null;
  // 자리가 보이게: 시트·오브젝트 모음은 "전체" 쪽으로, Aseprite·프레임 묶음은 그 프레임으로
  if (['sheet', 'objects', 'tiles'].includes(it.kind) && !(it._atlas && it._atlas.frames.length)) S.viewMode[it.id] = 'sheet';
  if (it.kind === 'aseprite') it.aseRange = { type: 'all' };
  if (owner) { owner.cur = it.vVals.slice(); await select(owner); } else await select(it);
  if (S.shown !== it) return;
  if (it.kind === 'aseprite') {
    viewer.setFrame(Math.min(r.aseFrame || 0, viewer.count() - 1));
    viewer.stop();
    viewer.marks = [{ x: r.x, y: r.y, w: r.w, h: r.h, color: '#ff4fd8' }];
  } else if (it.kind === 'sequence') {
    viewer.stop();
    viewer.setFrame(Math.max(0, it.files.findIndex(f => f.p === r.path)));
  } else if (it._atlas && it._atlas.frames.length) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const k = it._atlas.frames.findIndex(f => !f.empty && cx >= f.x && cx < f.x + f.w && cy >= f.y && cy < f.y + f.h);
    viewer.stop();
    if (k >= 0) viewer.setFrame(k);
  } else {
    viewer.stop();
    const fr = viewer.frames || [];
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const k = rectAt(fr, cx, cy);
    if (k >= 0) viewer.setFrame(k);
    viewer.marks = [{ x: r.x, y: r.y, w: r.w, h: r.h, color: '#ff4fd8' }];
  }
  viewer.draw();
}

// ------------------------------------------------------------------ 오브젝트 모음
function objectsOf(img, merge) {
  const mask = alphaMask(img.data, img.w, img.h);
  const o = findObjects(mask, img.w, img.h, { merge, maxObjects: 20000 });
  if (!o) toast('조각이 너무 많아서(2만 개 넘음) 오브젝트로 나눌 수 없어요. 한 장 그림으로 봐요.', 'err', 6000);
  return o && o.length ? o : [{ x: 0, y: 0, w: img.w, h: img.h, px: 0 }];
}
function objStat(it) {
  const o = it.objects || [];
  if (!o.length) return h('div.note', '');
  const s2 = o.slice().sort((a, b) => b.w * b.h - a.w * a.h);
  const tiny = o.filter(x => x.px < 6).length;
  return h('div.note', `오브젝트 ${o.length}개 · 가장 큰 것 ${s2[0].w}×${s2[0].h} · 가장 작은 것 ${s2[s2.length - 1].w}×${s2[s2.length - 1].h}` +
    (tiny ? ` · 6픽셀 안 되는 작은 조각 ${tiny}개 (합치기 거리를 키우면 옆 오브젝트에 붙어요)` : ''));
}
async function recomputeObjects(it) {
  const img = await getRGBA(S.pack.id, it.main.p);
  it.objects = objectsOf(img, it.objMerge ?? 2);
  if (it._anim && it._anim.setBoxes) it._anim.setBoxes(it.objects);
  else it._anim = new ObjectsAnim(img, it.objects, it.objFit !== false);
  const el = $('#objStat');
  if (el) el.replaceChildren(objStat(it));
  const row = document.querySelector(`#list .item[data-id="${it.id}"] .meta`);
  if (row) row.textContent = itemMeta(it);
  if (S.shown === it) {
    const a = it._anim;
    viewer.updateAnim(a, a.cells, a.frames);
    viewer.setFrame(Math.min(viewer.frame, a.count - 1));
    buildFilm(a, S.viewTok);
    updateTransport();
    updateVInfo();
  }
}
function objectsPanel(it) {
  const out = [h('h3', '오브젝트 나누기')];
  out.push(h('div.note', '투명한 바탕으로 떨어진 덩어리를 오브젝트 하나로 봐요. 가운데 "전체"에 번호 상자로 보이고, 상자를 두 번 누르거나 "하나씩 크게"를 누르면 그 오브젝트를 크게 보여 줘요(← → 로 넘기기). 내보낼 때 오브젝트마다 딱 맞게 잘라 PNG 로 저장해요.'));
  const mi = h('input', { type: 'number', min: 0, max: 32, value: it.objMerge ?? 2 });
  mi.addEventListener('input', debounce(() => {
    const v = parseInt(mi.value, 10);
    if (!Number.isFinite(v) || v < 0) return;
    it.objMerge = Math.min(32, v);
    storeFix(it);
    recomputeObjects(it);
  }, 150));
  out.push(h('div.kv2', h('label', '가까운 조각 합치기 (px)', mi)));
  out.push(h('div.note', '조각 사이 빈틈(픽셀 거리)이 이 값 이하면 한 오브젝트로 합쳐요. 상자가 옆 오브젝트와 겹쳐도 합치지 않고, 자를 때 제 모양대로 잘라요(옆 그림이 안 섞이게). 풀잎처럼 가닥이 떨어진 게 따로 나뉘면 키우고, 붙어 있는 소품이 하나로 뭉치면 줄이세요. (0 = 맞닿은 것만)'))
  const fit = h('input', { type: 'checkbox', checked: it.objFit !== false });
  fit.addEventListener('change', () => {
    it.objFit = fit.checked;
    if (it._anim && it._anim.setBoxes) {
      it._anim.fit = it.objFit;
      it._anim.reset();
      if (S.shown === it) { viewer.draw(); buildFilm(it._anim, S.viewTok); updateVInfo(); }
    }
  });
  out.push(h('label.chk', { style: { marginTop: '6px' } }, fit, '하나씩 볼 때 작은 것도 크게 보기'));
  out.push(h('div#objStat', objStat(it)));
  out.push(h('div.note.ok-note', '누락 검사: 모든 픽셀이 어떤 오브젝트에든 들어가요 ✓'));
  return out;
}

function numInput(obj, key, onChange, min = 0) {
  const el = h('input', { type: 'number', value: obj[key], min });
  el.addEventListener('input', () => {
    const v = parseInt(el.value, 10);
    if (Number.isFinite(v) && v >= min) { obj[key] = v; onChange(); }
  });
  return el;
}

// 누락 검사 결과 글 (없으면 "빠진 픽셀 없음")
function lossNote(it) {
  const L = it.loss;
  if (!L) return h('div.note.ok-note', '누락 검사: 잘라 낸 프레임 밖에 남는 픽셀 없음 ✓');
  const nf = n => n.toLocaleString('ko-KR');
  const where = [];
  if (L.edge) where.push(`칸 격자 밖 가장자리 ${nf(L.edge)}개 (칸 크기로 나누어떨어지지 않고 남는 부분·여백)`);
  if (L.gap) where.push(`칸 사이 틈 ${nf(L.gap)}개`);
  if (L.cell) where.push(`안 쓰는 칸 ${nf(L.cell)}개 ("쓸 프레임 수" 밖)`);
  return h('div.note.warn',
    h('b', `누락 검사: 어느 프레임에도 안 들어가는 픽셀 ${nf(L.n)}개`),
    L.faint ? ` — 그중 ${nf(L.faint)}개는 거의 안 보이는 아주 옅은 픽셀(불투명도 3% 미만)` : '',
    h('br'), '어디: ' + where.join(', '),
    h('br'), `범위: x ${L.box.x}~${L.box.x + L.box.w - 1}, y ${L.box.y}~${L.box.y + L.box.h - 1}`,
    h('br'), '프레임 PNG 로 자를 때만 빠지고, 원본 시트 파일은 그대로 복사돼요. 칸 크기·여백·칸 사이를 고치면 다시 셉니다.');
}
function updateLossUI(it, changed) {
  if (S.shown === it || S.sel === it) { const el = $('#lossNote'); if (el) el.replaceChildren(lossNote(it)); }
  if (!changed) return; // 목록 줄은 "빠짐" 표시가 바뀔 때만 다시 그림
  const owner = (it.variantOf && S.items.find(v => v.id === it.variantOf)) || it;
  const row = document.querySelector(`#list .item[data-id="${owner.id}"]`);
  if (row) row.replaceWith(itemRow(owner));
}

function sheetPanel(it) {
  const out = [];
  const g = it.grid;
  const upd = debounce(() => { storeFix(it); rebuildAnim(it, true); }, 60);
  out.push(h('h3', '칸 나누기'));
  const d = it.detect || {};
  if (it.fixed) out.push(h('div.note', '직접 고친 칸이에요. 다음에 이 팩을 열어도 그대로예요.'));
  else if (d.reason) out.push(h('div.note' + (d.confidence < 0.7 ? '.warn' : ''), `자동으로 찾음: ${d.reason}` + (d.confidence < 0.7 ? ' — 확실하지 않아요. 프레임이 이상하면 칸 크기를 고쳐 주세요.' : '')));
  out.push(h('div#lossNote', lossNote(it)));
  if (it.objHint) out.push(h('div.note.warn', `칸마다 떨어진 덩어리가 평균 ${it.objHint.perCell.toFixed(1)}개씩 들어 있어요. 애니메이션이 아니라 맵 소품을 늘어놓은 그림이면 `,
    h('button.btn.small', { onclick: () => changeKind(it, 'objects') }, '오브젝트 모음으로 바꾸기'), ' (덩어리마다 잘라요)'));
  const grid = h('div.kv2',
    h('label', '칸 너비', numInput(g, 'cellW', upd, 1)), h('label', '칸 높이', numInput(g, 'cellH', upd, 1)),
    h('label', '시작 X (왼쪽 여백)', numInput(g, 'offX', upd)), h('label', '시작 Y (위 여백)', numInput(g, 'offY', upd)),
    h('label', '칸 사이 X', numInput(g, 'gapX', upd)), h('label', '칸 사이 Y', numInput(g, 'gapY', upd)),
    h('label', '열 (0 = 자동)', numInput(g, 'cols', upd)), h('label', '행 (0 = 자동)', numInput(g, 'rows', upd)),
    h('label', '쓸 프레임 수 (0 = 전부)', numInput(g, 'count', upd)));
  out.push(grid);
  const skip = h('input', { type: 'checkbox', checked: g.skipEmpty });
  skip.addEventListener('change', () => { g.skipEmpty = skip.checked; upd(); });
  out.push(h('label.chk', { style: { marginTop: '8px' } }, skip, '빈 칸은 건너뛰기'));
  // 줄마다 따로
  const rm = h('input', { type: 'checkbox', checked: !!it.rowMode });
  rm.addEventListener('change', async () => {
    it.rowMode = rm.checked;
    it.sheetRange = it.rowMode ? (it.rowInfo && it.rowInfo.variants ? { type: 'allrows' } : { type: 'row', index: 0 }) : { type: 'all' };
    storeFix(it);
    await rebuildAnim(it);
    renderInspector();
    const row = document.querySelector(`#list .item[data-id="${it.id}"]`);
    if (row) row.replaceWith(itemRow(it));
  });
  out.push(h('div', { style: { marginTop: '6px' } }, h('label.chk', rm, '줄마다 따로 (줄 하나 = 애니메이션 하나)')));
  if (it.rowInfo && it.rowInfo.variants) out.push(h('div.note', '줄마다 모양이 똑같아서 "같은 동작의 색·종류만 다른 판"으로 봤어요. 미리보기 아래 "색 고르기" 버튼으로 모든 색을 같이 보거나 한 색만 크게 볼 수 있어요.'));
  else if (it.rowInfo && it.rowInfo.rowsEndEarly) out.push(h('div.note', '여러 줄이 중간에서 끝나서 줄마다 다른 동작으로 보고 줄마다 따로 켜 두었어요.'));
  if (it.rowMode) out.push(h('div.note', '내보낼 때 줄마다 따로 폴더(이름_row01 …)로 나눠 뽑아요.'));
  // 칸 수로 나누기
  const cN = h('input.num', { type: 'number', min: 1, value: Math.max(1, Math.round(it.main.w / g.cellW)) });
  const rN = h('input.num', { type: 'number', min: 1, value: Math.max(1, Math.round(it.main.h / g.cellH)) });
  out.push(h('div.note', '가로·세로 칸 수를 알면:'));
  out.push(h('div.row.gap', '가로', cN, '× 세로', rN, h('button.btn.small', {
    onclick: () => {
      const c = Math.max(1, +cN.value), r = Math.max(1, +rN.value);
      Object.assign(g, { cellW: Math.floor(it.main.w / c), cellH: Math.floor(it.main.h / r), offX: 0, offY: 0, gapX: 0, gapY: 0, cols: c, rows: r });
      storeFix(it); renderInspector(); rebuildAnim(it);
    },
  }, '칸 수로 나누기')));
  out.push(h('div.btn-row',
    h('button.btn.small', {
      onclick: async () => {
        const img = await getRGBA(S.pack.id, it.main.p);
        const mask = alphaMask(img.data, img.w, img.h);
        const r = analyzeSheet(mask, img.w, img.h, { ...hintsFor(it.main, S.ctx), allowSquare: true });
        Object.assign(g, { cellW: r.cellW, cellH: r.cellH, offX: 0, offY: 0, gapX: 0, gapY: 0, cols: 0, rows: 0, count: 0 });
        it.detect = { reason: r.reason, confidence: r.confidence };
        storeFix(it); renderInspector(); rebuildAnim(it);
        toast(r.mode === 'grid' ? `칸 ${r.cellW}×${r.cellH}, ${r.frameCount}프레임을 찾았어요` : '칸을 못 찾았어요. 한 장 그림 같아요.');
      },
    }, '자동으로 다시 찾기'),
    h('button.btn.small', { onclick: () => { Object.assign(g, { cellW: it.main.h, cellH: it.main.h, offX: 0, offY: 0, gapX: 0, gapY: 0, cols: 0, rows: 0 }); storeFix(it); renderInspector(); rebuildAnim(it); } }, '정사각형 가로줄로'),
    h('button.btn.small', { onclick: () => { Object.assign(g, { cellW: it.main.w, cellH: it.main.h, cols: 1, rows: 1 }); storeFix(it); renderInspector(); rebuildAnim(it); } }, '한 장으로')));
  out.push(h('div.note', `지금: ${it.frameCount || 0}프레임`));
  return out;
}

function tilePanel(it) {
  const g = it.grid;
  const upd = debounce(() => { storeFix(it); rebuildAnim(it); }, 60);
  return [h('h3', '타일 크기'),
    h('div.kv2',
      h('label', '타일 너비', numInput(g, 'cellW', upd, 1)), h('label', '타일 높이', numInput(g, 'cellH', upd, 1)),
      h('label', '시작 X', numInput(g, 'offX', upd)), h('label', '시작 Y', numInput(g, 'offY', upd)),
      h('label', '타일 사이 X', numInput(g, 'gapX', upd)), h('label', '타일 사이 Y', numInput(g, 'gapY', upd))),
    h('div.btn-row', ...[8, 16, 24, 32, 48, 64].map(s => h('button.btn.small', { onclick: () => { g.cellW = g.cellH = s; storeFix(it); renderInspector(); rebuildAnim(it); } }, `${s}px`))),
    h('div.note', '타일셋은 원본 그대로 복사해요. 타일 크기는 정리 정보 파일에 적어 둬요.')];
}

function asePanel(it) {
  const a = it.main.ase;
  const out = [];
  if (!a) { out.push(h('div.note.warn', it.main.error || 'Aseprite 파일을 못 읽었어요')); return out; }
  out.push(h('h3', 'Aseprite 정보'));
  const durs = [...new Set(a.durations)];
  out.push(h('div.note', `캔버스 ${a.width}×${a.height} · ${a.frameCount}프레임 · 색 ${a.colorMode} · 프레임 시간 ${durs.length === 1 ? durs[0] + 'ms' : durs.join('/') + 'ms'}`));
  if (it.variants && it.variants.some(v => /pivot/i.test(v))) out.push(h('div.note', '"pivoted" 판: 캐릭터 기준점(발 위치 등)을 맞춘 판이에요. 원래 판과 같은 동작 폴더로 내보내요.'));
  // 태그
  if (a.tags.length) {
    out.push(h('h3', `태그 (${a.tags.length}) — 누르면 그 부분만 재생`));
    const tl = h('div.tag-list');
    a.tags.forEach((t, i) => tl.append(h('div.tag', { onclick: () => setAseRange(it, { type: 'tag', index: i }) },
      h('span.sw', { style: { background: (it._anim && it._anim.doc && it._anim.doc.tags[i].color) || '#888' } }),
      h('span', { style: { flex: 1 } }, t.name), h('span.muted', `${t.from + 1}–${t.to + 1} · ${{ forward: '앞으로', reverse: '거꾸로', pingpong: '왕복', 'pingpong-reverse': '거꾸로 왕복' }[t.direction] || t.direction}`))));
    out.push(tl);
  }
  // 레이어
  out.push(h('h3', `레이어 (${a.layers.length}) — 눈을 눌러 보이기/숨기기`));
  const hidden = a.layers.filter(L => !L.visible).length;
  if (hidden) out.push(h('div.note.warn', `원본에서 숨겨 둔 레이어가 ${hidden}개 있어요. 내보낼 때도 지금 보이는 대로 나가요.`));
  const ll = h('div.layer-list');
  const ranges = it._ranges || [];
  const layers = (it._anim && it._anim.doc) ? it._anim.doc.layers : a.layers.map((L, i) => ({ ...L, index: i }));
  for (let i = layers.length - 1; i >= 0; i--) {
    const L = layers[i];
    const vis = it.aseVis ? it.aseVis[i] : L.visible;
    const r = ranges.find(x => x.index === i);
    const row = h('div.layer' + (vis ? '' : '.off'), { style: { paddingLeft: 6 + L.level * 14 + 'px' } },
      h('span.eye', { title: '보이기/숨기기', onclick: async () => {
        if (!it.aseVis) return;
        it.aseVis[i] = !it.aseVis[i];
        await rebuildAnim(it, true);
        renderInspector();
      } }, vis ? '👁' : '—'),
      h('span.nm', (L.type === 'group' ? '▸ ' : '') + L.name + (L.blend && L.blend !== 'normal' ? ` (${L.blend})` : '')),
      r && r.frames.length ? h('span.rng.link', { title: '이 레이어가 들어 있는 프레임만 재생', onclick: () => setAseRange(it, { type: 'layer', index: i }) }, `${r.from + 1}–${r.to + 1}`) : null);
    ll.append(row);
  }
  out.push(ll);
  if (!it.aseVis) out.push(h('div.note', '불러오는 중…'));
  // 내보내기 방식
  out.push(h('h3', '내보낼 때'));
  const ms = h('select',
    h('option', { value: 'tags', disabled: !a.tags.length }, '태그마다 따로 (태그 밖 프레임이 있으면 "all" 도 같이)'),
    h('option', { value: 'layers' }, '맨 위 레이어마다 따로 (레이어 하나 = 동작 하나)'),
    h('option', { value: 'all' }, '통째로 하나 (보이는 레이어 합쳐서)'),
    h('option', { value: 'none' }, '원본 .aseprite 만 복사'));
  ms.value = it.aseMode || (a.tags.length ? 'tags' : 'all');
  ms.addEventListener('change', () => { it.aseMode = ms.value; });
  out.push(ms);
  if (it._anim && it._anim.doc && !a.tags.length && it._anim.doc.looksLayerPerAction()) {
    out.push(h('div.note', '이 파일은 레이어마다 다른 동작이 들어 있는 것 같아서 "레이어마다 따로"를 골라 두었어요.'));
  }
  return out;
}

async function setAseRange(it, r) {
  it.aseRange = r;
  if (S.shown !== it) return;
  await rebuildAnim(it);
  fillRangeSelect(it);
  renderRowBar(it);
  // 태그에 적힌 재생 방향을 따른다 (왕복이면 왕복)
  const doc = it._anim && it._anim.doc;
  const dir = r.type === 'tag' && doc && doc.tags[r.index] ? doc.tags[r.index].direction : 'forward';
  const loop = /pingpong/.test(dir) ? 'pingpong' : 'loop';
  viewer.loop = loop;
  viewer.dir = 1;
  $('#tLoop').value = loop;
  viewer.setFrame(0);
  viewer.play();
}

// ------------------------------------------------------------------ 내보내기 창
// 내보내기 창 위: "폴더로 내보내기 | 유니티 프로젝트로 보내기"
function exportModeTabs(cur) {
  const b = (key, label, fn) => h('button' + (cur === key ? '.on' : ''), { onclick: cur === key ? null : fn }, label);
  return h('div.insp-tabs', { style: { margin: '4px 0 10px' } },
    b('folder', '📁 폴더로 내보내기', () => openExportDialog()),
    b('unity', '🎮 유니티 프로젝트로 보내기', () => openUnityDialog()));
}

// 유니티 프로젝트로 보내기: 프로젝트를 고르면 Assets/AssetSorter/<팩이름>/ 에 바로 넣는다
async function openUnityDialog(preset = '') {
  if (!S.pack) return;
  const opts = { ...DEFAULT_OPTS, ...(S.settings.options || {}) };
  const card = $('#modalCard');
  card.textContent = '';
  $('#modal').classList.remove('hidden');
  let projects = [];
  try { projects = (await api.get('/api/unity/projects')).items || []; } catch { /* */ }
  let cur = projects[0] || null;
  if (preset) { // 시험용·바로 고르기
    try {
      const c = (await api.post('/api/unity/check', { path: preset })).info;
      projects = [c, ...projects.filter(p => p.root.toLowerCase() !== c.root.toLowerCase())];
      cur = c;
    } catch (e) { toast(e.message, 'err', 6000); }
  }
  const sel = h('select', { style: { flex: 1 } });
  const info = h('div.note');
  const nameIn = h('input', { value: safeName(S.pack.name), style: { width: '100%' } });
  const subIn = h('input', { value: opts.unitySubdir || 'AssetSorter', style: { width: '100%' } });
  const finalPath = h('div.path');
  const sum = h('div.tree');
  const fillSel = () => {
    sel.textContent = '';
    if (!projects.length) sel.append(h('option', { value: '' }, '찾은 유니티 프로젝트가 없어요 — 오른쪽 "다른 프로젝트…"로 골라 주세요'));
    projects.forEach((p, i) => sel.append(h('option', { value: i, selected: p === cur }, `${p.name}  (유니티 ${p.version || '?'})${p.open ? ' · 지금 열려 있음' : ''}`)));
  };
  const show = () => {
    if (!cur) { info.textContent = ''; finalPath.textContent = ''; startBtn.disabled = true; return; }
    startBtn.disabled = false;
    info.textContent = `${cur.root} · 유니티 ${cur.version || '버전 모름'} · ` + (cur.open ? '지금 유니티에서 열려 있어요 → 넣은 뒤 유니티 창을 누르면 바로 가져와져요.' : '유니티를 열면 처음에 가져와져요.');
    const sub = (subIn.value || 'AssetSorter').split(/[\\/]+/).filter(Boolean).join('\\');
    finalPath.textContent = '→ ' + [cur.root, 'Assets', sub, safeName(nameIn.value)].join('\\') + '\\';
  };
  sel.addEventListener('change', () => { cur = projects[+sel.value] || null; show(); });
  const pickBtn = h('button.btn', {
    onclick: async () => {
      const r = await api.post('/api/pick', { what: 'unity', initial: cur ? cur.root : '' });
      if (!r.path) return;
      try {
        const c = (await api.post('/api/unity/check', { path: r.path })).info;
        const i = projects.findIndex(p => p.root.toLowerCase() === c.root.toLowerCase());
        if (i >= 0) cur = projects[i]; else { projects.unshift(c); cur = c; }
        fillSel(); show();
      } catch (e) { toast(e.message, 'err', 6000); }
    },
  }, '다른 프로젝트…');
  const plan = planUnityProject(S, opts);
  const c = plan.count;
  sum.append(h('div', `${safeName(nameIn.value)}/`),
    h('div', `  ├ 애니메이션 ${c.anim}개  `, h('span.muted', '시트 + .meta + .anim (프레임마다 시간, 도트용 설정)')),
    h('div', `  ├ 그림 ${c.image}장  `, h('span.muted', '도트용 .meta (포인트 필터·압축 없음)')),
    h('div', `  ├ 칸·오브젝트로 자른 그림 ${c.sliced}장  `, h('span.muted', '타일셋·소품 모음·정지 시트 → 스프라이트 여러 개')),
    h('div', `  ├ 소리·폰트 ${c.audio}개`),
    h('div', `  └ _license/ 문서 ${c.doc}개`),
    c.skipped ? h('div.muted', { style: { marginTop: '4px' } }, `안 넣는 것 ${c.skipped}개 (소개 그림·원본 편집 파일 등)`) : null);
  const audio = h('input', { type: 'checkbox', checked: opts.unityAudio !== false });
  audio.addEventListener('change', () => { opts.unityAudio = audio.checked; });
  const uev = h('input', { type: 'checkbox', checked: !!opts.unityEvents });
  uev.addEventListener('change', () => { opts.unityEvents = uev.checked; });
  const ppu = h('input.num', { type: 'number', min: 1, value: opts.ppu || 100, style: { width: '70px' } });
  ppu.addEventListener('input', () => { const v = Math.round(+ppu.value); if (v > 0) opts.ppu = v; });
  const startBtn = h('button.btn.primary', '유니티 프로젝트에 넣기');
  const prog = h('div', { style: { display: 'none', marginTop: '14px' } }, h('div.note#exMsg', '준비 중…'), h('div.bar', h('div#exBar')));
  card.append(
    h('h2', '정리해서 내보내기'),
    exportModeTabs('unity'),
    h('div.note', '유니티 프로젝트의 Assets 안에 바로 넣어요. 같은 팩을 다시 보내면 같은 이름 파일만 바꾸고(유니티 연결 그대로), 그 폴더에 따로 넣은 파일은 건드리지 않아요.'),
    h('div.kv', { style: { marginTop: '10px' } },
      h('label', '유니티 프로젝트'), h('div.row.gap', sel, pickBtn),
      h('label', 'Assets 안 폴더'), subIn,
      h('label', '팩 폴더 이름'), nameIn),
    info, finalPath,
    h('div.row.gap', { style: { margin: '8px 0' } }, 'PPU (1유닛에 들어가는 픽셀 수)', ppu, h('small.muted', '도트 게임은 보통 16·32, 유니티 기본 100')),
    h('label.chk', audio, '소리·폰트도 넣기'),
    h('label.chk', { title: '판정 탭의 이벤트를 .anim 이벤트로. 받는 스크립트(OnAnimEvent(string))가 없으면 유니티가 경고해요. 판정·이벤트는 늘 시트 옆 JSON 에 들어가요.' }, uev, '.anim 에 이벤트 넣기 (OnAnimEvent)'),
    h('h3', { style: { marginTop: '12px', fontSize: '13px' } }, '넣을 것'), sum,
    prog,
    h('div.modal-foot', h('button.btn', { onclick: closeModal }, '닫기'), startBtn));
  [subIn, nameIn].forEach(x => x.addEventListener('input', show));
  fillSel(); show();
  startBtn.addEventListener('click', async () => {
    if (!cur) return;
    startBtn.disabled = true;
    prog.style.display = 'block';
    opts.unityProject = cur.root;
    opts.unitySubdir = subIn.value.trim() || 'AssetSorter';
    const saveOpts = { ...opts };
    delete saveOpts.unityProject; delete saveOpts.overwrite;
    api.post('/api/settings', { options: saveOpts }).then(r => { S.settings = r.settings; }).catch(() => {});
    try {
      const res = await runExport(S, planUnityProject(S, opts), opts, '', safeName(nameIn.value), { animFor, animFull, sheetRowAnim, getAseDoc, aseDefaults, wrapEdit, unityParts, editedImageOf, hitFrames }, (fr, msg) => {
        $('#exBar').style.width = Math.round(fr * 100) + '%';
        if (msg) $('#exMsg').textContent = msg;
      });
      $('#exBar').style.width = '100%';
      $('#exMsg').textContent = '';
      prog.append(h('div', { style: { marginTop: '10px', fontSize: '15px' } }, `✔ 넣었어요! 파일 ${res.files}개 (${fmtBytes(res.bytes)})`),
        h('div.path', res.dir),
        h('div.note', cur.open ? '유니티 창을 누르면 자동으로 가져와져요. 애니메이션은 .anim 을 장면의 오브젝트에 끌어다 놓으면 바로 재생돼요.' : '다음에 이 프로젝트를 유니티로 열면 가져와져요. 애니메이션은 .anim 을 장면의 오브젝트에 끌어다 놓으면 바로 재생돼요.'),
        h('div.note.warn', res.errors.length ? `문제 ${res.errors.length}개: ` + res.errors.slice(0, 5).join(' / ') : ''),
        h('div.btn-row', h('button.btn.primary', { onclick: () => api.post('/api/reveal', { path: res.dir }) }, '폴더 열기')));
      startBtn.textContent = '다시 넣기';
      startBtn.disabled = false;
      toast('유니티 프로젝트에 넣었어요: ' + res.dir, 'ok', 6000);
    } catch (e) {
      console.error(e);
      prog.append(h('div.note.warn', '문제가 생겼어요: ' + e.message));
      startBtn.disabled = false;
    }
  });
}

function openExportDialog() {
  if (!S.pack) return;
  const opts = { ...DEFAULT_OPTS, ...(S.settings.options || {}) };
  const card = $('#modalCard');
  card.textContent = '';
  $('#modal').classList.remove('hidden');
  const outIn = h('input', { value: S.settings.outDir || S.defaultOut, style: { flex: 1 } });
  const nameIn = h('input', { value: safeName(S.pack.name), style: { width: '100%' } });
  const finalPath = h('div.path');
  const tree = h('div.tree');
  const showFinal = () => { finalPath.textContent = '→ ' + outIn.value.replace(/[\\/]+$/, '') + '\\' + safeName(nameIn.value); };
  const opt = (key, title, sub) => {
    const c = h('input', { type: 'checkbox', checked: !!opts[key] });
    c.addEventListener('change', () => { opts[key] = c.checked; preview(); });
    return h('label.opt', c, h('div', title, sub ? h('small', sub) : null));
  };
  const preview = () => {
    const plan = planExport(S, opts);
    tree.textContent = '';
    const tops = [...plan.tops.entries()].sort();
    tree.append(h('div', safeName(nameIn.value) + '/'));
    tops.forEach(([t, n]) => tree.append(h('div', `  ├ ${t}/  `, h('span.muted', t === '_unity' ? '유니티 .anim·시트·.meta (새로 만듦 — Assets 에 끌어다 놓기)' : `원본 ${n}개`))));
    tree.append(h('div', '  ├ README_정리.txt  ', h('span.muted', '라이선스 요약·폴더 안내')));
    if (opts.writeInfo) tree.append(h('div', '  └ _sorted_info.json  ', h('span.muted', '프레임 정보')));
    tree.append(h('div.muted', { style: { marginTop: '6px' } }, `복사 ${plan.copyCount}개 + 새로 만드는 PNG 약 ${plan.genCount}개`));
    return plan;
  };
  const over = h('input', { type: 'checkbox' });
  const startBtn = h('button.btn.primary', '내보내기 시작');
  const prog = h('div', { style: { display: 'none', marginTop: '14px' } }, h('div.note#exMsg', '준비 중…'), h('div.bar', h('div#exBar')));
  card.append(
    h('h2', '정리해서 내보내기'),
    exportModeTabs('folder'),
    h('div.note', '원본은 그대로 두고, 고른 폴더 안에 팩 이름 폴더를 새로 만들어 종류별로 복사해요.'),
    h('div.kv', { style: { marginTop: '12px' } },
      h('label', '내보낼 곳'), h('div.row.gap', outIn, h('button.btn', { onclick: async () => { const r = await api.post('/api/pick', { what: 'outdir', initial: outIn.value }); if (r.path) { outIn.value = r.path; showFinal(); } } }, '바꾸기…')),
      h('label', '팩 폴더 이름'), nameIn),
    finalPath,
    h('h3', { style: { marginTop: '14px', fontSize: '13px' } }, '무엇을 만들까요'),
    opt('sheetFrames', '스프라이트 시트를 프레임별 PNG 로도 뽑기', '시트마다 "이름_frames" 폴더에 0번부터 번호를 붙여 저장해요.'),
    opt('aseExport', 'Aseprite 를 PNG 로 뽑기', '항목마다 고른 방식(태그별·레이어별·통째로)으로 프레임 PNG 를 만들어요. 원본 .aseprite 도 같이 복사해요.'),
    opt('strips', '프레임을 뽑을 때 한 줄 시트 PNG 도 같이 만들기', '유니티에서 가로로 잘라 쓰기 좋은 한 줄짜리 시트예요.'),
    opt('seqStrip', '프레임 묶음(낱장 PNG)을 한 줄 시트로 합치기'),
    opt('uiSlice', 'UI·아이콘 묶음도 칸마다 잘라 내기', '아이콘이 수백 개면 파일이 아주 많아질 수 있어요.'),
    opt('objSlice', '소품·오브젝트 모음을 오브젝트마다 잘라 PNG 로 뽑기', '덩어리마다 딱 맞게 잘라 "이름_objects" 폴더에 번호를 붙여 저장해요. 자른 위치는 _sorted_info.json 에 적어요.'),
    opt('unity', '유니티 애니메이션(.anim) 만들기', '_unity 폴더에 애니메이션마다 시트 PNG + .meta(도트용 설정·스프라이트 자르기) + .anim(프레임마다 시간)을 만들어요. _unity 폴더를 유니티 Assets 에 끌어다 놓으면 바로 써요.'),
    (() => {
      const p = h('input.num', { type: 'number', min: 1, value: opts.ppu || 100, style: { width: '70px' } });
      p.addEventListener('input', () => { const v = Math.round(+p.value); if (v > 0) opts.ppu = v; });
      return h('div.row.gap', { style: { marginLeft: '26px', marginBottom: '6px' } }, '유니티 PPU (1유닛에 들어가는 픽셀 수)', p, h('small.muted', '도트 게임은 보통 16·32, 유니티 기본 100'));
    })(),
    opt('unityEvents', '유니티 .anim 에 이벤트 넣기', '판정 탭의 이벤트(타격 등)를 .anim 이벤트로 넣어요. 그 오브젝트의 스크립트에 OnAnimEvent(string) 함수가 있어야 받아요(없으면 유니티가 경고). 판정·이벤트는 켜든 끄든 시트 옆 JSON 에 늘 들어가요.'),
    opt('writeInfo', '정리 정보 파일(_sorted_info.json) 쓰기', '프레임 크기·수·속도·태그를 적어 둬요. 나중에 유니티 가져오기 스크립트에서 쓸 수 있어요.'),
    h('div.note', '라이선스·읽어보기 문서는 항상 _license 폴더에 같이 복사하고, 요약을 README_정리.txt 에 적어요.'),
    h('label.chk', { style: { marginTop: '6px' } }, over, '같은 이름 폴더가 이미 있으면 덮어쓰기 (이 툴이 만든 폴더일 때만, 아니면 새 이름)'),
    h('h3', { style: { marginTop: '14px', fontSize: '13px' } }, '미리보기'),
    tree, prog,
    h('div.modal-foot', h('button.btn', { onclick: closeModal }, '닫기'), startBtn));
  outIn.addEventListener('input', showFinal);
  nameIn.addEventListener('input', () => { showFinal(); preview(); });
  showFinal();
  preview();
  startBtn.addEventListener('click', async () => {
    startBtn.disabled = true;
    prog.style.display = 'block';
    opts.overwrite = over.checked;
    const saveOpts = { ...opts };
    delete saveOpts.overwrite;
    api.post('/api/settings', { outDir: outIn.value, options: saveOpts }).then(r => { S.settings = r.settings; }).catch(() => {});
    const plan = planExport(S, opts);
    try {
      const res = await runExport(S, plan, opts, outIn.value, safeName(nameIn.value), { animFor, animFull, sheetRowAnim, getAseDoc, aseDefaults, wrapEdit, unityParts, editedImageOf, hitFrames }, (fr, msg) => {
        $('#exBar').style.width = Math.round(fr * 100) + '%';
        if (msg) $('#exMsg').textContent = msg;
      });
      $('#exBar').style.width = '100%';
      $('#exMsg').textContent = '';
      prog.append(h('div', { style: { marginTop: '10px', fontSize: '15px' } }, `✔ 끝났어요! 파일 ${res.files}개 (${fmtBytes(res.bytes)})`),
        h('div.path', res.dir),
        h('div.note.warn', res.errors.length ? `문제 ${res.errors.length}개: ` + res.errors.slice(0, 5).join(' / ') : ''),
        h('div.btn-row', h('button.btn.primary', { onclick: () => api.post('/api/reveal', { path: res.dir }) }, '폴더 열기')));
      startBtn.textContent = '다시 내보내기';
      startBtn.disabled = false;
      toast('내보내기 끝: ' + res.dir, 'ok', 6000);
    } catch (e) {
      console.error(e);
      prog.append(h('div.lic-warn', { style: { marginTop: '10px' } }, '내보내기 실패: ' + e.message));
      startBtn.disabled = false;
    }
  });
}

function closeModal() { $('#modal').classList.add('hidden'); }

// ------------------------------------------------------------------ 버튼·키보드·끌어놓기
function bindTop() {
  $('#btnZip').onclick = () => pick('zip');
  $('#btnFolder').onclick = () => pick('folder');
  $('#btnZip2').onclick = () => pick('zip');
  $('#btnFolder2').onclick = () => pick('folder');
  $('#btnPath').onclick = () => openPath($('#pathInput').value);
  $('#pathInput').addEventListener('keydown', e => { if (e.key === 'Enter') openPath($('#pathInput').value); });
  $('#btnRecent').onclick = e => { e.stopPropagation(); $('#libMenu').classList.add('hidden'); renderRecent(); $('#recentMenu').classList.toggle('hidden'); };
  $('#btnLib').onclick = e => { e.stopPropagation(); $('#recentMenu').classList.add('hidden'); refreshLibrary(); $('#libMenu').classList.toggle('hidden'); };
  document.addEventListener('click', () => { $('#recentMenu').classList.add('hidden'); $('#libMenu').classList.add('hidden'); });
  $('#packChip').onclick = () => { showPackSummary(); };
  $('#licChip').onclick = () => { S.sel = null; $$('#list .item').forEach(el => el.classList.remove('sel')); renderInspector(); const c = $('.lic-card') || $('.lic-warn'); c && c.scrollIntoView({ block: 'center' }); };
  $('#btnExport').onclick = openExportDialog;
  $('#btnCompose').onclick = () => (S.compMode ? exitCompose() : enterCompose());
  $('#btnQuit').onclick = async () => {
    if (!confirm('툴을 끌까요?')) return;
    try { await api.post('/api/quit'); } catch { /* */ }
    document.body.innerHTML = '<div style="display:flex;height:100%;align-items:center;justify-content:center;font-size:18px;color:#8b91a3">툴을 껐어요. 이 창을 닫아 주세요.</div>';
    window.close();
  };
  $('#search').addEventListener('input', debounce(e => { S.filter = e.target.value; renderList(); }, 120));
  $$('.left-tabs .tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#chkAll').addEventListener('change', e => { S.items.forEach(i => setInclude(i, e.target.checked)); renderList(); renderTop(); });
  const cv = $('#chkVariants');
  cv.checked = variantsOn();
  cv.addEventListener('change', () => {
    localStorage.setItem('assetsorter.variants', cv.checked ? '1' : '0');
    if (!S.rawItems) return;
    if (!cv.checked) S.rawItems.forEach(i => { delete i.listPath; });
    S.items = cv.checked ? groupVariants(S.rawItems) : S.rawItems;
    S.sel = null; S.shown = null; S.variant = null;
    renderAll();
    showPackSummary();
    toast(cv.checked ? `같은 그림의 색·상태를 묶었어요 (${S.items.length}줄)` : `묶음을 풀었어요 (${S.items.length}줄)`);
  });
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal' && !S.askingKind) closeModal(); });
}

function bindViewerControls() {
  // 고르면 바로 재생: 켜고 끈 것을 기억
  const auto = $('#tAuto');
  auto.checked = localStorage.getItem('assetsorter.autoplay') !== '0';
  auto.addEventListener('change', () => localStorage.setItem('assetsorter.autoplay', auto.checked ? '1' : '0'));
  $$('#segMode button').forEach(b => b.addEventListener('click', () => {
    const it = S.shown;
    S.viewMode[it ? it.id : '_'] = b.dataset.mode;
    $$('#segMode button').forEach(x => x.classList.toggle('on', x === b));
    viewer.mode = b.dataset.mode;
    viewer.fit();
    viewer.draw();
    if (it && it.kind === 'objects') updateVInfo();
  }));
  // 미리보기 우클릭 = 지금 프레임 시간 바꾸기 (애니메이션 쪽)
  viewer.cv.addEventListener('contextmenu', ev => {
    ev.preventDefault();
    if (S.compMode) return;
    if (S.shown && viewer.mode === 'anim' && EDIT_KINDS.includes(S.shown.kind)) { viewer.stop(); frameMenu(ev, S.shown, viewer.frame); }
  });
  // 같은 그림 찾기
  viewer.onPick = p => pickAndFind(p);
  $('#tFind').onclick = () => {
    viewer.pickMode = !viewer.pickMode;
    $('#tFind').classList.toggle('on', viewer.pickMode);
    viewer.cv.classList.toggle('picking', viewer.pickMode);
    if (viewer.pickMode) toast('그림에서 마음에 드는 부분을 누르세요. 그 덩어리가 들어 있는 다른 파일을 찾아요.', 'info', 4000);
  };
  $('#zIn').onclick = () => viewer.zoomStep(1);
  $('#zOut').onclick = () => viewer.zoomStep(-1);
  $('#zFit').onclick = () => { viewer.fit(); viewer.draw(); };
  $('#bgSel').onchange = e => viewer.setBg(e.target.value);
  $('#chkGrid').onchange = e => { viewer.showGrid = e.target.checked; viewer.draw(); };
  // 어니언 스킨 (켜고 끈 것·앞뒤 몇 프레임을 기억)
  const on = $('#chkOnion'), onN = $('#onionN');
  on.checked = localStorage.getItem('assetsorter.onion') === '1';
  onN.value = localStorage.getItem('assetsorter.onionN') || '1';
  viewer.onion = { on: on.checked, n: +onN.value };
  on.onchange = () => { viewer.onion.on = on.checked; localStorage.setItem('assetsorter.onion', on.checked ? '1' : '0'); viewer.draw(); };
  onN.onchange = () => { viewer.onion.n = +onN.value; localStorage.setItem('assetsorter.onionN', onN.value); viewer._onionCache.clear(); if (!on.checked) { on.checked = true; on.onchange(); } else viewer.draw(); };
  // 판정 보기
  const hb = $('#chkHit');
  hb.checked = S.showHit = localStorage.getItem('assetsorter.showHit') === '1';
  viewer.overlay2 = hitOverlay;
  hb.onchange = () => { S.showHit = hb.checked; localStorage.setItem('assetsorter.showHit', hb.checked ? '1' : '0'); viewer.draw(); };
  $('#tPlay').onclick = () => viewer.toggle();
  $('#tPrev').onclick = () => { viewer.stop(); viewer.setFrame(viewer.frame - 1); };
  $('#tNext').onclick = () => { viewer.stop(); viewer.setFrame(viewer.frame + 1); };
  $('#tFirst').onclick = () => { viewer.stop(); viewer.setFrame(0); };
  $('#tLast').onclick = () => { viewer.stop(); viewer.setFrame(viewer.count() - 1); };
  $('#tScrub').oninput = e => { viewer.stop(); viewer.setFrame(+e.target.value); };
  const setFps = v => {
    v = Math.max(1, Math.min(120, v | 0 || 12));
    viewer.fps = v;
    $('#tFps').value = Math.min(60, v);
    $('#tFpsN').value = v;
    if (S.shown) S.shown.fps = v;
  };
  $('#tFps').oninput = e => setFps(+e.target.value);
  $('#tFpsN').onchange = e => setFps(+e.target.value);
  $('#tFileTiming').onchange = e => { viewer.useFileTiming = e.target.checked; if (viewer.anim && S.shown) buildFilm(viewer.anim, S.viewTok); };
  $('#tLoop').onchange = e => { viewer.loop = e.target.value; viewer.dir = 1; if (S.compMode && composer.comp && e.target.value !== 'pingpong') { composer.comp.loop = e.target.value; composer.save(); } };
  $('#tRange').onchange = e => {
    const it = S.shown;
    if (!it) return;
    const [t, i] = e.target.value.split(':');
    const r = (t === 'all' || t === 'allrows') ? { type: t } : { type: t, index: +i };
    if (it.kind === 'sheet') setSheetRange(it, r);
    else setAseRange(it, r);
  };
}

async function setSheetRange(it, r) {
  it.sheetRange = r;
  if (S.shown !== it) return;
  await rebuildAnim(it);
  viewer.setFrame(0);
  if (viewer.count() > 1) viewer.play();
}

function bindKeys() {
  document.addEventListener('keydown', e => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (e.key === 'Escape') { closeModal(); $('#recentMenu').classList.add('hidden'); $('#libMenu').classList.add('hidden'); return; }
    if (['input', 'textarea', 'select'].includes(tag) && e.target.type !== 'checkbox' && e.target.type !== 'range') return;
    if (!$('#modal').classList.contains('hidden')) return;
    const k = e.key;
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const kk = k.toLowerCase();
      if (kk === 'z' || kk === 'y') {
        e.preventDefault();
        const redo = kk === 'y' || e.shiftKey;
        if (S.compMode) { if (!(redo ? composer.redo() : composer.undo())) toast(redo ? '다시 할 게 없어요' : '되돌릴 게 없어요', 'info', 1500); } else undoApp(redo);
        return;
      }
      // 글자를 끌어 고른 채면(라이선스 글 등) 원래 복사
      const textSel = String(window.getSelection ? window.getSelection() : '').trim();
      if ((kk === 'c' || kk === 'x') && !textSel) {
        if (kk === 'x' && !(S.compMode && composer.sel.clip)) return;
        e.preventDefault();
        copyForCompose(kk === 'x');
        return;
      }
      if (kk === 'v') { e.preventDefault(); pasteToCompose(); return; }
    }
    if (S.compMode && composer.sel.clip) {
      const st = e.shiftKey ? 10 : 1;
      const mv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[k];
      if (mv) { e.preventDefault(); composer.nudge(mv[0], mv[1]); return; }
      if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); if (!composer.dropPicked()) composer.removeClip(composer.sel.clip); return; }
      if ((k === 'd' || k === 'D') && (e.ctrlKey || e.metaKey)) { e.preventDefault(); composer.dupClip(composer.sel.clip); return; }
      if (k === ',' || k === '.') { e.preventDefault(); composer.stepFrame(k === ',' ? -1 : 1); return; }
    }
    if (k === ' ') { e.preventDefault(); viewer.toggle(); }
    else if (k === 'ArrowLeft') { e.preventDefault(); viewer.stop(); viewer.setFrame(viewer.frame - 1); }
    else if (k === 'ArrowRight') { e.preventDefault(); viewer.stop(); viewer.setFrame(viewer.frame + 1); }
    else if (k === 'Home') { viewer.stop(); viewer.setFrame(0); }
    else if (k === 'End') { viewer.stop(); viewer.setFrame(viewer.count() - 1); }
    else if (k === 'ArrowDown' || k === 'ArrowUp') {
      e.preventDefault();
      const vis = visibleItems();
      if (!vis.length) return;
      const i = vis.indexOf(S.sel);
      const nx = vis[Math.max(0, Math.min(vis.length - 1, i + (k === 'ArrowDown' ? 1 : -1)))] || vis[0];
      if (nx) select(nx);
    } else if (k === '+' || k === '=') viewer.zoomStep(1);
    else if (k === '-' || k === '_') viewer.zoomStep(-1);
    else if (k === '0') { viewer.fit(); viewer.draw(); }
    else if (k === 'g' || k === 'G') { const c = $('#chkGrid'); c.checked = !c.checked; viewer.showGrid = c.checked; viewer.draw(); }
    else if ((k === 'o' || k === 'O') && !e.ctrlKey && !e.metaKey) { const c = $('#chkOnion'); c.checked = !c.checked; c.onchange(); }
    else if ((k === 'h' || k === 'H') && !e.ctrlKey && !e.metaKey) { const c = $('#chkHit'); c.checked = !c.checked; c.onchange(); }
    else if (k === 'Tab' && !$('#segMode').classList.contains('hidden')) {
      e.preventDefault();
      const next = viewer.mode === 'anim' ? 'sheet' : 'anim';
      $(`#segMode button[data-mode="${next}"]`).click();
    }
  });
}

function bindDrop() {
  let depth = 0;
  const ov = $('#dropOverlay');
  window.addEventListener('dragenter', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { depth++; ov.classList.remove('hidden'); e.preventDefault(); } });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) ov.classList.add('hidden'); });
  window.addEventListener('dragover', e => e.preventDefault());
  window.addEventListener('drop', async e => {
    e.preventDefault();
    depth = 0;
    ov.classList.add('hidden');
    const items = [...(e.dataTransfer.items || [])];
    const entries = items.map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    const files = [...(e.dataTransfer.files || [])];
    const dir = entries.find(en => en.isDirectory);
    const zip = files.find(f => /\.zip$/i.test(f.name));
    if (zip) { if (files.length > 1) toast('zip 은 한 번에 하나씩 열어요. 첫 번째 것을 열게요.'); await uploadZip(zip); return; }
    if (dir) { await uploadFolder(dir); return; }
    toast('zip 파일이나 폴더만 열 수 있어요 (.rar/.7z 는 먼저 압축을 풀어 주세요)', 'err', 6000);
  });
}

boot();
