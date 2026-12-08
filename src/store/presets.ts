// 사용자 프리셋: 설정은 localStorage(JSON), 바이너리 원본은 IndexedDB(해시 키)에 분리 저장.
import { SCHEMA_VERSION, type StudioState } from '../engine/types';

export interface PresetFile {
  schema: number;
  kind: 'particle-form-studio/preset';
  name: string;
  savedAt: string;
  state: StudioState;
}

const LS_KEY = 'pfs.presets.v1';

export function listPresets(): PresetFile[] {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const arr = raw ? (JSON.parse(raw) as PresetFile[]) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function writePresets(list: PresetFile[]) {
  localStorage.setItem(LS_KEY, JSON.stringify(list));
}

export function uniqueName(name: string, list = listPresets()): string {
  const names = new Set(list.map((p) => p.name));
  if (!names.has(name)) return name;
  let i = 2;
  while (names.has(`${name} (${i})`)) i++;
  return `${name} (${i})`;
}

export function makePreset(name: string, state: StudioState): PresetFile {
  return { schema: SCHEMA_VERSION, kind: 'particle-form-studio/preset', name, savedAt: new Date().toISOString(), state: structuredClone(state) };
}

/** 같은 이름은 사용자가 명시적으로 '덮어쓰기'를 고른 경우에만 교체 */
export function savePreset(p: PresetFile, overwrite = false): PresetFile {
  const list = listPresets();
  const idx = list.findIndex((x) => x.name === p.name);
  if (idx >= 0 && overwrite) list[idx] = p;
  else {
    p = { ...p, name: uniqueName(p.name, list) };
    list.push(p);
  }
  writePresets(list);
  return p;
}

export function deletePreset(name: string) {
  writePresets(listPresets().filter((p) => p.name !== name));
}

/** JSON 가져오기 검증. 실패 시 예외 (기존 프리셋은 건드리지 않음) */
export function parsePresetJson(text: string): PresetFile {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error('JSON 형식이 아닙니다.');
  }
  const p = obj as Partial<PresetFile>;
  if (p.kind !== 'particle-form-studio/preset') throw new Error('Particle Form Studio 프리셋 파일이 아닙니다.');
  if (p.schema !== SCHEMA_VERSION) throw new Error(`스키마 버전이 다릅니다 (파일 ${p.schema}, 앱 ${SCHEMA_VERSION}). 가져오지 않았습니다.`);
  const s = p.state as StudioState | undefined;
  const need = ['source', 'look', 'image', 'timing', 'camera', 'output'] as const;
  if (!s || need.some((k) => typeof s[k] !== 'object' || s[k] === null)) throw new Error('필수 설정 항목이 누락되었습니다. 가져오지 않았습니다.');
  if (!Array.isArray(s.look.palette) || s.look.palette.length < 3 || s.look.palette.length > 5) throw new Error('팔레트 데이터가 올바르지 않습니다.');
  return p as PresetFile;
}

// ---------- IndexedDB: 원본 바이너리 ----------
const DB = 'pfs-sources';
const STORE = 'sources';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface StoredSource {
  hash: string;
  name: string;
  mime: string;
  blob: Blob;
}

export async function putSource(s: StoredSource): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(s, s.hash);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function getSource(hash: string): Promise<StoredSource | undefined> {
  const db = await openDb();
  const v = await new Promise<StoredSource | undefined>((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(hash);
    req.onsuccess = () => resolve(req.result as StoredSource | undefined);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return v;
}

// 마지막 작업 상태 (재로드 시 복원)
const LAST_KEY = 'pfs.last.v1';
export function saveLast(state: StudioState) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ schema: SCHEMA_VERSION, state }));
  } catch {
    /* 저장 실패는 무시 */
  }
}
export function loadLast(): StudioState | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return o.schema === SCHEMA_VERSION ? (o.state as StudioState) : null;
  } catch {
    return null;
  }
}
