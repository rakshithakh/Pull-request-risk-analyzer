import { Eye, GitPullRequestArrow, LockKeyhole, ShieldCheck } from 'lucide-react';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import GitHubMark from '../components/GitHubMark.jsx';
import { LogoMark } from '../components/Logo.jsx';
import { Banner } from '../components/ui.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { API_BASE } from '../services/api.js';

const ERRORS = {
  access_denied: 'You cancelled the sign-in on GitHub. Nothing was changed.',
  invalid_state: 'We could not verify that sign-in came from this browser. Please try again.',
  oauth_failed: 'GitHub did not accept the sign-in. Please try again.',
  github_unreachable: 'GitHub could not be reached. Please try again in a moment.',
};

export default function Login() {
  const { status, mode } = useAuth();
  const [params] = useSearchParams();
  const { state } = useLocation();
  const from = state?.from || '/';
  if (status === 'authenticated' || status === 'none') return <Navigate to={from} replace />;
  const error = params.get('error');
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col items-center justify-center gap-10 px-5 py-12 lg:flex-row lg:gap-16">
      <section className="max-w-md">
        <LogoMark size={44} />
        <h1 className="mt-6 text-4xl font-semibold leading-[1.1] tracking-tight">Review pull requests with <span className="text-cyan">evidence</span>, not guesses.</h1>
        <p className="mt-4 text-[15px] leading-relaxed text-fg2">Sign in with GitHub to analyze pull requests from the repositories you choose. Your analyses, findings and history are private to your account.</p>
        <ul className="mt-8 space-y-4 text-sm text-fg2">
          <li className="flex gap-3"><LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" /><span>We keep no copy of your GitHub token. Sessions are server-side, and only a hash of the session key is stored.</span></li>
          <li className="flex gap-3"><Eye className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" /><span>Only repositories you grant to the GitHub App are ever shown or read.</span></li>
          <li className="flex gap-3"><GitPullRequestArrow className="mt-0.5 h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" /><span>Nothing is posted to GitHub unless you approve it, then confirm.</span></li>
        </ul>
      </section>
      <section className="card w-full max-w-sm p-7">
        <h2 className="text-lg font-semibold tracking-tight">Sign in or create your account</h2>
        <p className="mt-1.5 text-sm text-fg3">Your first sign-in creates your account automatically.</p>
        {error && <Banner tone="error" className="mt-5">{ERRORS[error] || 'Sign-in failed. Please try again.'}</Banner>}
        {status === 'error' && <Banner tone="error" className="mt-5">The server could not be reached. Is the backend running?</Banner>}
        {mode === 'none' ? null : (
          <a href={`${API_BASE}/api/auth/github/login?next=${encodeURIComponent(from)}`}
            className="mt-6 flex h-11 w-full items-center justify-center gap-2.5 rounded-lg bg-linear-to-b from-[#7c7aff] to-[#5a58ee] text-sm font-medium text-white shadow-[0_8px_24px_-8px_rgba(109,107,245,0.8)] transition hover:brightness-110 active:scale-[0.98]">
            <GitHubMark /> Continue with GitHub
          </a>
        )}
        <p className="mt-5 flex items-start gap-2 text-xs leading-relaxed text-fg3"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />You are sent to github.com to approve access, then back here.</p>
      </section>
    </main>
  );
}
