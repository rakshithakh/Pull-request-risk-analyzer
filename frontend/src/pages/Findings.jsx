import { Inbox, ShieldAlert } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import FindingsPanel from '../components/FindingsPanel.jsx';
import { Banner, Button, Card, EmptyState, PageHeader, Skeleton } from '../components/ui.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { api, describeError } from '../services/api.js';
import { flattenFindings } from '../utils/timeline.js';
import { Link } from 'react-router-dom';

const MAX_ANALYSES = 20;

// The Findings inbox: findings from your most recent analyses in one place.
// It only uses existing endpoints: it lists analyses, then loads each one's findings.
export default function Findings() {
  const navigate = useNavigate();
  const { data, error, loading } = useAsync(async () => {
    const list = (await api.listAnalyses({ page: 1, pageSize: 30 })).data.filter((a) => a.status === 'completed' || a.status === 'partial').slice(0, MAX_ANALYSES);
    const settled = await Promise.allSettled(list.map((a) => api.getFindings(a.id)));
    const failed = settled.filter((r) => r.status === 'rejected').length;
    const lists = settled.map((r) => (r.status === 'fulfilled' ? r.value.data : []));
    return { analyses: list, rows: flattenFindings(list, lists), failed };
  });
  const rows = data?.rows || [];
  const count = (fn) => rows.filter(fn).length;
  const tile = (label, value, tone) => <Card className="p-4"><p className="text-xs text-fg3">{label}</p><p className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${tone || ''}`}>{value}</p></Card>;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Security" title="Findings" description={`Findings from your ${MAX_ANALYSES} most recent finished analyses, in one place. Open one to see its evidence and review it.`}
        actions={<Link to="/analyze"><Button variant="primary" icon={ShieldAlert}>New analysis</Button></Link>} />
      {error && <Banner tone="error" title="Could not load findings">{describeError(error)}</Banner>}
      {data?.failed > 0 && <Banner tone="warn">{data.failed} analysis(es) could not be loaded and are missing from this list.</Banner>}
      {loading ? (
        <div className="space-y-3"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />)}</div>{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : data && (
        <>
          <section aria-label="Findings summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tile('Total findings', rows.length)}{tile('Critical or high', count((f) => f.severity === 'critical' || f.severity === 'high'), 'text-high')}
            {tile('Confirmed by tools', count((f) => f.verificationStatus === 'confirmed'), 'text-ok')}{tile('Waiting for review', count((f) => f.reviewStatus === 'pending'))}
          </section>
          {rows.length === 0 ? (
            <Card><EmptyState icon={Inbox} title="No findings yet" action={<Link to="/analyze"><Button variant="primary">Run an analysis</Button></Link>}>Findings from finished analyses appear here.</EmptyState></Card>
          ) : (
            <FindingsPanel findings={rows} showAnalysis onOpen={(f) => navigate(`/analyses/${f.analysisId}?finding=${f.id}`)} />
          )}
        </>
      )}
    </div>
  );
}
