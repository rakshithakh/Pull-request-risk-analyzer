// This file runs in a SEPARATE child process (see eslintTool.js). It reads
// {files: [{path, content}]} from stdin, lints the text, and prints JSON.
// It never writes files and never executes the code it lints: ESLint only parses it.
import os from 'node:os';
import { ESLint } from 'eslint';
import tsParser from '@typescript-eslint/parser';
import globals from 'globals';
import { ESLINT_RULES } from './eslintRules.js';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const { files } = JSON.parse(Buffer.concat(chunks).toString('utf8'));

const tsRules = { ...ESLINT_RULES };
delete tsRules['no-undef']; // no-undef gives false alarms on TypeScript types
const jsGlobals = { ...globals.node, ...globals.browser, ...globals.es2021 };
const eslint = new ESLint({
  overrideConfigFile: true,
  cwd: os.tmpdir(),
  overrideConfig: [
    { files: ['**/*.js', '**/*.jsx', '**/*.mjs'], languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: jsGlobals, parserOptions: { ecmaFeatures: { jsx: true } } }, rules: ESLINT_RULES },
    { files: ['**/*.cjs'], languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: jsGlobals }, rules: ESLINT_RULES },
    { files: ['**/*.ts', '**/*.tsx'], languageOptions: { parser: tsParser, ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } }, rules: tsRules },
  ],
});

const results = [];
for (const file of files) {
  const [result] = await eslint.lintText(file.content, { filePath: file.path, warnIgnored: false });
  results.push({
    path: file.path,
    messages: (result?.messages || []).map((x) => ({ ruleId: x.ruleId, message: x.message, line: x.line, fatal: Boolean(x.fatal) })),
  });
}
process.stdout.write(JSON.stringify({ results }));
