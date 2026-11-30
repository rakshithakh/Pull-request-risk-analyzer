import { Search, SearchX } from 'lucide-react';
import { useMemo, useState } from 'react';
import { filterFindings } from '../utils/findings.js';
import { SEVERITIES, SEVERITY_LABEL, VERIFICATIONS, VERIFICATION_LABEL } from '../utils/format.js';
import { SEVERITY_COLOR } from '../utils/risk.js';
import FindingRow from './FindingRow.jsx';
import { Card, EmptyState, cx, inputClass } from './ui.jsx';

// Filters + list of findings. Used on the analysis page and in the Findings inbox.
export default function FindingsPanel({ findings, onOpen, showAnalysis = false, emptyHint }) {
  const [filters, setFilters] = useState({ severity: '', verification: '', review: '', q: '' });
  const shown = useMemo(() => filterFindings(findings, filters), [findings, filters]);
  const set = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));
  const counts = useMemo(() => Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length])), [findings]);
  const select = (label, key, options) => (
    <label className="text-xs font-medium text-fg2">{label}
      <select value={filters[key]} onChange={set(key)} className={`${inputClass} mt-1.5 h-9`}>
        <option value="">All</option>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );
  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]">
          <label className="text-xs font-medium text-fg2">Search
            <span className="relative mt-1.5 block"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-fg3" aria-hidden="true" />
              <input type="search" value={filters.q} onChange={set('q')} placeholder="Title, file, category or ID" className={`${inputClass} h-9 pl-9`} /></span>
          </label>
          {select('Verification', 'verification', VERIFICATIONS.map((v) => [v, VERIFICATION_LABEL[v]]))}
          {select('Review', 'review', [['pending', 'Needs review'], ['approved', 'Approved'], ['dismissed', 'Dismissed']])}
        </div>
        <div role="group" aria-label="Severity filter" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={filters.severity === ''} onClick={() => setFilters((f) => ({ ...f, severity: '' }))}
            className={cx('rounded-lg border px-3 py-1 text-xs font-medium transition', filters.severity === '' ? 'border-accent/50 bg-accent/15 text-fg' : 'border-line2 text-fg3 hover:text-fg2')}>All severities <span className="ml-1 font-mono tabular-nums">{findings.length}</span></button>
          {SEVERITIES.filter((s) => counts[s] > 0).map((s) => (
            <button key={s} type="button" aria-pressed={filters.severity === s} onClick={() => setFilters((f) => ({ ...f, severity: f.severity === s ? '' : s }))}
              className={cx('flex items-center gap-2 rounded-lg border px-3 py-1 text-xs font-medium transition', filters.severity === s ? 'border-accent/50 bg-accent/15 text-fg' : 'border-line2 text-fg3 hover:text-fg2')}>
              <span className="h-2 w-2 rounded-full" style={{ background: SEVERITY_COLOR[s] }} aria-hidden="true" />{SEVERITY_LABEL[s]}<span className="font-mono tabular-nums">{counts[s]}</span>
            </button>
          ))}
        </div>
      </Card>
      <p className="text-[13px] text-fg3" aria-live="polite">Showing {shown.length} of {findings.length} finding(s)</p>
      {shown.length === 0 ? (
        <Card><EmptyState icon={SearchX} title={findings.length === 0 ? 'No findings' : 'No findings match these filters'}>
          {findings.length === 0 ? (emptyHint || 'Nothing was reported. That does not prove the code is safe: the tools and the AI can miss problems.') : 'Try clearing a filter.'}
        </EmptyState></Card>
      ) : (
        <ul className="space-y-3">{shown.map((f, i) => <li key={f.id} className="rise" style={{ animationDelay: `${Math.min(i, 8) * 30}ms` }}><FindingRow finding={f} onOpen={onOpen} showAnalysis={showAnalysis} /></li>)}</ul>
      )}
    </div>
  );
}
