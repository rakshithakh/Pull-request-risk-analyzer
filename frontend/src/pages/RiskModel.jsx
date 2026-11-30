import { Banner, Card, CodeBlock, PageHeader, SectionTitle, Skeleton } from '../components/ui.jsx';
import { HBars, RiskGauge } from '../components/charts.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { api, describeError } from '../services/api.js';
import { SEVERITIES, SEVERITY_LABEL, VERIFICATION_LABEL } from '../utils/format.js';
import { CATEGORY_COLOR, SEVERITY_COLOR } from '../utils/risk.js';

function Table({ head, rows }) {
  return (
    <div className="overflow-x-auto"><table className="w-full text-left text-sm">
      <thead className="text-[11px] uppercase tracking-wider text-fg3"><tr>{head.map((h) => <th key={h} className="pb-2 pr-4 font-medium">{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r[0]} className="border-t border-line">{r.map((c, i) => <td key={i} className={i === 0 ? 'py-2.5 pr-4 font-medium' : 'py-2.5 pr-4 font-mono text-fg2'}>{c}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

export default function RiskModel() {
  const { data, error, loading } = useAsync(() => api.riskModel());
  if (loading) return <div className="space-y-6"><Skeleton className="h-24" /><Skeleton className="h-64" /></div>;
  if (error) return <Banner tone="error">{describeError(error)}</Banner>;
  const m = data.data;
  const exampleHigh = m.severityPoints.high * m.verificationFactor.confirmed * m.confidenceFactor.high * m.highImpactMultiplier;
  const exampleScore = Math.round(100 * (1 - Math.exp(-exampleHigh / m.scale)));
  const exampleCategory = m.categories.find((c) => exampleScore >= c.min && exampleScore <= c.max)?.name;
  return (
    <div className="max-w-5xl space-y-6">
      <PageHeader eyebrow="Learn" title="How the risk score and confidence work" description="The score is a fixed formula over verified findings. Here is every number in it." />
      <Banner tone="warn" title="This is a heuristic">The score summarises the findings with a fixed formula. It is not a measured probability of a breach, and a low score does not prove the code is safe. The same findings always give the same score.</Banner>

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="space-y-4 p-6 lg:col-span-3">
          <SectionTitle title="The formula" />
          <CodeBlock label="Risk formula">{`points = severity points × verification factor × confidence factor × impact multiplier
score  = round( 100 × (1 − e^(−total points / ${m.scale})) )`}</CodeBlock>
          <p className="text-sm leading-relaxed text-fg2">The curve means the first serious finding moves the score a lot, while piling on more findings has a shrinking effect, so the score never passes 100. Dismissed findings and false positives add no points.</p>
          <p className="rounded-xl border border-line bg-surface2/50 p-4 text-sm leading-relaxed text-fg2"><strong className="text-fg">Worked example.</strong> One confirmed, high-confidence, high-severity injection finding is worth {m.severityPoints.high} × {m.verificationFactor.confirmed} × {m.confidenceFactor.high} × {m.highImpactMultiplier} = <span className="font-mono text-fg">{exampleHigh}</span> points, which gives a score of <span className="font-mono text-fg">{exampleScore}</span> ({exampleCategory}).</p>
        </Card>
        <Card className="flex flex-col items-center justify-center p-6 lg:col-span-2"><RiskGauge score={exampleScore} category={exampleCategory} size="sm" /><p className="mt-4 text-center text-xs text-fg3">The worked example above</p></Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card className="p-6"><SectionTitle title="Severity points" /><HBars rows={SEVERITIES.map((s) => ({ label: SEVERITY_LABEL[s], value: m.severityPoints[s], color: SEVERITY_COLOR[s] }))} /></Card>
        <Card className="p-6"><SectionTitle title="Verification factor" /><Table head={['Status', 'Factor']} rows={Object.keys(m.verificationFactor).map((v) => [VERIFICATION_LABEL[v], m.verificationFactor[v]])} /></Card>
        <Card className="p-6"><SectionTitle title="Confidence factor" /><Table head={['Confidence', 'Factor']} rows={Object.keys(m.confidenceFactor).map((c) => [c, m.confidenceFactor[c]])} /></Card>
        <Card className="p-6"><SectionTitle title="Impact multipliers" />
          <ul className="space-y-2.5 text-sm text-fg2"><li>Injection, secrets and auth findings: <span className="font-mono text-fg">× {m.highImpactMultiplier}</span></li><li>Changes in sensitive paths (auth, payment, crypto, config, migrations…): <span className="font-mono text-fg">× {m.sensitivePathMultiplier}</span></li><li>The combined multiplier never exceeds <span className="font-mono text-fg">× {m.maxMultiplier}</span>.</li></ul></Card>
      </div>

      <Card className="p-6">
        <SectionTitle title="Risk categories" />
        <div className="grid gap-3 sm:grid-cols-4">
          {m.categories.map((c) => (
            <div key={c.name} className="rounded-xl border border-line bg-surface2/50 p-4"><span className="flex items-center gap-2 text-sm font-semibold capitalize"><span className="h-2.5 w-2.5 rounded-full" style={{ background: CATEGORY_COLOR[c.name] }} aria-hidden="true" />{c.name}</span><p className="mt-2 font-mono text-lg tabular-nums">{c.min}<span className="text-fg3"> to </span>{c.max}</p></div>
          ))}
        </div>
      </Card>

      <Card className="space-y-4 p-6">
        <SectionTitle title="What “confidence” and “verification” mean" />
        <dl className="grid gap-4 text-sm sm:grid-cols-2">
          {[['Confidence (high / medium / low)', 'How sure the reporter was. Tools report the confidence of their rule. The AI reports its own, and the backend will not let a low-confidence claim keep a high severity.'],
            ['Confirmed', 'A deterministic tool (ESLint, the secret scan, the pattern scan or Semgrep) flagged this exact changed line. It confirms the pattern is present, not that it is exploitable.'],
            ['Likely', 'The AI reported it after inspecting that file with tools, and the code it quoted was found on a changed line. No tool confirmed it.'],
            ['Unverified', 'The quote was found in the diff, but the AI did not inspect the file or was not confident. Treat it as a lead for a person to check.'],
            ['False positive', 'A person marked it as not a real problem, or a deterministic check contradicted it (for example a “secret” that is clearly a placeholder).']].map(([t, d]) => (
            <div key={t} className="rounded-xl border border-line bg-surface2/40 p-4"><dt className="font-semibold">{t}</dt><dd className="mt-1.5 leading-relaxed text-fg2">{d}</dd></div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
