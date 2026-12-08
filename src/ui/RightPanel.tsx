import { memo, useRef, useState } from 'react';
import type { Engine } from '../engine/Engine';
import { BLUE, ORANGE, COUNT_PRESETS, DEFAULT_LOOK, DEFAULT_CAMERA, FRAME_PRESETS, type StudioState, type LookParams, type ColorMode } from '../engine/types';
import { NumField, Section, HexInput, Seg } from './controls';
import { CameraPresets } from './CameraPresets';
import { exportCurrentFrame, exportSequence, estimateSequence, frameRange, type SeqProgress } from '../export/exporter';

interface Props {
  state: StudioState;
  update: (fn: (s: StudioState) => StudioState) => void;
  engine: Engine | null;
  isMesh: boolean;
  timeRef: React.MutableRefObject<number>;
  notify: (m: string, err?: boolean) => void;
  exporting: boolean;
  setExporting: (v: boolean) => void;
  lite: boolean;
  setLite: (v: boolean) => void;
}

export const RightPanel = memo(function RightPanel({ state, update, engine, isMesh, timeRef, notify, exporting, setExporting, lite, setLite }: Props) {
  const L = state.look;
  const setL = (p: Partial<LookParams>) => update((s) => ({ ...s, look: { ...s.look, ...p } }));
  const setC = (p: Partial<StudioState['camera']>) => update((s) => ({ ...s, camera: { ...s.camera, ...p } }));
  const setO = (p: Partial<StudioState['output']>) => update((s) => ({ ...s, output: { ...s.output, ...p } }));
  const [progress, setProgress] = useState<SeqProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const est = estimateSequence(state);
  const range = frameRange(state);
  const limitErr = engine?.canExport(state.output.width, state.output.height) ?? null;

  const setW = (w: number) => {
    const o = state.output;
    if (o.lockRatio) setO({ width: w, height: Math.max(16, Math.round((w * o.height) / o.width)) });
    else setO({ width: w });
  };
  const setH = (h: number) => {
    const o = state.output;
    if (o.lockRatio) setO({ height: h, width: Math.max(16, Math.round((h * o.width) / o.height)) });
    else setO({ height: h });
  };

  const runSequence = async () => {
    if (!engine) return;
    if (limitErr) return notify(limitErr, true);
    let handle: FileSystemFileHandle | undefined;
    const base = state.source.name.replace(/\.[^.]+$/, '');
    if (state.output.streamToFile) {
      const picker = (window as unknown as { showSaveFilePicker?: (o: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
      if (!picker) return notify('이 브라우저는 파일 스트리밍 저장을 지원하지 않습니다. 옵션을 끄면 분할 ZIP으로 저장합니다.', true);
      try {
        handle = await picker({ suggestedName: `${base}_seq.zip`, types: [{ description: 'ZIP', accept: { 'application/zip': ['.zip'] } }] });
      } catch {
        return;
      }
    }
    const ac = new AbortController();
    abortRef.current = ac;
    setExporting(true);
    setProgress({ done: 0, total: range.count, part: 1 });
    const t0 = performance.now();
    try {
      const res = await exportSequence(engine, state, { signal: ac.signal, onProgress: setProgress, fileHandle: handle });
      if (res.cancelled) notify('시퀀스 내보내기를 취소했습니다. 편집 상태는 그대로입니다.');
      else notify(`${res.frames}장 · ${(res.bytes / 1048576).toFixed(1)}MB · ${((performance.now() - t0) / 1000).toFixed(1)}s → ${res.files.join(', ')}`);
    } catch (e) {
      notify('내보내기 실패: ' + (e as Error).message, true);
    } finally {
      setExporting(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  return (
    <div className="panel">
      <Section title="입자">
        <NumField label="입자 수" value={L.count} min={4096} max={131072} step={1} def={DEFAULT_LOOK.count} onChange={(v) => setL({ count: v })} testId="count" />
        <div className="row chips">
          {COUNT_PRESETS.map((c) => (
            <button key={c} className={c === L.count ? 'on' : ''} onClick={() => setL({ count: c })}>
              {c.toLocaleString()}
            </button>
          ))}
        </div>
        <NumField label="점 지름" value={L.sizePx} min={0.5} max={12} step={0.1} unit="px@1080" def={DEFAULT_LOOK.sizePx} onChange={(v) => setL({ sizePx: v })} testId="size" />
        <NumField label="크기 편차" value={L.sizeVar * 100} min={0} max={100} step={1} unit="%" def={DEFAULT_LOOK.sizeVar * 100} onChange={(v) => setL({ sizeVar: v / 100 })} />
        <NumField label="불투명도" value={L.opacity} min={0.05} max={1} step={0.01} def={DEFAULT_LOOK.opacity} onChange={(v) => setL({ opacity: v })} />
        <div className="row gap">
          <NumField label="시드" value={L.seed} min={0} max={999999} step={1} onChange={(v) => setL({ seed: v })} testId="seed" />
          <button data-testid="reseed" title="시드 다시 뽑기 (고정하려면 누르지 않으면 됩니다)" onClick={() => setL({ seed: Math.floor(Math.random() * 999999) })}>
            다시 뽑기
          </button>
        </div>
      </Section>

      <Section title="모션">
        <NumField label="산개 범위" value={L.scatter} min={0.2} max={6} step={0.05} def={DEFAULT_LOOK.scatter} onChange={(v) => setL({ scatter: v })} />
        <NumField label="깊이" value={L.depth} min={0} max={6} step={0.05} def={DEFAULT_LOOK.depth} onChange={(v) => setL({ depth: v })} />
        <NumField label="유영 속도" value={L.driftSpeed} min={0} max={2} step={0.01} def={DEFAULT_LOOK.driftSpeed} onChange={(v) => setL({ driftSpeed: v })} />
        <NumField label="난류 진폭" value={L.turbulence} min={0} max={1} step={0.01} def={DEFAULT_LOOK.turbulence} onChange={(v) => setL({ turbulence: v })} />
        <NumField label="출발 지연" value={L.stagger} min={0} max={3} step={0.01} unit="s" def={DEFAULT_LOOK.stagger} title="실제 지연은 집결 구간의 70%로 제한" onChange={(v) => setL({ stagger: v })} />
        <NumField label="호 휘어짐" value={L.bend} min={0} max={2} step={0.01} def={DEFAULT_LOOK.bend} onChange={(v) => setL({ bend: v })} />
        <NumField label="도착 감속" value={L.arrive} min={1} max={4} step={0.05} def={DEFAULT_LOOK.arrive} title="1 = 대칭 smootherstep. 클수록 먼 곳에서 빨리 모이고 도착 직전에 천천히 정착" onChange={(v) => setL({ arrive: v })} />
        {isMesh && <p className="hint">경계 가중치는 이미지 모드에서만 적용됩니다.</p>}
      </Section>

      <Section
        title="완성 후 부유"
        right={
          <label className="chk">
            <input type="checkbox" data-testid="float-on" checked={!!L.floatOn} onChange={(e) => setL({ floatOn: e.target.checked })} /> 사용
          </label>
        }
      >
        <p className="hint">형상이 완성된 뒤 일부 입자가 주변을 살짝 떠다닙니다. 완성 시점({state.timing.end.toFixed(2)}s) 프레임은 그대로 정확하고, 그 이후 서서히 떠오릅니다.</p>
        <div className={L.floatOn ? '' : 'disabled-group'}>
          <NumField label="부유 비율" value={(L.floatRatio ?? 0.08) * 100} min={0} max={50} step={0.5} unit="%" def={DEFAULT_LOOK.floatRatio * 100} title="떠다니는 입자의 비율" onChange={(v) => setL({ floatRatio: v / 100 })} testId="float-ratio" />
          <NumField label="부유 범위" value={L.floatRange ?? 0.12} min={0} max={0.8} step={0.005} def={DEFAULT_LOOK.floatRange} title="얼마나 멀리 떠다닐지 (형상 높이 2 기준)" onChange={(v) => setL({ floatRange: v })} testId="float-range" />
          <NumField label="부유 속도" value={L.floatSpeed ?? 0.4} min={0} max={2} step={0.01} def={DEFAULT_LOOK.floatSpeed} onChange={(v) => setL({ floatSpeed: v })} />
          <NumField label="떠오름" value={L.floatRise ?? 0.8} min={0.05} max={3} step={0.05} unit="s" def={DEFAULT_LOOK.floatRise} title="완성 후 최대 범위까지 떠오르는 시간" onChange={(v) => setL({ floatRise: v })} />
        </div>
      </Section>

      <Section title="색">
        <Seg<ColorMode>
          value={L.colorMode}
          onChange={(v) => setL({ colorMode: v })}
          options={[
            { v: 'solid', label: '단색' },
            { v: 'mix', label: '혼합' },
            { v: 'random', label: '랜덤' },
            { v: 'source', label: isMesh ? '재질색' : '이미지 원색' },
          ]}
        />
        {L.colorMode === 'solid' && (
          <div className="row">
            <span className="lbl">색</span>
            <HexInput value={L.solid} onChange={(v) => setL({ solid: v })} testId="solid-hex" />
          </div>
        )}
        {L.colorMode === 'mix' && (
          <>
            <div className="row gap">
              <button data-testid="pal-blue" onClick={() => setL({ palette: BLUE.map((s) => ({ ...s })) })}>Blue</button>
              <button data-testid="pal-orange" onClick={() => setL({ palette: ORANGE.map((s) => ({ ...s })) })}>Orange</button>
              <button disabled={L.palette.length >= 5} onClick={() => setL({ palette: [...L.palette, { hex: '#FFFFFF', weight: 15 }] })}>+ 색</button>
            </div>
            <div className="swatch-bar">
              {L.palette.map((s, i) => (
                <span key={i} style={{ background: s.hex, flex: Math.max(0.5, s.weight) }} />
              ))}
            </div>
            {L.palette.map((s, i) => (
              <div className="swatch-row" key={i}>
                <HexInput value={s.hex} onChange={(v) => setL({ palette: L.palette.map((x, j) => (j === i ? { ...x, hex: v } : x)) })} testId={`sw-${i}`} />
                <NumField label="비중" value={s.weight} min={0} max={100} step={1} onChange={(v) => setL({ palette: L.palette.map((x, j) => (j === i ? { ...x, weight: v } : x)) })} />
                <button className="x" disabled={L.palette.length <= 3} title="삭제 (최소 3색)" onClick={() => setL({ palette: L.palette.filter((_, j) => j !== i) })}>
                  ×
                </button>
              </div>
            ))}
            <Seg
              value={L.paletteAssign}
              onChange={(v) => setL({ paletteAssign: v })}
              options={[
                { v: 'luminance', label: '명암 순서로 배정' },
                { v: 'weight', label: '비중 랜덤 배정' },
              ]}
            />
          </>
        )}
        {L.colorMode === 'random' && <p className="hint">전체 색상환에서 입자별 색을 고릅니다. 시드로 고정됩니다.</p>}
        {L.colorMode !== 'source' && (
          <NumField label="명암→밝기" value={L.lumToBrightness} min={0} max={1} step={0.01} def={DEFAULT_LOOK.lumToBrightness} onChange={(v) => setL({ lumToBrightness: v })} />
        )}
        <NumField label="최저 밝기" value={L.minBrightness} min={0} max={1} step={0.01} def={DEFAULT_LOOK.minBrightness} onChange={(v) => setL({ minBrightness: v })} />
        <div className="row">
          <span className="lbl">배경</span>
          <HexInput value={state.output.background} onChange={(v) => setO({ background: v })} testId="bg-hex" />
          <label className="chk">
            <input type="checkbox" data-testid="transparent" checked={state.output.transparent} onChange={(e) => setO({ transparent: e.target.checked })} /> 투명 배경
          </label>
        </div>
      </Section>

      <Section title="카메라" right={<button data-testid="cam-reset" onClick={() => setC({ ...DEFAULT_CAMERA })}>정면 복귀</button>}>
        <CameraPresets camera={state.camera} isMesh={isMesh} apply={setC} />
        <NumField label="방위각" value={state.camera.azimuth} min={-360} max={360} step={0.5} unit="°" def={0} onChange={(v) => setC({ azimuth: v })} testId="cam-az" />
        <NumField label="고도" value={state.camera.elevation} min={-89} max={89} step={0.5} unit="°" def={0} onChange={(v) => setC({ elevation: v })} />
        <NumField label="줌" value={state.camera.zoom} min={0.2} max={8} step={0.01} def={1} onChange={(v) => setC({ zoom: v })} />
        <NumField label="화각" value={state.camera.fov} min={10} max={90} step={1} unit="°" def={30} onChange={(v) => setC({ fov: v })} />
        <NumField label="프레임 X" value={state.camera.offsetX} min={-1} max={1} step={0.005} def={0} onChange={(v) => setC({ offsetX: v })} />
        <NumField label="프레임 Y" value={state.camera.offsetY} min={-1} max={1} step={0.005} def={0} onChange={(v) => setC({ offsetY: v })} />
        <NumField label="궤도 회전" value={L.orbitSpeed} min={-60} max={60} step={0.5} unit="°/s" def={0} onChange={(v) => setL({ orbitSpeed: v })} />
        <p className="hint">드래그 회전 · Shift/우클릭 팬 · 휠 줌. 구도는 판형 기준으로 저장되어 창 크기와 무관합니다.</p>
      </Section>

      <Section title="판형 · 출력">
        <select
          data-testid="frame-preset"
          value={FRAME_PRESETS.findIndex((p) => p.w === state.output.width && p.h === state.output.height)}
          onChange={(e) => {
            const p = FRAME_PRESETS[Number(e.target.value)];
            if (p) setO({ width: p.w, height: p.h });
          }}
        >
          <option value={-1}>사용자 지정</option>
          {FRAME_PRESETS.map((p, i) => (
            <option key={p.label} value={i}>
              {p.label}
            </option>
          ))}
        </select>
        <NumField label="W" value={state.output.width} min={16} max={16384} step={1} unit="px" onChange={setW} testId="out-w" />
        <NumField label="H" value={state.output.height} min={16} max={16384} step={1} unit="px" onChange={setH} testId="out-h" />
        <div className="row gap">
          <label className="chk">
            <input type="checkbox" data-testid="lock-ratio" checked={state.output.lockRatio} onChange={(e) => setO({ lockRatio: e.target.checked })} /> 비율 잠금
          </label>
          <button onClick={() => setO({ width: state.output.height, height: state.output.width })}>⟲ 방향 전환</button>
        </div>
        {limitErr && <p className="error">{limitErr}</p>}
        <div className="export-box">
          <button className="primary" data-testid="export-png" disabled={!engine || exporting || !!limitErr} onClick={async () => {
            try {
              const r = await exportCurrentFrame(engine!, state, timeRef.current);
              notify(`PNG 저장: ${r.name} (${(r.blob.size / 1024).toFixed(0)}KB)`);
            } catch (e) {
              notify('PNG 실패: ' + (e as Error).message, true);
            }
          }}>
            현재 프레임 PNG
          </button>
          <p className="hint" data-testid="seq-estimate">
            [In, Out) = 프레임 {range.first}–{range.last} · <b>{est.frames}장</b> · {state.timing.fps}fps · 버퍼 {est.frameBufferMB.toFixed(1)}MB/장 · ZIP 예상 ~{est.zipMB.toFixed(0)}MB
          </p>
          <label className="chk">
            <input type="checkbox" checked={state.output.streamToFile} onChange={(e) => setO({ streamToFile: e.target.checked })} /> 파일로 스트리밍 저장 (Chrome)
          </label>
          {!exporting ? (
            <button className="primary" data-testid="export-zip" disabled={!engine || !!limitErr || est.frames === 0} onClick={runSequence}>
              시퀀스 ZIP ({est.frames}장)
            </button>
          ) : (
            <div className="progress" data-testid="export-progress">
              <div className="bar">
                <span style={{ width: `${progress ? (progress.done / Math.max(1, progress.total)) * 100 : 0}%` }} />
              </div>
              <div className="row gap">
                <span>
                  {progress?.done ?? 0}/{progress?.total ?? 0} {progress && progress.part > 1 ? `· 파트 ${progress.part}` : ''}
                </span>
                <button data-testid="export-cancel" onClick={() => abortRef.current?.abort()}>취소</button>
              </div>
            </div>
          )}
          <label className="chk include-bg">
            <input type="checkbox" data-testid="include-bg" checked={!state.output.transparent} onChange={(e) => setO({ transparent: !e.target.checked })} /> 배경 포함
            <span className="dim">{state.output.transparent ? ' — 끔: 그래픽만 (투명 PNG, 알파 포함)' : ` — ${state.output.background}`}</span>
          </label>
          <p className="hint">출력은 화면 캡처가 아니라 오프스크린 렌더입니다. 프레임 경계·마스크·가이드는 포함되지 않습니다.</p>
        </div>
        <label className="chk">
          <input type="checkbox" checked={lite} onChange={(e) => setLite(e.target.checked)} /> 미리보기 경량화 (출력 영향 없음)
        </label>
      </Section>
    </div>
  );
});
