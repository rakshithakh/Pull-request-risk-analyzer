import { AlertTriangle, CheckCircle2, Info, Loader2, ShieldAlert, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { SEVERITY_TONE } from '../utils/risk.js';
import { SEVERITY_LABEL, VERIFICATION_LABEL } from '../utils/format.js';

export const cx = (...parts) => parts.filter(Boolean).join(' ');

export function Card({ className, hover = false, children, ...props }) {
  return <div className={cx('card', hover && 'card-hover', className)} {...props}>{children}</div>;
}

const BUTTON = {
  primary: 'bg-linear-to-b from-[#7c7aff] to-[#5a58ee] text-white shadow-[0_1px_0_rgba(255,255,255,0.28)_inset,0_8px_24px_-8px_rgba(109,107,245,0.8)] hover:brightness-110',
  secondary: 'border border-line2 bg-surface2 text-fg hover:bg-surface3',
  ghost: 'text-fg2 hover:bg-surface2 hover:text-fg',
  danger: 'bg-crit/12 text-crit ring-1 ring-inset ring-crit/30 hover:bg-crit/20',
};

export function Button({ variant = 'secondary', size = 'md', loading = false, icon: Icon, children, className, disabled, type = 'button', ...props }) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cx('inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100',
        size === 'sm' ? 'h-8 px-3 text-[13px]' : size === 'lg' ? 'h-11 px-5 text-sm' : 'h-9 px-4 text-sm', BUTTON[variant], className)}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : Icon ? <Icon className="h-4 w-4" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

const TONES = {
  crit: 'bg-crit/12 text-crit ring-crit/25', high: 'bg-high/12 text-high ring-high/25', med: 'bg-med/12 text-med ring-med/25',
  low: 'bg-low/12 text-low ring-low/25', info: 'bg-info/12 text-fg2 ring-info/25', ok: 'bg-ok/12 text-ok ring-ok/25',
  accent: 'bg-accent/14 text-accent-text ring-accent/30', violet: 'bg-violet/14 text-violet ring-violet/30', cyan: 'bg-cyan/12 text-cyan ring-cyan/25',
  neutral: 'bg-surface2 text-fg2 ring-line2',
};

export function Badge({ tone = 'neutral', dot = false, children, title, className }) {
  return (
    <span title={title} className={cx('inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ring-1 ring-inset', TONES[tone], className)}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />}{children}
    </span>
  );
}

export const SeverityBadge = ({ severity }) => <Badge tone={SEVERITY_TONE[severity]} dot>{SEVERITY_LABEL[severity] || severity}</Badge>;

const VERIFICATION_TONE = { confirmed: 'ok', likely: 'accent', unverified: 'med', false_positive: 'neutral' };
const VERIFICATION_HELP = {
  confirmed: 'A deterministic tool flagged this exact changed line.',
  likely: 'The AI reported it after inspecting the file, and its quoted code was verified in the diff. No tool confirmed it.',
  unverified: 'The AI reported it, but did not inspect the file enough or was not confident. Treat as a lead.',
  false_positive: 'Marked as not a real problem, by a person or by a deterministic check.',
};
export const VerificationBadge = ({ status }) => <Badge tone={VERIFICATION_TONE[status]} title={VERIFICATION_HELP[status]}>{VERIFICATION_LABEL[status] || status}</Badge>;

const STATUS_TONE = { completed: 'ok', partial: 'med', failed: 'crit', running: 'accent', queued: 'neutral' };
export const StatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status]} dot>{status}</Badge>;

const SOURCE_LABEL = { tool: 'Tool', llm: 'AI', 'tool+llm': 'Tool + AI' };
export const SourceBadge = ({ source }) => <Badge tone="violet">{SOURCE_LABEL[source] || source}</Badge>;

const REVIEW_TONE = { pending: 'neutral', approved: 'ok', dismissed: 'crit' };
export const ReviewBadge = ({ status }) => <Badge tone={REVIEW_TONE[status]}>{status === 'pending' ? 'Needs review' : status}</Badge>;

export const ModeBadge = ({ mode }) => (mode === 'demo'
  ? <Badge tone="violet" title="Sample data. The AI steps were scripted, not produced by Gemini.">DEMO</Badge>
  : <Badge tone="cyan" dot>Live</Badge>);

export const Skeleton = ({ className }) => <div className={cx('skeleton', className)} aria-hidden="true" />;

export function Spinner({ label = 'Loading' }) {
  return <div role="status" className="flex items-center gap-2 py-8 text-sm text-fg2"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{label}…</div>;
}

const BANNER = {
  error: { cls: 'border-crit/30 bg-crit/10 text-fg', icon: ShieldAlert, iconCls: 'text-crit' },
  warn: { cls: 'border-med/30 bg-med/10 text-fg', icon: AlertTriangle, iconCls: 'text-med' },
  info: { cls: 'border-accent/30 bg-accent/10 text-fg', icon: Info, iconCls: 'text-accent-text' },
  success: { cls: 'border-ok/30 bg-ok/10 text-fg', icon: CheckCircle2, iconCls: 'text-ok' },
};

export function Banner({ tone = 'info', title, children, className }) {
  const { cls, icon: Icon, iconCls } = BANNER[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-xl border p-3.5 text-sm', cls, className)}>
      <Icon className={cx('mt-0.5 h-4 w-4 shrink-0', iconCls)} aria-hidden="true" />
      <div className="min-w-0 text-fg2">{title && <p className="font-semibold text-fg">{title}</p>}<div>{children}</div></div>
    </div>
  );
}

// An empty state with a glowing icon tile.
export function EmptyState({ icon: Icon, title, children, action, compact = false }) {
  return (
    <div className={cx('flex flex-col items-center gap-3 px-6 text-center', compact ? 'py-10' : 'py-16')}>
      <div className="relative">
        <div className="absolute inset-0 -z-10 rounded-full bg-accent/20 blur-2xl" aria-hidden="true" />
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-line2 bg-surface2">
          {Icon ? <Icon className="h-6 w-6 text-accent-text" aria-hidden="true" /> : null}
        </div>
      </div>
      <p className="text-base font-semibold">{title}</p>
      {children && <p className="max-w-md text-sm leading-relaxed text-fg2">{children}</p>}
      {action}
    </div>
  );
}

export function CodeBlock({ children, label, className }) {
  return <pre aria-label={label} className={cx('overflow-x-auto rounded-xl border border-line bg-elev p-3.5 text-[12.5px] leading-relaxed text-fg', className)}>{children}</pre>;
}

export const inputClass = 'h-10 w-full rounded-lg border border-line2 bg-surface2 px-3 text-sm text-fg placeholder:text-fg3 transition hover:border-accent/40 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50';

export function Field({ label, htmlFor, hint, children }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-fg">{label}</label>
      {children}
      {hint && <p className="text-xs text-fg3">{hint}</p>}
    </div>
  );
}

export const Kbd = ({ children }) => <kbd className="kbd">{children}</kbd>;

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <header className="rise flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-accent-text">{eyebrow}</p>}
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-fg2">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function SectionTitle({ title, hint, action }) {
  return (
    <div className="mb-4 flex items-start justify-between gap-3">
      <div><h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>{hint && <p className="mt-0.5 text-xs text-fg3">{hint}</p>}</div>
      {action}
    </div>
  );
}

// Accessible tabs: arrow keys move between tabs, Home/End jump to the ends.
export function Tabs({ tabs, value, onChange, label }) {
  const onKey = (e) => {
    const i = tabs.findIndex((t) => t.id === value);
    const move = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (move === undefined) return;
    e.preventDefault();
    const next = tabs[(move + tabs.length) % tabs.length];
    onChange(next.id);
    document.getElementById(`tab-${next.id}`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} className="flex gap-1 overflow-x-auto border-b border-line">
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={active} aria-controls={`panel-${t.id}`} tabIndex={active ? 0 : -1} onClick={() => onChange(t.id)}
            className={cx('relative -mb-px flex items-center gap-2 whitespace-nowrap px-4 py-2.5 text-sm font-medium transition', active ? 'text-fg' : 'text-fg3 hover:text-fg2')}>
            {t.icon && <t.icon className="h-4 w-4" aria-hidden="true" />}{t.label}
            {t.count !== undefined && <span className={cx('rounded-md px-1.5 py-0.5 text-[11px] tabular-nums', active ? 'bg-accent/20 text-accent-text' : 'bg-surface2 text-fg3')}>{t.count}</span>}
            {active && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-linear-to-r from-accent to-cyan" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

// A pill-shaped switch between a few options.
export function Segmented({ options, value, onChange, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl border border-line2 bg-surface2 p-1">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={cx('flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium transition', value === o.id ? 'bg-surface3 text-fg shadow-sm ring-1 ring-line2' : 'text-fg3 hover:text-fg2')}>
          {o.icon && <o.icon className="h-4 w-4" aria-hidden="true" />}{o.label}
        </button>
      ))}
    </div>
  );
}

// Text that appears when you hover or focus the wrapper (used for the collapsed sidebar).
export function Tooltip({ text, children, side = 'right' }) {
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span role="tooltip" className={cx('pointer-events-none absolute z-50 whitespace-nowrap rounded-md border border-line2 bg-surface3 px-2 py-1 text-xs font-medium text-fg opacity-0 shadow-lg transition group-hover/tip:opacity-100 group-focus-within/tip:opacity-100',
        side === 'right' ? 'left-full top-1/2 ml-2 -translate-y-1/2' : 'bottom-full left-1/2 mb-2 -translate-x-1/2')}>{text}</span>
    </span>
  );
}

// A slide-in panel. Escape closes it, and focus moves into it when it opens.
export function Drawer({ open, onClose, title, subtitle, children }) {
  const closeRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-sm [animation:fade_.2s_both]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside role="dialog" aria-modal="true" aria-label={title} className="flex h-full w-full max-w-2xl flex-col overflow-y-auto border-l border-line2 bg-elev shadow-2xl [animation:slide-in_.28s_cubic-bezier(.2,.7,.2,1)_both]">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-line bg-elev/90 p-5 backdrop-blur">
          <div className="min-w-0"><h2 className="text-lg font-semibold leading-snug tracking-tight">{title}</h2>{subtitle}</div>
          <button ref={closeRef} type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-fg3 hover:bg-surface2 hover:text-fg"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-6 p-5">{children}</div>
      </aside>
    </div>
  );
}
