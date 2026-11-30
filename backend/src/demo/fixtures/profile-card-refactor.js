import { defineFixture, lineOf } from '../fixtureSource.js';

const content = `import React from 'react';

export function ProfileCard({ user, onSelect }) {
  const city = user.address?.city.toLowerCase();
  const isAdmin = user.role == 'admin';
  console.log('rendering card for', user.name, 'token:', user.sessionToken);

  return (
    <div className="card" onClick={() => onSelect(user.id)}>
      <h2>{user.name}</h2>
      <p>{city}</p>
      {isAdmin && <span>Admin</span>}
    </div>
  );
}
`;
const path = 'src/components/ProfileCard.jsx';
const cityLine = lineOf(content, 'user.address?.city');

export default defineFixture({
  id: 'profile-card-refactor',
  title: 'Refactor ProfileCard',
  description: 'A small React change with a loose comparison, a token written to the console and a null-handling bug that only reading the code reveals.',
  highlights: ['ESLint flags the loose ==', 'The pattern scan flags the token in console.log', 'The scripted AI finds the optional-chaining null bug'],
  repo: { owner: 'demo-org', name: 'web-app' },
  pr: { number: 212, title: 'Refactor ProfileCard', author: 'sample-dev', baseRef: 'main', headRef: 'refactor/profile-card', headSha: '3333333333333333333333333333333333333333' },
  files: [{ path, content }],
  script: {
    steps: [
      { calls: [{ name: 'read_file_context', args: { path, startLine: 1, endLine: 16 } }] },
      { calls: [{ name: 'verify_finding', args: { path, line: cityLine, evidence: 'user.address?.city.toLowerCase()' } }] },
      { calls: [] },
    ],
    findings: [{
      title: 'toLowerCase() can throw when the city is missing', severity: 'medium', confidence: 'medium', category: 'null_handling',
      path, line: cityLine, evidence: 'user.address?.city.toLowerCase()',
      explanation: 'The ?. protects the access to address, but if address exists without a city, city is undefined and calling toLowerCase() on it throws a TypeError. The page would fail to render.',
      impact: 'Users with an incomplete address crash this component.',
      recommendation: 'Use optional chaining on the whole chain, or provide a default value.',
      suggestedFix: "const city = user.address?.city?.toLowerCase() ?? '';",
      reasoningSummary: 'Read the surrounding component. The value is used directly in the rendered output.',
    }],
  },
});
