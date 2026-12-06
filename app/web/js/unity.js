// 유니티로 바로 넣는 애니메이션 파일 만들기
//  - 이름.png       : 프레임을 칸칸이 모은 시트
//  - 이름.png.meta  : 유니티 가져오기 설정 (도트용: 포인트 필터·압축 없음·밉맵 없음, 프레임마다 스프라이트로 자름)
//  - 이름.anim      : 애니메이션 (프레임마다 시간이 따로 기록됨, SpriteRenderer.m_Sprite 를 바꿈)
// .meta 의 guid·스프라이트 번호를 우리가 정해서 쓰기 때문에, 폴더째 Assets 에 넣으면 .anim 이 그 스프라이트를 바로 찾는다.

const enc = new TextEncoder();

async function digest(text) {
  const b = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
  return b;
}
const toHex = b => [...b].map(x => x.toString(16).padStart(2, '0')).join('');

// 같은 내보내기 경로면 같은 guid (다시 내보내도 유니티에서 연결이 안 끊기게)
export async function guidFor(seed) { return toHex((await digest('guid|' + seed)).slice(0, 16)); }
async function internalId(seed) {
  const b = await digest('id|' + seed);
  let v = 0n;
  for (let i = 0; i < 8; i++) v = (v << 8n) | BigInt(b[i]);
  v &= (1n << 62n) - 1n; // 양수 64비트
  if (v < 1000000n) v += 1000000n;
  return v.toString();
}

// 유니티 YAML 에 그대로 써도 안전한 이름 (한글 등 글자·숫자는 그대로, 나머지 기호는 _)
export const yname = s => String(s).replace(/[^\p{L}\p{N}_\-.]/gu, '_').replace(/^[-.]/, '_') || '_';
const num = x => (Math.round(x * 1e6) / 1e6).toString();

// 프레임을 칸칸이 모은다 (가로 4096 을 넘지 않게 줄을 바꿈)
export function packFrames(frames, w, h) {
  const n = frames.length;
  const cols = Math.max(1, Math.min(n, Math.floor(4096 / w) || 1));
  const rows = Math.ceil(n / cols);
  const W = cols * w, H = rows * h;
  const data = new Uint8ClampedArray(W * H * 4);
  const rects = [];
  frames.forEach((d, k) => {
    const x = (k % cols) * w, y = Math.floor(k / cols) * h;
    for (let yy = 0; yy < h; yy++) data.set(d.subarray(yy * w * 4, (yy + 1) * w * 4), ((y + yy) * W + x) * 4);
    rects.push({ x, y, w, h });
  });
  return { w: W, h: H, data, rects };
}

const pow2 = n => { let p = 32; while (p < n && p < 16384) p *= 2; return p; };

// 기준점: 'bottom'(발밑) · 'center'(가운데) · {x, y}(그림 안 비율, 유니티처럼 아래가 0 — 그림 밖도 됨)
const pivotOf = p => (p === 'bottom' ? { a: 7, v: '{x: 0.5, y: 0}' }
  : p && typeof p === 'object' ? { a: 9, v: `{x: ${num(p.x)}, y: ${num(p.y)}}` } : { a: 0, v: '{x: 0.5, y: 0.5}' });

// sprites: [{name, rect:{x,y,w,h} (위에서부터), internalID, spriteID, pivot?(스프라이트마다 따로)}]
export function textureMeta({ guid, texW, texH, sprites, ppu, pivot, mode = 2 }) {
  const { a: align, v: pv } = pivotOf(pivot);
  const max = pow2(Math.max(texW, texH)); // 이보다 작으면 유니티가 그림을 줄여 버림
  const L = [];
  L.push('fileFormatVersion: 2', `guid: ${guid}`, 'TextureImporter:', '  internalIDToNameTable: []', '  externalObjects: {}', '  serializedVersion: 13',
    '  mipmaps:', '    mipMapMode: 0', '    enableMipMap: 0', '    sRGBTexture: 1', '    linearTexture: 0', '    fadeOut: 0', '    borderMipMap: 0',
    '    mipMapsPreserveCoverage: 0', '    alphaTestReferenceValue: 0.5', '    mipMapFadeDistanceStart: 1', '    mipMapFadeDistanceEnd: 3',
    '  bumpmap:', '    convertToNormalMap: 0', '    externalNormalMap: 0', '    heightScale: 0.25', '    normalMapFilter: 0', '    flipGreenChannel: 0',
    '  isReadable: 0', '  streamingMipmaps: 0', '  streamingMipmapsPriority: 0', '  vTOnly: 0', '  ignoreMipmapLimit: 0', '  grayScaleToAlpha: 0',
    '  generateCubemap: 6', '  cubemapConvolution: 0', '  seamlessCubemap: 0', '  textureFormat: 1', `  maxTextureSize: ${max}`,
    '  textureSettings:', '    serializedVersion: 2', '    filterMode: 0', '    aniso: 1', '    mipBias: 0', '    wrapU: 1', '    wrapV: 1', '    wrapW: 1',
    '  nPOTScale: 0', '  lightmap: 0', '  compressionQuality: 50', `  spriteMode: ${mode}`, '  spriteExtrude: 1', '  spriteMeshType: 0',
    `  alignment: ${align}`, `  spritePivot: ${pv}`, `  spritePixelsToUnits: ${ppu}`, '  spriteBorder: {x: 0, y: 0, z: 0, w: 0}',
    '  spriteGenerateFallbackPhysicsShape: 1', '  alphaUsage: 1', '  alphaIsTransparency: 1', '  spriteTessellationDetail: -1', '  textureType: 8',
    '  textureShape: 1', '  singleChannelComponent: 0', '  flipbookRows: 1', '  flipbookColumns: 1', '  maxTextureSizeSet: 0', '  compressionQualitySet: 0',
    '  textureFormatSet: 0', '  ignorePngGamma: 0', '  applyGammaDecoding: 0', '  swizzle: 50462976', '  cookieLightType: 0', '  platformSettings:');
  for (const target of ['DefaultTexturePlatform', 'Standalone']) {
    L.push('  - serializedVersion: 3', `    buildTarget: ${target}`, `    maxTextureSize: ${max}`, '    resizeAlgorithm: 0', '    textureFormat: -1',
      '    textureCompression: 0', '    compressionQuality: 50', '    crunchedCompression: 0', '    allowsAlphaSplitting: 0',
      `    overridden: ${target === 'DefaultTexturePlatform' ? 0 : 0}`, '    ignorePlatformSupport: 0', '    androidETC2FallbackOverride: 0',
      '    forceMaximumCompressionQuality_BC6H_BC7: 0');
  }
  L.push('  spriteSheet:', '    serializedVersion: 2', sprites.length ? '    sprites:' : '    sprites: []');
  for (const s of sprites) {
    const sp = s.pivot ? pivotOf(s.pivot) : { a: align, v: pv };
    L.push('    - serializedVersion: 2', `      name: ${yname(s.name)}`, '      rect:', '        serializedVersion: 2',
      `        x: ${s.rect.x}`, `        y: ${texH - s.rect.y - s.rect.h}`, `        width: ${s.rect.w}`, `        height: ${s.rect.h}`,
      `      alignment: ${sp.a}`, `      pivot: ${sp.v}`, '      border: {x: 0, y: 0, z: 0, w: 0}', '      customData: ', '      outline: []',
      '      physicsShape: []', '      tessellationDetail: -1', '      bones: []', `      spriteID: ${s.spriteID}`, `      internalID: ${s.internalID}`,
      '      vertices: []', '      indices: ', '      edges: []', '      weights: []');
  }
  L.push('    outline: []', '    customData: ', '    physicsShape: []', '    bones: []', '    spriteID: ', '    internalID: 0', '    vertices: []',
    '    indices: ', '    edges: []', '    weights: []', '    secondaryTextures: []', '    spriteCustomMetadata:', '      entries: []', sprites.length ? '    nameFileIdTable:' : '    nameFileIdTable: {}');
  for (const s of sprites) L.push(`      ${yname(s.name)}: ${s.internalID}`);
  L.push('  mipmapLimitGroupName: ', '  pSDRemoveMatte: 0', '  userData: ', '  assetBundleName: ', '  assetBundleVariant: ', '');
  return L.join('\n');
}

// 한 장 그림: 스프라이트 하나(Single), 도트용 설정
export async function singleMeta({ seed, texW, texH, ppu = 100, pivot = 'center' }) {
  return textureMeta({ guid: await guidFor(seed), texW, texH, sprites: [], ppu, pivot, mode: 1 });
}

// 한 장에 여러 스프라이트(타일·소품 오브젝트·정지 시트 칸): rects 는 위에서부터 잰 {x,y,w,h}
export async function spritesMeta({ seed, names, rects, texW, texH, ppu = 100, pivot = 'center' }) {
  const sprites = [];
  for (let k = 0; k < rects.length; k++) {
    sprites.push({ name: names[k], rect: rects[k], internalID: await internalId(`${seed}|${k}`), spriteID: toHex((await digest(`sid|${seed}|${k}`)).slice(0, 16)) });
  }
  return textureMeta({ guid: await guidFor(seed), texW, texH, sprites, ppu, pivot, mode: 2 });
}

// 유니티 .anim 이벤트: [{t: 초, name}] → m_Events (오브젝트의 스크립트에 OnAnimEvent(string) 가 있어야 받음)
function eventsYaml(events) {
  if (!events || !events.length) return ['  m_Events: []'];
  const L = ['  m_Events:'];
  for (const e of events.slice().sort((a, b) => a.t - b.t)) {
    L.push(`  - time: ${num(e.t)}`, '    functionName: OnAnimEvent', `    data: ${String(e.name).replace(/[\r\n:#]/g, '_')}`,
      '    objectReferenceParameter: {fileID: 0}', '    floatParameter: 0', '    intParameter: 0', '    messageOptions: 0');
  }
  return L;
}

// keys: [{t: 초, sprite: 스프라이트 번호}] (마지막 프레임도 제 시간만큼 보이게 끝에 같은 스프라이트 키를 하나 더 둠)
export function animClip({ name, guid, keys, stop, loop, sampleRate, events = null }) {
  const ref = id => `{fileID: ${id}, guid: ${guid}, type: 3}`;
  const L = ['%YAML 1.1', '%TAG !u! tag:unity3d.com,2011:', '--- !u!74 &7400000', 'AnimationClip:', '  m_ObjectHideFlags: 0',
    '  m_CorrespondingSourceObject: {fileID: 0}', '  m_PrefabInstance: {fileID: 0}', '  m_PrefabAsset: {fileID: 0}', `  m_Name: ${yname(name)}`,
    '  serializedVersion: 7', '  m_Legacy: 0', '  m_Compressed: 0', '  m_UseHighQualityCurve: 1', '  m_RotationCurves: []',
    '  m_CompressedRotationCurves: []', '  m_EulerCurves: []', '  m_PositionCurves: []', '  m_ScaleCurves: []', '  m_FloatCurves: []',
    '  m_PPtrCurves:', '  - serializedVersion: 2', '    curve:'];
  for (const k of keys) L.push(`    - time: ${num(k.t)}`, `      value: ${ref(k.sprite)}`);
  L.push('    attribute: m_Sprite', '    path: ', '    classID: 212', '    script: {fileID: 0}', '    flags: 2',
    `  m_SampleRate: ${sampleRate}`, '  m_WrapMode: 0', '  m_Bounds:', '    m_Center: {x: 0, y: 0, z: 0}', '    m_Extent: {x: 0, y: 0, z: 0}',
    '  m_ClipBindingConstant:', '    genericBindings:', '    - serializedVersion: 2', '      path: 0', '      attribute: 0', '      script: {fileID: 0}',
    '      typeID: 212', '      customType: 23', '      isPPtrCurve: 1', '      isIntCurve: 0', '      isSerializeReferenceCurve: 0', '      metaData: 0', '    pptrCurveMapping:');
  for (const k of keys) L.push(`    - ${ref(k.sprite)}`);
  L.push('  m_AnimationClipSettings:', '    serializedVersion: 2', '    m_AdditiveReferencePoseClip: {fileID: 0}', '    m_AdditiveReferencePoseTime: 0',
    '    m_StartTime: 0', `    m_StopTime: ${num(stop)}`, '    m_OrientationOffsetY: 0', '    m_Level: 0', '    m_CycleOffset: 0',
    '    m_HasAdditiveReferencePose: 0', `    m_LoopTime: ${loop ? 1 : 0}`, '    m_LoopBlend: 0', '    m_LoopBlendOrientation: 0',
    '    m_LoopBlendPositionY: 0', '    m_LoopBlendPositionXZ: 0', '    m_KeepOriginalOrientation: 0', '    m_KeepOriginalPositionY: 1',
    '    m_KeepOriginalPositionXZ: 0', '    m_HeightFromFeet: 0', '    m_Mirror: 0', '  m_EditorCurves: []', '  m_EulerEditorCurves: []',
    '  m_HasGenericRootTransform: 0', '  m_HasMotionFloatCurves: 0', ...eventsYaml(events), '');
  return L.join('\n');
}

// 애니메이션 하나 → {png:{w,h,data}, meta, anim, info}
// frames: [rgba], durations: [ms], loopMode: 'loop'|'once'|'pingpong', seed: 내보내기 경로(같으면 같은 guid)
// frameEvents: 프레임마다 이벤트 이름 배열 (주면 .anim 에 이벤트로)
export async function unityFiles({ name, frames, w, h, durations, loopMode = 'loop', pivot = 'center', ppu = 100, seed, frameEvents = null }) {
  let order = frames.map((_, k) => k);
  if (loopMode === 'pingpong' && frames.length > 2) order = order.concat(order.slice(1, -1).reverse());
  const sheet = packFrames(frames, w, h);
  const guid = await guidFor(seed);
  const sprites = [];
  for (let k = 0; k < frames.length; k++) {
    sprites.push({ name: `${name}_${k}`, rect: sheet.rects[k], internalID: await internalId(`${seed}|${k}`), spriteID: toHex((await digest(`sid|${seed}|${k}`)).slice(0, 16)) });
  }
  const same = durations.every(d => Math.abs(d - durations[0]) < 1e-6);
  const sampleRate = same && durations[0] ? Math.max(1, Math.round(1000 / durations[0])) : 60;
  const keys = [];
  const events = [];
  let t = 0;
  order.forEach((k, pos) => {
    keys.push({ t, sprite: sprites[k].internalID });
    if (frameEvents && pos < frames.length) for (const nm of frameEvents[k] || []) events.push({ t, name: nm });
    t += Math.max(1, durations[k] || 100) / 1000;
  });
  // 유니티는 마지막 키를 한 칸(1/샘플) 동안 보여 주고 끝낸다 → 마지막 프레임이 제 시간만큼 보이게
  // 같은 스프라이트 키를 (끝 - 한 칸)에 하나 더 둔다. 그러면 유니티에서 열어 저장해도 길이가 그대로다.
  const endKey = t - 1 / sampleRate;
  if (endKey > keys[keys.length - 1].t + 1e-6) keys.push({ t: endKey, sprite: sprites[order[order.length - 1]].internalID });
  return {
    png: { w: sheet.w, h: sheet.h, data: sheet.data },
    meta: textureMeta({ guid, texW: sheet.w, texH: sheet.h, sprites, ppu, pivot }),
    anim: animClip({ name, guid, keys, stop: t, loop: loopMode !== 'once', sampleRate, events }),
    info: { guid, frames: frames.length, keys: keys.length, seconds: t, sheet: [sheet.w, sheet.h], rects: sheet.rects },
  };
}

// ------------------------------------------------------------------ 겹치기(여러 줄) 내보내기용
// 크기가 제각각인 그림들을 한 장에 모은다 (선반 쌓기, 가로 최대 2048)
export function packVar(frames) {
  const order = frames.map((f, k) => k).sort((a, b) => frames[b].h - frames[a].h || frames[b].w - frames[a].w);
  const maxW = Math.max(256, Math.min(2048, Math.max(...frames.map(f => f.w))));
  const rects = new Array(frames.length);
  let x = 0, y = 0, rowH = 0, W = 0;
  for (const k of order) {
    const f = frames[k];
    if (x > 0 && x + f.w > maxW) { y += rowH + 1; x = 0; rowH = 0; }
    rects[k] = { x, y, w: f.w, h: f.h };
    x += f.w + 1;
    rowH = Math.max(rowH, f.h);
    W = Math.max(W, x - 1);
  }
  const H = y + rowH;
  const data = new Uint8ClampedArray(Math.max(1, W) * Math.max(1, H) * 4);
  frames.forEach((f, k) => {
    const r = rects[k];
    for (let yy = 0; yy < f.h; yy++) data.set(f.data.subarray(yy * f.w * 4, (yy + 1) * f.w * 4), ((r.y + yy) * W + r.x) * 4);
  });
  return { w: Math.max(1, W), h: Math.max(1, H), data, rects };
}

// 그림 여러 장 → 한 장 시트 + .meta(스프라이트마다 기준점) + 스프라이트 참조 목록
// frames: [{w,h,data,name,pivot}]
export async function spriteSheet({ seed, frames, ppu = 100 }) {
  const sheet = packVar(frames);
  const guid = await guidFor(seed);
  const sprites = [];
  for (let k = 0; k < frames.length; k++) {
    sprites.push({ name: frames[k].name, rect: sheet.rects[k], pivot: frames[k].pivot, internalID: await internalId(`${seed}|${k}`), spriteID: toHex((await digest(`sid|${seed}|${k}`)).slice(0, 16)) });
  }
  return {
    png: { w: sheet.w, h: sheet.h, data: sheet.data }, guid,
    meta: textureMeta({ guid, texW: sheet.w, texH: sheet.h, sprites, ppu, pivot: 'center' }),
    refs: sprites.map(sp => ({ fileID: sp.internalID, guid })),
  };
}

// 유니티가 애니메이션 경로를 찾을 때 쓰는 번호 (CRC32)
let CRC = null;
export function crc32(str) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  const b = enc.encode(str);
  let c = 0xFFFFFFFF;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

// 스프라이트 바꾸기 줄(곡선)이 여러 개인 애니메이션. curves: [{path, keys:[{t: 초, ref: {fileID, guid}|null(안 보임)}]}]
export function animClipMulti({ name, curves, stop, loop, sampleRate = 60, events = null }) {
  const ref = r => (r ? `{fileID: ${r.fileID}, guid: ${r.guid}, type: 3}` : '{fileID: 0}');
  const L = ['%YAML 1.1', '%TAG !u! tag:unity3d.com,2011:', '--- !u!74 &7400000', 'AnimationClip:', '  m_ObjectHideFlags: 0',
    '  m_CorrespondingSourceObject: {fileID: 0}', '  m_PrefabInstance: {fileID: 0}', '  m_PrefabAsset: {fileID: 0}', `  m_Name: ${yname(name)}`,
    '  serializedVersion: 7', '  m_Legacy: 0', '  m_Compressed: 0', '  m_UseHighQualityCurve: 1', '  m_RotationCurves: []',
    '  m_CompressedRotationCurves: []', '  m_EulerCurves: []', '  m_PositionCurves: []', '  m_ScaleCurves: []', '  m_FloatCurves: []',
    curves.length ? '  m_PPtrCurves:' : '  m_PPtrCurves: []'];
  for (const c of curves) {
    L.push('  - serializedVersion: 2', '    curve:');
    for (const k of c.keys) L.push(`    - time: ${num(k.t)}`, `      value: ${ref(k.ref)}`);
    L.push('    attribute: m_Sprite', `    path: ${c.path}`, '    classID: 212', '    script: {fileID: 0}', '    flags: 2');
  }
  L.push(`  m_SampleRate: ${sampleRate}`, '  m_WrapMode: 0', '  m_Bounds:', '    m_Center: {x: 0, y: 0, z: 0}', '    m_Extent: {x: 0, y: 0, z: 0}',
    '  m_ClipBindingConstant:', curves.length ? '    genericBindings:' : '    genericBindings: []');
  for (const c of curves) {
    L.push('    - serializedVersion: 2', `      path: ${c.path ? crc32(c.path) : 0}`, '      attribute: 0', '      script: {fileID: 0}',
      '      typeID: 212', '      customType: 23', '      isPPtrCurve: 1', '      isIntCurve: 0', '      isSerializeReferenceCurve: 0', '      metaData: 0');
  }
  const all = curves.flatMap(c => c.keys.map(k => k.ref));
  L.push(all.length ? '    pptrCurveMapping:' : '    pptrCurveMapping: []');
  for (const r of all) L.push(`    - ${ref(r)}`);
  L.push('  m_AnimationClipSettings:', '    serializedVersion: 2', '    m_AdditiveReferencePoseClip: {fileID: 0}', '    m_AdditiveReferencePoseTime: 0',
    '    m_StartTime: 0', `    m_StopTime: ${num(stop)}`, '    m_OrientationOffsetY: 0', '    m_Level: 0', '    m_CycleOffset: 0',
    '    m_HasAdditiveReferencePose: 0', `    m_LoopTime: ${loop ? 1 : 0}`, '    m_LoopBlend: 0', '    m_LoopBlendOrientation: 0',
    '    m_LoopBlendPositionY: 0', '    m_LoopBlendPositionXZ: 0', '    m_KeepOriginalOrientation: 0', '    m_KeepOriginalPositionY: 1',
    '    m_KeepOriginalPositionXZ: 0', '    m_HeightFromFeet: 0', '    m_Mirror: 0', '  m_EditorCurves: []', '  m_EulerEditorCurves: []',
    '  m_HasGenericRootTransform: 0', '  m_HasMotionFloatCurves: 0', ...eventsYaml(events), '');
  return L.join('\n');
}

// 같은 크기 그림들을 칸칸이 모은 시트 + .meta (모든 칸에 같은 기준점 {x,y}=비율, 아래가 0) → 시트·스프라이트 참조·칸 자리
export async function gridSheet({ seed, frames, w, h, names, pivot, ppu = 100 }) {
  const sheet = packFrames(frames, w, h);
  const guid = await guidFor(seed);
  const sprites = [];
  for (let k = 0; k < frames.length; k++) {
    sprites.push({ name: names[k], rect: sheet.rects[k], pivot, internalID: await internalId(`${seed}|${k}`), spriteID: toHex((await digest(`sid|${seed}|${k}`)).slice(0, 16)) });
  }
  return {
    png: { w: sheet.w, h: sheet.h, data: sheet.data }, guid, rects: sheet.rects,
    meta: textureMeta({ guid, texW: sheet.w, texH: sheet.h, sprites, ppu, pivot }),
    refs: sprites.map(sp => ({ fileID: sp.internalID, guid })),
  };
}

// 시간 구간 목록 → 곡선 키 (같은 그림이 이어지면 키 하나, 마지막 그림이 끝까지 보이게 끝 키 하나 더)
// segs: [{t: ms, ref}], stopMs
export function keysFromSegments(segs, stopMs, sampleRate = 60) {
  const keys = [];
  for (const s of segs) {
    const last = keys[keys.length - 1];
    const same = last && ((!last.ref && !s.ref) || (last.ref && s.ref && last.ref.fileID === s.ref.fileID && last.ref.guid === s.ref.guid));
    if (!same) keys.push({ t: s.t / 1000, ref: s.ref });
  }
  const endKey = stopMs / 1000 - 1 / sampleRate;
  if (keys.length && endKey > keys[keys.length - 1].t + 1e-6) keys.push({ t: endKey, ref: keys[keys.length - 1].ref });
  return keys;
}

// .anim·.controller·.prefab 의 .meta (guid 를 우리가 정해야 서로 찾아짐)
export function nativeMeta(guid, mainId) {
  return ['fileFormatVersion: 2', `guid: ${guid}`, 'NativeFormatImporter:', '  externalObjects: {}', `  mainObjectFileID: ${mainId}`,
    '  userData: ', '  assetBundleName: ', '  assetBundleVariant: ', ''].join('\n');
}
export function prefabMeta(guid) {
  return ['fileFormatVersion: 2', `guid: ${guid}`, 'PrefabImporter:', '  externalObjects: {}', '  userData: ', '  assetBundleName: ', '  assetBundleVariant: ', ''].join('\n');
}

// 애니메이션 하나만 재생하는 컨트롤러
export function controllerYaml({ name, clipGuid }) {
  const hdr = ['  m_CorrespondingSourceObject: {fileID: 0}', '  m_PrefabInstance: {fileID: 0}', '  m_PrefabAsset: {fileID: 0}'];
  return ['%YAML 1.1', '%TAG !u! tag:unity3d.com,2011:',
    '--- !u!91 &9100000', 'AnimatorController:', '  m_ObjectHideFlags: 0', ...hdr, `  m_Name: ${yname(name)}`, '  serializedVersion: 5',
    '  m_AnimatorParameters: []', '  m_AnimatorLayers:', '  - serializedVersion: 5', '    m_Name: Base Layer',
    '    m_StateMachine: {fileID: 1107100000000000001}', '    m_Mask: {fileID: 0}', '    m_Motions: []', '    m_Behaviours: []',
    '    m_BlendingMode: 0', '    m_SyncedLayerIndex: -1', '    m_DefaultWeight: 0', '    m_IKPass: 0', '    m_SyncedLayerAffectsTiming: 0',
    '    m_Controller: {fileID: 9100000}',
    '--- !u!1102 &1102100000000000001', 'AnimatorState:', '  serializedVersion: 6', '  m_ObjectHideFlags: 1', ...hdr, `  m_Name: ${yname(name)}`,
    '  m_Speed: 1', '  m_CycleOffset: 0', '  m_Transitions: []', '  m_StateMachineBehaviours: []', '  m_Position: {x: 50, y: 50, z: 0}',
    '  m_IKOnFeet: 0', '  m_WriteDefaultValues: 1', '  m_Mirror: 0', '  m_SpeedParameterActive: 0', '  m_MirrorParameterActive: 0',
    '  m_CycleOffsetParameterActive: 0', '  m_TimeParameterActive: 0', `  m_Motion: {fileID: 7400000, guid: ${clipGuid}, type: 2}`,
    '  m_Tag: ', '  m_SpeedParameter: ', '  m_MirrorParameter: ', '  m_CycleOffsetParameter: ', '  m_TimeParameter: ',
    '--- !u!1107 &1107100000000000001', 'AnimatorStateMachine:', '  serializedVersion: 6', '  m_ObjectHideFlags: 1', ...hdr, '  m_Name: Base Layer',
    '  m_ChildStates:', '  - serializedVersion: 1', '    m_State: {fileID: 1102100000000000001}', '    m_Position: {x: 300, y: 110, z: 0}',
    '  m_ChildStateMachines: []', '  m_AnyStateTransitions: []', '  m_EntryTransitions: []', '  m_StateMachineTransitions: {}',
    '  m_StateMachineBehaviours: []', '  m_AnyStatePosition: {x: 50, y: 20, z: 0}', '  m_EntryPosition: {x: 50, y: 120, z: 0}',
    '  m_ExitPosition: {x: 800, y: 120, z: 0}', '  m_ParentStateMachinePosition: {x: 800, y: 20, z: 0}',
    '  m_DefaultState: {fileID: 1102100000000000001}', ''].join('\n');
}

// 프리팹: 맨 위 오브젝트(Animator) 아래에 줄마다 자식(SpriteRenderer). children: [{name, sprite: ref|null, order, alpha}]
export function prefabYaml({ name, controllerGuid, children }) {
  const hdr = ['  m_ObjectHideFlags: 0', '  m_CorrespondingSourceObject: {fileID: 0}', '  m_PrefabInstance: {fileID: 0}', '  m_PrefabAsset: {fileID: 0}'];
  const go = (id, nm, comps) => ['--- !u!1 &' + id, 'GameObject:', ...hdr, '  serializedVersion: 6', '  m_Component:',
    ...comps.map(c => `  - component: {fileID: ${c}}`), '  m_Layer: 0', `  m_Name: ${nm}`, '  m_TagString: Untagged', '  m_Icon: {fileID: 0}',
    '  m_NavMeshLayer: 0', '  m_StaticEditorFlags: 0', '  m_IsActive: 1'];
  const tr = (id, goId, kids, father) => ['--- !u!4 &' + id, 'Transform:', ...hdr, `  m_GameObject: {fileID: ${goId}}`, '  serializedVersion: 2',
    '  m_LocalRotation: {x: 0, y: 0, z: 0, w: 1}', '  m_LocalPosition: {x: 0, y: 0, z: 0}', '  m_LocalScale: {x: 1, y: 1, z: 1}',
    '  m_ConstrainProportionsScale: 0', kids.length ? '  m_Children:' : '  m_Children: []', ...kids.map(k => `  - {fileID: ${k}}`),
    `  m_Father: {fileID: ${father}}`, '  m_LocalEulerAnglesHint: {x: 0, y: 0, z: 0}'];
  const ROOT = 1000000, RTR = 1000001, ANIM = 1000002;
  const L = ['%YAML 1.1', '%TAG !u! tag:unity3d.com,2011:'];
  const kidTr = children.map((_, i) => 2000001 + i * 10);
  L.push(...go(ROOT, yname(name), [RTR, ANIM]), ...tr(RTR, ROOT, kidTr, 0));
  L.push('--- !u!95 &' + ANIM, 'Animator:', '  serializedVersion: 7', ...hdr, `  m_GameObject: {fileID: ${ROOT}}`, '  m_Enabled: 1', '  m_Avatar: {fileID: 0}',
    `  m_Controller: {fileID: 9100000, guid: ${controllerGuid}, type: 2}`, '  m_CullingMode: 0', '  m_UpdateMode: 0', '  m_ApplyRootMotion: 0',
    '  m_LinearVelocityBlending: 0', '  m_StabilizeFeet: 0', '  m_AnimatePhysics: 0', '  m_WarningMessage: ', '  m_HasTransformHierarchy: 1',
    '  m_AllowConstantClipSamplingOptimization: 1', '  m_KeepAnimatorStateOnDisable: 0', '  m_WriteDefaultValuesOnDisable: 0');
  children.forEach((c, i) => {
    const g = 2000000 + i * 10, t = g + 1, sr = g + 2;
    L.push(...go(g, c.name, [t, sr]), ...tr(t, g, [], RTR));
    L.push('--- !u!212 &' + sr, 'SpriteRenderer:', ...hdr, `  m_GameObject: {fileID: ${g}}`, '  m_Enabled: 1', '  m_CastShadows: 0', '  m_ReceiveShadows: 0',
      '  m_DynamicOccludee: 1', '  m_StaticShadowCaster: 0', '  m_MotionVectors: 1', '  m_LightProbeUsage: 1', '  m_ReflectionProbeUsage: 1',
      '  m_RayTracingMode: 0', '  m_RayTraceProcedural: 0', '  m_RenderingLayerMask: 1', '  m_RendererPriority: 0', '  m_Materials:',
      '  - {fileID: 10754, guid: 0000000000000000f000000000000000, type: 0}', '  m_StaticBatchInfo:', '    firstSubMesh: 0', '    subMeshCount: 0',
      '  m_StaticBatchRoot: {fileID: 0}', '  m_ProbeAnchor: {fileID: 0}', '  m_LightProbeVolumeOverride: {fileID: 0}', '  m_ScaleInLightmap: 1',
      '  m_ReceiveGI: 1', '  m_PreserveUVs: 0', '  m_IgnoreNormalsForChartDetection: 0', '  m_ImportantGI: 0', '  m_StitchLightmapSeams: 1',
      '  m_SelectedEditorRenderState: 0', '  m_MinimumChartSize: 4', '  m_AutoUVMaxDistance: 0.5', '  m_AutoUVMaxAngle: 89',
      '  m_LightmapParameters: {fileID: 0}', '  m_SortingLayerID: 0', '  m_SortingLayer: 0', `  m_SortingOrder: ${c.order}`,
      `  m_Sprite: ${c.sprite ? `{fileID: ${c.sprite.fileID}, guid: ${c.sprite.guid}, type: 3}` : '{fileID: 0}'}`,
      `  m_Color: {r: 1, g: 1, b: 1, a: ${num(c.alpha)}}`, '  m_FlipX: 0', '  m_FlipY: 0', '  m_DrawMode: 0', '  m_Size: {x: 1, y: 1}',
      '  m_AdaptiveModeThreshold: 0.5', '  m_SpriteTileMode: 0', '  m_WasSpriteAssigned: 1', '  m_MaskInteraction: 0', '  m_SpriteSortPoint: 0');
  });
  L.push('');
  return L.join('\n');
}
