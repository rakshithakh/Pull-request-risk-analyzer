// One error type for every way an AI provider can fail, so the orchestrator can react to each.
export class LlmError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'LlmError';
    this.code = code; // llm_auth_error | llm_rate_limited | llm_timeout | llm_bad_output | llm_error
  }
}
