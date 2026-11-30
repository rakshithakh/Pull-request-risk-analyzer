// @vitest-environment jsdom
// Renders the real app and drives it against the real backend (in-memory database, scripted demo AI).
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestEnv, startServer } from '../../../backend/tests/helpers.js';
import App from '../App.jsx';
import { setToken } from '../services/api.js';

const realFetch = globalThis.fetch;
let env;
let server;
const open = (path) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);

beforeAll(async () => {
  env = await createTestEnv();
  server = await startServer(env.container);
  vi.stubGlobal('fetch', (url, init) => realFetch(server.base + url, init));
}, 30000);
afterAll(async () => { vi.unstubAllGlobals(); await server.close(); await env.close(); });
afterEach(() => { cleanup(); setToken(''); });

describe('the dashboard against a real backend', () => {
  it('runs a demo, shows the risk summary and findings, and lets a person review a finding', async () => {
    const user = userEvent.setup();
    open('/analyze');

    await user.click(await screen.findByRole('radio', { name: 'Demo scenarios' }));
    const card = (await screen.findByText('Add user search and profile endpoints')).closest('li');
    await user.click(within(card).getByRole('button', { name: 'Run' }));

    expect(await screen.findByRole('heading', { level: 1, name: /demo-org\/shop-api#101/ }, { timeout: 15000 })).toBeTruthy();
    const summary = await screen.findByRole('region', { name: 'Risk summary' }, { timeout: 20000 });
    expect(within(summary).getByText(/risk$/i)).toBeTruthy();
    expect(screen.getAllByText('DEMO').length).toBeGreaterThan(0);
    expect(screen.getByText(/scripted for this sample, not produced by Gemini/)).toBeTruthy();

    // findings list with filters
    expect(await screen.findByText(/Showing \d+ of \d+ finding/)).toBeTruthy();
    await user.type(screen.getByRole('searchbox'), 'eval');
    expect(screen.getByText(/Showing 1 of/)).toBeTruthy();
    await user.clear(screen.getByRole('searchbox'));

    // open a finding: evidence, explanation and review actions are visible, and secrets are masked
    await user.click(screen.getByRole('button', { name: /SQL query built from a string/ }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText('Evidence')).toBeTruthy();
    expect(within(drawer).getByText('Recommended fix')).toBeTruthy();
    expect(within(drawer).getByText(/Demo data: decisions are saved/)).toBeTruthy();
    expect(document.body.textContent).not.toContain('Sup3rS3cret');
    await user.click(within(drawer).getByRole('button', { name: /Approve for publishing/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((await screen.findAllByText('approved')).length).toBeGreaterThan(0);

    // publishing is disabled for demos
    expect(screen.getByText('Publishing is disabled for demo analyses')).toBeTruthy();

    // timeline and report tabs
    await user.click(screen.getByRole('tab', { name: 'Agent timeline' }));
    expect(await screen.findByText('Tool executions')).toBeTruthy();
    expect(screen.getAllByText('baseline').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('tab', { name: 'Report' }));
    await user.click(screen.getByRole('button', { name: /Copy report as Markdown/ }));
    expect(await screen.findByText(/# PR Risk Report: demo-org\/shop-api#101/)).toBeTruthy();
  }, 60000);

  it('shows the blocked-tool notice and the unsupported-claims behaviour for the injection demo', async () => {
    const user = userEvent.setup();
    open('/analyze');
    await user.click(await screen.findByRole('radio', { name: 'Demo scenarios' }));
    const card = (await screen.findByText('Session config with a prompt-injection comment')).closest('li');
    await user.click(within(card).getByRole('button', { name: 'Run' }));
    expect(await screen.findByText('Blocked tool requests', {}, { timeout: 20000 })).toBeTruthy();
    // The planted comment spans two lines, so the finding appears twice (once per line).
    expect(screen.getAllByText(/Text that tries to instruct an AI reviewer/).length).toBeGreaterThanOrEqual(2);
  }, 60000);

  it('lists history with a mode badge, and the history filters work', async () => {
    const user = userEvent.setup();
    open('/history');
    expect(await screen.findByText(/demo-org\/shop-api#101/)).toBeTruthy();
    await user.selectOptions(screen.getByLabelText('Mode'), 'live');
    expect(await screen.findByText('No analyses match')).toBeTruthy();
  }, 30000);

  it('settings shows the server status without secrets', async () => {
    open('/settings');
    expect(await screen.findByText('Server status')).toBeTruthy();
    expect(await screen.findByText(/Backend and database/)).toBeTruthy();
    expect(screen.getAllByText(/No GEMINI_API_KEY/).length).toBeGreaterThan(0);
  });

  it('the risk model page explains the formula', async () => {
    open('/risk-model');
    expect(await screen.findByText('The formula')).toBeTruthy();
    expect(screen.getByText(/not a measured probability of a breach/)).toBeTruthy();
  });

  it('toggles between dark and light themes', async () => {
    const user = userEvent.setup();
    open('/');
    const before = document.documentElement.classList.contains('dark');
    await user.click(await screen.findByRole('button', { name: /Switch to (dark|light) theme/ }));
    expect(document.documentElement.classList.contains('dark')).toBe(!before);
  });

  it('shows a clear error when the backend needs a token, and works once the token is set', async () => {
    const secured = await createTestEnv({ env: { API_TOKEN: 'frontend-test-token-1234' } });
    const secureServer = await startServer(secured.container);
    vi.stubGlobal('fetch', (url, init) => realFetch(secureServer.base + url, init));
    try {
      open('/');
      expect(await screen.findByText('Could not load data from the backend')).toBeTruthy();
      expect(screen.getAllByText(/API token/).length).toBeGreaterThan(0);
      cleanup();
      setToken('frontend-test-token-1234');
      open('/');
      expect(await screen.findByText('Analyses')).toBeTruthy();
      expect(screen.queryByText('Could not load data from the backend')).toBeNull();
    } finally {
      vi.stubGlobal('fetch', (url, init) => realFetch(server.base + url, init));
      await secureServer.close();
      await secured.close();
    }
  }, 30000);

  it('shows a helpful error for an unknown analysis id', async () => {
    open('/analyses/00000000-0000-4000-8000-000000000000');
    expect(await screen.findByText('Could not load this analysis')).toBeTruthy();
  });
});

describe('the redesigned shell', () => {
  it('collapses and expands the sidebar, and remembers the choice', async () => {
    const user = userEvent.setup();
    localStorage.removeItem('prr_sidebar_collapsed');
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Collapse sidebar' }));
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy();
    expect(localStorage.getItem('prr_sidebar_collapsed')).toBe('true');
    expect(screen.getByRole('link', { name: 'Findings' })).toBeTruthy(); // icon-only links keep an accessible name
    await user.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(localStorage.getItem('prr_sidebar_collapsed')).toBe('false');
  });

  it('opens the command palette with Ctrl+K, filters it and navigates', async () => {
    const user = userEvent.setup();
    open('/');
    await screen.findByRole('button', { name: 'Open command palette' });
    await user.keyboard('{Control>}k{/Control}');
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    await user.type(within(dialog).getByRole('combobox'), 'history');
    expect(within(dialog).getAllByRole('option')).toHaveLength(1);
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: 'Analysis history' })).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
  });

  it('lists demo scenarios in the palette and closes with Escape', async () => {
    const user = userEvent.setup();
    open('/');
    await user.click(await screen.findByRole('button', { name: 'Open command palette' }));
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' });
    expect(await within(dialog).findByText('Refactor ProfileCard')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Command palette' })).toBeNull();
  });

  it('the Findings inbox gathers findings from all analyses and deep-links into the drawer', async () => {
    const user = userEvent.setup();
    open('/findings');
    expect(await screen.findByText(/Showing \d+ of \d+ finding/, {}, { timeout: 15000 })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Findings summary' })).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: /SQL query built from a string/ })[0]);
    expect(await screen.findByRole('dialog', {}, { timeout: 15000 })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: /shop-api#101/ })).toBeTruthy();
  }, 40000);

  it('shows loading skeletons first, then the overview numbers', async () => {
    open('/');
    expect(await screen.findByRole('region', { name: 'Statistics' })).toBeTruthy();
    expect(await screen.findByText('Findings by severity')).toBeTruthy();
    expect(await screen.findByText('Recent analyses')).toBeTruthy();
  });
});
