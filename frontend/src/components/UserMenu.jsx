import { ChevronDown, FolderGit2, UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { cx } from './ui.jsx';

// The signed-in person: avatar, name, and a small menu.
export default function UserMenu() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  if (!user) return null;
  const item = 'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm text-fg2 hover:bg-surface2 hover:text-fg';
  return (
    <div className="relative" ref={ref}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`Account menu for ${user.login}`}
        className="flex items-center gap-2 rounded-xl border border-line2 bg-surface/70 py-1 pl-1 pr-2.5 text-sm transition hover:border-accent/40">
        {user.avatarUrl ? <img src={user.avatarUrl} alt="" className="h-7 w-7 rounded-lg bg-surface3" referrerPolicy="no-referrer" /> : <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface3"><UserRound className="h-4 w-4" aria-hidden="true" /></span>}
        <span className="hidden max-w-[110px] truncate font-medium sm:block">{user.login}</span>
        <ChevronDown className={cx('h-3.5 w-3.5 text-fg3 transition', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-60 rounded-xl border border-line2 bg-elev p-1.5 shadow-2xl [animation:pop_.15s_both]">
          <div className="border-b border-line px-3 pb-2.5 pt-2"><p className="truncate text-sm font-semibold">{user.name || user.login}</p><p className="truncate text-xs text-fg3">@{user.login}</p></div>
          <div className="pt-1.5">
            <Link role="menuitem" to="/profile" onClick={() => setOpen(false)} className={item}><UserRound className="h-4 w-4" aria-hidden="true" />Profile</Link>
            <Link role="menuitem" to="/repositories" onClick={() => setOpen(false)} className={item}><FolderGit2 className="h-4 w-4" aria-hidden="true" />Repositories</Link>
          </div>
        </div>
      )}
    </div>
  );
}
