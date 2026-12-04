// 서버와 이야기하기 (토큰을 붙여서)
const TOKEN = document.querySelector('meta[name="token"]').content;

async function handle(r) {
  let j = null;
  try { j = await r.json(); } catch { /* 빈 응답 */ }
  if (!r.ok || (j && j.ok === false)) throw new Error((j && j.error) || ('서버 오류 ' + r.status));
  return j;
}

export async function get(path, query = {}) {
  const q = new URLSearchParams({ ...query, t: TOKEN });
  return handle(await fetch(path + '?' + q));
}

export async function post(path, body = {}, query = null) {
  const url = query ? path + '?' + new URLSearchParams(query) : path;
  return handle(await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Token': TOKEN },
    body: JSON.stringify(body),
  }));
}

export async function postRaw(path, data, query = {}) {
  return handle(await fetch(path + '?' + new URLSearchParams(query), {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'X-Token': TOKEN },
    body: data,
  }));
}

// 큰 파일 올리기 (진행률)
export function uploadWithProgress(path, file, query, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', path + '?' + new URLSearchParams(query));
    x.setRequestHeader('X-Token', TOKEN);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = e => e.lengthComputable && onProgress && onProgress(e.loaded / e.total);
    x.onload = () => {
      let j = null;
      try { j = JSON.parse(x.responseText); } catch { /* */ }
      if (x.status >= 200 && x.status < 300 && j && j.ok) resolve(j);
      else reject(new Error((j && j.error) || '올리기 실패 ' + x.status));
    };
    x.onerror = () => reject(new Error('서버에 연결할 수 없어요'));
    x.send(file);
  });
}

// 창을 닫을 때 보내는 신호 (닫히는 중에도 가도록 sendBeacon)
export function beacon(path) {
  try { navigator.sendBeacon(path + '?' + new URLSearchParams({ t: TOKEN }), new Blob(['{}'], { type: 'application/json' })); } catch { /* */ }
}

export function fileURL(packId, path) {
  return '/api/file?' + new URLSearchParams({ pack: packId, path, t: TOKEN });
}

export async function fetchBytes(packId, path) {
  const r = await fetch(fileURL(packId, path));
  if (!r.ok) throw new Error('파일을 못 읽었어요: ' + path);
  return new Uint8Array(await r.arrayBuffer());
}
