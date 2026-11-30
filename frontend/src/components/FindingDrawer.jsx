import { AlertOctagon, Check, Copy, EyeOff, FileCode2, Lightbulb, RotateCcw, ShieldCheck, ThumbsDown, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, describeError } from '../services/api.js';
import { copyText } from '../utils/download.js';
import { CATEGORY_LABEL, lineLabel } from '../utils/format.js';
import { SEVERITY_COLOR } from '../utils/risk.js';
import { Badge, Banner, Button, CodeBlock, Drawer, ReviewBadge, SeverityBadge, SourceBadge, VerificationBadge, inputClass } from './ui.jsx';

const CONFIDENCE_HELP = { high: 'The reporter was sure.', medium: 'Plausible, but depends on context.', low: 'A guess. Verify before acting.' };
const CONFIDENCE_LEVEL = { high: 3, medium: 2, low: 1 };

function Section({ icon: Icon, title, children }) {
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.14em] text-fg3">{Icon && <Icon className="h-3.5 w-3.5" aria-hidden="true" />}{title}</h3>
      {children}
    </section>
  );
}

export default function FindingDrawer({ finding, mode, onClose, onChanged }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setNote(finding?.reviewNote || ''); setError(null); setCopied(false); }, [finding]);
  if (!finding) return null;
  const f = finding;
  const published = Boolean(f.publishedAt);

  async function decide(label, body) {
    setBusy(label);
    setError(null);
    try {
      await api.reviewFinding(f.id, { ...body, note: note.trim() || undefined });
      await onChanged();
      onClose();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy('');
    }
  }

  const diffEvidence = f.evidence.filter((e) => e.type === 'diff');
  const toolEvidence = f.evidence.filter((e) => e.type === 'tool');
  const level = CONFIDENCE_LEVEL[f.confidence] || 1;
  return (
    <Drawer open onClose={onClose} title={f.title} subtitle={
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <SeverityBadge severity={f.severity} /><VerificationBadge status={f.verificationStatus} /><SourceBadge source={f.source} /><ReviewBadge status={f.reviewStatus} />
        <Badge>{CATEGORY_LABEL[f.category] || f.category}</Badge><span className="font-mono text-[11px] text-fg3">{f.key}</span>
      </div>}>
      {published && <Banner tone="info">This finding was already posted to GitHub.</Banner>}

      <Section icon={FileCode2} title="Location">
        <p className="break-all rounded-lg border border-line bg-surface2/60 px-3 py-2 font-mono text-[13px]">{f.path}{f.lineStart ? `:${lineLabel(f)}` : ''}</p>
      </Section>

      <Section icon={ShieldCheck} title="Evidence">
        <div className="space-y-2.5">
          {diffEvidence.map((e, i) => (
            <CodeBlock key={i} label={`Code at line ${e.line}`} className="!p-0">
              <div className="flex">
                <span className="select-none border-r border-line bg-surface2/60 px-3 py-3 text-right text-fg3">{e.line}</span>
                <span className="flex-1 overflow-x-auto bg-ok/8 px-3 py-3"><span className="mr-2 select-none text-ok">+</span>{e.text}</span>
              </div>
            </CodeBlock>
          ))}
          {toolEvidence.map((e, i) => (
            <p key={i} className="flex gap-2 rounded-lg border border-line bg-surface2/60 p-3 text-[13px] text-fg2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-hidden="true" /><span><strong className="text-fg">{e.tool}</strong> rule <code className="rounded bg-elev px-1.5 py-0.5 text-[12px]">{e.ruleId}</code> flagged line {e.line}: {e.message}</span></p>
          ))}
          <p className="text-xs text-fg3">Secret values are masked everywhere in this app.</p>
        </div>
      </Section>

      <div className="grid gap-5 sm:grid-cols-2">
        <Section icon={AlertOctagon} title="What could go wrong"><p className="text-sm leading-relaxed text-fg2">{f.explanation}</p></Section>
        <Section title="Potential impact"><p className="text-sm leading-relaxed text-fg2">{f.impact}</p></Section>
      </div>
      <Section icon={Lightbulb} title="Recommended fix"><p className="text-sm leading-relaxed text-fg2">{f.recommendation}</p></Section>
      {f.suggestedFix && (
        <Section icon={Wrench} title="Suggested change (review before using)">
          <CodeBlock label="Suggested change">{f.suggestedFix}</CodeBlock>
          <Button size="sm" className="mt-2.5" icon={copied ? Check : Copy} onClick={async () => { setCopied(await copyText(f.suggestedFix)); }}>{copied ? 'Copied' : 'Copy'}</Button>
        </Section>
      )}

      <Section icon={ShieldCheck} title="How this was verified">
        <div className="space-y-3 rounded-xl border border-line bg-surface2/50 p-4 text-sm">
          <div className="flex items-center gap-3">
            <span className="flex gap-1" aria-hidden="true">{[1, 2, 3].map((n) => <span key={n} className="h-1.5 w-7 rounded-full" style={{ background: n <= level ? SEVERITY_COLOR.informational : 'var(--surface3)', opacity: n <= level ? 1 : 0.7, ...(n <= level ? { background: 'linear-gradient(90deg, var(--accent), var(--cyan))' } : {}) }} />)}</span>
            <span>Confidence: <strong>{f.confidence}</strong>. <span className="text-fg2">{CONFIDENCE_HELP[f.confidence]}</span></span>
          </div>
          <p className="text-fg2">Tools involved: {f.tools.length ? f.tools.map((t) => <code key={t} className="mr-1.5 rounded bg-elev px-1.5 py-0.5 text-[12px]">{t}</code>) : 'none'}.</p>
          {f.reasoningSummary && <p className="text-fg2">{f.reasoningSummary}</p>}
        </div>
      </Section>

      <Section title="Your review">
        {mode === 'demo' && <Banner tone="info" className="mb-3">Demo data: decisions are saved, but demo analyses can never be published to GitHub.</Banner>}
        {error && <Banner tone="error" className="mb-3">{error}</Banner>}
        <label htmlFor="review-note" className="sr-only">Note</label>
        <textarea id="review-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={2} placeholder="Optional note (why you approved or dismissed this)" className={`${inputClass} h-auto py-2`} disabled={published} />
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" icon={Check} loading={busy === 'approve'} disabled={published || f.reviewStatus === 'approved'} onClick={() => decide('approve', { reviewStatus: 'approved' })}>Approve for publishing</Button>
          <Button icon={EyeOff} loading={busy === 'dismiss'} disabled={published || f.reviewStatus === 'dismissed'} onClick={() => decide('dismiss', { reviewStatus: 'dismissed' })}>Dismiss</Button>
          <Button icon={ThumbsDown} loading={busy === 'fp'} disabled={published} onClick={() => decide('fp', { reviewStatus: 'dismissed', falsePositive: true })}>Mark as false positive</Button>
          <Button variant="ghost" icon={RotateCcw} loading={busy === 'reset'} disabled={published || f.reviewStatus === 'pending'} onClick={() => decide('reset', { reviewStatus: 'pending' })}>Reset</Button>
        </div>
        <p className="mt-2.5 text-xs text-fg3">Approving does not post anything. Posting is a separate, explicit step.</p>
      </Section>
    </Drawer>
  );
}
