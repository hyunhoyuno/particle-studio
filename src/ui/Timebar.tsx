import { useRef } from 'react';
import type { TimingParams } from '../engine/types';
import { NumField } from './controls';

interface Props {
  timing: TimingParams;
  time: number;
  playing: boolean;
  scrollMode: boolean;
  onTime: (t: number) => void;
  onTiming: (p: Partial<TimingParams>) => void;
  onPlay: (p: boolean) => void;
  onScrollMode: (v: boolean) => void;
}

type DragKind = 'scrub' | 'start' | 'end' | 'in' | 'out';

export function timecode(t: number, fps: number) {
  const f = Math.round(t * fps);
  const s = Math.floor(f / fps);
  const ff = f - s * fps;
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}

export function Timebar({ timing, time, playing, scrollMode, onTime, onTiming, onPlay, onScrollMode }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<DragKind | null>(null);
  const { duration: D, fps } = timing;
  const q = (t: number) => Math.round(Math.min(D, Math.max(0, t)) * fps) / fps;
  const pct = (t: number) => `${(t / D) * 100}%`;
  const tAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return q(((clientX - r.left) / r.width) * D);
  };
  const apply = (kind: DragKind, t: number) => {
    const minGap = 1 / fps;
    if (kind === 'scrub') onTime(t);
    else if (kind === 'start') onTiming({ start: Math.min(t, timing.end - minGap) });
    else if (kind === 'end') onTiming({ end: Math.max(t, timing.start + minGap) });
    else if (kind === 'in') onTiming({ inPoint: Math.min(t, timing.outPoint - minGap) });
    else if (kind === 'out') onTiming({ outPoint: Math.max(t, timing.inPoint + minGap) });
  };
  const ticks = [];
  for (let s = 0; s <= D + 1e-6; s += D > 12 ? 2 : D > 6 ? 1 : 0.5) ticks.push(s);
  const frame = Math.round(time * fps);
  const step = (df: number) => onTime(q((frame + df) / fps));

  return (
    <div className="timebar" data-testid="timebar">
      <div className="tb-row">
        <div className="tb-transport">
          <button title="처음 (Home)" onClick={() => onTime(timing.inPoint)}>⏮</button>
          <button title="이전 프레임 (←)" onClick={() => step(-1)}>◀︎|</button>
          <button className="tb-play" data-testid="play" title="재생/정지 (Space)" onClick={() => onPlay(!playing)}>
            {playing ? '❚❚' : '▶'}
          </button>
          <button title="다음 프레임 (→)" onClick={() => step(1)}>|▶︎</button>
          <button title="끝 (End)" onClick={() => onTime(q(timing.outPoint - 1 / fps))}>⏭</button>
        </div>
        <div className="tb-tc" data-testid="timecode">
          <b>{timecode(time, fps)}</b>
          <span>
            f {frame} · {time.toFixed(3)}s
          </span>
        </div>
        <div className="tb-fields">
          <NumField label="집결" value={timing.start} min={0} max={timing.end - 1 / fps} step={1 / fps} digits={3} unit="s" onChange={(v) => onTiming({ start: q(v) })} testId="t-start" />
          <NumField label="f" value={Math.round(timing.start * fps)} min={0} max={Math.round(timing.end * fps) - 1} step={1} onChange={(v) => onTiming({ start: v / fps })} />
          <NumField label="완성" value={timing.end} min={timing.start + 1 / fps} max={D} step={1 / fps} digits={3} unit="s" onChange={(v) => onTiming({ end: q(v) })} testId="t-end" />
          <NumField label="f" value={Math.round(timing.end * fps)} min={Math.round(timing.start * fps) + 1} max={Math.round(D * fps)} step={1} onChange={(v) => onTiming({ end: v / fps })} />
          <NumField label="길이" value={D} min={0.5} max={60} step={0.1} unit="s" onChange={(v) => {
            const d = Math.max(v, timing.end + 1 / fps);
            onTiming({ duration: d, outPoint: Math.min(timing.outPoint === timing.duration ? d : timing.outPoint, d), inPoint: Math.min(timing.inPoint, d - 1 / fps) });
          }} testId="t-duration" />
          <label className="tb-sel">
            FPS
            <select data-testid="t-fps" value={fps} onChange={(e) => onTiming({ fps: Number(e.target.value) as TimingParams['fps'] })}>
              {[24, 25, 30, 60].map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <NumField label="속도" value={timing.speed} min={0.1} max={4} step={0.05} unit="×" def={1} onChange={(v) => onTiming({ speed: v })} />
          <label className="tb-chk">
            <input type="checkbox" checked={timing.loop} onChange={(e) => onTiming({ loop: e.target.checked })} /> 루프
          </label>
          <NumField label="In" value={timing.inPoint} min={0} max={timing.outPoint - 1 / fps} step={1 / fps} digits={3} unit="s" onChange={(v) => onTiming({ inPoint: q(v) })} testId="t-in" />
          <NumField label="Out" value={timing.outPoint} min={timing.inPoint + 1 / fps} max={D} step={1 / fps} digits={3} unit="s" onChange={(v) => onTiming({ outPoint: q(v) })} testId="t-out" />
          <label className="tb-chk" title="뷰포트에서 휠/터치 진행률을 0~길이에 연결합니다. 이 모드에서는 카메라 조작이 꺼집니다.">
            <input data-testid="scroll-mode" type="checkbox" checked={scrollMode} onChange={(e) => onScrollMode(e.target.checked)} /> 스크롤 미리보기
          </label>
        </div>
      </div>
      <div
        className="tb-track"
        ref={track}
        onPointerDown={(e) => {
          const el = e.target as HTMLElement;
          const kind = (el.dataset.handle as DragKind) || 'scrub';
          drag.current = kind;
          track.current!.setPointerCapture(e.pointerId);
          onPlay(false);
          apply(kind, tAt(e.clientX));
        }}
        onPointerMove={(e) => drag.current && apply(drag.current, tAt(e.clientX))}
        onPointerUp={() => (drag.current = null)}
      >
        <div className="tb-zone swim" style={{ left: 0, width: pct(timing.start) }}>유영</div>
        <div className="tb-zone gather" style={{ left: pct(timing.start), width: pct(timing.end - timing.start) }}>집결</div>
        <div className="tb-zone hold" style={{ left: pct(timing.end), width: pct(D - timing.end) }}>유지</div>
        <div className="tb-out" style={{ left: 0, width: pct(timing.inPoint) }} />
        <div className="tb-out" style={{ left: pct(timing.outPoint), right: 0 }} />
        {ticks.map((s) => (
          <div key={s} className="tb-tick" style={{ left: pct(s) }}>
            <span>{s % 1 === 0 ? `${s}s` : ''}</span>
          </div>
        ))}
        <div className="tb-marker m-start" data-handle="start" style={{ left: pct(timing.start) }} title="집결 시작 (드래그)" />
        <div className="tb-marker m-end" data-handle="end" style={{ left: pct(timing.end) }} title="형상 완성 (드래그)" />
        <div className="tb-io m-in" data-handle="in" style={{ left: pct(timing.inPoint) }} title="In" />
        <div className="tb-io m-out" data-handle="out" style={{ left: pct(timing.outPoint) }} title="Out" />
        <div className="tb-head" style={{ left: pct(time) }} />
      </div>
    </div>
  );
}
