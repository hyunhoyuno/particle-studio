import { useRef, useState, useEffect, type ReactNode } from 'react';

interface NumProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  def?: number;
  unit?: string;
  digits?: number;
  onChange: (v: number) => void;
  testId?: string;
  title?: string;
}

/** 라벨 좌우 드래그 · 직접 입력 · ↺ 초기화 */
export function NumField({ label, value, min, max, step = 0.01, def, unit, digits, onChange, testId, title }: NumProps) {
  const [text, setText] = useState<string | null>(null);
  const drag = useRef<{ x: number; v: number } | null>(null);
  const dig = digits ?? (step >= 1 ? 0 : step >= 0.1 ? 1 : 2);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const commit = (s: string) => {
    const v = parseFloat(s.replace(/,/g, ''));
    if (Number.isFinite(v)) onChange(clamp(step >= 1 ? Math.round(v) : v));
    setText(null);
  };
  return (
    <div className="num" title={title}>
      <span
        className="num-label"
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, v: value };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          const dx = e.clientX - drag.current.x;
          const range = max - min;
          const fine = e.shiftKey ? 0.1 : 1;
          let v = drag.current.v + (dx / 240) * range * fine;
          v = Math.round(v / step) * step;
          onChange(clamp(v));
        }}
        onPointerUp={() => (drag.current = null)}
      >
        {label}
      </span>
      <input
        data-testid={testId}
        className="num-input"
        value={text ?? value.toFixed(dig)}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit((e.target as HTMLInputElement).value);
          if (e.key === 'Escape') setText(null);
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            onChange(clamp(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)));
          }
        }}
      />
      {unit && <span className="num-unit">{unit}</span>}
      <input
        className="num-range"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        tabIndex={-1}
      />
      {def !== undefined && (
        <button className="num-reset" title="초기화" onClick={() => onChange(def)} disabled={Math.abs(value - def) < 1e-9}>
          ↺
        </button>
      )}
    </div>
  );
}

export function Section({ title, children, defaultOpen = true, right }: { title: string; children: ReactNode; defaultOpen?: boolean; right?: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="sec">
      <header className="sec-head" onClick={() => setOpen(!open)}>
        <span className="sec-caret">{open ? '▾' : '▸'}</span>
        <span>{title}</span>
        <span className="sec-right" onClick={(e) => e.stopPropagation()}>
          {right}
        </span>
      </header>
      {open && <div className="sec-body">{children}</div>}
    </section>
  );
}

export function HexInput({ value, onChange, testId }: { value: string; onChange: (v: string) => void; testId?: string }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = (s: string) => {
    const m = s.trim().replace(/^#?/, '#').toUpperCase();
    if (/^#[0-9A-F]{6}$/.test(m)) onChange(m);
    else if (/^#[0-9A-F]{3}$/.test(m)) onChange('#' + m.slice(1).split('').map((c) => c + c).join(''));
    else setText(value);
  };
  return (
    <span className="hex">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} />
      <input
        data-testid={testId}
        className="hex-text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && commit((e.target as HTMLInputElement).value)}
      />
    </span>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.v} className={o.v === value ? 'on' : ''} onClick={() => onChange(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
