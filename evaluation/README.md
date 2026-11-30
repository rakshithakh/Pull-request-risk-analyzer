# Evaluation

Sample pull requests with **planted** problems, used to measure what the analyzer finds and misses.

```
fixtures/<name>/meta.json     title, what was planted ("expected"), and known limitations
fixtures/<name>/files/...     the changed source files (whole files are treated as newly added)
expected-results/             saved baseline of the tools-only run (regression guard)
run.js                        the runner
results/                      latest output (git-ignored)
```

Run from `backend/`:

```bash
npm run eval                  # tools only, no AI, free
npm run eval:gemini           # uses GEMINI_API_KEY from backend/.env, sends the fixtures to Gemini
npm run eval:check            # CI: fail if tools-only recall/precision drop or false positives rise
npm run eval -- --write-baseline   # re-save the baseline (only when you meant to change the tools)
```

An `expected` entry names a `snippet` of code (the runner finds its line), accepted `categories`,
whether `detectableByTools`, and optionally `lineTolerance`. A finding matches when file, category and line agree.
Findings that match nothing count as false positives.

**Limits:** 13 hand-made PRs, written by the author of the tools. These numbers are for finding regressions and
gaps, not for claiming performance. See `../TESTING.md` for the measured results and how to read them.
