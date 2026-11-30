import { Ban, Brain, CheckCircle2, ChevronDown, Clock, FileSearch, Flag, KeyRound, ListTree, Radar, Search, ShieldCheck, Sparkles, TerminalSquare, Wrench, XCircle } from 'lucide-react';
import { buildTimeline, timelineStats } from '../utils/timeline.js';
import { formatDuration } from '../utils/format.js';
import { Badge, Card, SectionTitle, cx } from './ui.jsx';

const TOOL_ICON = { run_eslint: TerminalSquare, run_secret_scan: KeyRound, run_pattern_scan: Radar, scan_prompt_injection: ShieldCheck, run_semgrep: Radar,
  list_changed_files: ListTree, read_diff: FileSearch, read_file_context: FileSearch, search_context: Search, verify_finding: CheckCircle2 };
const STATUS = { ok: { tone: 'ok', label: 'ok' }, error: { tone: 'crit', label: 'error' }, timeout: { tone: 'med', label: 'timeout' }, rejected: { tone: 'crit', label: 'rejected' } };
const STATE_LABEL = { ingesting: 'Fetch pull request', baseline: 'Run deterministic tools', investigating: 'AI investigation', synthesizing: 'AI writes findings', scoring: 'Compute risk score', done: 'Finished', failed: 'Failed' };

function Stat({ label, value, tone }) {
  return <div className="rounded-xl border border-line bg-surface2/60 px-4 py-3"><p className="text-[11px] uppercase tracking-wider text-fg3">{label}</p><p className={cx('mt-1 font-mono text-xl font-semibold tabular-nums', tone)}>{value}</p></div>;
}

function Node({ icon: Icon, tone = 'neutral', children, last }) {
  const ring = { ok: 'border-ok/40 bg-ok/10 text-ok', crit: 'border-crit/40 bg-crit/10 text-crit', accent: 'border-accent/40 bg-accent/12 text-accent-text', neutral: 'border-line2 bg-surface2 text-fg3', violet: 'border-violet/40 bg-violet/12 text-violet' }[tone];
  return (
    <li className="relative flex gap-4 pb-5">
      {!last && <span className="absolute left-[15px] top-9 bottom-0 w-px bg-line2" aria-hidden="true" />}
      <span className={cx('z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border', ring)}><Icon className="h-4 w-4" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 pt-0.5">{children}</div>
    </li>
  );
}

function ToolNode({ tool: t, maxMs, last }) {
  const Icon = t.status === 'rejected' ? Ban : TOOL_ICON[t.tool] || Wrench;
  const s = STATUS[t.status];
  return (
    <Node icon={Icon} tone={t.status === 'ok' ? 'neutral' : 'crit'} last={last}>
      <div className={cx('rounded-xl border p-3.5', t.status === 'rejected' ? 'border-crit/30 bg-crit/8' : 'border-line bg-surface2/50')}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[13px] font-medium">{t.tool}</span>
          <Badge tone={t.origin === 'model' ? 'violet' : 'neutral'}>{t.origin}</Badge>
          <Badge tone={s.tone} dot>{s.label}</Badge>
          <span className="ml-auto flex items-center gap-1.5 text-xs text-fg3"><Clock className="h-3 w-3" aria-hidden="true" />{formatDuration(t.durationMs)}</span>
        </div>
        <p className="mt-1.5 text-sm text-fg2">{t.error || t.resultSummary}</p>
        {t.status === 'rejected' && <p className="mt-1 text-xs text-crit">Blocked by the backend allowlist or argument validation. Nothing was executed.</p>}
        {maxMs > 0 && t.durationMs > 0 && <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-surface3" aria-hidden="true"><div className="h-full rounded-full bg-linear-to-r from-accent to-cyan" style={{ width: `${Math.max(3, (t.durationMs / maxMs) * 100)}%` }} /></div>}
        {(t.args && Object.keys(t.args).length > 0) || t.result ? (
          <details className="group mt-2 text-xs text-fg3">
            <summary className="flex cursor-pointer list-none items-center gap-1 hover:text-fg2"><ChevronDown className="h-3 w-3 transition group-open:rotate-180" aria-hidden="true" />arguments and result</summary>
            {t.args && Object.keys(t.args).length > 0 && <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-elev p-2.5 text-[11.5px] text-fg2">{JSON.stringify(t.args, null, 2)}</pre>}
            {t.result && <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-elev p-2.5 text-[11.5px] text-fg2">{JSON.stringify(t.result, null, 2)}</pre>}
          </details>
        ) : null}
      </div>
    </Node>
  );
}

export default function Timeline({ steps, analysis }) {
  if (!steps) return null;
  const stats = timelineStats(steps.steps, steps.toolExecutions, analysis);
  const nodes = buildTimeline(steps.steps, steps.toolExecutions);
  const maxMs = Math.max(0, ...steps.toolExecutions.map((t) => t.durationMs || 0));
  return (
    <div className="space-y-6">
      <section aria-label="Agent activity summary" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Agent steps" value={stats.steps} /><Stat label="Tool calls" value={stats.toolCalls} /><Stat label="AI rounds" value={stats.aiRounds} />
        <Stat label="Blocked" value={stats.rejected} tone={stats.rejected ? 'text-crit' : ''} /><Stat label="Tokens" value={stats.tokens.toLocaleString()} /><Stat label="Stopped" value={stats.stopReason ? stats.stopReason.replaceAll('_', ' ') : '–'} tone="!text-[14px] !leading-7 capitalize" />
      </section>

      <Card className="p-5">
        <SectionTitle title="Agent activity" hint="What happened, in order. Rows marked model were requested by the AI; baseline rows are run by the backend itself." />
        <h3 className="sr-only">Tool executions</h3>
        <ol aria-label="Tool executions and agent steps">
          {nodes.map((n, i) => {
            const last = i === nodes.length - 1;
            if (n.type === 'tool') return <ToolNode key={n.id} tool={n.tool} maxMs={maxMs} last={last} />;
            const s = n.step;
            if (n.type === 'state') {
              const failed = s.name === 'failed';
              return (
                <Node key={n.id} icon={failed ? XCircle : s.name === 'done' ? Flag : s.name === 'baseline' ? Wrench : s.name === 'investigating' ? Brain : s.name === 'synthesizing' ? Sparkles : CheckCircle2} tone={failed ? 'crit' : s.name === 'done' ? 'ok' : 'accent'} last={last}>
                  <p className="text-sm font-semibold">{STATE_LABEL[s.name] || s.name}</p>
                  {failed && s.detail && <p className="text-sm text-crit">{s.detail.message || s.detail.code}</p>}
                </Node>
              );
            }
            return (
              <Node key={n.id} icon={s.kind === 'iteration' ? Brain : Sparkles} tone={s.status === 'error' ? 'crit' : 'violet'} last={last}>
                <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold capitalize">AI {s.name}</span><Badge tone={s.status === 'error' ? 'crit' : 'violet'}>{s.kind === 'iteration' ? 'AI step' : 'AI call'}</Badge><span className="ml-auto text-xs text-fg3">{formatDuration(s.durationMs)}</span></div>
                {s.detail?.requestedTools && <p className="mt-1 text-sm text-fg2">Asked for: {s.detail.requestedTools.length ? s.detail.requestedTools.map((t) => <code key={t} className="mr-1.5 rounded bg-surface2 px-1.5 py-0.5 text-[12px]">{t}</code>) : 'nothing (finished)'}</p>}
                {s.detail?.note && <p className="mt-1 text-sm italic text-fg3">“{s.detail.note}”</p>}
                {s.detail?.findingsReturned !== undefined && <p className="mt-1 text-sm text-fg2">{s.detail.findingsReturned} finding(s) proposed, {s.detail.invalid} invalid.</p>}
                {s.status === 'error' && s.detail && <p className="mt-1 text-sm text-crit">{s.detail.message || s.detail.code}</p>}
              </Node>
            );
          })}
        </ol>
      </Card>
    </div>
  );
}
