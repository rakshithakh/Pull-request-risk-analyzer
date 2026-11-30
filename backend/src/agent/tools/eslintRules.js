// Which ESLint rules we run on the code under review, and how to describe a hit.
// All of these are ESLint's own built-in rules. We do NOT load the repository's ESLint config
// (it is untrusted and could run code), we use this fixed list instead.
const m = (category, severity, confidence, title, explanation, impact, recommendation) =>
  ({ category, severity, confidence, title, explanation, impact, recommendation });

export const RULE_META = {
  'no-eval': m('injection', 'high', 'high', 'Use of eval()', 'eval() runs a string as code. If any part of the string is influenced by a user, they can run their own code.', 'Remote code execution or script injection.', 'Remove eval(). Use JSON.parse, or a lookup table of allowed operations.'),
  'no-implied-eval': m('injection', 'high', 'high', 'String passed to setTimeout/setInterval', 'Passing a string to a timer works like eval().', 'Code injection if the string contains user data.', 'Pass a function instead of a string.'),
  'no-new-func': m('injection', 'high', 'high', 'new Function() builds code from a string', 'new Function() compiles a string into code, like eval().', 'Code injection if the string contains user data.', 'Avoid generating code at runtime.'),
  'no-script-url': m('injection', 'medium', 'medium', 'javascript: URL', 'A javascript: URL runs code when clicked.', 'Cross-site scripting if the URL contains user data.', 'Use a normal event handler.'),
  'no-empty': m('error_handling', 'medium', 'high', 'Empty block hides errors', 'An empty catch (or other) block silently swallows the problem.', 'Failures go unnoticed and the program continues in a bad state.', 'Handle the error, or log it and rethrow.'),
  'no-undef': m('logic_bug', 'medium', 'medium', 'Use of an undefined variable', 'The variable is not defined in this file or in known globals.', 'A ReferenceError at runtime when this line runs.', 'Define or import the variable, or fix the typo.'),
  'no-cond-assign': m('logic_bug', 'medium', 'high', 'Assignment inside a condition', 'An "=" in a condition is usually a typo for "==" or "===".', 'The condition does not test what was intended.', 'Use === for comparison, or wrap an intentional assignment in extra parentheses.'),
  'no-constant-condition': m('logic_bug', 'low', 'medium', 'Condition is always true or false', 'The condition never changes, so one branch can never run.', 'Dead code or an infinite loop.', 'Replace the constant with the real condition.'),
  'no-dupe-keys': m('logic_bug', 'medium', 'high', 'Duplicate object key', 'The same key appears twice in an object. The later one silently wins.', 'One value is lost.', 'Remove or rename the duplicate key.'),
  'no-duplicate-case': m('logic_bug', 'medium', 'high', 'Duplicate case in switch', 'Two case labels have the same value, so the second can never run.', 'Unreachable logic.', 'Remove or fix the duplicate case.'),
  'no-self-assign': m('logic_bug', 'low', 'high', 'Variable assigned to itself', 'x = x does nothing and usually hides a typo.', 'The intended assignment never happens.', 'Fix the assignment.'),
  'no-unsafe-negation': m('logic_bug', 'medium', 'high', 'Negation applied to the wrong operand', '!a in b is parsed as (!a) in b.', 'The check gives the opposite result to what was intended.', 'Write !(a in b).'),
  'use-isnan': m('logic_bug', 'medium', 'high', 'Comparison with NaN', 'x === NaN is always false.', 'The NaN check never triggers.', 'Use Number.isNaN(x).'),
  'valid-typeof': m('logic_bug', 'medium', 'high', 'Invalid typeof comparison', 'typeof is compared with a string it can never return.', 'The check is always false.', 'Compare with a valid type name such as "string" or "undefined".'),
  'no-unreachable': m('logic_bug', 'low', 'high', 'Unreachable code', 'Code after return/throw never runs.', 'Intended logic is skipped.', 'Move or delete the code.'),
  'no-fallthrough': m('logic_bug', 'low', 'medium', 'Switch case falls through', 'A case runs on into the next one without a break.', 'Unintended extra behaviour.', 'Add break, or a comment if it is intentional.'),
  'no-unsafe-finally': m('error_handling', 'medium', 'high', 'return/throw inside finally', 'Control flow in finally overrides errors from try/catch.', 'Errors disappear silently.', 'Move the return or throw out of finally.'),
  'no-unsafe-optional-chaining': m('null_handling', 'medium', 'high', 'Optional chaining result used unsafely', 'The result of a?.b can be undefined but is used as if it exists.', 'TypeError at runtime when the value is missing.', 'Check for undefined before using the result.'),
  'no-async-promise-executor': m('error_handling', 'medium', 'high', 'async function used as a Promise executor', 'Errors thrown inside an async executor are not caught by the Promise.', 'Unhandled rejections and hung promises.', 'Remove async from the executor.'),
  'no-throw-literal': m('error_handling', 'low', 'high', 'Throwing a non-Error value', 'Throwing a string or object loses the stack trace.', 'Harder debugging.', 'Throw new Error("...").'),
  'eqeqeq': m('logic_bug', 'low', 'medium', 'Loose equality (==)', '== converts types, so "0" == 0 is true.', 'Surprising comparisons.', 'Use === and !==.'),
  'no-sparse-arrays': m('logic_bug', 'low', 'medium', 'Array has empty slots', 'A stray comma created an empty slot.', 'Unexpected undefined values.', 'Remove the extra comma.'),
  'getter-return': m('logic_bug', 'medium', 'high', 'Getter does not return a value', 'A getter without return always gives undefined.', 'Callers receive undefined.', 'Return a value in every path.'),
};

export const ESLINT_RULES = Object.fromEntries(
  Object.keys(RULE_META).map((id) => [
    id,
    id === 'no-empty' ? ['error', { allowEmptyCatch: false }] : id === 'eqeqeq' ? ['error', 'always', { null: 'ignore' }] : 'error',
  ]),
);
