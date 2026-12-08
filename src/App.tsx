import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Engine, hasWebGL2 } from './engine/Engine';
import { defaultState, DENIM_SOURCE, type StudioState, type SourceRef } from './engine/types';
import { decodeImage, buildImageField, sampleImageTarget, type DecodedImage, type ImageField } from './engine/sampleImage';
import { adapterFor, buildMeshField, sampleMeshTarget, proceduralKnot, MESH_ADAPTERS, type MeshField } from './engine/sampleMesh';
import { sha256Hex } from './engine/random';
import { getSource, putSource, saveLast, loadLast } from './store/presets';
import { Viewport } from './ui/Viewport';
import { Timebar } from './ui/Timebar';
import { LeftPanel } from './ui/LeftPanel';
import { RightPanel } from './ui/RightPanel';

export type SourceStatus =
  | { kind: 'loading' }
  | { kind: 'ready'; mode: 'image'; img: DecodedImage; field: ImageField | null }
  | { kind: 'ready'; mode: 'mesh'; field: MeshField }
  | { kind: 'missing'; ref: SourceRef }
  | { kind: 'error'; message: string };

const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/webp'];

export default function App() {
  const webgl2 = useMemo(() => hasWebGL2(), []);
  const [state, setState] = useState<StudioState>(() => loadLast() ?? defaultState());
  const stateRef = useRef(state);
  stateRef.current = state;
  const [time, setTimeState] = useState(0);
  const timeRef = useRef(0);
  const [playing, setPlayingState] = useState(false);
  const playingRef = useRef(false);
  const [scrollMode, setScrollMode] = useState(false);
  const [lite, setLite] = useState(false);
  const [engine, setEngine] = useState<Engine | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<SourceStatus>({ kind: 'loading' });
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [panels, setPanels] = useState({ left: true, right: true });
  const [targetVersion, setTargetVersion] = useState(0);
  const justOpened = useRef(false);

  const notify = useCallback((msg: string, err = false) => {
    setToast({ msg, err });
    window.clearTimeout((notify as unknown as { t?: number }).t);
    (notify as unknown as { t?: number }).t = window.setTimeout(() => setToast(null), err ? 7000 : 3500);
  }, []);

  const setTime = useCallback((t: number) => {
    timeRef.current = t;
    setTimeState(t);
  }, []);
  const setPlaying = useCallback((p: boolean) => {
    playingRef.current = p;
    setPlayingState(p);
    if (p) {
      const s = stateRef.current.timing;
      if (timeRef.current >= s.outPoint - 1e-6) setTime(s.inPoint);
    }
  }, [setTime]);

  const update = useCallback((fn: (s: StudioState) => StudioState) => setState((s) => fn(s)), []);

  // 엔진 생성
  useEffect(() => {
    if (!webgl2 || !canvasRef.current) return;
    const e = new Engine(canvasRef.current);
    setEngine(e);
    return () => e.dispose();
  }, [webgl2]);

  useEffect(() => saveLast(state), [state]);

  // ---------- 소스 로드 ----------
  const srcKey = JSON.stringify(state.source);
  useEffect(() => {
    let cancelled = false;
    const ref = state.source;
    setStatus({ kind: 'loading' });
    (async () => {
      try {
        let blob: Blob | null = null;
        let mode: 'image' | 'mesh' = 'image';
        let name = ref.name;
        if (ref.kind === 'builtin') {
          if (ref.id === 'denim') blob = await (await fetch('assets/denim.png')).blob();
          else if (ref.id === 'sample-glb') {
            blob = await (await fetch('samples/sample_knot.glb')).blob();
            mode = 'mesh';
          } else {
            const f = buildMeshField(proceduralKnot());
            if (!cancelled) setStatus({ kind: 'ready', mode: 'mesh', field: f });
            return;
          }
        } else {
          const stored = await getSource(ref.hash);
          if (!stored) {
            if (!cancelled) setStatus({ kind: 'missing', ref });
            return;
          }
          blob = stored.blob;
          mode = ref.mode;
          name = stored.name;
        }
        if (mode === 'image') {
          const img = await decodeImage(blob!);
          if (!cancelled) setStatus({ kind: 'ready', mode: 'image', img, field: null });
        } else {
          const ad = adapterFor(name);
          if (!ad) throw new Error(`지원하지 않는 3D 형식입니다: ${name}`);
          const root = await ad.load(await blob!.arrayBuffer());
          const f = buildMeshField(root);
          if (!cancelled) setStatus({ kind: 'ready', mode: 'mesh', field: f });
        }
      } catch (err) {
        if (!cancelled) setStatus({ kind: 'error', message: (err as Error).message });
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcKey]);

  // 이미지 필드 (마스크·경계·저주파) — 이미지 옵션이 바뀔 때만
  const img = state.image;
  const decoded = status.kind === 'ready' && status.mode === 'image' ? status.img : null;
  const imgKey = JSON.stringify([img.includeBackground, img.keyColor, img.keyTolerance, img.alphaThreshold]);
  const [imageField, setImageField] = useState<ImageField | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  useEffect(() => {
    if (!decoded) {
      setImageField(null);
      return;
    }
    try {
      setImageField(buildImageField(decoded, stateRef.current.image));
      setFieldError(null);
    } catch (e) {
      setImageField(null);
      setFieldError((e as Error).message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decoded, imgKey]);

  // 목표점 샘플링 → GPU 버퍼 (소스/입자 수/시드/경계비율/부조 변경 때만)
  const meshField = status.kind === 'ready' && status.mode === 'mesh' ? status.field : null;
  const L = state.look;
  useEffect(() => {
    if (!engine) return;
    const s = stateRef.current;
    let td = null;
    if (decoded && imageField) td = sampleImageTarget(imageField, L.count, L.seed, L.edgeRatio, s.image.relief);
    else if (meshField) td = sampleMeshTarget(meshField, L.count, L.seed);
    if (!td) return;
    engine.setTarget(td, L.count, L.seed);
    setTargetVersion((v) => v + 1);
  }, [engine, decoded, imageField, meshField, L.count, L.seed, L.edgeRatio, state.image.relief]);

  // ---------- 파일 열기 ----------
  const openFile = useCallback(
    async (file: File) => {
      try {
        const isImage = IMAGE_MIME.includes(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
        const ad = adapterFor(file.name);
        if (!isImage && !ad) {
          notify(`지원하지 않는 파일입니다: ${file.name}. 이미지(PNG/JPEG/WebP) 또는 ${MESH_ADAPTERS.map((a) => a.label).join(', ')}만 지원합니다.`, true);
          return;
        }
        const buf = await file.arrayBuffer();
        const hash = await sha256Hex(buf);
        const mime = file.type || (isImage ? 'image/png' : 'model/gltf-binary');
        await putSource({ hash, name: file.name, mime, blob: new Blob([buf], { type: mime }) });
        justOpened.current = true;
        const ref: SourceRef = { kind: 'file', name: file.name, hash, mime, mode: isImage ? 'image' : 'mesh' };
        update((s) => ({
          ...s,
          source: ref,
          image: isImage ? { ...s.image } : s.image,
          look: !isImage && s.look.edgeRatio > 0 ? { ...s.look } : s.look,
        }));
        notify(`${file.name} 로드됨`);
      } catch (e) {
        notify((e as Error).message, true);
      }
    },
    [notify, update],
  );

  // 불투명 이미지를 새로 열면 기본 키 색을 모서리 색으로
  useEffect(() => {
    if (decoded && justOpened.current) justOpened.current = false;
    else return;
    if (!decoded.hasAlpha && state.source.kind === 'file') {
      update((s) => ({ ...s, image: { ...s.image, keyColor: decoded.cornerColor } }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [decoded]);

  // ---------- 키보드 ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      const s = stateRef.current.timing;
      const fr = Math.round(timeRef.current * s.fps);
      const q = (f: number) => Math.min(s.duration, Math.max(0, f / s.fps));
      if (e.code === 'Space') {
        e.preventDefault();
        setPlaying(!playingRef.current);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        setTime(q(fr + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 10 : 1)));
      } else if (e.key === 'Home') setTime(s.inPoint);
      else if (e.key === 'End') setTime(q(Math.round(s.outPoint * s.fps) - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPlaying, setTime]);

  // 테스트·자동화용 훅 (읽기 전용 상태 조회 + 시간 설정)
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__pfs = {
      get state() {
        return stateRef.current;
      },
      get time() {
        return timeRef.current;
      },
      get ready() {
        return !!engine && engine.count > 0 && statusRef.current.kind === 'ready';
      },
      get targetVersion() {
        return targetVersionRef.current;
      },
      setTime: (t: number) => {
        setPlaying(false);
        setTime(t);
      },
      setState: (fn: (s: StudioState) => StudioState) => update(fn),
      engine,
      openFile,
    };
  });
  const statusRef = useRef(status);
  statusRef.current = status;
  const targetVersionRef = useRef(targetVersion);
  targetVersionRef.current = targetVersion;

  const modeBadge = status.kind === 'ready' ? (status.mode === 'image' ? '이미지 · 2.5D · 뒷면 없음' : '3D · 메시 표면 샘플') : status.kind === 'loading' ? '로딩 중…' : '소스 없음';

  if (!webgl2) {
    return (
      <div className="fatal">
        <h1>WebGL2를 사용할 수 없습니다</h1>
        <p>이 편집기는 WebGL2가 필요합니다. 최신 Chrome·Edge·Firefox·Safari(15+)에서 열거나, 브라우저 설정에서 하드웨어 가속을 켜 주세요.</p>
      </div>
    );
  }

  return (
    <div className={`app ${panels.left ? '' : 'no-left'} ${panels.right ? '' : 'no-right'}`}>
      <div className="topbar">
        <button className="ghost" onClick={() => setPanels((p) => ({ ...p, left: !p.left }))} title="소스 패널">
          ☰ 소스
        </button>
        <div className="brand">Particle Form Studio</div>
        <div className="top-info">
          {engine ? `${engine.count.toLocaleString()} 입자` : ''} · 시드 {state.look.seed} · {state.output.width}×{state.output.height}
        </div>
        <button className="ghost" onClick={() => setPanels((p) => ({ ...p, right: !p.right }))} title="인스펙터">
          인스펙터 ☰
        </button>
      </div>
      <aside className="left">
        <LeftPanel
          state={state}
          update={update}
          status={status}
          imageField={imageField}
          fieldError={fieldError}
          openFile={openFile}
          notify={notify}
        />
      </aside>
      <main className="center">
        <Viewport
          engine={engine}
          canvasRef={canvasRef}
          stateRef={stateRef}
          timeRef={timeRef}
          playingRef={playingRef}
          scrollMode={scrollMode}
          modeBadge={modeBadge}
          lite={lite}
          onTick={(t) => setTimeState(t)}
          onPlayEnd={() => setPlaying(false)}
          onCamera={(c) => update((s) => ({ ...s, camera: { ...s.camera, ...c } }))}
          onScrollTime={(t) => {
            setPlaying(false);
            setTime(Math.round(t * state.timing.fps) / state.timing.fps);
          }}
          onLiteSuggest={() => setLite(true)}
          onDropFile={openFile}
          overlay={
            <>
              {status.kind === 'error' && <div className="vp-msg err">소스 오류: {status.message}</div>}
              {fieldError && <div className="vp-msg err">{fieldError}</div>}
              {status.kind === 'missing' && (
                <div className="vp-msg warn">
                  원본 파일 <b>{status.ref.name}</b>
                  {status.ref.kind === 'file' ? ` (해시 ${status.ref.hash.slice(0, 8)})` : ''}이 이 컴퓨터에 없습니다. 왼쪽 패널에서 원본을 다시 연결하세요.
                </div>
              )}
              {toast && <div className={`toast ${toast.err ? 'err' : ''}`}>{toast.msg}</div>}
            </>
          }
        />
      </main>
      <aside className="right">
        <RightPanel
          state={state}
          update={update}
          engine={engine}
          isMesh={status.kind === 'ready' && status.mode === 'mesh'}
          timeRef={timeRef}
          notify={notify}
          exporting={exporting}
          setExporting={(v) => {
            if (v) setPlaying(false);
            setExporting(v);
          }}
          lite={lite}
          setLite={setLite}
        />
      </aside>
      <footer className="bottom">
        <Timebar
          timing={state.timing}
          time={time}
          playing={playing}
          scrollMode={scrollMode}
          onTime={(t) => setTime(t)}
          onTiming={(p) => update((s) => ({ ...s, timing: { ...s.timing, ...p } }))}
          onPlay={setPlaying}
          onScrollMode={setScrollMode}
        />
      </footer>
    </div>
  );
}

export { DENIM_SOURCE };
