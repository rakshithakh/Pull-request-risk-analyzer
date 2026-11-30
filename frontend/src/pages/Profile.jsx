import { Building2, LogOut, RefreshCw, ShieldCheck, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Banner, Button, Card, EmptyState, PageHeader, SectionTitle, Skeleton } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useAsync } from '../hooks/useAsync.js';
import { api, describeError, setCsrfToken } from '../services/api.js';
import { formatDate, timeAgo } from '../utils/format.js';

export default function Profile() {
  const { user, logout, refresh } = useAuth();
  const navigate = useNavigate();
  const me = useAsync(() => api.me());
  const stats = useAsync(() => api.stats());
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const d = me.data?.data;

  async function signOutEverywhere() {
    setBusy('all'); setError(null);
    try { await api.logoutAll(); setCsrfToken(''); await refresh(); navigate('/login'); } catch (err) { setError(describeError(err)); setBusy(''); }
  }

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Account" title="Your profile" description="Your GitHub identity, the installations you are authorized to use, and your sign-in sessions." />
      {error && <Banner tone="error">{error}</Banner>}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="p-6">
          <div className="flex items-center gap-4">
            {user.avatarUrl ? <img src={user.avatarUrl} alt="" className="h-16 w-16 rounded-2xl bg-surface3" referrerPolicy="no-referrer" /> : <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-surface3"><UserRound className="h-7 w-7" aria-hidden="true" /></span>}
            <div className="min-w-0"><p className="truncate text-lg font-semibold tracking-tight">{user.name || user.login}</p><p className="truncate text-sm text-fg3">@{user.login}</p></div>
          </div>
          <dl className="mt-6 space-y-3 text-sm">
            <div className="flex justify-between gap-3"><dt className="text-fg3">Signed in with</dt><dd>GitHub</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-fg3">Member since</dt><dd>{formatDate(user.createdAt)}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-fg3">Your analyses</dt><dd className="font-mono tabular-nums">{stats.data?.data.analyses ?? '–'}</dd></div>
          </dl>
          <p className="mt-5 flex items-start gap-2 border-t border-line pt-4 text-xs leading-relaxed text-fg3"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />Your analyses and findings are visible only to you.</p>
        </Card>

        <Card className="p-6 lg:col-span-2">
          <SectionTitle title="Authorized installations" hint="Read from GitHub each time you sign in. Publishing needs a recent check." action={<a href="/api/auth/github/login?next=/profile"><Button size="sm" icon={RefreshCw}>Reconnect GitHub</Button></a>} />
          {me.loading ? <div className="space-y-3"><Skeleton className="h-14" /><Skeleton className="h-14" /></div> : me.error ? <Banner tone="error">{describeError(me.error)}</Banner> : d.installations.length === 0 ? (
            <EmptyState compact icon={Building2} title="No installations yet" action={d.app?.installUrl && <a href={d.app.installUrl}><Button variant="primary">Install the GitHub App</Button></a>}>Install the app on your account or organization to analyze its repositories.</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {d.installations.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 py-3.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-surface2"><Building2 className="h-4 w-4 text-fg2" aria-hidden="true" /></span>
                  <div className="min-w-0 flex-1"><p className="text-sm font-medium">{i.account}</p><p className="text-xs text-fg3">{i.accountType || 'Account'} · {i.repositorySelection === 'all' ? 'all repositories' : 'selected repositories'} · verified {timeAgo(i.verifiedAt)}</p></div>
                  {i.suspended ? <Badge tone="med" dot>Suspended</Badge> : <Badge tone="ok" dot>Active</Badge>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card className="p-6">
        <SectionTitle title="Sessions" hint={d ? `Signed in until ${formatDate(d.session.expiresAt)} · ${d.session.activeSessions} active session${d.session.activeSessions === 1 ? '' : 's'}` : undefined} />
        <div className="flex flex-wrap gap-3">
          <Button icon={LogOut} onClick={async () => { await logout(); navigate('/login'); }}>Sign out</Button>
          <Button variant="danger" loading={busy === 'all'} onClick={signOutEverywhere}>Sign out of all devices</Button>
        </div>
      </Card>
    </div>
  );
}
