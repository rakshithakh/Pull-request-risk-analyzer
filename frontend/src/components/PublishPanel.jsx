import { Eye, GitPullRequestArrow, Send } from 'lucide-react';
import { useState } from 'react';
import { api, describeError } from '../services/api.js';
import { Banner, Button, Card, CodeBlock, SectionTitle, cx } from './ui.jsx';

function Step({ n, label, active, done }) {
  return (
    <li className="flex items-center gap-2.5 text-[13px]">
      <span className={cx('flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-semibold', done ? 'border-transparent bg-ok/20 text-ok' : active ? 'border-accent bg-accent/15 text-accent-text' : 'border-line2 text-fg3')}>{done ? '✓' : n}</span>
      <span className={active || done ? 'text-fg' : 'text-fg3'}>{label}</span>
    </li>
  );
}

// Posting to GitHub is the only action with outside effects, so it has its own panel:
// approve findings first, then preview, then an explicit confirmation.
export default function PublishPanel({ analysis, findings, onPublished }) {
  const [preview, setPreview] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [reauth, setReauth] = useState(false);
  const ready = findings.filter((f) => f.reviewStatus === 'approved' && !f.publishedAt);

  if (analysis.mode === 'demo') {
    return <Banner tone="info" title="Publishing is disabled for demo analyses">Demo results are sample data and can never be posted to GitHub.</Banner>;
  }

  async function run(kind) {
    setBusy(kind);
    setError(null);
    try {
      const res = await api.publish(analysis.id, kind === 'preview' ? { dryRun: true } : { confirm: true });
      if (kind === 'preview') setPreview(res.data.wouldPost);
      else { setDone(res.data); setPreview(null); setConfirm(false); await onPublished(); }
    } catch (err) {
      setError(describeError(err));
      setReauth(err.code === 'reauth_required');
    } finally {
      setBusy('');
    }
  }

  return (
    <Card className="p-5">
      <SectionTitle title="Publish approved findings to GitHub" hint="Only findings you approved are posted, as review comments. Nothing is merged and no files are changed." />
      <ol className="mb-4 flex flex-wrap gap-x-8 gap-y-2" aria-label="Publishing steps">
        <Step n={1} label="Approve findings" active={ready.length === 0 && !done} done={ready.length > 0 || Boolean(done)} />
        <Step n={2} label="Preview the comments" active={ready.length > 0 && !preview && !done} done={Boolean(preview) || Boolean(done)} />
        <Step n={3} label="Confirm and post" active={Boolean(preview) && !done} done={Boolean(done)} />
      </ol>
      {error && <Banner tone="error" className="mb-3">{error}{reauth && <span className="mt-2 block"><a href={`/api/auth/github/login?next=${encodeURIComponent(window.location.pathname)}`}><Button size="sm" variant="primary">Reconnect GitHub</Button></a></span>}</Banner>}
      {done && <Banner tone="success" className="mb-3">Posted {done.published} comment(s) as {done.mode === 'review' ? 'a review' : 'one summary comment'}.</Banner>}
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-fg2"><strong className="font-mono text-fg">{ready.length}</strong> approved finding(s) ready to publish.</p>
        <Button icon={Eye} disabled={ready.length === 0} loading={busy === 'preview'} onClick={() => run('preview')}>Preview comments</Button>
      </div>
      {preview && (
        <div className="mt-4 space-y-3">
          {preview.map((c, i) => <div key={i}><p className="mb-1 flex items-center gap-1.5 font-mono text-xs text-fg3"><GitPullRequestArrow className="h-3.5 w-3.5" aria-hidden="true" />{c.path}:{c.line}</p><CodeBlock label="Comment preview" className="max-h-56 whitespace-pre-wrap">{c.body}</CodeBlock></div>)}
          <label className="flex items-start gap-2.5 rounded-xl border border-line bg-surface2/50 p-3 text-sm"><input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--accent)]" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
            <span>I have read these comments and I want to post them to the pull request on GitHub.</span></label>
          <Button variant="primary" icon={Send} disabled={!confirm} loading={busy === 'publish'} onClick={() => run('publish')}>Post to GitHub</Button>
        </div>
      )}
    </Card>
  );
}
