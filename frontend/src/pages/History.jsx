import { ChevronLeft, ChevronRight, Inbox } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Banner, Button, Card, EmptyState, ModeBadge, PageHeader, Skeleton, StatusBadge, inputClass } from '../components/ui.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { api, describeError } from '../services/api.js';
import { formatDate } from '../utils/format.js';
import { CATEGORY_COLOR } from '../utils/risk.js';
import { SeverityDots } from './Dashboard.jsx';

export default function History() {
  const [filters, setFilters] = useState({ mode: '', status: '' });
  const [page, setPage] = useState(1);
  const { data, error, loading } = useAsync(() => api.listAnalyses({ page, pageSize: 10, ...filters }), [page, filters.mode, filters.status]);
  const setFilter = (key) => (e) => { setPage(1); setFilters((f) => ({ ...f, [key]: e.target.value })); };
  const meta = data?.meta;

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Archive" title="Analysis history" description="Every analysis the backend has run, newest first." />
      <Card className="flex flex-wrap items-end gap-4 p-4">
        <label className="text-xs font-medium text-fg2">Mode
          <select value={filters.mode} onChange={setFilter('mode')} className={`${inputClass} mt-1.5 h-9 w-40`}><option value="">All</option><option value="live">Live</option><option value="demo">Demo</option></select></label>
        <label className="text-xs font-medium text-fg2">Status
          <select value={filters.status} onChange={setFilter('status')} className={`${inputClass} mt-1.5 h-9 w-40`}><option value="">All</option>{['completed', 'partial', 'failed', 'running', 'queued'].map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        {meta && <p className="ml-auto text-sm text-fg3">{meta.total} analys{meta.total === 1 ? 'is' : 'es'}</p>}
      </Card>
      {error && <Banner tone="error">{describeError(error)}</Banner>}
      {loading ? (
        <Card className="space-y-3 p-5">{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-14 w-full" />)}</Card>
      ) : data && (
        <Card className="overflow-hidden">
          {data.data.length === 0 ? <EmptyState icon={Inbox} title="No analyses match">Try changing the filters, or run an analysis.</EmptyState> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[46rem] text-left text-sm">
              <thead><tr className="border-b border-line text-[11px] uppercase tracking-wider text-fg3"><th className="px-5 py-3 font-medium">Pull request</th><th className="font-medium">Mode</th><th className="font-medium">Status</th><th className="font-medium">Risk</th><th className="font-medium">Findings</th><th className="px-5 font-medium">Started</th></tr></thead>
              <tbody>
                {data.data.map((a) => (
                  <tr key={a.id} className="border-b border-line/60 transition last:border-0 hover:bg-surface2/60">
                    <td className="max-w-xs px-5 py-3.5"><Link className="font-medium hover:text-accent-text" to={`/analyses/${a.id}`}>{a.repository.fullName}#{a.pullRequest.number}</Link><p className="truncate text-xs text-fg3">{a.pullRequest.title}</p></td>
                    <td><ModeBadge mode={a.mode} /></td><td><StatusBadge status={a.status} /></td>
                    <td>{a.risk ? <span className="flex items-center gap-2"><span className="font-mono text-[13px] font-semibold tabular-nums">{a.risk.score}</span><span className="h-1.5 w-16 overflow-hidden rounded-full bg-surface3" aria-hidden="true"><span className="block h-full rounded-full" style={{ width: `${a.risk.score}%`, background: CATEGORY_COLOR[a.risk.category] }} /></span><span className="text-xs capitalize text-fg3">{a.risk.category}</span></span> : '–'}</td>
                    <td><SeverityDots counts={a.counts?.bySeverity} /></td><td className="px-5 text-xs text-fg3">{formatDate(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </Card>
      )}
      {meta && meta.totalPages > 1 && (
        <nav aria-label="Pagination" className="flex items-center justify-between">
          <Button icon={ChevronLeft} disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Previous</Button>
          <span className="text-sm text-fg2">Page {meta.page} of {meta.totalPages} ({meta.total} total)</span>
          <Button disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)}>Next<ChevronRight className="h-4 w-4" aria-hidden="true" /></Button>
        </nav>
      )}
    </div>
  );
}
