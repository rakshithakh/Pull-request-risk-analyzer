import { defineFixture, lineOf } from '../fixtureSource.js';

const content = `import express from 'express';
import db from '../db.js';

const router = express.Router();
const ADMIN_PASSWORD = 'Sup3rS3cret!Pass9';

router.get('/search', async (req, res) => {
  const term = req.query.term;
  const rows = await db.query("SELECT id, name, email FROM users WHERE name LIKE '%" + term + "%'");
  res.json(rows.rows);
});

router.post('/calc', (req, res) => {
  const result = eval(req.body.expression);
  res.json({ result });
});

router.get('/:id/profile', async (req, res) => {
  const { rows } = await db.query('SELECT * FROM profiles WHERE user_id = $1', [req.params.id]);
  res.json(rows[0]);
});

export default router;
`;
const path = 'src/routes/users.js';
const idorLine = lineOf(content, "'SELECT * FROM profiles");

export default defineFixture({
  id: 'user-search-api',
  title: 'Add user search and profile endpoints',
  description: 'An Express router with a SQL injection, eval on user input, a hardcoded password and a missing ownership check.',
  highlights: ['Tools confirm SQL injection, eval and the hardcoded password', 'The scripted AI adds the missing authorization check (needs reading the code, tools cannot see it)'],
  repo: { owner: 'demo-org', name: 'shop-api' },
  pr: { number: 101, title: 'Add user search and profile endpoints', author: 'sample-dev', baseRef: 'main', headRef: 'feature/user-search', headSha: '1111111111111111111111111111111111111111' },
  files: [{ path, content }],
  script: {
    steps: [
      { calls: [{ name: 'list_changed_files', args: {} }, { name: 'read_diff', args: { path } }] },
      { calls: [{ name: 'read_file_context', args: { path, startLine: idorLine - 2, endLine: idorLine + 3 } }, { name: 'search_context', args: { query: 'req.user', path } }] },
      { calls: [{ name: 'verify_finding', args: { path, line: idorLine, evidence: 'WHERE user_id = $1' } }] },
      { calls: [], text: 'I have enough evidence.' },
    ],
    overview: 'The router has several issues that tools confirmed, plus a missing ownership check on the profile endpoint.',
    findings: [{
      title: 'Profile endpoint returns any user\'s data (missing authorization check)', severity: 'high', confidence: 'high', category: 'authn_authz',
      path, line: idorLine, evidence: "WHERE user_id = $1', [req.params.id]",
      explanation: 'The route loads a profile using the id from the URL and returns it. Nothing checks that the logged-in user owns that profile. A search for "req.user" in this file found no use of the signed-in user.',
      impact: 'Any caller can read the profile of any other user by changing the number in the URL (an insecure direct object reference).',
      recommendation: 'Compare the id from the URL with the authenticated user (for example req.user.id) before returning the data, and return 403 or 404 otherwise.',
      suggestedFix: "if (String(req.user.id) !== req.params.id) return res.sendStatus(403);",
      reasoningSummary: 'No authentication information is used anywhere in this handler (search_context for req.user found nothing in the file).',
    }],
  },
});
