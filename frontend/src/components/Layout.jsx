import { useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation, useSearchParams } from 'react-router-dom';
import { useLocalStorage } from '../hooks/useLocalStorage.js';
import { useServerStatus } from '../hooks/useServerStatus.js';
import { useTheme } from '../hooks/useTheme.js';
import CommandPalette from './CommandPalette.jsx';
import { Banner, Button } from './ui.jsx';
import Sidebar from './Sidebar.jsx';
import Topbar from './Topbar.jsx';
import { cx } from './ui.jsx';

const typing = (el) => el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export default function Layout() {
  const { dark, toggle: toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useLocalStorage('prr_sidebar_collapsed', false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const status = useServerStatus();
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const notice = params.get('notice');
  const toggleSidebar = useCallback(() => setCollapsed((c) => !c), [setCollapsed]);

  useEffect(() => { setMobileOpen(false); }, [pathname]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen((o) => !o); }
      else if (e.key === '[' && !typing(e.target) && !e.metaKey && !e.ctrlKey) toggleSidebar();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [toggleSidebar]);

  return (
    <div className="min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-white">Skip to content</a>

      <aside className={cx('fixed inset-y-0 left-0 z-40 hidden transition-[width] duration-300 lg:block', collapsed ? 'w-[76px]' : 'w-[264px]')}>
        <Sidebar collapsed={collapsed} onToggle={toggleSidebar} status={status} />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" onMouseDown={(e) => e.target === e.currentTarget && setMobileOpen(false)}>
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm [animation:fade_.2s_both]" onMouseDown={() => setMobileOpen(false)} aria-hidden="true" />
          <aside className="relative h-full w-[280px] [animation:slide-in_.25s_cubic-bezier(.2,.7,.2,1)_both]"><Sidebar collapsed={false} mobile status={status} onNavigate={() => setMobileOpen(false)} /></aside>
        </div>
      )}

      <div className={cx('transition-[padding] duration-300', collapsed ? 'lg:pl-[76px]' : 'lg:pl-[264px]')}>
        <Topbar dark={dark} onToggleTheme={toggleTheme} onOpenMenu={() => setMobileOpen(true)} onOpenPalette={() => setPaletteOpen(true)} status={status} />
        <main id="main" className="mx-auto w-full max-w-[1360px] px-4 py-8 sm:px-6 lg:px-8">
          {notice === 'installations_unavailable' && (
            <Banner tone="warn" title="Signed in, but your installations could not be read" className="mb-6">
              GitHub would not tell us which installations of the app you can use, so no repositories are available yet. The server operator should check that GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET belong to the GitHub App, not an OAuth App.
              <span className="mt-2 block"><Button size="sm" onClick={() => setParams({}, { replace: true })}>Dismiss</Button></span>
            </Banner>
          )}
          <Outlet />
        </main>
        <footer className="mx-auto max-w-[1360px] px-4 pb-10 text-xs leading-relaxed text-fg3 sm:px-6 lg:px-8">
          Findingssss are suggestions for a human reviewer, not verified facts. The risk score is a heuristic, not a measured probability. This tool cannot guarantee that code is free of bugs or vulnerabilities..
        </footer>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onToggleTheme={toggleTheme} onToggleSidebar={toggleSidebar} />
    </div>
  );
}
