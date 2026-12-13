// 파일 목록 → 종류별 항목(item) 만들기. 브라우저와 Node 양쪽에서 쓰는 순수 로직.
import { nameHints, sigSimilarity } from './detect.js';

export const GROUPS = [
  { key: 'sheet', label: '스프라이트 시트', hint: '한 장에 여러 프레임이 칸칸이 든 그림' },
  { key: 'sequence', label: '프레임 묶음', hint: '프레임마다 따로 저장된 PNG 를 한 동작으로 묶은 것' },
  { key: 'aseprite', label: 'Aseprite', hint: '.aseprite / .ase 원본 (태그·레이어)' },
  { key: 'sprite', label: '낱장 스프라이트', hint: '한 장짜리 그림 (소품·아이템 등)' },
  { key: 'tileset', label: '타일셋', hint: '바닥·벽을 깔 때 쓰는 타일 그림, Tiled 파일' },
  { key: 'props', label: '소품 · 오브젝트 모음', hint: '맵에 놓는 풀·울타리·상자 같은 소품이 한 장에 여럿 — 덩어리마다 잘라 씀' },
  { key: 'background', label: '배경', hint: '배경·패럴랙스 레이어' },
  { key: 'fx', label: '효과 (FX)', hint: '타격·연기·마법 같은 효과' },
  { key: 'ui', label: 'UI · 아이콘', hint: '버튼·아이콘·HUD' },
  { key: 'audio', label: '소리', hint: '효과음·음악' },
  { key: 'font', label: '폰트', hint: '글꼴 파일' },
  { key: 'doc', label: '라이선스 · 읽어보기', hint: '라이선스·설명·크레딧 문서' },
  { key: 'preview', label: '소개 · 예시 그림', hint: '팩 홍보 그림, 미리보기 GIF' },
  { key: 'other', label: '기타', hint: '원본 편집 파일, 유니티 패키지, 데이터 등' },
];
export const GROUP_KEYS = GROUPS.map(g => g.key);
export const groupLabel = k => (GROUPS.find(g => g.key === k) || { label: k }).label;

// ----------------------------------------------------------------- 낱말 사전
const ACTION_WORDS = new Set(('idle idles run runs running walk walks walking jump jumps jumping fall falls falling land landing ' +
  'attack attacks attacking atk hurt hit hits damage damaged death die dies dying dead dash dashing dodge dodging roll rolls rolling ' +
  'slide sliding crouch crouching climb climbing ladder ledge block blocking guard cast casting spell shoot shooting shot throw ' +
  'throwing heal healing turn turning stop stopping start sprint sprinting double aerial air combo special skill charge charging spin ' +
  'kick punch swim swimming fly flying hang hanging push pushing pull pulling sit sitting sleep sleeping talk emote victory win spawn ' +
  'appear disappear teleport transform stun stunned knockback recover getup prone carry pick interact move moving stand standing ' +
  'rest wake reload aim defend defense parry counter ride crawl kneel pray dance eat drink action actions movement moves ' +
  'look lookaround lookup power powerup shock vanish blast rise rising taunt laugh fishing cast').split(' '));

const GENERIC_DIR = /^(?:sprites?|sprite ?sheets?|spritesheets?|sheets?|pngs?|png files|aseprite(?: files)?|ase|animations?|anims?|frames?|separate(?:d)?(?: frames| sprites)?|single(?: frames| sprites)?|individual(?: frames| sprites)?|exports?|exported|assets?|art|graphics|gfx|images?|imgs?|characters?|chars|enemies|monsters|mobs|npcs|heroes|players|bosses|creatures|units|scaled|originals?|source(?: files)?|src|files?|free|demo|free pack|pack|full|content|resources|textures?|with outlines?|without outlines?|outlines?|no outlines?|no shadows?|with shadows?|default|normal|hd|sd|x\d+|\d+x|\d+px|\d+x\d+|png ?\d+x|v\d+(?:\.\d+)*|version ?\d+|(?:part|vol(?:ume)?|set|pack|batch|chapter|page) ?\d+)$/i;

const KW = {
  tileset: /(^|[^a-z])(tiles?|tileset|tilesets|tilesheet|tile ?sheet|tilemap|terrain|autotiles?)([^a-z]|$)/i,
  bgStrong: /(^|[^a-z])(backgrounds?|bgs?|backdrops?|parallax|sky|skies|scenery|landscape)([^a-z]|$)|배경/i,
  bgWeak: /(^|[^a-z])(back|far|middle|mid|near|layers?|foreground|fg|front|trees?|mountains?|clouds?|forest|hills?|city|buildings?|ground)([^a-z]|$)/i,
  fx: /(^|[^a-z])(fx|vfx|effects?|particles?|explosions?|explode|smoke|dust|sparks?|slash(?:es)?|impacts?|blood|splash|fire ?balls?|flames?|magic|spells?|lightning|thunder|projectiles?|bullets?|muzzle|glow|aura|shockwave|trails?|poof|puffs?|burst|flash|hit ?fx|hitfx|impact)([^a-z]|$)|효과|이펙트/i,
  ui: /(^|[^a-z])(ui|gui|hud|icons?|buttons?|btns?|cursors?|menus?|panels?|inventory|slots?|healthbars?|hp[ _-]?bars?|dialog(?:ue)?s?|portraits?|badges?|windows?|keys?[ _-]?prompts?|keyboard|gamepad|controller[ _-]?icons?|tooltips?|selectors?|minimap|value[ _-]?bars?|value[ _-]?slots?|skill[ _-]?trees?|sliders?|checkbox(?:es)?|scroll[ _-]?bars?|crosshairs?|form[ _-]?elements?|decorators?|health[ _-]?bars?|mana[ _-]?bars?|stamina[ _-]?bars?|xp[ _-]?bars?|exp[ _-]?bars?|progress[ _-]?bars?|bars|speech[ _-]?bubbles?|nine[ _-]?slice|9[ _-]?slice)([^a-z]|$)|아이콘|인터페이스/i,
  // 확실한 소개 그림 낱말
  preview: /(^|[^a-z])(preview|previews|cover|thumbnail|thumb|promo|screenshots?|showcase|demo ?scene|mockups?|poster|itch|sample ?scene|cover ?art)([^a-z]|$)|미리\s*보기|예시/i,
  // 애매한 낱말: UI 팩이 아니고 그림이 클 때만 소개 그림 (UI 팩의 "Banners" 는 리본 UI)
  previewWeak: /(^|[^a-z])(banner|baner|examples?|logo)([^a-z]|$)/i,
  fontImg: /(^|[^a-z])(font|fonts|glyphs?|charset|alphabet|letters|numbers ?font)([^a-z]|$)/i,
};

// UI 그림 이름에 들어가는 "움직임" 낱말 (버튼 누름, 강조, 열고 닫기 …)
// 맵 소품 시트 낱말 (오브젝트 모음 판단에 씀)
const PROP_WORDS = /(^|[^a-z])(props?|decor|decors|decorations?|deco|objects?|foliage|grass|grasses|plants?|flowers?|bush|bushes|shrubs?|weeds?|rocks?|stones?|fences?|railings?|barriers?|furniture|clutter|details?|doodads?|vegetation|crates?|barrels?|lamps?|debris|ornaments?|statues?|environment|env)([^a-z]|$)/i;
const UI_ANIM = /(^|[^a-z])(press|focus|focused|hover|select|selected|move|moving|move ?vertically|move ?horizontally|maximize|minimize|animated|anim|animation|bounce|damage|heal|ripple|loop|idle|spin|pulse|flash|blink|shine|glow|sparkle|charge|fill|filling|open|close|toggle|appear|disappear|shake|wobble|loading|spinner|activate|activated|deactivate|unlock|reveal|hit)([^a-z]|$)/i;

const VARIANT_RX = /[\s_\-]+(char|character|body|base|fx\d*|vfx\d*|effects?\d*|smoke\d*|dust\d*|merged\d*|combined|pivoted|pivot|shadow|outlined?|no ?fx|with ?fx|without [\w ]+|fx ?included|sheet|sprite ?sheet|spritesheet|strip\d*|anim(?:ation)?|\d+x\d+)$/i;
const FX_VARIANT = /^(fx\d*|vfx\d*|effects?\d*|smoke\d*|dust\d*)$/i;

// 부위별로 나눈 판(왼팔·머리 따로) 폴더: "SpritesSeparated", "Separated", "Body Parts"
const SEPARATED_DIR = /separat|^(body ?)?parts$/i;

export function stemOf(name) { return name.replace(/\.[^.]+$/, ''); }
// "SpritesSeparated" → "Sprites Separated", "EffectsSheet" → "Effects Sheet"
function spaced(s) { return (s || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Za-z])(\d)/g, '$1 $2'); }
export function isGenericDir(d) { const c = cleanDir(d); return GENERIC_DIR.test(c) || GENERIC_DIR.test(spaced(c)) || SEPARATED_DIR.test(c); }
function isSeparatedDir(d) { return SEPARATED_DIR.test(cleanDir(d)); }
function lc(s) { return (s || '').toLowerCase(); }
function cleanDir(d) { return d.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim(); }
function tokens(s) {
  return lc(s.replace(/([a-z])([A-Z])/g, '$1 $2')).split(/[^a-z0-9가-힣]+/).filter(Boolean);
}
function hasActionWord(s) { return tokens(s).some(t => ACTION_WORDS.has(t) || ACTION_WORDS.has(t.replace(/\d+$/, ''))); }

export function splitVariant(stem) {
  let base = stem.trim();
  const variants = [];
  base = base.replace(/^\d{1,3}[\s_\-.]+(?=\D)/, '');
  for (let guard = 0; guard < 6; guard++) {
    let m = base.match(/[\s_\-]*\(([^)]*)\)\s*$/);
    if (m && m.index > 0) { variants.unshift(m[1].trim()); base = base.slice(0, m.index).trim(); continue; }
    m = base.match(VARIANT_RX);
    if (m && m.index > 0) { variants.unshift(m[1].trim()); base = base.slice(0, m.index).trim(); continue; }
    break;
  }
  return { base: base || stem, variants };
}

export function isFxVariant(variants) { return variants.some(v => FX_VARIANT.test(v)); }

// 낱장 번호 이름: "run_01", "Attack (3)", "frame-0007", "12"
const SEQ_RX = /^(.*?)[\s_\-.]*\(?(\d{1,5})\)?$/;
function seqParts(stem) {
  const m = stem.match(SEQ_RX);
  if (!m) return null;
  return { prefix: m[1].trim(), num: parseInt(m[2], 10), digits: m[2].length };
}

// ----------------------------------------------------------------- 이름 정하기
function dirsOf(p) { const a = p.split('/'); a.pop(); return a; }

// actionDirs: "동작 폴더"로 확인된 폴더 경로들 (findActionDirs 참고)
export function charNameFor(path, packName, actionDirs = null) {
  const dirs = dirsOf(path);
  let ch = null;
  let acc = '';
  for (const d of dirs) {
    acc = acc ? acc + '/' + d : d;
    const c = cleanDir(d);
    if (!c || isGenericDir(c)) continue;
    const s = spaced(c);
    if (actionDirs && actionDirs.has(lc(acc))) break;
    if (hasActionWord(c) || KW.fx.test(s)) break;
    if (KW.tileset.test(s) || KW.bgStrong.test(s) || KW.ui.test(s) || KW.preview.test(s)) continue;
    ch = c;
  }
  return ch || packName;
}

export function actionNameFor(path, base, charName) {
  const dirs = dirsOf(path).map(cleanDir).filter(d => d && !isGenericDir(d));
  const near = dirs.length ? dirs[dirs.length - 1] : null;
  if (!base) return near && lc(near) !== lc(charName) ? near : (near || charName);
  if (near && lc(near) !== lc(charName)) {
    const b = lc(base), n = lc(near);
    if (b === n) return near;
    if (b.startsWith(n)) {
      const rest = b.slice(n.length).replace(/^[\s_\-]+/, '');
      if (rest.length <= 2) return near;
    }
  }
  return base;
}

// 같은 부모 아래에 "폴더 이름 = 파일 이름(번호 뺀 것)" 인 폴더가 3개 이상이면 (Sprites/Idle/Idle01.png …)
// 그 폴더들은 캐릭터가 아니라 동작 폴더로 본다.
const norm = s => lc(s).replace(/[\s_\-]/g, '');
export function findActionDirs(files) {
  const named = new Set();
  for (const f of files) {
    if (f.k !== 'image') continue;
    const ds = dirsOf(f.p);
    const stem = norm(stemOf(f.n).replace(/[\s_\-.]*\(?\d+\)?$/, ''));
    for (const up of [1, 2]) { // 바로 위 폴더, 또는 부위별 판이면 한 단계 더 위
      if (ds.length < up) break;
      if (norm(cleanDir(ds[ds.length - up])) === stem && stem.length >= 2) named.add(lc(ds.slice(0, ds.length - up + 1).join('/')));
    }
  }
  const byParent = new Map();
  for (const d of named) {
    const parent = d.split('/').slice(0, -1).join('/');
    if (!byParent.has(parent)) byParent.set(parent, []);
    byParent.get(parent).push(d);
  }
  const out = new Set();
  for (const [, list] of byParent) if (list.length >= 3) list.forEach(d => out.add(d));
  return out;
}

// ----------------------------------------------------------------- 1단계: 파일 준비
// 분석이 필요한 그림 목록과 각 파일의 이름 정보·첫 분류를 만든다.
export function prepare(pack) {
  const packName = pack.name;
  const files = pack.files.map(f => ({ ...f }));
  const byPath = new Map(files.map(f => [f.p, f]));
  const byDirStem = new Map();
  for (const f of files) {
    const key = lc(dirsOf(f.p).join('/') + '/' + stemOf(f.n));
    if (!byDirStem.has(key)) byDirStem.set(key, []);
    byDirStem.get(key).push(f);
  }
  const byDir = new Map();
  for (const f of files) {
    const k = lc(dirsOf(f.p).join('/'));
    if (!byDir.has(k)) byDir.set(k, []);
    byDir.get(k).push(f);
  }
  // .fnt 가 가리키는 그림 페이지
  const fontPages = new Set();
  for (const f of files) {
    if (f.e === '.fnt' || f.e === '.bmfc') {
      const sib = byDirStem.get(lc(dirsOf(f.p).join('/') + '/' + stemOf(f.n))) || [];
      sib.forEach(s => { if (s.k === 'image') fontPages.add(s.p); });
      // "name_0.png" 페이지
      const pre = lc(dirsOf(f.p).join('/') + '/' + stemOf(f.n));
      for (const g of files) if (g.k === 'image' && lc(g.p).startsWith(pre + '_')) fontPages.add(g.p);
    }
  }

  const actionDirs = findActionDirs(files);
  // 팩을 열 때 사용자가 고른 팩 종류(없거나 'auto' 면 이름으로 짐작)와 칸·타일 크기
  const userKind = pack.userKind && pack.userKind !== 'auto' ? pack.userKind : null;
  const userCell = Array.isArray(pack.userCell) && pack.userCell[0] >= 2 && pack.userCell[1] >= 2 ? pack.userCell : null;
  // 팩 이름으로 아는 팩 성격: 효과 팩 ("Effect and FX ..."), UI 팩 ("Pixel UI & HUD") — 고른 종류가 있으면 그게 이김
  const packFx = userKind ? userKind === 'fx' : KW.fx.test(spaced(packName)) && !hasActionWord(packName);
  const packUi = userKind ? userKind === 'ui' : KW.ui.test(spaced(packName));
  for (const f of files) {
    const stem = stemOf(f.n);
    const { base, variants } = splitVariant(stem);
    f.stem = stem;
    f.base = base;
    f.variants = variants;
    f.char = charNameFor(f.p, packName, actionDirs);
    f.action = actionNameFor(f.p, base, f.char);
    const dirs = dirsOf(f.p);
    const si = dirs.findIndex(isSeparatedDir);
    if (si >= 0) {
      // 부위별 판: SpritesSeparated/동작/부위/파일
      f.separated = true;
      f.part = dirs.length > si + 2 ? dirs[dirs.length - 1] : null;
    }
    const pathText = spaced(f.p.replace(/\.[^.]+$/, ''));
    const nameText = spaced(stem);
    const baseText = spaced(base);
    const dirText = spaced(dirs.join('/'));
    f.pre = null;
    if (f.k === 'audio') f.pre = 'audio';
    else if (f.k === 'font') f.pre = 'font';
    else if (f.k === 'doc') f.pre = 'doc';
    else if (f.k === 'aseprite') f.pre = 'aseprite';
    else if (f.k === 'image') {
      // 옆에 같은 이름의 json/xml 아틀라스가 있나
      const sib = byDirStem.get(lc(dirsOf(f.p).join('/') + '/' + stem)) || [];
      let atlas = sib.find(s => s.dataKind && /atlas|aseprite-json|frame-manifest/.test(s.dataKind));
      // 폴더에 그림이 하나뿐이면 이름이 달라도 그 폴더의 프레임 데이터(manifest.json 등)가 짝
      const dirKey = lc(dirsOf(f.p).join('/'));
      const sameDir = byDir.get(dirKey) || [];
      const imgsHere = sameDir.filter(g => g.k === 'image');
      if (!atlas && imgsHere.length === 1) atlas = sameDir.find(s => s.dataKind && /atlas|aseprite-json|frame-manifest/.test(s.dataKind));
      if (atlas) { f.atlas = atlas.p; atlas.attachedTo = f.p; }
      // 그림이 하나뿐인 폴더의 다른 json 들도 같이 다닌다 (recipe.json 같은 설정 파일)
      if (imgsHere.length === 1) {
        f.extras = sameDir.filter(s => s.k === 'data' && s.e === '.json' && s.p !== f.atlas).map(s => { s.attachedTo = f.p; return s.p; });
      }
      if (fontPages.has(f.p)) { f.pre = 'font'; f.fontPage = true; }
      else if (KW.preview.test(nameText) || (KW.preview.test(pathText) && !hasActionWord(nameText))) f.pre = 'preview';
      else if (!packUi && KW.previewWeak.test(nameText) && (f.w || 0) >= 256 && !hasActionWord(nameText)) f.pre = 'preview';
      // 큰 JPG 는 대개 완성 모습·홍보 그림 (도트 에셋은 거의 PNG)
      else if (['.jpg', '.jpeg'].includes(f.e) && Math.max(f.w || 0, f.h || 0) >= 1024 && !KW.bgStrong.test(pathText)) f.pre = 'preview';
      else if (f.e === '.gif') f.pre = KW.fx.test(pathText) ? 'fx' : 'preview';
      else if (dirs.some(d => /^(effects?|fx|vfx|particles?)$/i.test(cleanDir(d)))) f.pre = 'fx';
      else if (KW.tileset.test(nameText) || (KW.tileset.test(pathText) && !hasActionWord(nameText))) f.pre = 'tileset';
      else if (KW.ui.test(nameText) || KW.ui.test(pathText)) f.pre = 'ui';
      else if ((KW.bgStrong.test(nameText) || KW.bgStrong.test(pathText)) && !hasActionWord(nameText)) f.pre = 'background';
      else if (isFxVariant(variants) || KW.fx.test(baseText) || KW.fx.test(dirText)) f.pre = 'fx';
      else if (KW.fontImg.test(nameText)) f.pre = 'font';
      // UI 팩이면 (팩 이름에 UI·HUD·GUI) 그림은 기본으로 UI. 타일셋·소개 그림·폰트·움직이는 GIF 만 그대로.
      if (packUi && !['preview', 'tileset', 'font'].includes(f.pre) && f.e !== '.gif') f.pre = 'ui';
      // 고른 팩 종류가 타일셋·배경이면, 낱말로 안 정해진 그림은 기본으로 그쪽 (움직임 이름이 붙은 건 애니메이션으로 둠)
      if (!f.pre && f.e !== '.gif' && !hasActionWord(nameText)) {
        if (userKind === 'tiles') f.pre = 'tileset';
        else if (userKind === 'bg') f.pre = 'background';
      }
    } else if (f.k === 'data') {
      if (f.dataKind === 'tiled') f.pre = 'tileset';
    }
  }
  for (const f of files) {
    if (!f.pre && f.k !== 'image') f.pre = f.attachedTo ? 'attached' : 'other';
  }
  return { packName, files, byPath, packFx, packUi, userKind, userCell, seqOverride: pack.seqOverride || {} };
}

// 시트 분석 힌트: 같은 동작의 Aseprite 캔버스 크기·프레임 수
// 이름 식구: 끝 낱말(상태·동작)만 다른 같은 폴더 그림. "KeyPress"(프레임 4개가 붙은 띠)와 "KeyPressed"(한 칸),
// "TrainCar_Idle"(한 칸)과 "TrainCar_Jump"(4칸) 처럼 크기가 정수배 관계면 칸 크기를 알 수 있다.
const STATE_TAIL = /[\s_\-]*(press|pressed|unpressed|release|released|hover|hovered|normal|idle|active|inactive|disabled|enabled|selected|unselected|focus|focused|click|clicked|pushed|default|highlight|highlighted|on|off|anim|animated|animation)$/i;
export function familyBases(stem) {
  const s = stem || '', out = new Set();
  const a = s.replace(STATE_TAIL, '');
  if (a && a !== s) out.add(a.toLowerCase());
  let m = s.match(/^(.+?)[\s_\-]+[^\s_\-]+$/);        // 구분자 뒤 끝 낱말 빼기
  if (m) out.add(m[1].toLowerCase());
  m = s.match(/^(.*[a-z0-9])[A-Z][a-z]+$/);            // camelCase 끝 낱말 빼기
  if (m) out.add(m[1].toLowerCase());
  return [...out];
}
const stateBase = s => { const b = (s || '').replace(STATE_TAIL, ''); return b && b !== s ? b.toLowerCase() : null; };
function familyHints(f, ctx) {
  const res = { touch: [], fam: [], single: false, sameState: false };
  if (!f.w || !f.h) return res;
  if (!ctx._famIdx) {
    ctx._famIdx = new Map();
    for (const g of ctx.files) {
      if (g.k !== 'image') continue;
      for (const b of [...familyBases(g.stem), lc(g.stem)]) {
        const key = lc(dirsOf(g.p).join('/')) + '|' + b;
        if (!ctx._famIdx.has(key)) ctx._famIdx.set(key, new Set());
        ctx._famIdx.get(key).add(g);
      }
    }
  }
  const d = lc(dirsOf(f.p).join('/')), seen = new Set();
  const sb = stateBase(f.stem);
  // 상태 짝: 끝 낱말만 상태로 다르거나(KeyPress ↔ KeyPressed), 한쪽은 상태 낱말이 없음(Key ↔ KeyPress, ListItem ↔ ListItemSelected)
  const fb = sb || lc(f.stem);
  const statePair = g => { const gb = stateBase(g.stem); return gb === fb || (!!sb && (gb || lc(g.stem)) === sb); };
  for (const b of [...familyBases(f.stem), lc(f.stem)]) {
    for (const g of ctx._famIdx.get(d + '|' + b) || []) {
      if (g === f || !g.w || !g.h) continue;
      // 상태만 다른 짝이 똑같은 크기면(ListItem ↔ ListItemSelected) 이건 상태 한 장 그림
      if (g.w === f.w && g.h === f.h && statePair(g)) res.sameState = true;
      // 식구가 이 그림의 정수배(2~64배)면 이 그림이 한 칸짜리
      if ((g.h === f.h && g.w > f.w && g.w % f.w === 0 && g.w / f.w <= 64) || (g.w === f.w && g.h > f.h && g.h % f.h === 0 && g.h / f.h <= 64)) res.single = true;
      // 식구가 이 그림을 나누어떨어지게 하는 크기면 그게 칸 크기 후보
      let c = null;
      if (g.h === f.h && g.w < f.w && f.w % g.w === 0 && f.w / g.w <= 64) c = [g.w, g.h];
      else if (g.w === f.w && g.h < f.h && f.h % g.h === 0 && f.h / g.h <= 64) c = [g.w, g.h];
      if (!c || c[0] < 4 || c[1] < 4 || seen.has(c.join('x'))) continue;
      seen.add(c.join('x'));
      // 끝 낱말이 상태(눌림·뗌·꺼짐 …)만 다를 때만 그 크기를 믿음. 그 밖의 식구(Thin·Handle·Arrow …)는 "같은 크기면 먼저" 정도로만
      if (statePair(g)) res.touch.push([c[0], c[1], `옆의 ${g.n} 과 같은 크기로 칸을 나눔 (프레임이 틈 없이 붙어 있음)`]);
      else res.fam.push([c[0], c[1]]);
    }
  }
  if (res.touch.length || res.fam.length) res.single = false; // 둘 다면 칸 크기 단서를 믿음 (그 사이 크기)
  return res;
}

export function hintsFor(f, ctx, extraCells = []) {
  const hints = { ...nameHints(f.n) };
  // 팩을 열 때 고른 칸 크기 (이름에 적힌 크기가 없을 때 가장 먼저 맞춰 봄)
  if (ctx.userCell && !hints.cellW) extraCells = [[ctx.userCell[0], ctx.userCell[1], '팩을 열 때 고른 칸 크기와 맞음'], ...extraCells];
  const ase = ctx.files.filter(a => a.k === 'aseprite' && a.ase && lc(a.char) === lc(f.char) && lc(a.action) === lc(f.action));
  ase.sort((a, b) => (a.variants.includes('pivoted') ? 1 : 0) - (b.variants.includes('pivoted') ? 1 : 0));
  const cells = [];
  for (const a of ase) cells.push([a.ase.width, a.ase.height, '같은 동작 Aseprite 캔버스 크기와 칸이 같음']);
  for (const c of extraCells) cells.push(c);
  if (cells.length) hints.cells = cells;
  // 프레임이 딱 붙은 띠(틈 없음)를 위한 단서: 이름 식구(끝 낱말만 다른 그림)의 크기
  const fam = familyHints(f, ctx);
  if (fam.touch.length) hints.touch = fam.touch;
  if (fam.fam.length) hints.fam = fam.fam;
  if (fam.single || (fam.sameState && !fam.touch.length)) hints.singleFrame = true;
  // 이름에 움직임 낱말이 있으면 프레임이 붙은 띠도 나눠 본다 (색까지 닮아야 함)
  if (UI_ANIM.test(spaced(f.stem)) || hasActionWord(f.stem)) hints.animName = true;
  const main = ase.find(a => !a.variants.includes('pivoted')) || ase[0];
  if (main && !isFxVariant(f.variants) && f.pre !== 'fx') hints.expected = main.ase.frameCount;
  // UI 는 가로로 긴 한 장 그림(배너·바)이 많아서 "정사각형 칸이 이어진 것" 추측을 하지 않는다
  if (['background', 'tileset', 'preview', 'font', 'ui'].includes(f.pre)) hints.allowSquare = false;
  return hints;
}

// 칸끼리 얼마나 비슷한가: 칸마다 그 칸에 든 덩어리들의 상자(칸 기준 위치)와 픽셀 수를 모아
//   iou = 이웃한 칸끼리 상자가 겹치는 정도의 가운데값 (애니메이션은 같은 자리에 비슷한 크기 → 높음)
//   cv  = 칸마다 픽셀 수가 얼마나 들쭉날쭉한가 (표준편차 ÷ 평균)
export function cellSpread(sh, objs) {
  if (!sh || sh.mode !== 'grid' || !objs || !objs.length) return null;
  const cw = sh.cellW, ch = sh.cellH, ox = sh.offX || 0, oy = sh.offY || 0, gx = sh.gapX || 0, gy = sh.gapY || 0;
  const cols = Math.max(1, sh.cols || 1);
  const cells = new Map();
  for (const o of objs) {
    const cx = o.x + o.w / 2 - ox, cy = o.y + o.h / 2 - oy;
    const c = Math.floor(cx / (cw + gx)), r = Math.floor(cy / (ch + gy));
    if (c < 0 || r < 0 || c >= cols) continue;
    const k = r * cols + c;
    const x0 = o.x - (ox + c * (cw + gx)), y0 = o.y - (oy + r * (ch + gy));
    let e = cells.get(k);
    if (!e) { e = { x0, y0, x1: x0 + o.w, y1: y0 + o.h, px: 0, n: 0 }; cells.set(k, e); }
    e.x0 = Math.min(e.x0, x0); e.y0 = Math.min(e.y0, y0); e.x1 = Math.max(e.x1, x0 + o.w); e.y1 = Math.max(e.y1, y0 + o.h);
    e.px += o.px; e.n++;
  }
  const keys = [...cells.keys()].sort((a, b) => a - b);
  if (keys.length < 2) return null;
  const ious = [];
  for (let i = 1; i < keys.length; i++) {
    const a = cells.get(keys[i - 1]), b = cells.get(keys[i]);
    const iw = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), ih = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    const inter = iw > 0 && ih > 0 ? iw * ih : 0;
    const uni = (a.x1 - a.x0) * (a.y1 - a.y0) + (b.x1 - b.x0) * (b.y1 - b.y0) - inter;
    ious.push(uni ? inter / uni : 0);
  }
  ious.sort((a, b) => a - b);
  const pxs = keys.map(k => cells.get(k).px);
  const mean = pxs.reduce((a, b) => a + b, 0) / pxs.length;
  const sd = Math.sqrt(pxs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / pxs.length);
  const n = keys.reduce((a, k) => a + cells.get(k).n, 0);
  return { cells: keys.length, perCell: n / keys.length, iou: ious[ious.length >> 1], cv: mean ? sd / mean : 0 };
}

// 번호 붙은 낱장들이 애니메이션이 아니라 "서로 다른 그림 모음"인가 → 이유 글 또는 null
// 애니메이션은 앞뒤 프레임이 같은 색을 쓰고 모양도 많이 겹친다. 아이콘·초상화 모음은 장마다 색·모양이 다르다.
// 단, 번쩍이는 피격(색이 확 바뀜)·효과 조각처럼 덜 닮은 진짜 애니메이션도 있어서, 동작 낱말·"폴더 이름 = 파일 이름"·부위별 판이면 애니메이션으로 둔다.
export function numberedSetLike(arr, analyses, folderNamedHit) {
  const f = arr[0].it.main;
  if (f.separated || folderNamedHit) return null;
  const words = spaced(arr[0].sp.prefix || '') + ' ' + dirsOf(f.p).slice(-2).map(d => spaced(cleanDir(d))).join(' ');
  if (hasActionWord(words) || UI_ANIM.test(words) || KW.fx.test(words)) return null;
  const sims = [];
  for (let k = 1; k < arr.length; k++) {
    const s = sigSimilarity(analyses.get(arr[k - 1].it.main.p)?.sig, analyses.get(arr[k].it.main.p)?.sig);
    if (s) sims.push(s);
  }
  if (!sims.length) return null;
  const med = a => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
  const color = med(sims.map(s => s.color)), shape = med(sims.map(s => s.shape));
  if (color < 0.8 && shape < 0.75) return `앞뒤 그림이 색(${color.toFixed(2)})도 모양(${shape.toFixed(2)})도 별로 안 닮음`;
  return null;
}

// 팩을 열 때 묻는 창에 미리 골라 둘 종류: 팩 이름 낱말로 짐작
export const PACK_KINDS = [
  { key: 'auto', label: '자동 (섞여 있음)', hint: '파일마다 이름·폴더·그림을 보고 나눠요' },
  { key: 'char', label: '캐릭터·몬스터 애니메이션', hint: '그림은 기본으로 동작 애니메이션(시트·프레임 묶음)으로' },
  { key: 'fx', label: '효과 (FX)', hint: '애니메이션은 폴더 이름과 상관없이 모두 효과로' },
  { key: 'ui', label: 'UI · 아이콘', hint: '그림은 모두 UI 로 (타일셋·소개 그림·폰트만 빼고)' },
  { key: 'tiles', label: '타일셋 · 맵', hint: '그림은 기본으로 타일셋으로 (움직임 이름이 붙은 건 애니메이션)' },
  { key: 'props', label: '소품 · 오브젝트', hint: '덩어리가 여럿인 그림은 오브젝트 모음으로 (덩어리마다 자르기)' },
  { key: 'bg', label: '배경', hint: '그림은 기본으로 배경으로 (움직임 이름이 붙은 건 애니메이션)' },
];
export function guessPackKind(name) {
  const n = spaced(name || '');
  if (KW.fx.test(n) && !hasActionWord(name)) return 'fx';
  if (KW.ui.test(n)) return 'ui';
  if (PROP_WORDS.test(n)) return 'props';
  if (KW.tileset.test(n)) return 'tiles';
  if (KW.bgStrong.test(n)) return 'bg';
  if (/(^|[^a-z])(characters?|chars?|heroes|hero|monsters?|enemy|enemies|mobs?|npcs?|players?|knights?|warriors?|creatures?|bosses|boss)([^a-z]|$)/i.test(n)) return 'char';
  return 'auto';
}

// 오브젝트 모음인가: an.objects(덩어리 상자들)와 칸 분석, 이름을 같이 본다
export function objectSheetLike(f, an, group, packFx = false, packProps = false, packChar = false) {
  // 판단은 상자가 겹치는 덩어리를 합친 수로 (자르는 건 따로 — detect.js findObjects 의 merged 설명)
  const objs = an && an.objects && (an.objects.merged || an.objects);
  if (!objs || objs.length < 3) return false;
  if (['fx', 'ui', 'preview', 'font'].includes(group) || f.part || f.fontPage) return false;
  if (packFx) return false; // 효과 팩: 칸마다 알갱이가 여럿인 효과 시트가 많음
  // 이름이나 바로 위 폴더에 tile 이 있으면 타일 격자가 맞음 (Tilesets/Main.png)
  if (KW.tileset.test(spaced(f.stem)) || dirsOf(f.p).slice(-2).some(d => KW.tileset.test(spaced(cleanDir(d))))) return false;
  if (hasActionWord(f.stem) || UI_ANIM.test(spaced(f.stem))) return false; // 동작 이름이면 애니메이션
  const sh = an.sheet;
  const grid = sh && sh.mode === 'grid';
  if (grid && sh.confidence >= 0.9) return false; // 이름·Aseprite 로 칸이 확실한 시트
  const big = objs.filter(o => o.px >= 6);
  if (big.length < 3) return false;
  const areas = big.map(o => o.w * o.h).sort((a, b) => a - b);
  const variety = areas[areas.length - 1] / Math.max(1, areas[0]);
  const perCell = big.length / (grid ? Math.max(1, sh.frameCount - (sh.emptyInside || 0)) : 1);
  // 가로 한 줄 시트에 칸마다 덩어리 하나 = 보통 애니메이션 (스케이트보드 타기 등)
  if (grid && sh.rows === 1 && perCell <= 1.3) return false;
  // 소품 팩이라고 골랐으면 모든 그림을 소품 낱말이 있는 것처럼 봄
  const kw = packProps || PROP_WORDS.test(spaced(f.stem)) || dirsOf(f.p).slice(-2).some(d => PROP_WORDS.test(spaced(cleanDir(d))));
  if (kw) return variety >= 2 || perCell >= 1.5 || !grid;
  if (packChar) return false; // 캐릭터 팩이라고 골랐으면 낱말 없는 그림은 애니메이션 쪽으로
  // 낱말이 없으면 구조만으로 (더 엄격): 배경·레이어는 빼고, 크기가 아주 제각각이고, 칸 하나에 여러 덩어리가 들거나 칸을 못 찾음
  if (group === 'background' || KW.bgStrong.test(spaced(f.p)) || /^(layer|plx|parallax)(?=[\s_\-\d]|$)/i.test(f.stem)) return false;
  if (big.length < 4 || variety < 4) return false;
  // 칸을 못 찾았거나, 한 칸이 한 줄 전체인 세로 시트인데 칸마다 덩어리가 여럿 (풀·울타리를 줄줄이 늘어놓은 시트)
  if (!grid || (sh.cols === 1 && perCell >= 2)) return true;
  // 칸은 찾았지만: 칸마다 덩어리가 여럿이고, 칸끼리 크기가 들쭉날쭉하고, 같은 자리에 있지도 않음 (애니메이션이면 비슷함)
  const sp = cellSpread(sh, objs);
  return !!sp && sp.perCell >= 2.5 && sp.cv >= 0.4 && sp.iou < 0.8;
}

// ----------------------------------------------------------------- 2단계: 항목 만들기
// analyses: Map(path -> {sheet: analyzeSheet 결과, opaque: 0~1})
export function buildItems(ctx, analyses) {
  const items = [];
  let nid = 0;
  const mk = (o) => { const it = { id: 'i' + (++nid), include: true, ...o }; items.push(it); return it; };
  const singles = [];

  for (const f of ctx.files) {
    if (f.pre === 'attached') continue;
    const base = { files: [f], main: f, name: f.stem, char: f.char, action: f.action, variants: f.variants, w: f.w, h: f.h };
    if (f.k === 'aseprite') {
      const fxLike = isFxVariant(f.variants) || KW.fx.test(spaced(f.base)) || (ctx.packFx && lc(f.char) === lc(ctx.packName));
      // UI 팩의 Aseprite 는 UI 원본
      const uiLike = ctx.packUi || KW.ui.test(spaced(f.base));
      mk({ ...base, group: 'aseprite', kind: 'aseprite', role: uiLike ? 'ui' : fxLike ? 'fx' : 'anim' });
      continue;
    }
    if (f.k !== 'image') {
      const kind = { audio: 'audio', font: 'font', doc: 'doc' }[f.k] || (f.k === 'data' ? 'data' : 'other');
      const it = mk({ ...base, group: f.pre === 'tileset' ? 'tileset' : (f.pre || 'other'), kind });
      if (f.k === 'font' && (f.e === '.fnt' || f.e === '.bmfc')) {
        it.pages = ctx.files.filter(g => g.fontPage && lc(g.p).startsWith(lc(f.p.replace(/\.[^.]+$/, '')))).map(g => g.p);
      }
      continue;
    }
    // 그림
    const an = analyses.get(f.p) || {};
    const sh = an.sheet;
    let isSheet = (sh && sh.mode === 'grid' && sh.frameCount >= 2) || !!f.atlas;
    // 빈틈만 보고 찾았는데 칸이 아주 크거나 아주 길쭉하고 몇 칸 안 되면 애니메이션이 아닐 가능성이 큼 (배경 줄 등)
    // (짝 프레임 데이터가 있으면 그게 정답이라 아래 두 낮추기 규칙은 건너뜀)
    if (isSheet && !f.atlas && sh && sh.confidence <= 0.75 && sh.frameCount <= 4 &&
        (sh.cellW > 512 || sh.cellH > 512 ||
         ((sh.cellW > 3 * sh.cellH || sh.cellH > 3 * sh.cellW) && Math.max(f.w || 0, f.h || 0) >= 512))) isSheet = false;
    let group = f.pre;
    // UI: 움직임 낱말(Press·Hover·Animated …)이 없는데 칸마다 모양이 똑같으면 같은 슬롯·장식이 나란히 놓인 한 장 그림
    const uiAnimName = UI_ANIM.test(spaced(f.stem)) || KW.fx.test(spaced(dirsOf(f.p).join('/')));
    if (isSheet && !f.atlas && sh && group === 'ui' && !uiAnimName && sh.confidence < 0.9 &&
        (sh.sameFrames || sh.frameCount < 3 || Math.min(sh.cellW, sh.cellH) < 8)) isSheet = false;
    const big = (f.w || 0) >= 160 && (f.h || 0) >= 120;
    const wideStrip = (f.w || 0) >= 512 && f.w >= 3 * (f.h || 1);
    const layerName = /^(layer|plx|parallax)(?=[\s_\-\d]|$)/i.test(f.stem);
    // 오브젝트 모음 (맵 소품 시트): 떨어진 덩어리가 여럿이고 크기가 제각각이면 칸 대신 덩어리마다 자른다
    if (f.e !== '.gif' && !f.apng && !f.atlas && objectSheetLike(f, an, group, ctx.packFx, ctx.userKind === 'props', ctx.userKind === 'char')) {
      mk({ ...base, group: 'props', hash: an.hash, kind: 'objects', objects: an.objects, objMerge: 2 });
      continue;
    }
    if (f.e === '.gif' || f.apng) {
      mk({ ...base, group: group || 'preview', kind: 'gif' });
      continue;
    }
    if (f.fontPage) continue; // .fnt 항목에 붙음
    if (!group) {
      if (isSheet) group = 'sheet';
      else if ((wideStrip || (layerName && Math.max(f.w || 0, f.h || 0) >= 128)) && !hasActionWord(f.stem)) group = 'background';
      else if (big && KW.bgWeak.test(f.stem) && !hasActionWord(f.stem)) group = 'background';
      else if (big && (an.opaque || 0) > 0.85 && (f.w >= 256 || f.h >= 256)) group = 'background';
      else group = 'sprite';
    }
    const it = mk({ ...base, group, hash: an.hash, kind: isSheet && !['background', 'preview'].includes(group) ? 'sheet' : 'single',
      role: group === 'fx' ? 'fx' : (group === 'sheet' ? 'anim' : null) });
    if (it.kind === 'sheet') {
      const g0 = sh && sh.mode === 'grid' ? sh : { cellW: f.w || 1, cellH: f.h || 1, offX: 0, offY: 0, gapX: 0, gapY: 0, reason: '짝 프레임 데이터를 씀', confidence: 1, frameCount: 1 };
      it.grid = { cellW: g0.cellW, cellH: g0.cellH, offX: g0.offX, offY: g0.offY, gapX: g0.gapX, gapY: g0.gapY,
        cols: 0, rows: 0, count: 0, skipEmpty: false };
      it.detect = { reason: f.atlas ? '짝 프레임 데이터(' + f.atlas.split('/').pop() + ')를 씀' : g0.reason, confidence: f.atlas ? 1 : g0.confidence, frameCount: g0.frameCount };
      it.frameCount = g0.frameCount;
      // UI 시트: 움직임 낱말이 있고 한 줄짜리면 열자마자 애니메이션으로, 아니면 시트 전체로 보여 줌
      if (group === 'ui') it.uiAnim = (uiAnimName && g0.rows === 1) || !!f.atlas;
    }
    if (group === 'tileset') {
      const nh = nameHints(f.n);
      const uc = ctx.userCell && f.w % ctx.userCell[0] === 0 && f.h % ctx.userCell[1] === 0 ? ctx.userCell : null; // 고른 타일 크기
      const t = nh.cellW || (uc ? uc[0] : guessTile(f.w, f.h));
      it.grid = { cellW: nh.cellW || t, cellH: nh.cellH || (uc ? uc[1] : t), offX: 0, offY: 0, gapX: 0, gapY: 0, cols: 0, rows: 0, count: 0, skipEmpty: false };
      it.kind = 'tiles';
    }
    if (f.atlas) it.atlas = f.atlas;
    // 칸마다 덩어리가 여럿인 시트면 오른쪽에 "오브젝트 모음으로 바꿔 보기" 안내를 띄우려고 숫자를 남김
    if (it.kind === 'sheet' && !f.atlas && !['fx', 'ui'].includes(group)) {
      const objs = an.objects && (an.objects.merged || an.objects);
      const sp = cellSpread(sh, objs);
      if (sp && sp.perCell >= 1.8) it.objHint = { perCell: sp.perCell, objects: objs.length };
    }
    // 번호 묶기 후보: 낱장 그림과 (아틀라스 없는) 시트 둘 다 — 낱장 프레임이 "2칸 시트"로 잘못 읽힐 때가 있어서
    if (['single', 'sheet'].includes(it.kind) && ['sprite', 'fx', 'sheet', 'ui'].includes(group) && !f.atlas) singles.push(it);
  }

  // 같은 폴더의 배경과 높이가 같은 큰 낱장 그림은 배경 레이어로 본다 (패럴랙스 묶음)
  const bgHeights = new Map();
  for (const it of items) {
    if (it.group !== 'background' || !it.h) continue;
    const d = lc(dirsOf(it.main.p).join('/'));
    if (!bgHeights.has(d)) bgHeights.set(d, new Set());
    bgHeights.get(d).add(it.h);
  }
  for (const it of items) {
    if (it.group !== 'sprite' || it.kind !== 'single' || (it.w || 0) < 128) continue;
    const hs = bgHeights.get(lc(dirsOf(it.main.p).join('/')));
    if (hs && hs.has(it.h) && !hasActionWord(it.main.stem)) it.group = 'background';
  }

  // 낱장 번호 묶기 → 프레임 묶음
  const buckets = new Map();
  for (const it of singles) {
    const f = it.main;
    const sp = seqParts(f.stem);
    if (!sp) continue;
    const key = lc(dirsOf(f.p).join('/')) + '|' + lc(sp.prefix);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ it, sp });
  }
  const removed = new Set();
  // 폴더 이름 = 파일 이름 앞부분 인 묶음이 많은 팩이면 (Idle/Idle01.png …) 한 장짜리도 1프레임 동작으로
  const folderNamed = arr => {
    const f = arr[0].it.main;
    const ds = dirsOf(f.p);
    // 부위별 판은 한 단계 위 폴더가 동작 폴더 (SpritesSeparated/JumpMid/Head/JumpMid01.png)
    const folder = lc((f.separated && f.part ? ds[ds.length - 2] : ds[ds.length - 1]) || '').replace(/[\s_\-]/g, '');
    return folder && lc(arr[0].sp.prefix).replace(/[\s_\-]/g, '') === folder;
  };
  const patternCount = [...buckets.values()].filter(a => a.length >= 2 && folderNamed(a)).length;
  for (const [, arr] of buckets) {
    if (arr.length < 2 && !(arr.length === 1 && patternCount >= 3 && folderNamed(arr) &&
        !(arr[0].it.kind === 'sheet' && arr[0].it.frameCount >= 3 && arr[0].it.detect && arr[0].it.detect.confidence >= 0.9))) continue;
    arr.sort((a, b) => a.sp.num - b.sp.num);
    const sameSize = arr.every(x => x.it.w === arr[0].it.w && x.it.h === arr[0].it.h);
    if (!sameSize && arr.length < 3) continue;
    // UI 의 번호 붙은 큰 그림(배경 판 BG 5, BG 6 …)은 애니메이션이 아니라 종류 여러 개
    if (arr.some(x => x.it.group === 'ui') && arr.some(x => Math.max(x.it.w || 0, x.it.h || 0) > 256)) continue;
    const nums = arr.map(x => x.sp.num);
    const span = nums[nums.length - 1] - nums[0] + 1;
    if (span > arr.length * 2 + 2) continue; // 번호가 너무 띄엄띄엄이면 묶지 않음
    // 사용자가 직접 정한 것: 나누기 / 묶기 (팩마다 기억)
    const ov = ctx.seqOverride[arr[0].it.main.p];
    if (ov === 'split') { arr.forEach(x => { x.it.numberedSet = { key: arr[0].it.main.p, n: arr.length, why: '직접 나눔' }; }); continue; }
    // 번호만 붙은 "서로 다른 그림 모음"(아이콘·초상화 등)인가: 앞뒤 그림이 색도 모양도 별로 안 닮음
    if (ov !== 'join') {
      const set = numberedSetLike(arr, analyses, folderNamed(arr));
      if (set) { arr.forEach(x => { x.it.numberedSet = { key: arr[0].it.main.p, n: arr.length, why: set }; }); continue; }
    }
    // 번호만 붙은 "시트 여러 장"인가? (예: hit fx_01, hit fx_02 — 장마다 같은 칸 크기로 3칸 넘게 나뉨)
    // 낱장 프레임이 우연히 빈틈 때문에 나뉜 경우는 장마다 칸 크기가 제각각이라 구분된다.
    const solid = arr.filter(x => {
      const it = x.it;
      if (it.kind !== 'sheet' || !it.grid) return false;
      const cols = Math.floor((it.w || 0) / it.grid.cellW);
      return it.frameCount >= 3 && cols >= 2;
    });
    if (solid.length * 2 > arr.length) {
      const sizes = new Map();
      solid.forEach(x => { const k = x.it.grid.cellW + 'x' + x.it.grid.cellH; sizes.set(k, (sizes.get(k) || 0) + 1); });
      const top = Math.max(...sizes.values());
      const counts = solid.map(x => x.it.frameCount).sort((a, b) => a - b);
      const median = counts[Math.floor(counts.length / 2)];
      const consistent = top / arr.length >= 0.8;
      if (consistent && (arr.length <= 3 || median >= 6)) continue;
    }
    const first = arr[0].it.main;
    const prefix = arr[0].sp.prefix;
    const { base, variants } = splitVariant(prefix || '');
    const action = actionNameFor(first.p, prefix ? base : '', first.char);
    const isFx = arr.some(x => x.it.group === 'fx');
    const folder = dirsOf(first.p).slice(-1)[0] || '';
    let name = prefix || folder || first.stem;
    if (first.separated && first.part) { name = first.part; variants.push('separated'); }
    const isUi = arr.some(x => x.it.group === 'ui');
    const seq = {
      group: isUi ? 'ui' : isFx ? 'fx' : 'sequence', kind: 'sequence', role: isUi ? null : isFx ? 'fx' : 'anim',
      files: arr.map(x => x.it.main), main: first,
      name, part: first.separated ? (first.part || 'all') : null,
      char: first.char, action, variants,
      w: Math.max(...arr.map(x => x.it.w || 0)), h: Math.max(...arr.map(x => x.it.h || 0)),
      sameSize, frameCount: arr.length,
    };
    arr.forEach(x => removed.add(x.it));
    mk(seq);
  }
  let out = items.filter(it => !removed.has(it));

  // 효과 팩: 캐릭터 이름이 따로 없는 애니메이션은 효과로 (효과 팩이라고 직접 골랐으면 폴더 이름과 상관없이 전부)
  if (ctx.packFx) {
    for (const it of out) {
      if (['sheet', 'sequence'].includes(it.group) && !it.part && (ctx.userKind === 'fx' || lc(it.char) === lc(ctx.packName))) { it.group = 'fx'; it.role = 'fx'; }
    }
  }
  // 부위별 판(separated)의 효과 부위는 효과가 아니라 그 동작의 부위
  for (const it of out) {
    if (it.part && it.group === 'fx') { it.group = 'sequence'; it.role = 'anim'; }
  }

  // 같은 동작의 FX 는 그 캐릭터 동작에 딸린 것으로 표시
  const animKeys = new Set(out.filter(it => it.role === 'anim').map(it => lc(it.char) + '|' + lc(it.action)));
  for (const it of out) {
    if (it.group === 'fx' && animKeys.has(lc(it.char) + '|' + lc(it.action))) it.fxOf = it.action;
  }
  // 정렬: 그룹 순서 → (애니메이션은) 캐릭터 → 동작 → 경로, (나머지는) 폴더 경로
  const gi = k => GROUP_KEYS.indexOf(k);
  const animG = new Set(['sheet', 'sequence', 'aseprite', 'fx']);
  const byPath = (a, b) => lc(a.main.p).localeCompare(lc(b.main.p), undefined, { numeric: true });
  out.sort((a, b) => gi(a.group) - gi(b.group) || (animG.has(a.group)
    ? (lc(a.char).localeCompare(lc(b.char)) || lc(a.action).localeCompare(lc(b.action), undefined, { numeric: true }) || byPath(a, b))
    : (lc(folderLabel(a.main.p)).localeCompare(lc(folderLabel(b.main.p)), undefined, { numeric: true }) || byPath(a, b))));
  return out;
}

// 목록 소제목용 폴더 이름: "Sprites/Buttons/Black/x.png" → "Buttons › Black"
export function folderLabel(p) {
  const ds = dirsOf(p).filter(d => d && (/^(part|vol(?:ume)?|set|pack) ?\d+$/i.test(d.trim()) || !isGenericDir(d)));
  return ds.join(' › ');
}

// ----------------------------------------------------------------- 3단계: 같은 그림의 색·종류·상태 묶기
// 이 팩 이름에만 맞춘 규칙이 아니라 "구조"로 알아본다:
//  (1) 같은 부모 아래 하위 폴더들이 같은 파일 이름을 많이 가지고 있으면 → 그 폴더들은 "종류만 다른 판" (색·테마·크기 …)
//      예) Buttons/Black/ButtonA.png, Buttons/Blue/ButtonA.png  /  Themes/Wood/btn.png, Themes/Metal/btn.png
//  (2) 파일 이름 앞이나 끝에 색 낱말이 붙어 있으면 색 판                예) IconSwordRed, red_gem
//  (3) 파일 이름의 마지막 한 마디만 다르면 상태 판                     예) ButtonA_Press / ButtonA_Pressed, bar-bg / bar-fill
//      구분자 없이 붙어 있으면 잘 알려진 상태 낱말일 때만           예) WindowNormal / WindowFocused
export const COLOR_WORDS = new Set(('black white grey gray red blue green yellow orange purple violet pink brown cyan teal gold golden ' +
  'silver bronze copper dark light mono monochrome beige magenta navy lime aqua maroon olive crimson emerald ruby sapphire ' +
  'amber indigo rose color colour colored colors').split(' '));
const STATE_WORDS = ['normal', 'default', 'idle', 'unpressed', 'up', 'off', 'empty', 'inactive', 'disabled', 'locked', 'closed',
  'unchecked', 'unselected', 'highlighted', 'highlight', 'hover', 'hovered', 'over', 'focus', 'focused', 'select', 'selected',
  'press', 'pressed', 'down', 'click', 'clicked', 'active', 'on', 'open', 'opened', 'checked', 'unlocked', 'half', 'full', 'fill', 'filled'];
const COLOR_ORDER = ['black', 'white', 'grey', 'gray', 'red', 'orange', 'yellow', 'gold', 'green', 'blue', 'cyan', 'purple', 'pink', 'brown', 'silver', 'bronze'];

function variantFolders(cands) {
  // parent → child → 그 아래 파일 이름 모음
  const tree = new Map();
  for (const c of cands) {
    const ds = c.ds;
    for (let i = 0; i < ds.length; i++) {
      const parent = lc(ds.slice(0, i).join('/'));
      const child = ds[i];
      const rel = lc(ds.slice(i + 1).join('/') + '/' + c.nameKey);
      if (!tree.has(parent)) tree.set(parent, new Map());
      const m = tree.get(parent);
      if (!m.has(child)) m.set(child, new Set());
      m.get(child).add(rel);
    }
  }
  // 1) 부모마다 "같은 파일 이름을 나눠 가진 형제 폴더" 후보
  const candSets = []; // {parent, kids:[child], set:Set(이름 소문자)}
  for (const [parent, kids] of tree) {
    if (kids.size < 2) continue;
    const count = new Map();
    for (const names of kids.values()) for (const n of names) count.set(n, (count.get(n) || 0) + 1);
    const ok = [];
    for (const [child, names] of kids) {
      let shared = 0;
      for (const n of names) if (count.get(n) >= 2) shared++;
      const colorish = COLOR_WORDS.has(lc(cleanDir(child)));
      if (shared >= 1 && (shared / names.size >= 0.5 || colorish)) ok.push(child);
    }
    if (ok.length >= 2) candSets.push({ parent, kids: ok, set: new Set(ok.map(k => lc(cleanDir(k)))) });
  }
  // 2) 판 폴더인지 확인. 같은 파일 이름을 가진 형제 폴더라도 "서로 다른 물건"(효과 이름 등)일 수 있어서,
  //    (가) 대부분 색 낱말이거나, (나) 거의 같은 이름 묶음이 다른 부모 아래에서도 되풀이될 때만 판으로 본다.
  //    예) lit/strict, grid/packed 는 효과마다 되풀이 → 판.  candle-flame/cloud-drift … 는 한 곳에만 → 서로 다른 효과.
  const jac = (a, b) => { let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i); };
  const out = new Set(); // "parent|child" (소문자)
  for (const cs of candSets) {
    const colorN = cs.kids.filter(k => COLOR_WORDS.has(lc(cleanDir(k)))).length;
    let ok = colorN / cs.kids.length >= 0.6;
    if (!ok) ok = candSets.some(o => o !== cs && o.parent !== cs.parent && jac(cs.set, o.set) >= 0.8);
    if (ok) cs.kids.forEach(c => out.add(cs.parent + '|' + lc(c)));
  }
  return out;
}

// 이름 앞이나 끝의 색 낱말 떼기: "IconSwordRed" → {rest: "IconSword", color: "Red"}
function extractColor(stem) {
  const s = stem.trim();
  const toks = spaced(s).split(/[\s_\-]+/).filter(Boolean);
  if (toks.length >= 2) {
    const last = toks[toks.length - 1], first = toks[0];
    if (COLOR_WORDS.has(lc(last))) return { rest: s.slice(0, s.length - last.length).replace(/[\s_\-]+$/, ''), color: last };
    if (COLOR_WORDS.has(lc(first))) return { rest: s.slice(first.length).replace(/^[\s_\-]+/, ''), color: first };
  }
  return { rest: s, color: null };
}

// 마지막 한 마디 = 상태: "ButtonA_Press" → {base: "ButtonA", state: "Press"}
function splitState(s) {
  // 구분자로 나뉜 마지막 마디 (숫자만인 마디는 아님 — 그건 프레임 번호)
  const m = s.match(/^(.+?)[_\-\s]+([A-Za-z][A-Za-z0-9]*)$/);
  if (m) return { base: m[1], state: m[2] };
  // 구분자 없이 붙은 잘 알려진 상태 낱말 (WindowFocused)
  const sp = spaced(s).split(/\s+/);
  if (sp.length >= 2 && STATE_WORDS.includes(lc(sp[sp.length - 1]))) {
    const st = sp[sp.length - 1];
    return { base: s.slice(0, s.length - st.length), state: st };
  }
  return { base: s, state: '' };
}

function orderStates(list) {
  const rank = v => { const i = STATE_WORDS.indexOf(lc(v)); return v === '' ? -1 : i >= 0 ? i : 100; };
  return list.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true }));
}
function orderColors(list) {
  const rank = v => { const i = COLOR_ORDER.indexOf(lc(v)); return i >= 0 ? i : 100; };
  return list.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true }));
}

// 뜻 없는 그림 파일 이름: 이런 이름이면 폴더 이름(효과·물건 이름)으로 보여 준다
export const GENERIC_STEM = /^(sprite[\s_\-]?sheets?|spritesheets?|sheets?|sprites?|image|img|texture|atlas|frames?|anim(?:ation)?|output|export(?:ed)?|strip|default|main)$/i;
// 팔레트·테마 판을 모아 둔 폴더: 그 아래 폴더 이름이 판 이름 (variants/ember, Themes/Wood …)
const PALETTE_DIR = /^(variants?|palettes?|colou?rs?|skins?|recolou?rs?|alts?|alternates?|themes?)$/i;

function orderAxisValues(key, vals, isColor) {
  if (key === 'st') return orderStates(vals);
  if (isColor) return orderColors(vals);
  return vals.sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b, undefined, { numeric: true })));
}

// items 중 groups 에 든 그림을 묶어서 새 목록을 돌려준다 (원래 항목은 members 로 들어감)
// 묶음 = {kind:'variants', axes:[{key,label,values}], members:[원래 항목 (m.vVals = 축마다 값)], cur:[축마다 값 또는 '*']}
export function groupVariants(items, groups = ['ui', 'sprite', 'preview', 'fx']) {
  const grouped = new Set();
  const made = [];
  let n = 0;
  const cands = [];
  for (const it of items) {
    if (!groups.includes(it.group) || !['single', 'sheet', 'sequence', 'gif'].includes(it.kind)) continue;
    const raw = dirsOf(it.main.p);
    // 팔레트 폴더 (variants/ember) 는 경로에서 빼고 따로 기억
    const ds = [];
    let pal = null, palLabel = null;
    for (let i = 0; i < raw.length; i++) {
      if (PALETTE_DIR.test(cleanDir(raw[i])) && i + 1 < raw.length) { pal = cleanDir(raw[i + 1]); palLabel = cleanDir(raw[i]); i++; continue; }
      ds.push(raw[i]);
    }
    const stem = it.kind === 'sequence' ? (it.name || it.main.stem) : it.main.stem;
    cands.push({ it, ds, stem, pal, palLabel, nameKey: lc(stem) });
  }
  const vdirs = variantFolders(cands);
  const buckets = new Map();
  for (const c of cands) {
    const keep = [], dirVals = [];
    c.ds.forEach((d, i) => {
      const parent = lc(c.ds.slice(0, i).join('/'));
      if (vdirs.has(parent + '|' + lc(d))) dirVals.push(cleanDir(d)); else keep.push(d);
    });
    const vals = {};
    dirVals.forEach((v, i) => { vals['d' + i] = v; });
    if (c.pal !== null) vals.pal = c.pal;
    let base = c.stem, rest = c.stem;
    const genericStem = GENERIC_STEM.test(c.stem.trim());
    if (!genericStem) {
      if (!dirVals.length && c.pal === null) {
        const ec = extractColor(c.stem);
        if (ec.color) vals.col = ec.color;
        rest = ec.rest;
      }
      const ss = splitState(rest);
      base = ss.base;
      if (ss.state) vals.st = ss.state;
    }
    // 이름이 뜻 없으면 (sprite-sheet) 가장 가까운 폴더 이름이 진짜 이름, 그 폴더는 소제목에서 뺀다
    let listKeep = keep;
    if (genericStem) {
      const k2 = keep.filter(d => !isGenericDir(d));
      if (k2.length) {
        const nameDir = k2[k2.length - 1];
        c.it.name = cleanDir(nameDir);
        // 동작 이름도 파일 이름(sprite-sheet → "sprite") 대신 그 폴더 이름으로
        if (GENERIC_STEM.test(String(c.it.action || '').trim())) c.it.action = c.it.name;
        listKeep = keep.slice(0, keep.lastIndexOf(nameDir));
        base = cleanDir(nameDir);
        rest = base;
      }
    }
    c.it.listPath = listKeep.join('/');
    const key = c.it.group + '|' + lc(keep.join('/')) + '|' + lc(base);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ ...c, vals, base, rest, keep, listKeep, genericStem });
  }
  for (const [, arr] of buckets) {
    if (arr.length < 2) continue;
    const keys = [...new Set(arr.flatMap(x => Object.keys(x.vals)))];
    // 축 순서: 폴더 판(d0, d1 …) → 팔레트 → 이름 속 색 → 상태
    const rank = k => (k[0] === 'd' ? +k.slice(1) : k === 'pal' ? 100 : k === 'col' ? 200 : 300);
    keys.sort((a, b) => rank(a) - rank(b));
    const full = x => keys.map(k => x.vals[k] || '').join('|').toLowerCase();
    const seen = new Map();
    arr.forEach(x => seen.set(full(x), (seen.get(full(x)) || 0) + 1));
    const mem = arr.filter(x => seen.get(full(x)) === 1);
    if (mem.length < 2) continue;
    const axes = [];
    for (const k of keys) {
      const raw = [...new Set(mem.map(x => x.vals[k] || ''))];
      if (raw.length < 2) continue;
      const isColor = raw.every(v => v === '' || v.split('/').every(p => COLOR_WORDS.has(lc(p))));
      const values = orderAxisValues(k, raw, isColor);
      let label;
      if (k === 'st') label = raw.every(v => FX_VARIANT.test(v)) ? '효과 조각' : '상태';
      else if (k === 'col' || isColor) label = '색';
      else if (k === 'pal') label = mem.find(x => x.palLabel) ? mem.find(x => x.palLabel).palLabel : '종류';
      else label = '종류';
      axes.push({ key: k, label, values });
    }
    if (!axes.length) continue;
    // 같은 이름표가 겹치면 (종류, 종류) 값으로 구분
    const cnt = {};
    axes.forEach(a => { cnt[a.label] = (cnt[a.label] || 0) + 1; });
    axes.forEach(a => { if (cnt[a.label] > 1) a.label = a.values.filter(Boolean).slice(0, 3).join('·') + (a.values.length > 3 ? '…' : ''); });
    const vid = 'v' + (++n);
    mem.forEach(x => {
      x.it.vVals = axes.map(a => x.vals[a.key] || '');
      x.it.variantOf = vid;
      grouped.add(x.it);
    });
    // 기본으로 보여 줄 판: 축마다 첫 값에 가장 가까운 것
    const score = x => axes.reduce((s, a, i) => s * 100 + a.values.indexOf(x.it.vVals[i]), 0);
    const def = mem.slice().sort((a, b) => score(a) - score(b))[0];
    const onlyState = axes.length === 1 && axes[0].key === 'st';
    const nm = def.genericStem ? def.base : (axes.every(a => a.key !== 'st') && def.vals.st ? def.rest : def.base.replace(/[_\-\s]+$/, ''));
    made.push({
      id: vid, include: mem.every(x => x.it.include !== false), kind: 'variants', group: def.it.group, role: def.it.role || null,
      name: (onlyState ? def.base.replace(/[_\-\s]+$/, '') : nm) || def.stem, main: def.it.main,
      members: mem.map(x => x.it), axes, cur: def.it.vVals.slice(),
      folderPath: def.listKeep.join('/'), char: def.it.char, action: def.genericStem ? def.base : def.base,
      w: Math.max(...mem.map(x => x.it.w || 0)), h: Math.max(...mem.map(x => x.it.h || 0)),
    });
  }
  // 이름·폴더로 안 묶인 낱장 중, 같은 폴더에 픽셀까지 똑같은 그림이 여러 개면 한 줄로 (포토샵 레이어 출력 팩에 흔함)
  const dup = new Map();
  for (const it of items) {
    if (grouped.has(it) || !groups.includes(it.group) || it.kind !== 'single' || !it.hash) continue;
    const k = it.group + '|' + lc(dirsOf(it.main.p).join('/')) + '|' + it.hash;
    if (!dup.has(k)) dup.set(k, []);
    dup.get(k).push(it);
  }
  for (const [, arr] of dup) {
    if (arr.length < 2) continue;
    arr.sort((a, b) => lc(a.main.p).localeCompare(lc(b.main.p), undefined, { numeric: true }));
    const vid = 'v' + (++n);
    arr.forEach(it => { it.vVals = [it.main.stem]; it.variantOf = vid; grouped.add(it); });
    made.push({
      id: vid, include: arr.every(x => x.include !== false), kind: 'variants', group: arr[0].group, role: null,
      name: `${arr[0].main.stem} (같은 그림 ${arr.length}개)`, main: arr[0].main,
      members: arr, axes: [{ key: 'dup', label: '같은 그림', values: arr.map(x => x.main.stem) }],
      cur: [arr[0].main.stem], folderPath: arr[0].listPath !== undefined ? arr[0].listPath : dirsOf(arr[0].main.p).join('/'),
      char: arr[0].char, action: arr[0].action, w: arr[0].w, h: arr[0].h, dupes: true,
    });
  }
  const out = items.filter(it => !grouped.has(it)).concat(made);
  const gi = k => GROUP_KEYS.indexOf(k);
  const animG = new Set(['sheet', 'sequence', 'aseprite']);
  const fl = it => lc(listFolder(it));
  const nm = it => lc(it.kind === 'variants' ? it.name : (it.name || it.main.p.split('/').pop()));
  out.sort((a, b) => gi(a.group) - gi(b.group) || (animG.has(a.group)
    ? (lc(a.char).localeCompare(lc(b.char)) || lc(a.action).localeCompare(lc(b.action), undefined, { numeric: true }) || lc(a.main.p).localeCompare(lc(b.main.p)))
    : (fl(a).localeCompare(fl(b), undefined, { numeric: true }) || nm(a).localeCompare(nm(b), undefined, { numeric: true }))));
  return out;
}

// 목록 소제목에 쓸 폴더 (묶음은 색·종류 폴더를 뺀 경로)
const TOP_SAME = { fx: /^(effects?|fx|vfx)$/i, ui: /^(ui|gui|hud)$/i, background: /^(backgrounds?|bgs?)$/i, tileset: /^(tiles?|tilesets?)$/i };
export function listFolder(it) {
  let label;
  if (it.kind === 'variants') label = folderLabel((it.folderPath ? it.folderPath + '/' : '') + '_');
  else if (it.listPath !== undefined) label = folderLabel((it.listPath ? it.listPath + '/' : '') + '_');
  else label = folderLabel(it.main.p);
  const parts = label ? label.split(' › ') : [];
  const re = TOP_SAME[it.group];
  if (re && parts.length > 1 && re.test(parts[0])) parts.shift();
  return parts.join(' › ');
}

function guessTile(w, h) {
  for (const t of [16, 32, 8, 24, 48, 64]) if (w % t === 0 && h % t === 0) return t;
  return 16;
}

// 시트 두 번째 분석이 필요한 것: 같은 동작의 다른 시트가 확실하게 찾은 칸 크기를 힌트로
export function siblingCells(ctx, analyses) {
  const byAction = new Map();
  for (const f of ctx.files) {
    if (f.k !== 'image') continue;
    const a = analyses.get(f.p);
    if (!a || !a.sheet || a.sheet.mode !== 'grid' || a.sheet.confidence < 0.9) continue;
    const key = lc(f.char) + '|' + lc(f.action);
    if (!byAction.has(key)) byAction.set(key, []);
    byAction.get(key).push([a.sheet.cellW, a.sheet.cellH, '같은 동작의 다른 시트와 칸 크기가 같음']);
  }
  // 같은 폴더 시트들의 칸 크기 다수결 (3장 이상, 60% 이상이 같은 크기일 때)
  const byDir = new Map();
  for (const f of ctx.files) {
    if (f.k !== 'image') continue;
    const a = analyses.get(f.p);
    if (!a || !a.sheet || a.sheet.mode !== 'grid') continue;
    const d = lc(dirsOf(f.p).join('/'));
    if (!byDir.has(d)) byDir.set(d, new Map());
    const m = byDir.get(d);
    const k = a.sheet.cellW + 'x' + a.sheet.cellH;
    m.set(k, (m.get(k) || 0) + 1);
  }
  const majority = new Map();
  const all = new Map();
  for (const [d, m] of byDir) {
    const total = [...m.values()].reduce((s, v) => s + v, 0);
    const [k, n] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    if (total >= 3 && n / total >= 0.6) majority.set(d, k.split('x').map(Number));
    for (const [kk, v] of m) all.set(kk, (all.get(kk) || 0) + v);
  }
  // 팩 전체 다수결 (10장 이상, 60% 이상)
  if (all.size) {
    const total = [...all.values()].reduce((s, v) => s + v, 0);
    const [k, n] = [...all.entries()].sort((a, b) => b[1] - a[1])[0];
    if (total >= 10 && n / total >= 0.6) majority.set('*', k.split('x').map(Number));
  }
  const redo = [];
  for (const f of ctx.files) {
    if (f.k !== 'image') continue;
    const a = analyses.get(f.p);
    if (!a || !a.sheet || a.sheet.confidence >= 0.9) continue;
    const cells = [...(byAction.get(lc(f.char) + '|' + lc(f.action)) || [])];
    const mj = majority.get(lc(dirsOf(f.p).join('/')));
    if (mj && !(a.sheet.cellW === mj[0] && a.sheet.cellH === mj[1])) cells.push([mj[0], mj[1], '같은 폴더 시트 대부분과 칸 크기를 맞춤']);
    const mall = majority.get('*');
    if (mall && !(a.sheet.cellW === mall[0] && a.sheet.cellH === mall[1])) cells.push([mall[0], mall[1], '팩 안 시트 대부분과 칸 크기를 맞춤']);
    if (cells.length) redo.push({ f, cells });
  }
  return redo;
}

// 시트마다 "줄마다 따로" 를 정한다. maskOf(path) → {mask, w, h} 또는 null
export function applyRowModes(items, maskOf, rowInfoFn) {
  for (const it of items) {
    if (it.kind !== 'sheet' || !it.grid || it.atlas || it.group === 'ui') continue;
    const m = maskOf(it.main.p);
    if (!m) continue;
    const ri = rowInfoFn(m.mask, m.w, m.h, it.grid);
    it.rowInfo = { rows: ri.rows, cols: ri.cols, perRow: ri.perRow.map(p => p.filled), variants: ri.variants, rowsEndEarly: ri.rowsEndEarly };
    if (ri.rowMode) {
      it.rowMode = true;
      // 색만 다른 판이면 모든 줄을 나란히 같이 재생해서 색을 한눈에 비교, 아니면 첫 줄
      it.sheetRange = ri.variants ? { type: 'allrows' } : { type: 'row', index: 0 };
    }
  }
}
