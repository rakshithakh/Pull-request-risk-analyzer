import { Activity, ClipboardCopy, Download, ExternalLink, FileText, GitCommitHorizontal, ListChecks, User } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import AgentProgress from '../components/AgentProgress.jsx';
import { Donut, HBars, Legend, RiskGauge, StackBar } from '../components/charts.jsx';
import FindingDrawer from '../components/FindingDrawer.jsx';
import FindingsPanel from '../components/FindingsPanel.jsx';
import Notices from '../components/Notices.jsx';
import PublishPanel from '../components/PublishPanel.jsx';
import Timeline from '../components/Timeline.jsx';
import { Badge, Banner, Button, Card, ModeBadge, SectionTitle, Skeleton, StatusBadge, Tabs } from '../components/ui.jsx';
import { useAnalysis } from '../hooks/useAnalysis.js';
import { api, describeError } from '../services/api.js';
import { copyText, downloadJson } from '../utils/download.js';
import { confidenceCounts, severityCounts, verificationCounts } from '../utils/findings.js';
import { CATEGORY_LABEL, SEVERITIES, SEVERITY_LABEL, formatDate, isFinished, shortSha, timeAgo } from '../utils/format.js';
import { SEVERITY_COLOR } from '../utils/risk.js';

function ReportTab({ analysis }) {
  const [state, setState] = useState({ busy: '', message: null, markdown: null });
  async function copy() {
    setState((s) => ({ ...s, busy: 'md', message: null }));
    try {
      const res = await api.getReport(analysis.id, 'markdown');
      const ok = await copyText(res.data.content);
      setState({ busy: '', message: ok ? { tone: 'success', text: 'Markdown report copied to the clipboard.' } : { tone: 'warn', text: 'Could not access the clipboard. The report is shown below, copy it by hand.' }, markdown: res.data.content });
    } catch (err) {
      setState({ busy: '', message: { tone: 'error', text: describeError(err) }, markdown: null });
    }
  }
  async function exportJson() {
    setState((s) => ({ ...s, busy: 'json', message: null }));
    try {
      const res = await api.getReport(analysis.id, 'json');
      downloadJson(`pr-risk-${analysis.repository.name}-${analysis.pullRequest.number}.json`, res.data.content);
      setState((s) => ({ ...s, busy: '', message: { tone: 'success', text: 'JSON report downloaded.' } }));
    } catch (err) {
      setState((s) => ({ ...s, busy: '', message: { tone: 'error', text: describeError(err) } }));
    }
  }
  return (
    <Card className="space-y-4 p-5">
      <SectionTitle title="Export this report" hint="The same report the API serves, ready to paste into a pull request or keep as a file." />
      <div className="flex flex-wrap gap-2">
        <Button icon={ClipboardCopy} loading={state.busy === 'md'} onClick={copy}>Copy report as Markdown</Button>
        <Button icon={Download} loading={state.busy === 'json'} onClick={exportJson}>Export report as JSON</Button>
      </div>
      {state.message && <Banner tone={state.message.tone}>{state.message.text}</Banner>}
      {state.markdown && <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded-xl border border-line bg-elev p-4 text-xs leading-relaxed text-fg2">{state.markdown}</pre>}
    </Card>
  );
}

function LoadingSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading analysis">
      <Skeleton className="h-10 w-96 max-w-full" /><Skeleton className="h-28 w-full" />
      <div className="grid gap-6 lg:grid-cols-3"><Skeleton className="h-80" /><Skeleton className="h-80" /><Skeleton className="h-80" /></div>
    </div>
  );
}

export default function AnalysisDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const { analysis: a, findings, steps, error, loading, reload } = useAnalysis(id);
  const [tab, setTab] = useState('findings');
  const openId = params.get('finding');
  const setOpenId = (value) => setParams(value ? { finding: value } : {}, { replace: true });

  if (loading && !a) return <LoadingSkeleton />;
  if (error && !a) return <Banner tone="error" title="Could not load this analysis">{describeError(error)} <Link to="/history" className="underline">Back to history</Link></Banner>;
  const finished = isFinished(a.status);
  const open = findings.find((f) => f.id === openId) || null;
  const sev = severityCounts(findings);
  const active = findings.filter((f) => f.reviewStatus !== 'dismissed' && f.verificationStatus !== 'false_positive');
  const conf = confidenceCounts(findings);
  const ver = verificationCounts(findings);
  const catCounts = {};
  for (const f of active) catCounts[f.category] = (catCounts[f.category] || 0) + 1;

  return (
    <div className="space-y-6">
      <header className="rise space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">{a.repository.fullName}#{a.pullRequest.number}</h1><ModeBadge mode={a.mode} /><StatusBadge status={a.status} />
        </div>
        <p className="text-lg text-fg2">{a.pullRequest.title}</p>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px] text-fg3">
          <span className="flex items-center gap-1.5"><GitCommitHorizontal className="h-4 w-4" aria-hidden="true" />Commit <code className="rounded bg-surface2 px-1.5 py-0.5 text-fg2">{shortSha(a.pullRequest.headSha)}</code></span>
          {a.pullRequest.author && <span className="flex items-center gap-1.5"><User className="h-4 w-4" aria-hidden="true" />{a.pullRequest.author}</span>}
          <span title={formatDate(a.createdAt)}>{timeAgo(a.createdAt)}</span>
          {a.llm.model && <Badge tone="violet">{a.llm.used ? a.llm.model : 'AI not used'}</Badge>}
          {a.pullRequest.url && <a className="inline-flex items-center gap-1 text-accent-text hover:underline" href={a.pullRequest.url} target="_blank" rel="noopener noreferrer">Open on GitHub <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>}
        </p>
      </header>

      <Card className="p-6"><AgentProgress analysis={a} steps={steps} />{!finished && <p className="mt-5 text-center text-sm text-fg2" role="status">Analysis in progress: {a.currentStep}…</p>}</Card>
      <Notices analysis={a} />

      {finished && a.risk && (
        <section aria-label="Risk summary" className="grid gap-6 lg:grid-cols-3">
          <Card className="rise flex flex-col items-center p-6 text-center">
            <RiskGauge score={a.risk.score} category={a.risk.category} />
            <p className="mt-5 text-[13px] leading-relaxed text-fg2">{a.summary}</p>
            <p className="mt-3 text-xs text-fg3">A heuristic from the findings, not the probability of a breach. <Link to="/risk-model" className="text-accent-text underline">How it is calculated</Link></p>
          </Card>

          <Card className="rise space-y-6 p-6">
            <div>
              <SectionTitle title="Severity" hint={`${active.length} active finding${active.length === 1 ? '' : 's'}`} />
              <div className="flex items-center gap-5">
                <Donut size={132} thickness={14} label="Findings by severity" data={SEVERITIES.map((k) => ({ label: SEVERITY_LABEL[k], value: sev[k] || 0, color: SEVERITY_COLOR[k] }))}>
                  <span className="font-mono text-2xl font-semibold tabular-nums">{active.length}</span>
                </Donut>
                <Legend className="flex-1" items={SEVERITIES.map((k) => ({ label: SEVERITY_LABEL[k], value: sev[k] || 0, color: SEVERITY_COLOR[k] }))} />
              </div>
            </div>
            <div><SectionTitle title="Confidence" /><StackBar segments={[{ label: 'High', value: conf.high, color: 'var(--ok)' }, { label: 'Medium', value: conf.medium, color: 'var(--med)' }, { label: 'Low', value: conf.low, color: 'var(--info)' }]} /></div>
            <div><SectionTitle title="Verification" /><StackBar segments={[{ label: 'Confirmed', value: ver.confirmed, color: 'var(--ok)' }, { label: 'Likely', value: ver.likely, color: 'var(--accent)' }, { label: 'Unverified', value: ver.unverified, color: 'var(--med)' }, { label: 'False positive', value: ver.false_positive, color: 'var(--info)' }]} /></div>
          </Card>

          <Card className="rise space-y-6 p-6">
            <div>
              <SectionTitle title="Why this score" />
              <ul className="space-y-2.5">{a.risk.breakdown.reasons.map((r) => <li key={r} className="flex gap-2.5 text-[13px] leading-relaxed text-fg2"><ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />{r}</li>)}</ul>
            </div>
            {a.risk.breakdown.topFiles.length > 0 && (
              <div><SectionTitle title="Highest-risk files" hint="Points added to the score" />
                <HBars suffix=" pts" rows={a.risk.breakdown.topFiles.map((f) => ({ label: f.path, value: f.points }))} /></div>
            )}
            {Object.keys(catCounts).length > 0 && <div><SectionTitle title="Categories" /><ul className="flex flex-wrap gap-1.5">{Object.entries(catCounts).sort((x, y) => y[1] - x[1]).map(([c, n]) => <li key={c}><Badge>{CATEGORY_LABEL[c] || c} · {n}</Badge></li>)}</ul></div>}
            {a.run.aiOverview && <div><SectionTitle title="AI overview (unverified)" /><p className="text-[13px] leading-relaxed text-fg2">{a.run.aiOverview}</p></div>}
          </Card>
        </section>
      )}

      {finished && a.status !== 'failed' && (
        <>
          <Tabs label="Analysis sections" value={tab} onChange={setTab}
            tabs={[{ id: 'findings', label: 'Findings', icon: ListChecks, count: findings.length }, { id: 'timeline', label: 'Agent timeline', icon: Activity }, { id: 'report', label: 'Report', icon: FileText }]} />
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="space-y-6">
            {tab === 'findings' && (<><FindingsPanel findings={findings} onOpen={(f) => setOpenId(f.id)} /><PublishPanel analysis={a} findings={findings} onPublished={reload} /></>)}
            {tab === 'timeline' && <Timeline steps={steps} analysis={a} />}
            {tab === 'report' && <ReportTab analysis={a} />}
          </div>
        </>
      )}
      <FindingDrawer finding={open} mode={a.mode} onClose={() => setOpenId(null)} onChanged={reload} />
    </div>
  );
}
