import { ArrowRight, CheckCircle2, FileSearch, GitBranch, Inbox, Lock, PlayCircle, Sparkles, Webhook } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { Donut, Legend, RingStat, TrendBars } from '../components/charts.jsx';
import { Badge, Banner, Button, Card, EmptyState, ModeBadge, SectionTitle, Skeleton, StatusBadge } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { api, describeError } from '../services/api.js';
import { SEVERITIES, SEVERITY_LABEL, timeAgo } from '../utils/format.js';
import { CATEGORY_COLOR, SEVERITY_COLOR, categoryOf } from '../utils/risk.js';

// Decorative scanning artwork (no data): code lines with two "findings" and a scan beam.
function HeroArt() {
  const widths = [64, 82, 48, 90, 58, 74, 40, 86, 52];
  return (
    <div className="relative hidden h-44 w-72 shrink-0 overflow-hidden rounded-2xl border border-line2 bg-elev/80 p-4 lg:block" aria-hidden="true">
      <div className="space-y-2.5">
        {widths.map((w, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-3 font-mono text-[9px] text-fg3">{i + 1}</span>
            <span className="h-1.5 rounded-full" style={{ width: `${w}%`, background: i === 3 ? 'var(--crit)' : i === 6 ? 'var(--med)' : 'var(--surface3)', opacity: i === 3 || i === 6 ? 0.9 : 1, boxShadow: i === 3 ? '0 0 12px var(--crit)' : 'none' }} />
          </div>
        ))}
      </div>
      <div className="absolute inset-x-0 top-0 h-10 [animation:scan_3.4s_ease-in-out_infinite]" style={{ background: 'linear-gradient(180deg, transparent, rgba(34,211,238,0.22), transparent)', borderBottom: '1px solid rgba(34,211,238,0.5)' }} />
    </div>
  );
}

function Kpi({ label, value, sub, visual, loading }) {
  return (
    <Card className="rise p-5" hover>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-fg2">{label}</p>
          {loading ? <Skeleton className="mt-3 h-9 w-20" /> : <p className="mt-2 font-mono text-[34px] font-semibold leading-none tracking-tight tabular-nums">{value}</p>}
        </div>
        {visual}
      </div>
      {loading ? <Skeleton className="mt-4 h-3 w-32" /> : <p className="mt-3 text-xs text-fg3">{sub}</p>}
    </Card>
  );
}

function RiskCell({ risk }) {
  if (!risk) return <span className="text-fg3">–</span>;
  const cat = risk.category;
  return (
    <span className="flex items-center gap-2.5">
      <span className="w-7 font-mono text-[13px] font-semibold tabular-nums">{risk.score}</span>
      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-surface3" aria-hidden="true"><span className="block h-full rounded-full" style={{ width: `${risk.score}%`, background: CATEGORY_COLOR[cat] }} /></span>
      <span className="text-xs capitalize text-fg3">{cat}</span>
    </span>
  );
}

export function SeverityDots({ counts }) {
  const parts = SEVERITIES.filter((s) => counts?.[s] > 0);
  if (!counts || parts.length === 0) return <span className="text-xs text-fg3">None</span>;
  return <span className="flex flex-wrap items-center gap-2.5">{parts.map((s) => <span key={s} className="flex items-center gap-1 text-xs" title={`${counts[s]} ${SEVERITY_LABEL[s]}`}><span className="h-2 w-2 rounded-full" style={{ background: SEVERITY_COLOR[s] }} aria-hidden="true" /><span className="font-mono tabular-nums">{counts[s]}</span></span>)}</span>;
}

const PIPELINE = [['Fetch', 'Reads the PR and diff from GitHub; says so when the diff is incomplete.'], ['Run tools', 'ESLint, a secret scan and a pattern scan run first, with no AI.'],
  ['Investigate', 'The AI asks to read code or verify a quote. Your backend validates every request.'], ['Write findings', 'Each finding must quote real changed code, or it is dropped.'], ['Score', 'A fixed formula gives 0 to 100. You approve what is posted.']];

export default function Dashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const stats = useAsync(() => api.stats());
  const recent = useAsync(() => api.listAnalyses({ page: 1, pageSize: 14 }));
  const settings = useAsync(() => api.settings());
  const failure = stats.error || recent.error;
  const hasNumber = (v) => v !== null && v !== undefined;
  const s = stats.data?.data;
  const list = recent.data?.data || [];
  const sev = s?.findingsBySeverity || {};
  const activeFindings = Object.values(sev).reduce((a, b) => a + b, 0);
  const done = s ? (s.byStatus.completed || 0) + (s.byStatus.partial || 0) + (s.byStatus.failed || 0) : 0;
  const completionRate = done ? Math.round(((s.byStatus.completed || 0) / done) * 100) : 0;
  const trend = [...list].filter((a) => a.risk).reverse().slice(-12).map((a) => ({ id: a.id, label: `#${a.pullRequest.number}`, value: a.risk.score, category: a.risk.category, title: `${a.repository.fullName}#${a.pullRequest.number}: risk ${a.risk.score} (${a.risk.category})` }));
  const loading = stats.loading || recent.loading;
  const cfg = settings.data?.data;

  return (
    <div className="space-y-6">
      <section className="gradient-border rise">
        <div className="flex items-center justify-between gap-8 rounded-[20px] p-7 sm:p-9">
          <div className="max-w-2xl">
            <Badge tone="accent"><Sparkles className="h-3 w-3" aria-hidden="true" />Agentic PR security review</Badge>
            {user && <p className="mt-4 text-sm text-fg2">Welcome back, <span className="font-medium text-fg">{user.name || user.login}</span>. These numbers are yours alone.</p>}
            <h1 className="mt-4 text-[30px] font-semibold leading-[1.15] tracking-tight sm:text-4xl">Know how risky a pull request is, <span className="text-cyan">and exactly why.</span></h1>
            <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-fg2">An AI agent investigates the change with tools, scanners confirm what they can, and every finding carries its evidence. You decide what gets posted to GitHub.</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to="/analyze"><Button variant="primary" size="lg" icon={PlayCircle}>Try the demo</Button></Link>
              <Link to="/analyze"><Button size="lg" icon={FileSearch}>Analyze a PR</Button></Link>
            </div>
          </div>
          <HeroArt />
        </div>
      </section>

      {failure && <Banner tone="error" title="Could not load data from the backend">{describeError(failure)} <Link to="/settings" className="underline">Open Integrations</Link></Banner>}

      <section aria-label="Statistics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Analyses" loading={loading} value={s?.analyses ?? 0} sub={`${s?.demoAnalyses ?? 0} of them demo`} />
        <Kpi label="Average risk score" loading={loading} value={s?.averageRiskScore ?? '–'} sub={hasNumber(s?.averageRiskScore) ? `${categoryOf(s.averageRiskScore)} on average. A heuristic from 0 to 100.` : 'No scored analyses yet'}
          visual={hasNumber(s?.averageRiskScore) && <RingStat value={s.averageRiskScore} color={CATEGORY_COLOR[categoryOf(s.averageRiskScore)]} />} />
        <Kpi label="Active findings" loading={loading} value={activeFindings} sub="Dismissed findings are not counted" />
        <Kpi label="Completion" loading={loading} value={done ? `${completionRate}%` : '–'} sub={`${s?.byStatus?.completed || 0} completed, ${s?.byStatus?.partial || 0} partial, ${s?.byStatus?.failed || 0} failed`}
          visual={done > 0 && <RingStat value={completionRate} color="var(--ok)" />} />
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-5 lg:col-span-2">
          <SectionTitle title="Risk across recent analyses" hint="One bar per analysis, oldest to newest. Click a bar to open it." />
          {loading ? <Skeleton className="h-52 w-full" /> : trend.length === 0 ? (
            <EmptyState compact icon={Inbox} title="No scored analyses yet">Run an analysis and its risk score will appear here.</EmptyState>
          ) : <TrendBars points={trend} onSelect={(p) => navigate(`/analyses/${p.id}`)} />}
        </Card>
        <Card className="p-5">
          <SectionTitle title="Findings by severity" hint="All analyses, dismissed excluded" />
          {loading ? <Skeleton className="mx-auto h-40 w-40 rounded-full" /> : (
            <div className="flex flex-col items-center gap-6 sm:flex-row lg:flex-col xl:flex-row">
              <Donut label="Findings by severity" data={SEVERITIES.map((k) => ({ label: SEVERITY_LABEL[k], value: sev[k] || 0, color: SEVERITY_COLOR[k] }))}>
                <span className="font-mono text-3xl font-semibold tabular-nums">{activeFindings}</span><span className="text-[11px] uppercase tracking-wider text-fg3">findings</span>
              </Donut>
              <Legend className="w-full" items={SEVERITIES.map((k) => ({ label: SEVERITY_LABEL[k], value: sev[k] || 0, color: SEVERITY_COLOR[k] }))} />
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="overflow-hidden lg:col-span-2">
          <div className="flex items-center justify-between p-5 pb-3"><SectionTitle title="Recent analyses" /><Link to="/history" className="flex items-center gap-1 text-sm text-accent-text hover:underline">View all <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link></div>
          {loading ? <div className="space-y-3 p-5 pt-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div> : list.length === 0 ? (
            <EmptyState icon={Inbox} title="No analyses yet" action={<Link to="/analyze"><Button variant="primary">Run a demo analysis</Button></Link>}>The demo works without GitHub or Gemini credentials and is clearly labelled as sample data.</EmptyState>
          ) : (
            <div className="overflow-x-auto"><table className="w-full min-w-[40rem] text-left text-sm">
              <thead><tr className="border-y border-line text-[11px] uppercase tracking-wider text-fg3"><th className="px-5 py-2.5 font-medium">Pull request</th><th className="font-medium">Status</th><th className="font-medium">Risk</th><th className="font-medium">Findings</th><th className="px-5 text-right font-medium">When</th></tr></thead>
              <tbody>
                {list.slice(0, 6).map((a) => (
                  <tr key={a.id} className="border-b border-line/60 transition last:border-0 hover:bg-surface2/60">
                    <td className="max-w-[18rem] px-5 py-3"><Link to={`/analyses/${a.id}`} className="font-medium hover:text-accent-text">{a.repository.fullName}#{a.pullRequest.number}</Link><span className="ml-2 inline-block align-middle"><ModeBadge mode={a.mode} /></span><p className="truncate text-xs text-fg3">{a.pullRequest.title}</p></td>
                    <td><StatusBadge status={a.status} /></td><td><RiskCell risk={a.risk} /></td><td><SeverityDots counts={a.counts?.bySeverity} /></td>
                    <td className="px-5 text-right text-xs text-fg3">{timeAgo(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </Card>

        <div className="space-y-6">
          <Card className="p-5">
            <SectionTitle title="Integration readiness" action={<Link to="/settings" className="text-xs text-accent-text hover:underline">Manage</Link>} />
            {settings.loading ? <div className="space-y-3"><Skeleton className="h-8" /><Skeleton className="h-8" /><Skeleton className="h-8" /></div> : !cfg ? <p className="text-sm text-fg3">Not available.</p> : (
              <ul className="space-y-3 text-sm">
                {[[Sparkles, 'Gemini', cfg.geminiConfigured, cfg.geminiConfigured ? cfg.geminiModel : 'No API key'], [GitBranch, 'GitHub', cfg.githubConfigured, cfg.githubConfigured ? (cfg.githubMethod === 'app' ? 'GitHub App' : 'Token') : 'Not connected'],
                  [Webhook, 'Webhooks', cfg.webhooksConfigured, cfg.webhooksConfigured ? 'Signature checking on' : 'No secret set'], [Lock, 'API protection', cfg.authRequired, cfg.authRequired ? 'Token required' : 'Open (local use)']].map(([Icon, label, ok, text]) => (
                  <li key={label} className="flex items-center gap-3"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface2"><Icon className="h-4 w-4 text-fg2" aria-hidden="true" /></span><span className="flex-1"><span className="block font-medium">{label}</span><span className="block text-xs text-fg3">{text}</span></span><Badge tone={ok ? 'ok' : 'neutral'} dot>{ok ? 'Ready' : 'Off'}</Badge></li>
                ))}
              </ul>
            )}
          </Card>
          <Card className="p-5">
            <SectionTitle title="How the agent works" />
            <ol className="space-y-3.5">
              {PIPELINE.map(([t, d], i) => <li key={t} className="flex gap-3"><span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-accent/15 font-mono text-[11px] font-semibold text-accent-text">{i + 1}</span><span><span className="block text-sm font-medium">{t}</span><span className="block text-xs leading-relaxed text-fg3">{d}</span></span></li>)}
            </ol>
          </Card>
        </div>
      </div>
      <p className="sr-only"><CheckCircle2 aria-hidden="true" />Overview</p>
    </div>
  );
}
