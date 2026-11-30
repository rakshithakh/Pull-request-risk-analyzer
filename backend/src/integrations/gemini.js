// Gemini provider, using Google's official @google/genai SDK.
//
// How tool calling works here: we describe our tools to Gemini. Gemini can answer with
// "functionCall" parts, which are only REQUESTS ("please run read_diff with these arguments").
// Our own code (the orchestrator) decides whether to run them. Gemini never runs anything.
import { GoogleGenAI, FunctionCallingConfigMode } from '@google/genai';
import { LlmError } from './llmErrors.js';

// Turn our neutral conversation history into Gemini's "contents" format.
export function toGeminiContents(history) {
  const contents = [];
  for (const turn of history) {
    if (turn.role === 'user') {
      contents.push({ role: 'user', parts: [{ text: turn.text }] });
    } else if (turn.role === 'model') {
      // Reuse Gemini's own content when we have it: it can carry extra data (thought signatures)
      // that must be sent back unchanged.
      if (turn.raw) contents.push(turn.raw);
      else if (turn.calls?.length) contents.push({ role: 'model', parts: turn.calls.map((c) => ({ functionCall: { name: c.name, args: c.args } })) });
      else contents.push({ role: 'model', parts: [{ text: turn.text || '' }] });
    } else if (turn.role === 'tool') {
      contents.push({ role: 'user', parts: turn.results.map((r) => ({ functionResponse: { name: r.name, response: r.response } })) });
    }
  }
  return contents;
}

export function classifyGeminiError(err) {
  const status = err?.status ?? err?.code;
  const message = String(err?.message || 'unknown error').replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]').slice(0, 300);
  if (err?.name === 'AbortError' || /abort|timed? ?out/i.test(message)) return new LlmError('llm_timeout', 'The AI request timed out');
  if (status === 401 || status === 403 || (status === 400 && /api key|permission|credential/i.test(message))) {
    return new LlmError('llm_auth_error', 'The Gemini API key is invalid or not allowed to use this model');
  }
  if (status === 429) return new LlmError('llm_rate_limited', 'The Gemini API rate limit or quota was reached');
  return new LlmError('llm_error', `Gemini request failed: ${message}`);
}

export class GeminiProvider {
  constructor({ apiKey, model, client }) {
    this.name = 'gemini';
    this.model = model;
    this.client = client || new GoogleGenAI({ apiKey });
  }

  // Gemini sometimes answers 503 ("high demand") or 429 (rate limit) for a short while. Those are worth a
  // few retries with a pause in between. Any other error (bad key, bad request) is not retried.
  async #generate({ systemPrompt, history, config, signal }) {
    const attempts = 3;
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.client.models.generateContent({
          model: this.model,
          contents: toGeminiContents(history),
          config: { systemInstruction: systemPrompt, temperature: 0.1, maxOutputTokens: 4096, abortSignal: signal, ...config },
        });
      } catch (err) {
        const classified = classifyGeminiError(err);
        const retryable = classified.code === 'llm_rate_limited' || /\b503\b|UNAVAILABLE|high demand/i.test(String(err?.message || ''));
        if (!retryable || attempt >= attempts || signal?.aborted) throw classified;
        await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
      }
    }
  }

  // One investigation step: the model either asks for tools or says it is finished.
  async runStep({ systemPrompt, history, toolDeclarations, signal }) {
    const response = await this.#generate({
      systemPrompt, history, signal,
      config: {
        tools: [{ functionDeclarations: toolDeclarations }],
        toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.AUTO } },
      },
    });
    return {
      calls: (response.functionCalls || []).map((c) => ({ id: c.id, name: c.name, args: c.args || {} })),
      text: response.text || '',
      usage: { totalTokens: response.usageMetadata?.totalTokenCount || 0 },
      raw: response.candidates?.[0]?.content || null,
    };
  }

  // Final step: no tools, JSON output that must match our schema.
  async synthesize({ systemPrompt, history, schema, signal }) {
    const response = await this.#generate({
      systemPrompt, history, signal,
      config: { responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 8192 },
    });
    return { text: response.text || '', usage: { totalTokens: response.usageMetadata?.totalTokenCount || 0 } };
  }
}