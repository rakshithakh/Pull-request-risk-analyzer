import { Check, Gauge, Loader2, Minus, ScanSearch, Sparkles, Wrench, X } from 'lucide-react';
import { cx } from './ui.jsx';

const STAGES = [
  { key: 'ingesting', label: 'Fetch PR', help: 'Read the pull request and its diff', icon: ScanSearch },
  { key: 'baseline', label: 'Run tools', help: 'ESLint, secrets, patterns: no AI', icon: Wrench },
  { key: 'investigating', label: 'Investigate', help: 'The AI asks, the backend validates and runs', icon: Sparkles },
  { key: 'synthesizing', label: 'Write findings', help: 'Every claim is checked against the diff', icon: Check },
  { key: 'scoring', label: 'Score', help: 'A fixed formula gives 0-100', icon: Gauge },
];

function lastEntered(steps) {
  return (steps?.steps || []).filter((s) => s.kind === 'state' && s.name !== 'failed').at(-1)?.name;
}

// The agent pipeline. The current stage glows. A stage is "skipped" if the run finished without
// ever entering it (for example when no AI was used).
export default function AgentProgress({ analysis, steps }) {
  const entered = new Set((steps?.steps || []).filter((s) => s.kind === 'state').map((s) => s.name));
  const finished = ['completed', 'partial', 'failed'].includes(analysis.status);
  const states = STAGES.map((stage) => {
    const isCurrent = !finished && analysis.currentStep === stage.key;
    if (isCurrent) return 'current';
    if (entered.has(stage.key)) return analysis.status === 'failed' && !entered.has('scoring') && stage.key === lastEntered(steps) ? 'error' : 'done';
    return finished ? 'skipped' : 'pending';
  });
  return (
    <ol className="grid grid-cols-5 gap-2" aria-label="Agent progress">
      {STAGES.map((stage, i) => {
        const state = states[i];
        const Icon = state === 'done' ? Check : state === 'error' ? X : state === 'skipped' ? Minus : state === 'current' ? Loader2 : stage.icon;
        return (
          <li key={stage.key} className="relative flex flex-col items-center text-center" aria-current={state === 'current' ? 'step' : undefined}>
            {i > 0 && (
              <span className="absolute right-1/2 top-5 h-px w-full -translate-y-1/2" aria-hidden="true"
                style={{ background: states[i - 1] === 'done' && state !== 'pending' ? 'linear-gradient(90deg, var(--accent), var(--cyan))' : 'var(--line2)', opacity: state === 'skipped' ? 0.4 : 1 }} />
            )}
            <span className={cx('relative z-10 flex h-10 w-10 items-center justify-center rounded-full border transition',
              state === 'done' && 'border-transparent bg-linear-to-br from-accent to-violet text-white shadow-[0_0_20px_-4px_var(--accent)]',
              state === 'current' && 'pulse-ring border-accent bg-accent/15 text-accent-text',
              state === 'error' && 'border-crit bg-crit/15 text-crit', state === 'skipped' && 'border-dashed border-line2 bg-surface text-fg3',
              state === 'pending' && 'border-line2 bg-surface2 text-fg3')}>
              <Icon className={cx('h-[18px] w-[18px]', state === 'current' && 'animate-spin')} aria-hidden="true" />
            </span>
            <span className={cx('mt-2.5 text-[13px] font-medium', state === 'pending' || state === 'skipped' ? 'text-fg3' : 'text-fg')}>{stage.label}<span className="sr-only"> ({state})</span></span>
            <span className="mt-0.5 hidden max-w-[150px] text-[11.5px] leading-snug text-fg3 md:block">{state === 'skipped' ? 'Skipped in this run' : stage.help}</span>
          </li>
        );
      })}
    </ol>
  );
}
