// A stand-in for Gemini that replays a fixed script. It is used for:
//   - automated tests (no paid API calls, fully predictable)
//   - the built-in DEMO mode (works with no API key; clearly labelled as a demo)
// The tools the script asks for are REAL and really run. Only the "model" is scripted.
import { LlmError } from './llmErrors.js';

export class ScriptedProvider {
  // script: { steps: [{ calls: [{name, args}], text? }], findings: [...], overview?: string,
  //           failStepWith?: LlmError, failSynthesisWith?: LlmError, tokensPerCall?: number }
  constructor(script, { model = 'scripted' } = {}) {
    this.name = 'scripted';
    this.model = model;
    this.script = script;
    this.stepIndex = 0;
    this.stepCalls = 0;
    this.synthesisCalls = 0;
  }

  async runStep() {
    this.stepCalls += 1;
    if (this.script.failStepWith) throw this.script.failStepWith;
    const step = this.script.steps?.[this.stepIndex++] || { calls: [], text: 'I have enough evidence.' };
    return { calls: step.calls || [], text: step.text || '', usage: { totalTokens: this.script.tokensPerCall ?? 0 }, raw: null };
  }

  async synthesize() {
    this.synthesisCalls += 1;
    if (this.script.failSynthesisWith) throw this.script.failSynthesisWith;
    const body = this.script.rawSynthesis ?? JSON.stringify({ overview: this.script.overview, findings: this.script.findings || [] });
    return { text: body, usage: { totalTokens: this.script.tokensPerCall ?? 0 } };
  }
}

export { LlmError };
