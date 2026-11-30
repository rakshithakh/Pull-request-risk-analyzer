import { GitPullRequest, Lock, Play, RefreshCw, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { ApiError, api, describeError } from '../services/api.js';
import { timeAgo } from '../utils/format.js';
import GitHubMark from './GitHubMark.jsx';
import { Badge, Banner, Button, Card, EmptyState, Skeleton, cx, inputClass } from './ui.jsx';

// Choose a repository from YOUR GitHub App installations, then one of its open pull requests.
// Nothing here is typed in by hand: the lists come from GitHub, through the installations you are authorized for.
export default function RepoPicker() {
  const navigate = useNavigate();
  const { app } = useAuth();
  const { data, error, loading } = useAsync(() => api.repositories());
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState('');
  const [prs, setPrs] = useState({ loading: false, data: null, error: null });
  const [useAi, setUseAi] = useState(true);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(null);
  const [failure, setFailure] = useState(null);
  const [manual, setManual] = useState('');

  const installations = useMemo(() => data?.data.installations || [], [data]);
  const installUrl = data?.data.app?.installUrl || app?.installUrl;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return installations.map((i) => ({ ...i, repositories: i.repositories.filter((r) => !q || r.fullName.toLowerCase().includes(q)) }));
  }, [installations, query]);

  useEffect(() => {
    if (!selected) return undefined;
    let alive = true;
    setPrs({ loading: true, data: null, error: null });
    api.pulls(selected.owner, selected.name, selected.installationId)
      .then((r) => alive && setPrs({ loading: false, data: r.data, error: null }))
      .catch((e) => alive && setPrs({ loading: false, data: null, error: e }));
    return () => { alive = false; };
  }, [selected]);

  async function analyze(number) {
    setFailure(null);
    setBusy(number);
    try {
      const res = await api.startAnalysis({ owner: selected.owner, repo: selected.name, number, installationId: selected.installationId, useAi, confirmPrivateRepoAi: consent });
      navigate(`/analyses/${res.data.analysisId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'conflict' && err.details?.analysisId) return navigate(`/analyses/${err.details.analysisId}`);
      setFailure(describeError(err));
      setBusy(null);
    }
    return undefined;
  }

  if (loading) return <div className="space-y-3"><Skeleton className="h-12" /><Skeleton className="h-64" /></div>;
  if (error) return <Banner tone="error" title="Could not load your repositories">{describeError(error)}</Banner>;
  if (installations.length === 0) {
    return (
      <Card><EmptyState icon={GitHubMark} title="Install the GitHub App to choose repositories"
        action={<div className="flex flex-wrap justify-center gap-2">{installUrl && <a href={installUrl}><Button variant="primary" icon={GitPullRequest}>Install the GitHub App</Button></a>}<a href="/api/auth/github/login?next=/repositories"><Button icon={RefreshCw}>I installed it: refresh</Button></a></div>}>
        You are signed in, but you have not authorized any installation of this GitHub App yet. Install it on your account or organization, pick the repositories you want analyzed, then refresh. Only repositories you grant are ever shown here.
      </EmptyState></Card>
    );
  }

  const needsConsent = Boolean(selected?.private && useAi);
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <Card className="p-4 lg:col-span-2">
        <label className="relative block"><span className="sr-only">Search repositories</span>
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-fg3" aria-hidden="true" />
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your repositories" className={`${inputClass} pl-9`} /></label>
        <div className="mt-4 max-h-[26rem] space-y-4 overflow-y-auto pr-1">
          {filtered.map((i) => (
            <section key={i.id} aria-label={`Repositories of ${i.account}`}>
              <h3 className="mb-1.5 flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-fg3">{i.account}<Badge>{i.repositorySelection === 'all' ? 'all repos' : 'selected'}</Badge></h3>
              {i.error ? <p className="px-1 text-sm text-crit">{i.error.message}</p> : i.repositories.length === 0 ? <p className="px-1 text-sm text-fg3">No repositories match.</p> : (
                <ul className="space-y-1">
                  {i.repositories.map((r) => {
                    const active = selected?.fullName === r.fullName && selected.installationId === i.id;
                    return (
                      <li key={r.fullName}>
                        <button type="button" aria-pressed={active} onClick={() => { setSelected({ ...r, installationId: i.id }); setFailure(null); setConsent(false); }}
                          className={cx('flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition', active ? 'border-accent/50 bg-accent/12 text-fg' : 'border-transparent text-fg2 hover:bg-surface2')}>
                          <span className="min-w-0 flex-1 truncate">{r.fullName}</span>{r.private && <Lock className="h-3.5 w-3.5 shrink-0 text-fg3" aria-label="private" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          ))}
        </div>
        {installUrl && <p className="mt-4 border-t border-line pt-3 text-xs text-fg3">Missing a repository? <a href={installUrl} className="text-accent-text underline">Change what the app can access</a>, then <a href="/api/auth/github/login?next=/repositories" className="text-accent-text underline">refresh</a>.</p>}
      </Card>

      <Card className="p-5 lg:col-span-3">
        {!selected ? <EmptyState compact icon={GitPullRequest} title="Choose a repository">Pick one on the left to see its open pull requests.</EmptyState> : (
          <div className="space-y-4">
            <div><h3 className="text-base font-semibold tracking-tight">{selected.fullName}</h3><p className="text-xs text-fg3">Open pull requests, newest activity first</p></div>
            {failure && <Banner tone="error">{failure}</Banner>}
            <label className="flex items-start gap-3 rounded-xl border border-line bg-surface2/50 p-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} /><span><span className="font-medium">Use the AI investigator</span><span className="block text-xs text-fg3">Sends changed code to the Gemini API. Turn off to use deterministic tools only.</span></span></label>
            {needsConsent && <label className="flex items-start gap-3 rounded-xl border border-med/40 bg-med/10 p-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={consent} onChange={(e) => setConsent(e.target.checked)} /><span>This repository is private. I allow its code to be sent to the Gemini API.</span></label>}
            {prs.error ? <Banner tone="error">{describeError(prs.error)}</Banner> : !prs.data || prs.loading ? <div className="space-y-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div> : prs.data.length === 0 ? <p className="text-sm text-fg3">This repository has no open pull requests.</p> : (
              <ul className="space-y-2">
                {prs.data.map((p) => (
                  <li key={p.number} className="flex items-center gap-3 rounded-xl border border-line bg-surface2/40 p-3">
                    <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium"><span className="text-fg3">#{p.number}</span> {p.title}</p><p className="text-xs text-fg3">{p.author ? `by ${p.author} · ` : ''}updated {timeAgo(p.updatedAt)}{p.draft ? ' · draft' : ''}</p></div>
                    <Button size="sm" variant="primary" icon={Play} loading={busy === p.number} disabled={(needsConsent && !consent) || busy !== null} onClick={() => analyze(p.number)}>Analyze</Button>
                  </li>
                ))}
              </ul>
            )}
            <form className="flex flex-wrap items-end gap-2 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); const n = Number(manual); if (Number.isInteger(n) && n > 0) analyze(n); }}>
              <label className="text-xs font-medium text-fg2">Or enter a pull request number<input inputMode="numeric" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="42" className={`${inputClass} mt-1.5 h-9 w-40`} /></label>
              <Button type="submit" size="sm" disabled={!/^\d+$/.test(manual) || (needsConsent && !consent) || busy !== null}>Analyze</Button>
            </form>
          </div>
        )}
      </Card>
    </div>
  );
}
