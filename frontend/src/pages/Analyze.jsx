import { CheckCircle2, FlaskConical, GitPullRequest, Play, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import RepoPicker from '../components/RepoPicker.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { Badge, Banner, Button, Card, Field, PageHeader, SectionTitle, Segmented, Skeleton, inputClass } from '../components/ui.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { ApiError, api, describeError } from '../services/api.js';

const NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;

function Ready({ ok, label, detail }) {
  return (
    <li className="flex items-center gap-3 text-sm">
      <span className={ok ? 'text-ok' : 'text-fg3'}><CheckCircle2 className="h-4 w-4" aria-hidden="true" /></span>
      <span className="flex-1"><span className="font-medium">{label}</span><span className="block text-xs text-fg3">{detail}</span></span>
      <Badge tone={ok ? 'ok' : 'neutral'}>{ok ? 'Ready' : 'Not set'}</Badge>
    </li>
  );
}

export default function Analyze() {
  const navigate = useNavigate();
  const multiUser = useAuth().mode === 'github';
  const settings = useAsync(() => api.settings());
  const fixtures = useAsync(() => api.demoFixtures());
  const [mode, setMode] = useState('live');
  const [touched, setTouched] = useState(false);
  const [form, setForm] = useState({ owner: '', repo: '', number: '', useAi: true, confirmPrivateRepoAi: false });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [needsConsent, setNeedsConsent] = useState(false);
  const s = settings.data?.data;

  // If GitHub is not connected, start on the demo tab (but never override a choice the user made).
  useEffect(() => { if (s && !s.githubConfigured && !touched && !multiUser) setMode('demo'); }, [s, touched, multiUser]);
  const update = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setError(null);
    const number = Number(form.number);
    if (!NAME.test(form.owner.trim()) || !NAME.test(form.repo.trim())) return setError('Owner and repository may only contain letters, numbers, dots, dashes and underscores.');
    if (!Number.isInteger(number) || number < 1) return setError('The pull request number must be a positive whole number.');
    setBusy('live');
    try {
      const res = await api.startAnalysis({ owner: form.owner.trim(), repo: form.repo.trim(), number, useAi: form.useAi, confirmPrivateRepoAi: form.confirmPrivateRepoAi });
      navigate(`/analyses/${res.data.analysisId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'conflict' && err.details?.analysisId) return navigate(`/analyses/${err.details.analysisId}`);
      if (err instanceof ApiError && err.details?.field === 'confirmPrivateRepoAi') setNeedsConsent(true);
      setError(describeError(err));
    } finally {
      setBusy('');
    }
  }

  async function runDemo(id) {
    setBusy(id);
    setError(null);
    try {
      const res = await api.startDemo(id);
      navigate(`/analyses/${res.data.analysisId}`);
    } catch (err) {
      setError(describeError(err));
      setBusy('');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Analysis" title="Analyze a pull request" description="Investigate a real pull request from GitHub, or explore a built-in demo scenario. Nothing is posted to GitHub unless you approve it later."
        actions={<Segmented label="Analysis type" value={mode} onChange={(v) => { setTouched(true); setMode(v); }} options={[{ id: 'live', label: 'Live analysis', icon: GitPullRequest }, { id: 'demo', label: 'Demo scenarios', icon: FlaskConical }]} />} />
      {error && <Banner tone="error" title="Could not start">{error}</Banner>}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {mode === 'live' && multiUser ? (
            <div className="rise"><RepoPicker /></div>
          ) : mode === 'live' ? (
            <Card className="rise p-6">
              <SectionTitle title="Live analysis" hint="Reads a real pull request through the GitHub API." />
              {s && !s.githubConfigured && <Banner tone="warn" className="mb-5" title="GitHub is not configured on the backend">Add a GITHUB_TOKEN to backend/.env, or switch to Demo scenarios. <Link to="/settings" className="underline">Integrations</Link></Banner>}
              {s && s.githubConfigured && !s.geminiConfigured && <Banner tone="info" className="mb-5">Without a Gemini key the analysis runs with deterministic tools only (ESLint, secret scan, pattern scan). The AI investigation is skipped.</Banner>}
              <form onSubmit={submit} className="space-y-5" noValidate>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Repository owner" htmlFor="owner"><input id="owner" className={inputClass} value={form.owner} onChange={update('owner')} placeholder="octocat" autoComplete="off" required /></Field>
                  <Field label="Repository name" htmlFor="repo"><input id="repo" className={inputClass} value={form.repo} onChange={update('repo')} placeholder="hello-world" autoComplete="off" required /></Field>
                </div>
                <Field label="Pull request number" htmlFor="number"><input id="number" className={inputClass} inputMode="numeric" value={form.number} onChange={update('number')} placeholder="42" required /></Field>
                <label className="flex items-start gap-3 rounded-xl border border-line bg-surface2/50 p-3.5 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={form.useAi} onChange={update('useAi')} /><span><span className="flex items-center gap-1.5 font-medium"><Sparkles className="h-3.5 w-3.5 text-violet" aria-hidden="true" />Use the AI investigator</span><span className="text-fg3">Sends changed code to the Gemini API. Turn off to use deterministic tools only.</span></span></label>
                {needsConsent && (
                  <label className="flex items-start gap-3 rounded-xl border border-med/40 bg-med/10 p-3.5 text-sm">
                    <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={form.confirmPrivateRepoAi} onChange={update('confirmPrivateRepoAi')} />
                    <span>This repository is private. I allow its code to be sent to the Gemini API.</span>
                  </label>
                )}
                <Button type="submit" variant="primary" size="lg" icon={Play} loading={busy === 'live'}>Start analysis</Button>
              </form>
            </Card>
          ) : (
            <Card className="rise p-6">
              <SectionTitle title="Demo scenarios" hint="The scanners and tools run for real on the sample code. The AI steps are scripted and labelled DEMO." />
              {fixtures.loading ? <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div> : fixtures.error ? <Banner tone="error">{describeError(fixtures.error)}</Banner> : (
                <ul className="space-y-3">
                  {fixtures.data.data.map((fx) => (
                    <li key={fx.id} className="card card-hover p-4">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0"><p className="font-semibold tracking-tight">{fx.title}</p><p className="mt-1 text-sm text-fg2">{fx.description}</p></div>
                        <Button size="sm" variant="primary" icon={Play} loading={busy === fx.id} onClick={() => runDemo(fx.id)}>Run</Button>
                      </div>
                      <ul className="mt-3 space-y-1">{fx.highlights.map((h) => <li key={h} className="flex gap-2 text-xs text-fg3"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-accent-text" aria-hidden="true" />{h}</li>)}</ul>
                      <p className="mt-3 flex flex-wrap gap-1.5">{fx.files.map((f) => <code key={f} className="rounded-md bg-surface2 px-1.5 py-0.5 text-[11px] text-fg2">{f}</code>)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          )}
        </div>

        <aside className="space-y-6">
          <Card className="p-5">
            <SectionTitle title="Readiness" hint="What this server can do right now" />
            {settings.loading ? <div className="space-y-3"><Skeleton className="h-9" /><Skeleton className="h-9" /></div> : s ? (
              <ul className="space-y-3.5">
                <Ready ok={s.githubConfigured} label="GitHub access" detail={s.githubConfigured ? `Via ${s.githubMethod === 'app' ? 'GitHub App' : 'token'}` : 'Needed for live analysis'} />
                <Ready ok={s.geminiConfigured} label="Gemini" detail={s.geminiConfigured ? s.geminiModel : 'Needed for AI investigation'} />
              </ul>
            ) : <p className="text-sm text-fg3">Status unavailable.</p>}
          </Card>
          <Card className="p-5 text-sm leading-relaxed text-fg2">
            <p className="font-semibold text-fg">What happens next</p>
            <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-[13px]"><li>Deterministic tools run first.</li><li>The AI (if enabled) investigates with read-only tools.</li><li>Every finding is checked against the diff.</li><li>You review, approve and optionally publish.</li></ol>
          </Card>
        </aside>
      </div>
    </div>
  );
}
