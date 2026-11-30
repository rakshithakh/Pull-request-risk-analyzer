import { GitBranch, LogOut, Menu, Moon, Plus, Search, Sparkles, Sun } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import UserMenu from './UserMenu.jsx';
import { Badge, Button, Kbd, Tooltip } from './ui.jsx';

const TITLES = [
  [/^\/$/, ['Overview']], [/^\/analyze/, ['New analysis']], [/^\/findings/, ['Findings']], [/^\/history/, ['History']],
  [/^\/risk-model/, ['How scoring works']], [/^\/settings/, ['Integrations']], [/^\/analyses\//, ['History', 'Analysis']],
  [/^\/repositories/, ['Repositories']], [/^\/profile/, ['Profile']],
];
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

export default function Topbar({ dark, onToggleTheme, onOpenMenu, onOpenPalette, status }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const crumbs = (TITLES.find(([rx]) => rx.test(pathname)) || [null, ['Not found']])[1];
  const s = status.settings;
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-line bg-bg/70 px-4 backdrop-blur-xl sm:px-6">
      <button type="button" onClick={onOpenMenu} aria-label="Open menu" className="rounded-lg p-2 text-fg2 hover:bg-surface2 lg:hidden"><Menu className="h-5 w-5" /></button>

      <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-2 text-sm sm:flex">
        {crumbs.map((c, i) => (
          <span key={c} className="flex items-center gap-2">
            {i > 0 && <span className="text-fg3" aria-hidden="true">/</span>}
            {i < crumbs.length - 1 ? <Link to="/history" className="text-fg3 hover:text-fg">{c}</Link> : <span className="font-medium text-fg" aria-current="page">{c}</span>}
          </span>
        ))}
      </nav>

      <button type="button" onClick={onOpenPalette} aria-label="Open command palette" className="mx-auto flex h-10 w-full max-w-md items-center gap-3 rounded-xl border border-line2 bg-surface/70 px-3 text-sm text-fg3 transition hover:border-accent/40 hover:text-fg2 sm:mx-0 sm:ml-auto lg:ml-6">
        <Search className="h-4 w-4" aria-hidden="true" /><span className="flex-1 truncate text-left">Search or jump to…</span>
        <span className="hidden items-center gap-1 sm:flex"><Kbd>{isMac ? '⌘' : 'Ctrl'}</Kbd><Kbd>K</Kbd></span>
      </button>

      <div className="ml-auto hidden items-center gap-2 xl:flex">
        <Badge tone={s?.geminiConfigured ? 'violet' : 'neutral'} title={s?.geminiConfigured ? `Gemini model: ${s.geminiModel}` : 'No GEMINI_API_KEY: tools-only analyses'}><Sparkles className="h-3 w-3" aria-hidden="true" />{s?.geminiConfigured ? 'Gemini ready' : 'AI off'}</Badge>
        <Badge tone={s?.githubConfigured ? 'cyan' : 'neutral'} title={s?.githubConfigured ? `GitHub via ${s.githubMethod}` : 'GitHub is not connected: demo mode only'}><GitBranch className="h-3 w-3" aria-hidden="true" />{s?.githubConfigured ? 'GitHub connected' : 'GitHub off'}</Badge>
      </div>

      <div className="flex items-center gap-1.5">
        <Tooltip text={dark ? 'Light theme' : 'Dark theme'} side="bottom">
          <button type="button" onClick={onToggleTheme} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} className="rounded-lg p-2 text-fg2 transition hover:bg-surface2 hover:text-fg">
            {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          </button>
        </Tooltip>
        {user && <Button variant="ghost" size="sm" icon={LogOut} onClick={async () => { await logout(); navigate('/login'); }}>Log out</Button>}
        <Link to="/analyze" className="hidden sm:block"><Button variant="primary" size="sm" icon={Plus}>New analysis</Button></Link>
        {user && <UserMenu />}
      </div>
    </header>
  );
}
