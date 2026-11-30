import { plural } from '../utils/format.js';
import { Banner } from './ui.jsx';

// Honest status messages about how the analysis went (demo, incomplete diff, AI problems, blocked tools...).
export default function Notices({ analysis: a }) {
  const notes = [];
  if (a.mode === 'demo') notes.push(<Banner key="demo" tone="info" title="Demo analysis">The AI steps were scripted for this sample, not produced by Gemini. Deterministic tools ran for real on the sample code.</Banner>);
  if (a.incomplete) notes.push(<Banner key="inc" tone="warn" title="Incomplete analysis">{a.incompleteReasons.map((r) => <span key={r} className="block">{r}</span>)}<span className="block">Do not assume the parts that were not analyzed are safe.</span></Banner>);
  if (!a.llm.used && a.status !== 'failed' && a.llm.skippedReason) notes.push(<Banner key="skip" tone="info" title="AI review not used">Reason: {a.llm.skippedReason.replaceAll('_', ' ')}. These results come from deterministic tools only, so problems that need reasoning may be missing.</Banner>);
  if (a.run.llmError) notes.push(<Banner key="llm" tone="warn" title="The AI reviewer stopped early">{a.run.llmError.code}: {a.run.llmError.message}. Findings from deterministic tools are still included.</Banner>);
  if (a.run.policyViolations > 0) notes.push(<Banner key="pol" tone="warn" title="Blocked tool requests">The AI asked for {plural(a.run.policyViolations, 'tool')} that it is not allowed to use. They were rejected and recorded in the timeline.</Banner>);
  if (a.run.rejectedFindings.length > 0) notes.push(<Banner key="rej" tone="info" title="Unsupported AI claims discarded">{plural(a.run.rejectedFindings.length, 'AI-proposed finding')} were dropped because the code they quoted could not be found on a changed line.</Banner>);
  if (a.run.baselineErrors.length > 0) notes.push(<Banner key="base" tone="warn" title="A tool did not finish">{a.run.baselineErrors.join('; ')}</Banner>);
  if (a.error) notes.push(<Banner key="err" tone="error" title="Analysis failed">{a.error.message} ({a.error.code})</Banner>);
  return notes.length ? <div className="space-y-3">{notes}</div> : null;
}
