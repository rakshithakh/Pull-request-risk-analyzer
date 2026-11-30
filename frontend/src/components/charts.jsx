import { useEffect, useId, useState } from 'react';
import { useCountUp } from '../hooks/useCountUp.js';
import { CATEGORY_COLOR } from '../utils/risk.js';
import { cx } from './ui.jsx';

// ---- Risk gauge: a 270-degree radial dial with ticks, a glowing arc and an animated number ----
const CX = 110;
const CY = 108;
const R = 82;
const START = 225; // degrees, 0 = top, clockwise: the arc starts bottom-left ...
const SWEEP = 270; // ... and ends bottom-right
const polar = (deg, r = R) => { const a = ((deg - 90) * Math.PI) / 180; return [CX + r * Math.cos(a), CY + r * Math.sin(a)]; };
const ARC_LEN = R * ((SWEEP * Math.PI) / 180);
const ARC_PATH = (() => { const [x1, y1] = polar(START); const [x2, y2] = polar(START + SWEEP); return `M ${x1} ${y1} A ${R} ${R} 0 1 1 ${x2} ${y2}`; })();

export function RiskGauge({ score, category, size = 'lg' }) {
  const uid = useId().replace(/:/g, '');
  const [armed, setArmed] = useState(false);
  const shown = useCountUp(score);
  useEffect(() => { const t = setTimeout(() => setArmed(true), 60); return () => clearTimeout(t); }, []);
  const fraction = armed ? Math.max(0, Math.min(100, score)) / 100 : 0;
  const color = CATEGORY_COLOR[category] || 'var(--info)';
  const [dx, dy] = polar(START + SWEEP * fraction);
  return (
    <figure className="flex flex-col items-center" aria-label={`Risk score ${score} out of 100, category ${category}`}>
      <svg viewBox="0 0 220 186" className={cx('w-full', size === 'lg' ? 'max-w-[300px]' : 'max-w-[190px]')} role="img" aria-hidden="true">
        <defs>
          <linearGradient id={`g-${uid}`} x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="var(--cyan)" /><stop offset="1" stopColor={color} /></linearGradient>
          <filter id={`b-${uid}`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5" /></filter>
        </defs>
        {Array.from({ length: 41 }, (_, i) => {
          const major = i % 10 === 0;
          const [x1, y1] = polar(START + (SWEEP * i) / 40, R + 11);
          const [x2, y2] = polar(START + (SWEEP * i) / 40, R + (major ? 19 : 15));
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={major ? 1.6 : 1} strokeLinecap="round" style={{ stroke: 'var(--line2)' }} />;
        })}
        <path d={ARC_PATH} fill="none" strokeWidth="13" strokeLinecap="round" style={{ stroke: 'var(--surface3)' }} />
        <path d={ARC_PATH} fill="none" strokeWidth="13" strokeLinecap="round" stroke={`url(#g-${uid})`} filter={`url(#b-${uid})`} opacity="0.55"
          strokeDasharray={`${ARC_LEN * fraction} ${ARC_LEN}`} style={{ transition: 'stroke-dasharray 1s cubic-bezier(.2,.7,.2,1)' }} />
        <path d={ARC_PATH} fill="none" strokeWidth="13" strokeLinecap="round" stroke={`url(#g-${uid})`}
          strokeDasharray={`${ARC_LEN * fraction} ${ARC_LEN}`} style={{ transition: 'stroke-dasharray 1s cubic-bezier(.2,.7,.2,1)' }} />
        {fraction > 0 && <circle cx={dx} cy={dy} r="4.5" style={{ fill: 'var(--fg)', transition: 'all 1s cubic-bezier(.2,.7,.2,1)' }} />}
        <text x={CX} y={CY + 6} textAnchor="middle" style={{ fill: 'var(--fg)', fontFamily: 'var(--font-mono)', fontSize: size === 'lg' ? 54 : 50, fontWeight: 600, letterSpacing: '-0.04em' }}>{shown}</text>
        <text x={CX} y={CY + 28} textAnchor="middle" style={{ fill: 'var(--fg3)', fontSize: 11, letterSpacing: '0.16em' }}>OUT OF 100</text>
      </svg>
      <figcaption className="-mt-3 inline-flex items-center gap-2 rounded-full border border-line2 bg-surface2 px-3 py-1 text-[13px] font-semibold capitalize">
        <span className="h-2 w-2 rounded-full" style={{ background: color, boxShadow: `0 0 10px ${color}` }} aria-hidden="true" />{category} risk
      </figcaption>
    </figure>
  );
}

// ---- Donut: proportions of a whole, with an optional label in the middle ---------------------
export function Donut({ data, size = 168, thickness = 16, children, label = 'Distribution' }) {
  const total = data.reduce((n, d) => n + d.value, 0);
  const r = (size - thickness) / 2;
  const C = 2 * Math.PI * r;
  const gap = total > 0 && data.filter((d) => d.value > 0).length > 1 ? 3 : 0;
  let offset = 0;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${data.map((d) => `${d.value} ${d.label}`).join(', ')}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={thickness} style={{ stroke: 'var(--surface3)' }} />
        {total > 0 && data.map((d) => {
          if (d.value <= 0) return null;
          const len = Math.max(0, (d.value / total) * C - gap);
          const el = <circle key={d.label} cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={thickness} strokeLinecap="butt"
            strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset} style={{ stroke: d.color, transition: 'stroke-dasharray .8s ease' }} />;
          offset += (d.value / total) * C;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}

export function Legend({ items, className }) {
  return (
    <ul className={cx('space-y-2 text-sm', className)}>
      {items.map((i) => (
        <li key={i.label} className="flex items-center justify-between gap-6">
          <span className="flex items-center gap-2 text-fg2"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: i.color }} aria-hidden="true" />{i.label}</span>
          <span className="font-mono text-[13px] tabular-nums text-fg">{i.value}</span>
        </li>
      ))}
    </ul>
  );
}

// ---- Trend bars: one bar per analysis, coloured by risk category ------------------------------
export function TrendBars({ points, onSelect, height = 176 }) {
  if (points.length === 0) return null;
  return (
    <div className="relative" style={{ height: height + 28 }}>
      {[{ at: 70, label: 'critical' }, { at: 45, label: 'high' }, { at: 20, label: 'moderate' }].map((t) => (
        <div key={t.at} className="pointer-events-none absolute inset-x-0 flex items-center gap-2" style={{ bottom: 28 + (t.at / 100) * height }}>
          <span className="w-14 text-[10px] uppercase tracking-wider text-fg3">{t.label}</span><span className="h-px flex-1 border-t border-dashed border-line" />
        </div>
      ))}
      <div className="absolute inset-x-0 bottom-0 flex items-end gap-2 pl-16" style={{ height: height + 28 }}>
        {points.map((p) => (
          <button key={p.id} type="button" onClick={() => onSelect?.(p)} title={p.title} aria-label={p.title}
            className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
            <span className="rounded-md bg-surface3 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-fg opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">{p.value}</span>
            <span className="w-full max-w-9 rounded-t-md transition duration-200 group-hover:brightness-125 group-focus-visible:brightness-125"
              style={{ height: `${Math.max(4, (p.value / 100) * height)}px`, background: `linear-gradient(180deg, ${CATEGORY_COLOR[p.category]}, color-mix(in srgb, ${CATEGORY_COLOR[p.category]} 25%, transparent))`, boxShadow: `0 0 18px -6px ${CATEGORY_COLOR[p.category]}` }} />
            <span className="h-4 max-w-full truncate font-mono text-[10px] text-fg3">{p.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ---- Stacked bar: parts of a whole in one line ------------------------------------------------
export function StackBar({ segments, className }) {
  const total = segments.reduce((n, s) => n + s.value, 0);
  return (
    <div className={className}>
      <div className="flex h-2.5 overflow-hidden rounded-full bg-surface3" role="img" aria-label={segments.map((s) => `${s.value} ${s.label}`).join(', ')}>
        {total > 0 && segments.map((s) => s.value > 0 && <span key={s.label} style={{ width: `${(s.value / total) * 100}%`, background: s.color }} className="first:rounded-l-full last:rounded-r-full" />)}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg2">
        {segments.map((s) => <li key={s.label} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />{s.label} <span className="font-mono tabular-nums text-fg">{s.value}</span></li>)}
      </ul>
    </div>
  );
}

// ---- Horizontal bars with the number always visible ---------------------------------------------
export function HBars({ rows, suffix = '' }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3 text-[13px]"><span className="min-w-0 truncate text-fg2" title={r.title || r.label}>{r.label}</span><span className="font-mono tabular-nums text-fg">{r.value}{suffix}</span></div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface3" aria-hidden="true"><div className="h-full rounded-full transition-[width] duration-700" style={{ width: `${(r.value / max) * 100}%`, background: r.color || 'linear-gradient(90deg, var(--accent), var(--cyan))' }} /></div>
        </li>
      ))}
    </ul>
  );
}

// ---- Small ring for KPI tiles --------------------------------------------------------------------
export function RingStat({ value, max = 100, color = 'var(--accent)', size = 46 }) {
  const r = (size - 7) / 2;
  const C = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90 shrink-0" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth="5" style={{ stroke: 'var(--surface3)' }} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth="5" strokeLinecap="round" strokeDasharray={`${(Math.min(value, max) / max) * C} ${C}`} style={{ stroke: color, transition: 'stroke-dasharray .9s ease' }} />
    </svg>
  );
}
