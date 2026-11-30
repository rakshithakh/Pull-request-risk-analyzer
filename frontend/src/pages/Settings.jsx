import { CheckCircle2, GitBranch, KeyRound, Lock, RefreshCw, ScanLine, Server, Sparkles, Webhook, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Badge, Banner, Button, Card, Field, PageHeader, SectionTitle, Skeleton, inputClass } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { api, describeError, getToken, setToken } from '../services/api.js';

function Integration({ icon: Icon, name, ok, status, children, footer }) {
  return (
    <Card className="flex flex-col p-5" hover>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line2 bg-surface2"><Icon className="h-5 w-5 text-accent-text" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1"><h3 className="font-semibold tracking-tight">{name}</h3><p className="mt-0.5 text-[13px] text-fg3">{status}</p></div>
        <Badge tone={ok ? 'ok' : 'neutral'} dot>{ok ? 'Connected' : 'Not set'}</Badge>
      </div>
      <div className="mt-4 flex-1 space-y-3 text-[13px] leading-relaxed text-fg2">{children}</div>
      {footer && <div className="mt-4 border-t border-line pt-4">{footer}</div>}
    </Card>
  );
}

const Env = ({ children }) => <code className="rounded-md bg-surface2 px-1.5 py-0.5 text-[12px] text-fg">{children}</code>;

function Row({ label, ok, children }) {
  return (
    <li className="flex items-start gap-3 py-3 text-sm">
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-label="OK" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-med" aria-label="Not set" />}
      <span><span className="font-medium">{label}</span><span className="block text-[13px] text-fg3">{children}</span></span>
    </li>
  );
}

export default function Settings() {
  const multiUser = useAuth().mode === 'github';
  const [token, setTokenInput] = useState(getToken());
  const [saved, setSaved] = useState(false);
  const health = useAsync(() => api.health());
  const settings = useAsync(() => api.settings());
  const [gh, setGh] = useState({ loading: false, data: null, error: null });
  const s = settings.data?.data;

  function save(e) {
    e.preventDefault();
    setToken(token.trim());
    setSaved(true);
    settings.reload();
  }
  async function checkGithub() {
    setGh({ loading: true, data: null, error: null });
    try { setGh({ loading: false, data: (await api.githubStatus()).data, error: null }); } catch (error) { setGh({ loading: false, data: null, error }); }
  }
  const rl = gh.data?.rateLimit;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="System" title="Integrations and settings" description="What this backend is connected to. Credentials live in the backend's environment, never in this app." actions={<Button icon={RefreshCw} onClick={() => { health.reload(); settings.reload(); }}>Refresh</Button>} />

      <div className="grid gap-6 lg:grid-cols-2">
        {settings.loading ? (<><Skeleton className="h-56" /><Skeleton className="h-56" /></>) : (
          <>
            <Integration icon={Sparkles} name="Gemini" ok={Boolean(s?.geminiConfigured)} status={s?.geminiConfigured ? `Model: ${s.geminiModel}` : 'AI investigation is off'}
              footer={<p className="text-xs text-fg3">When enabled, changed code is sent to Google&rsquo;s API. Private repositories always ask for confirmation first.</p>}>
              {s?.geminiConfigured ? <p>The agent can investigate pull requests with read-only tools, then write findings that are checked against the diff.</p>
                : <><p>No GEMINI_API_KEY is set, so analyses run with deterministic tools only (ESLint, secret scan, pattern scan).</p><p>Set <Env>GEMINI_API_KEY</Env> in <Env>backend/.env</Env> and restart the backend. Optionally choose a model with <Env>GEMINI_MODEL</Env>.</p></>}
            </Integration>

            <Integration icon={GitBranch} name="GitHub" ok={Boolean(s?.githubConfigured)} status={s?.githubConfigured ? `Authenticated with a ${s.githubMethod === 'app' ? 'GitHub App' : 'token'}` : 'Demo mode only'}
              footer={(
                <div className="space-y-3">
                  <Button size="sm" icon={ScanLine} loading={gh.loading} onClick={checkGithub}>Test GitHub connection</Button>
                  {gh.error && <Banner tone="error">{describeError(gh.error)}</Banner>}
                  {gh.data && (
                    <div className="space-y-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2"><Badge tone={gh.data.configured ? 'ok' : 'neutral'}>{gh.data.configured ? 'Configured' : 'Not configured'}</Badge>{gh.data.message && <span className="text-fg2">{gh.data.message}</span>}{gh.data.error && <span className="text-crit">{gh.data.error.message}</span>}</div>
                      {rl && <div><div className="mb-1 flex justify-between text-xs text-fg3"><span>API rate limit</span><span className="font-mono">{rl.remaining} / {rl.limit}</span></div><div className="h-1.5 overflow-hidden rounded-full bg-surface3"><div className="h-full rounded-full bg-linear-to-r from-accent to-cyan" style={{ width: `${Math.min(100, (rl.remaining / rl.limit) * 100)}%` }} /></div>{rl.resetAt && <p className="mt-1 text-xs text-fg3">Resets {new Date(rl.resetAt).toLocaleTimeString()}</p>}</div>}
                    </div>
                  )}
                </div>
              )}>
              {s?.githubConfigured ? <p>Used to read pull requests and, only after you approve findings, to post review comments.</p>
                : <><p>Set <Env>GITHUB_TOKEN</Env> (a fine-grained token with read access to Pull requests and Contents), or a GitHub App with <Env>GITHUB_APP_ID</Env> and <Env>GITHUB_APP_PRIVATE_KEY</Env>.</p><p>Add Pull requests <em>write</em> only if you want to publish comments.</p></>}
            </Integration>

            <Integration icon={Webhook} name="Webhooks" ok={Boolean(s?.webhooksConfigured)} status={s?.webhooksConfigured ? `Signature checking on · auto-analysis ${s.autoAnalyzeOnWebhook ? 'on' : 'off'}` : 'No webhook secret'}>
              {s?.webhooksConfigured ? <p>GitHub&rsquo;s signature is verified on every delivery. A webhook can start an analysis (if enabled) but can never publish anything.</p>
                : <p>Set <Env>GITHUB_WEBHOOK_SECRET</Env>, then point a GitHub webhook at <Env>/api/webhooks/github</Env> (content type JSON, event: Pull requests).</p>}
            </Integration>

            <Integration icon={ScanLine} name="Semgrep (optional scanner)" ok={Boolean(s?.semgrepEnabled)} status={s?.semgrepEnabled ? 'Enabled as an extra scanner' : 'Not configured'}>
              <p>{s?.semgrepEnabled ? 'Runs on changed files in an isolated temporary folder, with no shell and a timeout.' : <>Optional. Set <Env>SEMGREP_PATH</Env> and <Env>SEMGREP_CONFIG</Env> to add it. Check the license of the rules you choose.</>}</p>
            </Integration>
          </>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className={multiUser ? 'hidden' : 'p-5'}>
          <SectionTitle title="Backend API token" hint="Needed if the backend has API_TOKEN set." />
          <p className="mb-4 flex items-start gap-2 text-[13px] leading-relaxed text-fg2"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" /><span>Kept only in this browser tab (sessionStorage) and never part of the app&rsquo;s code.</span></p>
          <form onSubmit={save} className="flex flex-wrap items-end gap-3">
            <div className="min-w-56 flex-1"><Field label="API token" htmlFor="token"><span className="relative block"><KeyRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-fg3" aria-hidden="true" /><input id="token" type="password" autoComplete="off" className={`${inputClass} pl-9`} value={token} onChange={(e) => { setTokenInput(e.target.value); setSaved(false); }} /></span></Field></div>
            <Button type="submit" variant="primary">Save</Button>
          </form>
          {saved && <Banner tone="success" className="mt-4">Saved for this tab.</Banner>}
        </Card>

        <Card className="p-5">
          <SectionTitle title="Server status" hint="Live from the backend" />
          {health.loading || settings.loading ? <div className="space-y-3"><Skeleton className="h-10" /><Skeleton className="h-10" /></div> : health.error ? <Banner tone="error" title="The backend is not reachable">{describeError(health.error)}</Banner> : (
            <ul className="divide-y divide-line">
              <Row label="Backend and database" ok={health.data.data.database === 'ok'}>Database: {health.data.data.databaseKind}. {health.data.data.databaseKind === 'memory' && 'In-memory mode: data disappears when the server stops.'}</Row>
              {settings.error ? <li className="py-3"><Banner tone="warn">{describeError(settings.error)}</Banner></li> : s && (
                <>
                  <Row label="Gemini" ok={s.geminiConfigured}>{s.geminiConfigured ? `Model: ${s.geminiModel}` : 'No GEMINI_API_KEY. Analyses run with deterministic tools only.'}</Row>
                  <Row label="GitHub access" ok={s.githubConfigured}>{s.githubConfigured ? `Using a ${s.githubMethod === 'app' ? 'GitHub App' : 'token'}.` : 'No GITHUB_TOKEN or GitHub App. Only demo mode works.'}</Row>
                  <Row label="API protection" ok={s.authRequired}>{s.authRequired ? 'An API token is required.' : 'No API_TOKEN set: the API is open. Fine locally, never on a public server.'}</Row>
                </>
              )}
            </ul>
          )}
          <p className="mt-3 flex items-center gap-1.5 text-xs text-fg3"><Server className="h-3.5 w-3.5" aria-hidden="true" />Refreshes automatically every 30 seconds.</p>
        </Card>
      </div>
    </div>
  );
}
