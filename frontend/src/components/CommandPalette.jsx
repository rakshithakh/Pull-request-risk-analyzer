import { CornerDownLeft, History, LayoutDashboard, Moon, PanelLeft, Play, Plug, Scale, ScanSearch, Search, ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, describeError } from '../services/api.js';
import { cx, Kbd } from './ui.jsx';

const GO = [
  { id: 'go-overview', label: 'Go to Overview', to: '/', icon: LayoutDashboard },
  { id: 'go-analyze', label: 'Start a new analysis', to: '/analyze', icon: ScanSearch },
  { id: 'go-findings', label: 'Go to Findings', to: '/findings', icon: ShieldAlert },
  { id: 'go-history', label: 'Go to History', to: '/history', icon: History },
  { id: 'go-risk', label: 'How scoring works', to: '/risk-model', icon: Scale },
  { id: 'go-settings', label: 'Integrations and settings', to: '/settings', icon: Plug },
];

// Press Ctrl/Cmd+K anywhere. Jump to pages, run a demo, open a recent analysis, change theme.
export default function CommandPalette({ open, onClose, onToggleTheme, onToggleSidebar }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [data, setData] = useState({ fixtures: [], recent: [], loaded: false });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setQuery(''); setActive(0); setError(null);
    setTimeout(() => inputRef.current?.focus(), 0);
    let alive = true;
    (async () => {
      const [fx, rc] = await Promise.allSettled([api.demoFixtures(), api.listAnalyses({ page: 1, pageSize: 6 })]);
      if (alive) setData({ fixtures: fx.status === 'fulfilled' ? fx.value.data : [], recent: rc.status === 'fulfilled' ? rc.value.data : [], loaded: true });
    })();
    return () => { alive = false; };
  }, [open]);

  const items = useMemo(() => {
    const all = [
      ...GO.map((g) => ({ ...g, group: 'Navigate', run: () => navigate(g.to) })),
      ...data.fixtures.map((f) => ({ id: `demo-${f.id}`, group: 'Run a demo analysis', label: f.title, hint: 'DEMO', icon: Play, keywords: 'demo sample run', run: async () => { const r = await api.startDemo(f.id); navigate(`/analyses/${r.data.analysisId}`); } })),
      ...data.recent.map((a) => ({ id: `an-${a.id}`, group: 'Recent analyses', label: `${a.repository.fullName}#${a.pullRequest.number}`, hint: a.pullRequest.title, icon: ShieldAlert, run: () => navigate(`/analyses/${a.id}`) })),
      { id: 'act-theme', group: 'Preferences', label: 'Toggle dark / light theme', icon: Moon, run: onToggleTheme },
      { id: 'act-sidebar', group: 'Preferences', label: 'Collapse or expand the sidebar', icon: PanelLeft, run: onToggleSidebar },
    ];
    const q = query.trim().toLowerCase();
    return q ? all.filter((i) => `${i.label} ${i.hint || ''} ${i.keywords || ''} ${i.group}`.toLowerCase().includes(q)) : all;
  }, [query, data, navigate, onToggleTheme, onToggleSidebar]);

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest' }); }, [active]);

  if (!open) return null;

  async function run(item) {
    if (!item) return;
    setBusy(true); setError(null);
    try { await item.run(); onClose(); } catch (err) { setError(describeError(err)); } finally { setBusy(false); }
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(items.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); run(items[active]); }
  }

  let lastGroup = null;
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-sm [animation:fade_.15s_both]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKey} className="gradient-border w-full max-w-xl overflow-hidden shadow-2xl [animation:pop_.18s_cubic-bezier(.2,.7,.2,1)_both]">
        <div className="relative rounded-[20px] bg-elev">
          <div className="flex items-center gap-3 border-b border-line px-4">
            <Search className="h-4 w-4 text-fg3" aria-hidden="true" />
            <input ref={inputRef} value={query} onChange={(e) => setQuery(e.target.value)} role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items[active] ? `opt-${items[active].id}` : undefined} aria-label="Search commands"
              placeholder="Search pages, demos and recent analyses…" className="h-14 flex-1 bg-transparent text-[15px] text-fg placeholder:text-fg3 focus:outline-none" />
            <Kbd>Esc</Kbd>
          </div>
          <ul id="palette-list" role="listbox" ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
            {items.length === 0 && <li className="px-3 py-8 text-center text-sm text-fg3">Nothing matches “{query}”.</li>}
            {items.map((item, idx) => {
              const header = item.group !== lastGroup ? item.group : null;
              lastGroup = item.group;
              const Icon = item.icon;
              return (
                <li key={item.id} role="presentation">
                  {header && <p className="px-3 pb-1 pt-3 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-fg3">{header}</p>}
                  <div id={`opt-${item.id}`} role="option" aria-selected={idx === active} onMouseMove={() => setActive(idx)} onClick={() => run(item)}
                    className={cx('flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm', idx === active ? 'bg-accent/14 text-fg' : 'text-fg2')}>
                    <Icon className={cx('h-4 w-4 shrink-0', idx === active ? 'text-accent-text' : 'text-fg3')} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {item.hint && <span className="max-w-[40%] truncate text-xs text-fg3">{item.hint}</span>}
                    {idx === active && <CornerDownLeft className="h-3.5 w-3.5 text-fg3" aria-hidden="true" />}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-fg3">
            <span className="flex items-center gap-3"><span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span><span className="flex items-center gap-1"><Kbd>↵</Kbd> select</span></span>
            {error ? <span role="alert" className="text-crit">{error}</span> : busy ? <span>Working…</span> : <span>{data.loaded ? `${items.length} result${items.length === 1 ? '' : 's'}` : 'Loading…'}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}
