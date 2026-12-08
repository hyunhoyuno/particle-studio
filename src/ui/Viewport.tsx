import { useEffect, useRef, useState } from 'react';
import { Engine, type FrameRect } from '../engine/Engine';
import type { StudioState } from '../engine/types';

interface Props {
  engine: Engine | null;
  canvasRef: React.RefObject<HTMLCanvasElement>;
  stateRef: React.MutableRefObject<StudioState>;
  timeRef: React.MutableRefObject<number>;
  playingRef: React.MutableRefObject<boolean>;
  scrollMode: boolean;
  modeBadge: string;
  lite: boolean;
  onTick: (t: number) => void; // 재생 중 시간 진행
  onPlayEnd: () => void;
  onCamera: (c: Partial<StudioState['camera']>) => void;
  onScrollTime: (t: number) => void;
  onLiteSuggest: () => void;
  onDropFile: (f: File) => void;
  overlay?: React.ReactNode;
}

const MARGIN = 40;

export function computeFrameRect(cssW: number, cssH: number, W: number, H: number): FrameRect {
  const s = Math.min((cssW - MARGIN * 2) / W, (cssH - MARGIN * 2) / H);
  const w = Math.max(10, W * s),
    h = Math.max(10, H * s);
  return { x: Math.round((cssW - w) / 2), y: Math.round((cssH - h) / 2), w, h };
}

export function Viewport(p: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<FrameRect>({ x: 0, y: 0, w: 1, h: 1 });
  const [size, setSize] = useState({ w: 1, h: 1 });
  const propsRef = useRef(p);
  propsRef.current = p;

  // 크기 추적
  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // 렌더 루프 (CPU 는 시간·유니폼만 갱신)
  useEffect(() => {
    if (!p.engine) return;
    const engine = p.engine;
    let raf = 0;
    let last = -1;
    let slowFrames = 0,
      sampled = 0;
    const onVis = () => (last = -1); // 탭 복귀 시 시간 점프 방지
    document.addEventListener('visibilitychange', onVis);
    const loop = (ts: number) => {
      raf = requestAnimationFrame(loop);
      const P = propsRef.current;
      const st = P.stateRef.current;
      const el = wrap.current;
      if (!el) return;
      const cssW = el.clientWidth,
        cssH = el.clientHeight;
      if (P.playingRef.current) {
        if (last >= 0) {
          const dt = Math.min(1 / 15, (ts - last) / 1000); // 큰 공백은 잘라냄
          let t = P.timeRef.current + dt * st.timing.speed;
          const { inPoint, outPoint } = st.timing;
          if (t >= outPoint) {
            if (st.timing.loop) t = inPoint + ((t - inPoint) % Math.max(1e-3, outPoint - inPoint));
            else {
              t = outPoint;
              P.onPlayEnd();
            }
          }
          P.timeRef.current = t;
          P.onTick(t);
          sampled++;
          if (ts - last > 40) slowFrames++;
          if (sampled === 120) {
            if (slowFrames > 60 && !P.lite) P.onLiteSuggest();
            sampled = slowFrames = 0;
          }
        }
        last = ts;
      } else last = -1;
      const fr = computeFrameRect(cssW, cssH, st.output.width, st.output.height);
      const dpr = P.lite ? 1 : Math.min(2, window.devicePixelRatio || 1);
      engine.renderPreview(st, P.timeRef.current, fr, cssW, cssH, dpr);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [p.engine]);

  const st = p.stateRef.current;
  useEffect(() => {
    setRect(computeFrameRect(size.w, size.h, st.output.width, st.output.height));
  }, [size, st.output.width, st.output.height]);

  // 카메라 조작 (스크롤 미리보기 모드에서는 꺼짐)
  const drag = useRef<{ x: number; y: number; btn: number; shift: boolean; cam: StudioState['camera'] } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (p.scrollMode) {
      drag.current = { x: e.clientX, y: e.clientY, btn: -1, shift: false, cam: st.camera };
      return;
    }
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, btn: e.button, shift: e.shiftKey, cam: { ...p.stateRef.current.camera } };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x,
      dy = e.clientY - d.y;
    if (p.scrollMode) {
      // 터치/드래그 진행률
      const s = p.stateRef.current;
      p.onScrollTime(Math.min(s.timing.duration, Math.max(0, p.timeRef.current - (dy / Math.max(200, rect.h)) * s.timing.duration)));
      d.y = e.clientY;
      return;
    }
    const c = d.cam;
    if (d.btn === 2 || d.shift || d.btn === 1) {
      // 팬: 카메라 평면에서 타깃 이동
      const s = p.stateRef.current;
      const engine = p.engine!;
      const dist = engine.fitDistance(s) / c.zoom;
      const wpp = (2 * dist * Math.tan(((c.fov / 2) * Math.PI) / 180)) / rect.h;
      const az = (c.azimuth * Math.PI) / 180,
        el = (c.elevation * Math.PI) / 180;
      const right = [Math.cos(az), 0, -Math.sin(az)];
      const up = [-Math.sin(el) * Math.sin(az), Math.cos(el), -Math.sin(el) * Math.cos(az)];
      p.onCamera({
        targetX: c.targetX - right[0] * dx * wpp + up[0] * dy * wpp,
        targetY: c.targetY - right[1] * dx * wpp + up[1] * dy * wpp,
        targetZ: c.targetZ - right[2] * dx * wpp + up[2] * dy * wpp,
      });
    } else {
      p.onCamera({ azimuth: c.azimuth - dx * 0.3, elevation: Math.max(-89, Math.min(89, c.elevation + dy * 0.3)) });
    }
  };
  const onWheel = (e: React.WheelEvent) => {
    const s = p.stateRef.current;
    if (p.scrollMode) {
      const t = Math.min(s.timing.duration, Math.max(0, p.timeRef.current + (e.deltaY / 1500) * s.timing.duration));
      p.onScrollTime(t);
      return;
    }
    p.onCamera({ zoom: Math.min(8, Math.max(0.2, s.camera.zoom * Math.exp(-e.deltaY * 0.0012))) });
  };

  const transparent = st.output.transparent;
  return (
    <div
      className={`viewport ${p.scrollMode ? 'scroll-mode' : ''}`}
      ref={wrap}
      data-testid="viewport"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => (drag.current = null)}
      onWheel={onWheel}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files?.[0];
        if (f) p.onDropFile(f);
      }}
    >
      {transparent && <div className="checker" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />}
      <canvas ref={p.canvasRef} className="gl" />
      {/* 프레임 바깥 40% 검정 — 화면 UI 전용, 출력에 포함되지 않음 */}
      <div className="frame-mask" style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }} />
      <div className="frame-label" style={{ left: rect.x, top: rect.y - 22 }}>
        {st.output.width}×{st.output.height}px
      </div>
      <div className="vp-badges">
        <span className="badge">{p.modeBadge}</span>
        {p.scrollMode && <span className="badge warn">스크롤 미리보기 — 휠/드래그 = 시간</span>}
        {p.lite && <span className="badge warn">미리보기 경량화 중 (출력 영향 없음)</span>}
      </div>
      {p.overlay}
    </div>
  );
}
