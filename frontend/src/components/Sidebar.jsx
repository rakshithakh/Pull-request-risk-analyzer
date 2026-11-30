import { FolderGit2, History, LayoutDashboard, PanelLeftClose, PanelLeftOpen, Plug, Scale, ScanSearch, ShieldAlert } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Logo, { LogoMark } from './Logo.jsx';
import { Kbd, Tooltip, cx } from './ui.jsx';

export const NAV = [
  { group: 'Workspace', items: [
    { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/analyze', label: 'New analysis', icon: ScanSearch },
    { to: '/findings', label: 'Findings', icon: ShieldAlert },
    { to: '/history', label: 'History', icon: History },
  ] },
  { group: 'Learn', items: [{ to: '/risk-model', label: 'How scoring works', icon: Scale }] },
  { group: 'System', items: [{ to: '/settings', label: 'Integrations', icon: Plug }] },
];

function Dot({ state }) {
  const color = { ok: 'var(--ok)', warn: 'var(--med)', bad: 'var(--crit)', idle: 'var(--fg3)' }[state];
  return <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: color, boxShadow: state === 'ok' ? `0 0 8px ${color}` : 'none' }} aria-hidden="true" />;
}

// Real status from the backend: is it up, is Gemini configured, is GitHub configured.
function StatusRows({ status, collapsed }) {
  const s = status.settings;
  const rows = [
    { key: 'api', label: 'Backend', value: status.online === null ? 'Checking' : status.online ? `Online · ${status.health?.databaseKind}` : 'Offline', state: status.online === null ? 'idle' : status.online ? 'ok' : 'bad' },
    { key: 'gemini', label: 'Gemini', value: s ? (s.geminiConfigured ? s.geminiModel : 'No API key') : '–', state: s ? (s.geminiConfigured ? 'ok' : 'warn') : 'idle' },
    { key: 'github', label: 'GitHub', value: s ? (s.githubConfigured ? (s.githubMethod === 'app' ? 'GitHub App' : 'Token') : 'Not connected') : '–', state: s ? (s.githubConfigured ? 'ok' : 'warn') : 'idle' },
  ];
  if (collapsed) {
    return (
      <div className="flex flex-col items-center gap-3 py-1">
        {rows.map((r) => <Tooltip key={r.key} text={`${r.label}: ${r.value}`}><span className="flex h-5 w-5 items-center justify-center" tabIndex={0} aria-label={`${r.label}: ${r.value}`}><Dot state={r.state} /></span></Tooltip>)}
      </div>
    );
  }
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.key} className="flex items-center gap-2.5 text-[13px]"><Dot state={r.state} /><span className="text-fg2">{r.label}</span><span className="ml-auto max-w-[110px] truncate text-fg3" title={r.value}>{r.value}</span></li>
      ))}
    </ul>
  );
}

export default function Sidebar({ collapsed, onToggle, status, mobile = false, onNavigate }) {
  const compact = collapsed && !mobile;
  const { mode } = useAuth();
  // Multi-user mode adds a Repositories page (the repositories you authorized).
  const groups = NAV.map((g) => (g.group === 'Workspace' && mode === 'github'
    ? { ...g, items: [g.items[0], g.items[1], { to: '/repositories', label: 'Repositories', icon: FolderGit2 }, ...g.items.slice(2)] } : g));
  return (
    <div className="flex h-full flex-col border-r border-line bg-elev/80 backdrop-blur-xl">
      <div className={cx('flex h-16 items-center border-b border-line', compact ? 'justify-center' : 'px-5')}>
        <NavLink to="/" onClick={onNavigate} aria-label="PR Risk Analyzer home">{compact ? <LogoMark size={34} /> : <Logo />}</NavLink>
      </div>

      <nav aria-label={mobile ? 'Mobile' : 'Main'} className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {groups.map((g) => (
          <div key={g.group}>
            {!compact && <p className="mb-2 px-3 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-fg3">{g.group}</p>}
            <ul className="space-y-1">
              {g.items.map(({ to, label, icon: Icon, end }) => (
                <li key={to}>
                  <NavLink to={to} end={end} onClick={onNavigate} aria-label={compact ? label : undefined}
                    className={({ isActive }) => cx('group relative flex items-center gap-3 rounded-lg py-2 text-sm font-medium transition', compact ? 'justify-center px-0' : 'px-3',
                      isActive ? 'bg-accent/12 text-fg' : 'text-fg2 hover:bg-surface2 hover:text-fg')}>
                    {({ isActive }) => (
                      <>
                        {isActive && <span className="absolute -left-3 top-1.5 bottom-1.5 w-[3px] rounded-r-full bg-linear-to-b from-accent to-cyan" aria-hidden="true" />}
                        {compact ? (
                          <Tooltip text={label}><Icon className={cx('h-[18px] w-[18px]', isActive ? 'text-accent-text' : 'text-fg3 group-hover:text-fg2')} aria-hidden="true" /></Tooltip>
                        ) : (
                          <><Icon className={cx('h-[18px] w-[18px] shrink-0', isActive ? 'text-accent-text' : 'text-fg3 group-hover:text-fg2')} aria-hidden="true" />{label}</>
                        )}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="space-y-3 border-t border-line p-3">
        <div className={cx('rounded-xl border border-line bg-surface/60', compact ? 'p-2' : 'p-3.5')}>
          {!compact && <p className="mb-3 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-fg3">Runtime</p>}
          <StatusRows status={status} collapsed={compact} />
        </div>
        {!mobile && (
          <button type="button" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}
            className={cx('flex w-full items-center gap-2 rounded-lg py-2 text-[13px] text-fg3 transition hover:bg-surface2 hover:text-fg', compact ? 'justify-center' : 'px-3')}>
            {collapsed ? <PanelLeftOpen className="h-4 w-4" aria-hidden="true" /> : <><PanelLeftClose className="h-4 w-4" aria-hidden="true" />Collapse<span className="ml-auto"><Kbd>[</Kbd></span></>}
          </button>
        )}
      </div>
    </div>
  );
}
