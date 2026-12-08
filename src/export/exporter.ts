// 현재 프레임 PNG / In·Out PNG 시퀀스 ZIP. 화면 캡처가 아니라 오프스크린 렌더 타깃에서 프레임별로 그린다.
import { Zip, ZipPassThrough, strToU8 } from 'fflate';
import { Engine, imageDataToPng } from '../engine/Engine';
import type { StudioState } from '../engine/types';
import { SCHEMA_VERSION } from '../engine/types';

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function sourceBaseName(state: StudioState): string {
  return (state.source.name.replace(/\.[^.]+$/, '') || 'particles').replace(/[^\w\-가-힣]+/g, '_');
}

/** [in, out) 프레임 범위. frame n = n / fps */
export function frameRange(state: StudioState): { first: number; last: number; count: number } {
  const fps = state.timing.fps;
  const first = Math.round(state.timing.inPoint * fps);
  const end = Math.round(state.timing.outPoint * fps); // 미포함
  return { first, last: end - 1, count: Math.max(0, end - first) };
}

export function estimateSequence(state: StudioState) {
  const { count } = frameRange(state);
  const px = state.output.width * state.output.height;
  const pngGuess = px * (state.output.transparent ? 0.9 : 1.1); // 경험적 추정 (바이트)
  return { frames: count, frameBufferMB: (px * 4) / 1048576, zipMB: (count * pngGuess) / 1048576 };
}

export async function exportCurrentFrame(engine: Engine, state: StudioState, t: number): Promise<{ blob: Blob; name: string }> {
  const img = engine.renderOffscreen(state, t);
  const blob = await imageDataToPng(img);
  const n = Math.round(t * state.timing.fps);
  const name = `${sourceBaseName(state)}_frame_${String(n).padStart(5, '0')}_${state.output.width}x${state.output.height}.png`;
  downloadBlob(blob, name);
  return { blob, name };
}

export interface SeqProgress {
  done: number;
  total: number;
  part: number;
}

export interface SeqResult {
  files: string[];
  frames: number;
  bytes: number;
  cancelled: boolean;
}

const PART_LIMIT = 900 * 1024 * 1024; // 메모리 다운로드 시 분할 ZIP 한계

export async function exportSequence(
  engine: Engine,
  state: StudioState,
  opts: { signal: AbortSignal; onProgress: (p: SeqProgress) => void; fileHandle?: FileSystemFileHandle },
): Promise<SeqResult> {
  const base = sourceBaseName(state);
  const { first, count } = frameRange(state);
  const fps = state.timing.fps;
  const files: string[] = [];
  let part = 1;
  let partBytes = 0;
  let totalBytes = 0;
  let chunks: Uint8Array[] = [];
  let writable: FileSystemWritableFileStream | null = null;
  if (opts.fileHandle) writable = await opts.fileHandle.createWritable();
  let pending: Promise<void> = Promise.resolve();

  const manifest = (fromIdx: number, toIdx: number) => ({
    schema: SCHEMA_VERSION,
    app: 'Particle Form Studio',
    createdAt: new Date().toISOString(),
    source: state.source,
    output: { width: state.output.width, height: state.output.height, transparent: state.output.transparent, background: state.output.background },
    timing: state.timing,
    range: { definition: '[in, out) frame n = n / fps', inFrame: first, outFrame: first + count, fps, frames: count },
    part: { index: part, fileFrom: `${base}_${String(fromIdx).padStart(5, '0')}.png`, fileTo: `${base}_${String(toIdx).padStart(5, '0')}.png` },
    seed: state.look.seed,
    camera: state.camera,
    look: state.look,
    image: state.image,
  });

  let zip: Zip;
  let partStart = 0;
  const finished: Promise<void>[] = [];
  const newZip = () => {
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => (resolveDone = r));
    finished.push(done);
    const myChunks: Uint8Array[] = [];
    chunks = myChunks;
    const z = new Zip((err, data, final) => {
      if (err) throw err;
      totalBytes += data.length;
      if (writable) {
        const w = writable;
        pending = pending.then(() => w.write(data as unknown as BufferSource));
      } else myChunks.push(data);
      if (final) {
        if (!writable) {
          const name = part === 1 && !needsSplit ? `${base}_seq.zip` : `${base}_seq_part${String(part).padStart(2, '0')}.zip`;
          downloadBlob(new Blob(myChunks as BlobPart[], { type: 'application/zip' }), name);
          files.push(name);
        }
        resolveDone();
      }
    });
    return z;
  };
  let needsSplit = false;
  zip = newZip();
  const addFile = (z: Zip, name: string, data: Uint8Array) => {
    const f = new ZipPassThrough(name); // PNG 는 이미 압축됨 → 저장 방식
    z.add(f);
    f.push(data, true);
  };

  let cancelled = false;
  try {
    for (let i = 0; i < count; i++) {
      if (opts.signal.aborted) {
        cancelled = true;
        break;
      }
      const n = first + i;
      const t = n / fps;
      const img = engine.renderOffscreen(state, t);
      const png = new Uint8Array(await (await imageDataToPng(img)).arrayBuffer());
      if (!writable && partBytes + png.length > PART_LIMIT && i > partStart) {
        // 분할: 현재 파트를 manifest 와 함께 닫고 새 ZIP 시작
        needsSplit = true;
        addFile(zip, 'manifest.json', strToU8(JSON.stringify(manifest(partStart, i - 1), null, 2)));
        zip.end();
        part++;
        partBytes = 0;
        partStart = i;
        zip = newZip();
      }
      addFile(zip, `${base}_${String(i).padStart(5, '0')}.png`, png);
      partBytes += png.length;
      opts.onProgress({ done: i + 1, total: count, part });
      // UI 가 숨 쉴 틈
      await new Promise((r) => setTimeout(r, 0));
    }
    if (cancelled) {
      zip.terminate();
      if (writable) await writable.abort();
      return { files: [], frames: 0, bytes: 0, cancelled: true };
    }
    addFile(zip, 'manifest.json', strToU8(JSON.stringify(manifest(partStart, count - 1), null, 2)));
    zip.end();
    await Promise.all(finished);
    await pending;
    if (writable) {
      await writable.close();
      files.push(opts.fileHandle!.name);
    }
    return { files, frames: count, bytes: totalBytes, cancelled: false };
  } finally {
    engine.releaseExportTarget();
  }
}
