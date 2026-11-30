import { FileCode2 } from 'lucide-react';
import { CATEGORY_LABEL, lineLabel } from '../utils/format.js';
import { SEVERITY_COLOR } from '../utils/risk.js';
import { Badge, ReviewBadge, SeverityBadge, SourceBadge, VerificationBadge } from './ui.jsx';

// One finding as a clickable row. The coloured rail on the left is the severity at a glance.
export default function FindingRow({ finding: f, onOpen, showAnalysis = false }) {
  return (
    <button type="button" onClick={() => onOpen(f)}
      className="card card-hover group relative w-full overflow-hidden p-4 pl-6 text-left">
      <span className="absolute inset-y-0 left-0 w-1" style={{ background: SEVERITY_COLOR[f.severity], boxShadow: `0 0 16px ${SEVERITY_COLOR[f.severity]}` }} aria-hidden="true" />
      <span className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={f.severity} /><VerificationBadge status={f.verificationStatus} /><SourceBadge source={f.source} />
        {f.reviewStatus !== 'pending' && <ReviewBadge status={f.reviewStatus} />}
        <span className="ml-auto font-mono text-[11px] text-fg3">{f.key}</span>
      </span>
      <span className="mt-2.5 block text-[15px] font-semibold leading-snug tracking-tight">{f.title}</span>
      <span className="mt-1 flex items-center gap-1.5 font-mono text-xs text-fg3"><FileCode2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="break-all">{f.path}{f.lineStart ? `:${lineLabel(f)}` : ''}</span></span>
      <span className="mt-2 line-clamp-2 block text-[13.5px] leading-relaxed text-fg2">{f.explanation}</span>
      <span className="mt-3 flex flex-wrap items-center gap-2">
        <Badge>{CATEGORY_LABEL[f.category] || f.category}</Badge><Badge>{f.confidence} confidence</Badge>
        {showAnalysis && <span className="ml-auto text-xs text-fg3">{f.repo}#{f.prNumber}</span>}
      </span>
    </button>
  );
}
