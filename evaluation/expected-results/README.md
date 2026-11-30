# Expected results

`tools-baseline.json` is the saved result of the **tools-only** evaluation (no AI). It is a regression
guard: `npm run eval:check` (run in CI) fails if recall or precision drop, or false positives rise.

It is created by `npm run eval -- --write-baseline`. Re-create it only when you *intend* to change what the
tools detect, and say why in your commit message.

The planted issues themselves live next to each sample PR, in `../fixtures/<name>/meta.json` (the `expected` list).
There is deliberately no saved baseline for Gemini mode: model output changes between runs and between model
versions, so a single saved number would be misleading.
