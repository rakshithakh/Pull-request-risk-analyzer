// The product mark: a monochrome shield with a single cyan scan line, on a charcoal tile.
// Colours come from the theme tokens, so it works in both dark and light themes.
export function LogoMark({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <linearGradient id="logo-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#272b3a" /><stop offset="1" stopColor="#11131b" /></linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="31" height="31" rx="9" fill="url(#logo-bg)" stroke="rgba(255,255,255,0.16)" />
      <path d="M16 6.6l8 2.9v6c0 4.9-3.3 8.1-8 9.9-4.7-1.8-8-5-8-9.9v-6l8-2.9z" fill="none" stroke="#e8eaf2" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M11.6 15.7h8" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="20.4" cy="15.7" r="1.5" fill="#22d3ee" />
    </svg>
  );
}

export default function Logo({ collapsed = false }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark />
      {!collapsed && (
        <span className="leading-tight">
          <span className="block text-[15px] font-semibold tracking-tight text-fg">PR Risk</span>
          <span className="block text-[11px] font-medium uppercase tracking-[0.18em] text-fg3">Analyzer</span>
        </span>
      )}
    </span>
  );
}
