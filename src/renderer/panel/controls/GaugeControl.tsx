import { useRef } from 'react';
import { clamp } from './format';
import { num, prop, type ControlProps } from './types';

const START = Math.PI * 0.8, SWEEP = Math.PI * 1.4;

/** The value at a pointer angle (radians, as atan2 gives it) on a dial from `min` to `max`. */
export function dialValue(angle: number, min: number, max: number): number {
  let a = angle;
  while (a < START - (2 * Math.PI - SWEEP) / 2) a += 2 * Math.PI;
  while (a > START + SWEEP + (2 * Math.PI - SWEEP) / 2) a -= 2 * Math.PI;
  const f = Math.min(1, Math.max(0, (a - START) / SWEEP));
  return min + f * (max - min);
}

/** A gauge (indicator), or with props.style 'knob' a dial the user turns by dragging, the wheel or the arrow keys. */
export function GaugeControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const min = prop<number>(item, 'min', 0), max = prop<number>(item, 'max', 100);
  const knob = prop<string>(item, 'style', 'gauge') === 'knob';
  const live = knob && interactive && item.role === 'control';
  const svg = useRef<SVGSVGElement>(null);
  const v = num(value);
  const t = max === min ? 0 : Math.min(1, Math.max(0, (v - min) / (max - min)));
  const size = Math.min(item.w, item.h);
  const c = size / 2, r = c - 10;
  const pt = (a: number, rad: number) => `${c + rad * Math.cos(a)},${c + rad * Math.sin(a)}`;
  const arc = (a0: number, a1: number) => `M ${pt(a0, r)} A ${r} ${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${pt(a1, r)}`;
  const a = START + SWEEP * t;
  const step = num(item.props['step'], (max - min) / 100);
  const set = (n: number) => onChange(clamp(step > 0 ? Number((Math.round(n / step) * step).toPrecision(12)) : n, min, max));
  const fromPointer = (e: React.PointerEvent) => {
    const box = svg.current?.getBoundingClientRect();
    if (!box) return;
    // The drawing is centred in the box (viewBox, meet), so find its centre on screen.
    const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
    set(dialValue(Math.atan2(e.clientY - cy, e.clientX - cx), min, max));
  };
  return (
    <svg
      ref={svg} className="lf-ctl lf-gauge" data-style={knob ? 'knob' : 'gauge'} width={item.w} height={item.h} viewBox={`0 0 ${size} ${size}`}
      role={knob ? 'slider' : 'img'} aria-label={knob ? item.label : `${item.label} ${v}`}
      {...(knob ? { 'aria-valuemin': min, 'aria-valuemax': max, 'aria-valuenow': v, 'aria-disabled': !live || undefined, tabIndex: live ? 0 : -1 } : {})}
      onPointerDown={live ? (e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        fromPointer(e);
      } : undefined}
      onPointerMove={live ? (e) => e.currentTarget.hasPointerCapture(e.pointerId) && fromPointer(e) : undefined}
      onWheel={live ? (e) => set(v + (e.deltaY < 0 ? step : -step)) : undefined}
      onKeyDown={live ? (e) => {
        const d = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? step : e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? -step : 0;
        if (d) {
          e.preventDefault();
          e.stopPropagation();
          set(v + d);
        }
      } : undefined}
    >
      <path d={arc(START, START + SWEEP)} className="lf-gauge-track" />
      {t > 0 ? <path d={arc(START, a)} className="lf-gauge-fill" /> : null}
      {knob ? <circle cx={c} cy={c} r={Math.max(4, r - 12)} className="lf-knob-face" /> : null}
      <line x1={c} y1={c} x2={c + (r - 6) * Math.cos(a)} y2={c + (r - 6) * Math.sin(a)} className="lf-gauge-needle" />
      <circle cx={c} cy={c} r={3} className="lf-gauge-hub" />
      <text x={c} y={size - 6} textAnchor="middle" className="lf-gauge-text">{String(Math.round(v * 100) / 100)}</text>
    </svg>
  );
}
