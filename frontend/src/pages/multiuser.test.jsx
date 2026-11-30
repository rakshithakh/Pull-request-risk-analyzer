// @vitest-environment jsdom
// The signed-in experience: the real app, the real backend (in-memory database), a pretend GitHub for sign-in.
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ACCESS, FakeGitHub, FakeOAuth, GH_ENV, PEOPLE, createTestEnv, startServer } from '../../../backend/tests/helpers.js';
import App from '../App.jsx';
import { setCsrfToken, setToken } from '../services/api.js';

const realFetch = globalThis.fetch;
let env;
let server;
let oauth;
let jar = {};

// A tiny browser cookie jar, so the app behaves as it would with real cookies.
const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
function remember(res) {
  for (const c of res.headers.getSetCookie?.() || []) {
    const [pair, ...attrs] = c.split(';');
    const i = pair.indexOf('=');
    const name = pair.slice(0, i);
    const value = decodeURIComponent(pair.slice(i + 1));
    if (/max-age=0/i.test(attrs.join(';')) || value === '') delete jar[name]; else jar[name] = value;
  }
}
const browserFetch = async (url, init = {}) => {
  const res = await realFetch(server.base + url, { ...init, redirect: 'manual', headers: { ...(init.headers || {}), ...(Object.keys(jar).length ? { cookie: cookieHeader() } : {}) } });
  remember(res);
  return res;
};
async function signIn(code) {
  jar = {};
  const login = await browserFetch('/api/auth/github/login');
  const state = new URL(login.headers.get('location')).searchParams.get('state');
  await browserFetch(`/api/auth/github/callback?code=${code}&state=${state}`);
  expect(jar.prr_sid).toBeTruthy();
}
const open = (path) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

beforeAll(async () => {
  const github = new FakeGitHub();
  github.access = ACCESS();
  oauth = new FakeOAuth({ ...PEOPLE(), carol: { profile: { id: 3, login: 'carol', name: 'Carol', avatar_url: null }, installations: [] } });
  env = await createTestEnv({ env: GH_ENV, github, fetchImpl: oauth.fetch });
  server = await startServer(env.container);
  vi.stubGlobal('fetch', browserFetch);
}, 30000);
afterAll(async () => { vi.unstubAllGlobals(); await server.close(); await env.close(); });
afterEach(() => { cleanup(); jar = {}; setCsrfToken(''); setToken(''); });

describe('multi-user mode', () => {
  it('shows only the sign-in page until you sign in', async () => {
    open('/findings');
    expect(await screen.findByRole('heading', { name: 'Sign in or create your account' })).toBeTruthy();
    const link = screen.getByRole('link', { name: /Continue with GitHub/ });
    expect(link.getAttribute('href')).toBe('/api/auth/github/login?next=%2Ffindings');
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull();
    cleanup();
    open('/login?error=access_denied');
    expect(await screen.findByText(/You cancelled the sign-in on GitHub/)).toBeTruthy();
  });

  it('after signing in you pick a repository you are authorized for, then a pull request, with no owner or repo typing', async () => {
    const user = userEvent.setup();
    await signIn('alice');
    open('/analyze');
    expect(await screen.findByRole('button', { name: 'Account menu for alice' })).toBeTruthy();
    expect(screen.queryByLabelText('Repository owner')).toBeNull();
    const repo = await screen.findByRole('button', { name: /alice\/shop-api/ });
    expect(screen.queryByText(/web-app/)).toBeNull(); // bob's repository is not offered
    await user.click(repo);
    expect(await screen.findByText(/Add user search and profile endpoints/)).toBeTruthy();
    // Analyze the pull request row (the list has one button per pull request, so target the row that names it).
    const row = (await screen.findByText(/Add user search and profile endpoints/)).closest('li');
    await user.click(within(row).getByRole('button', { name: 'Analyze' }));
    expect(await screen.findByRole('heading', { level: 1, name: /alice\/shop-api#101/ }, { timeout: 15000 })).toBeTruthy();
    expect(await screen.findByRole('region', { name: 'Risk summary' }, { timeout: 20000 })).toBeTruthy();
  }, 60000);

  it("another user's history, findings inbox, overview and direct links are empty or refused", async () => {
    // The list helper returns { items, total }; the newest analysis is the first item.
    const listed = await env.store.listAnalyses({ limit: 5, offset: 0 });
    const mine = listed.items[0].id;
    await signIn('bob');
    open('/history');
    expect(await screen.findByText('No analyses match')).toBeTruthy();
    cleanup();
    open('/findings');
    expect(await screen.findByText('No findings yet')).toBeTruthy();
    cleanup();
    open(`/analyses/${mine}`);
    expect(await screen.findByText('Could not load this analysis')).toBeTruthy();
    cleanup();
    await signIn('alice');
    open('/history');
    expect(await screen.findByText(/alice\/shop-api#101/)).toBeTruthy();
  }, 40000);

  it('shows the profile with the user\'s installations, and the top-bar log out returns to sign-in', async () => {
    const user = userEvent.setup();
    await signIn('alice');
    open('/profile');
    expect(await screen.findByText('Authorized installations')).toBeTruthy();
    expect(await screen.findByText('alice')).toBeTruthy();
    expect(screen.getByText(/Your analyses and findings are visible only to you/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in or create your account' })).toBeTruthy();
    expect(jar.prr_sid).toBeUndefined();
  }, 30000);

  it('offers to install the GitHub App when you have no installations', async () => {
    await signIn('carol');
    open('/repositories');
    expect(await screen.findByText('Install the GitHub App to choose repositories')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Install the GitHub App/ }).getAttribute('href')).toBe('https://github.com/apps/pr-risk-test/installations/new');
  });

  it('sends you back to sign in when your session ends', async () => {
    const user = userEvent.setup();
    await signIn('alice');
    open('/');
    expect(await screen.findByRole('button', { name: 'Account menu for alice' })).toBeTruthy();
    await env.db.query('DELETE FROM sessions');
    await user.click(screen.getByRole('link', { name: 'History' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Sign in or create your account' })).toBeTruthy());
    expect(within(document.body).queryByRole('navigation', { name: 'Main' })).toBeNull();
  }, 30000);
});
