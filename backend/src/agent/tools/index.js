// The tool registry. This list IS the allowlist: a tool that is not here cannot be run.
import { listChangedFiles, readDiff, readFileContext, searchContext, verifyFinding } from './readTools.js';
import { runPatternScan, runSecretScan, scanPromptInjection } from './scanTools.js';
import { runEslint } from './eslintTool.js';
import { runSemgrep } from './semgrepTool.js';

export function createToolRegistry({ config }) {
  const tools = [listChangedFiles, readDiff, readFileContext, searchContext, verifyFinding,
    runSecretScan, runPatternScan, scanPromptInjection, runEslint];
  if (config.tools.semgrepPath && config.tools.semgrepConfig) tools.push(runSemgrep);
  const byName = new Map(tools.map((t) => [t.name, t]));
  return {
    get: (name) => byName.get(name),
    // What the model is told about (and allowed to call).
    modelTools: () => tools.filter((t) => t.modelCallable),
    modelToolNames: () => new Set(tools.filter((t) => t.modelCallable).map((t) => t.name)),
    declarationsForModel: () => tools.filter((t) => t.modelCallable)
      .map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters })),
    // Deterministic tools the orchestrator always runs first, without asking the model.
    baselineTools: () => ['scan_prompt_injection', 'run_secret_scan', 'run_pattern_scan', 'run_eslint',
      ...(byName.has('run_semgrep') ? ['run_semgrep'] : [])],
  };
}
