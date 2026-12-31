import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSession } from '../auth/session';
import GlobalSettings from './GlobalSettings';

const ai = { revision: 'r1', model: null, defaultModel: 'gpt-5-mini', reasoningEffort: null, keySource: 'default',
  hasDefaultKey: true, models: { 'gpt-5-mini': ['low', 'medium', 'high'], 'gpt-4.1-mini': [] } };
const settings = { pushEnabled: false, taskOfferPushEnabled: true, taskUpdatePushEnabled: true, shiftSwapPushEnabled: true, pushConfigured: true, updatedAt: '2026-10-28T08:00:00Z' };
const heatmap = { values: { windowSeconds: 60, mediumDensity: 0.25, highDensity: 0.5, veryHighDensity: 1 }, updatedAt: '2026-12-31T08:00:00Z' };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

describe('Global notification settings', () => {
  beforeEach(() => {
    saveSession({ accessToken: 'admin-token', expiresAt: '2099-01-01T00:00:00Z', user: { userId: 'admin', email: 'admin@test', fullName: 'Admin', roleId: 'r-admin', role: 'ADMIN', status: 'ACTIVE' } }, false);
  });

  it('loads effective values, keeps categories while master is off, and saves a typed policy', async () => {
    const calls: { method: string; body?: Record<string, unknown> }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (String(_input).endsWith('/settings/crowd-heatmap')) return json(heatmap);
      if (String(_input).endsWith('/recommendations/models')) return json(['gpt-5-mini']);
      if (String(_input).endsWith('/settings/recommendations')) return json(ai);
      const method = init?.method ?? 'GET';
      calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined });
      return json(method === 'PUT' ? { ...settings, pushEnabled: true, taskUpdatePushEnabled: false, updatedAt: '2026-10-28T08:05:00Z' } : settings);
    });
    render(<MemoryRouter><GlobalSettings /></MemoryRouter>);

    expect(await screen.findByRole('switch', { name: 'Enable mobile push' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'Task offers' })).toBeDisabled();
    await userEvent.click(screen.getByRole('switch', { name: 'Enable mobile push' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Task updates' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save notifications' }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual({ method: 'PUT', body: { pushEnabled: true, taskOfferPushEnabled: true, taskUpdatePushEnabled: false, shiftSwapPushEnabled: true, expectedUpdatedAt: settings.updatedAt } });
    expect(await screen.findByRole('status')).toHaveTextContent('Notification settings saved');
  });

  it('explains why push controls are unavailable when FCM is not configured', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input =>
      json(String(input).endsWith('/settings/crowd-heatmap') ? heatmap : String(input).endsWith('/recommendations/models') ? ['gpt-5-mini'] : String(input).endsWith('/settings/recommendations') ? ai : { ...settings, pushConfigured: false }));
    render(<MemoryRouter><GlobalSettings /></MemoryRouter>);

    expect(await screen.findByText(/Mobile push unavailable/i)).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Enable mobile push' })).toBeDisabled();
    expect(screen.getByText(/Web and in-app notifications are unaffected/i)).toBeInTheDocument();
  });
  it('keeps the AI draft when notifications save and protects both cards on reload', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/settings/crowd-heatmap')) return json(heatmap);
      if (url.endsWith('/recommendations/models')) return json(['gpt-5-mini']);
      if (url.endsWith('/settings/recommendations')) return json(ai);
      return json(init?.method === 'PUT' ? { ...settings, pushEnabled: true } : settings);
    });
    render(<MemoryRouter><GlobalSettings /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: 'Change key' }));
    await userEvent.type(screen.getByLabelText('New API key'), 'example-only');
    await userEvent.click(screen.getByRole('switch', { name: 'Enable mobile push' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save notifications' }));
    await screen.findByText('Notification settings saved.');
    expect(screen.getByLabelText('New API key')).toHaveValue('example-only');
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Discard AI changes' }));
    expect(screen.queryByLabelText('New API key')).not.toBeInTheDocument();
    const cleanUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanUnload);
    expect(cleanUnload.defaultPrevented).toBe(false);
  });

  it('keeps notification edits after a failed save', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).endsWith('/settings/crowd-heatmap')) return json(heatmap);
      if (String(input).endsWith('/recommendations/models')) return json(['gpt-5-mini']);
      if (String(input).endsWith('/settings/recommendations')) return json(ai);
      return init?.method === 'PUT' ? json({ message: 'Save failed' }, 500) : json(settings);
    });
    render(<MemoryRouter><GlobalSettings /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('switch', { name: 'Enable mobile push' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save notifications' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('switch', { name: 'Enable mobile push' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeEnabled();
  });

});
