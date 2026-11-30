// The built-in demo pull requests. Each has a sample diff and a SCRIPTED stand-in for the AI.
import userSearchApi from './fixtures/user-search-api.js';
import docsInjectionAttempt from './fixtures/docs-injection-attempt.js';
import profileCardRefactor from './fixtures/profile-card-refactor.js';

const all = [userSearchApi, docsInjectionAttempt, profileCardRefactor];
export const demoFixtures = new Map(all.map((f) => [f.id, f]));

export function listDemoFixtures() {
  return all.map((f) => ({ id: f.id, title: f.title, description: f.description, highlights: f.highlights, files: f.githubFiles.map((x) => x.filename) }));
}
