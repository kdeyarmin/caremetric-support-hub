// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StepUpDialog } from './StepUpDialog';
import { hubFetch, setStepUpHandler } from '../lib/stepUp';

// An SMS code once per session before owner commands (owner decision, November 29, 2026).
const api = vi.hoisted(() => ({ appRequest: vi.fn() }));
vi.mock('../lib/appSession', () => ({ appRequest: api.appRequest }));

const refused = () => new Response(JSON.stringify({ error: { code: 'step_up_required', message: "Confirm it's you with a text code to make this change." } }), { status: 403 });
const ok = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.resetAllMocks(); setStepUpHandler(null); });

it('asks for a text code when a command needs one, then sends the command again', async () => {
  fetchMock.mockResolvedValueOnce(refused()).mockResolvedValueOnce(ok());
  api.appRequest.mockResolvedValueOnce({ challengeId: '0b9f1b3e-8c1d-4a55-9a43-2f6f1a6f5e01', retryAfter: 60, phoneEnding: '0123' }).mockResolvedValueOnce({ confirmed: true });
  render(<StepUpDialog />);
  const command = hubFetch('/api/admin/team', { method: 'POST', body: '{"operation":"approve"}' });
  fireEvent.click(await screen.findByRole('button', { name: 'Text me a code' }));
  expect((await screen.findByRole('status')).textContent).toContain('ending in 0123');
  fireEvent.change(screen.getByLabelText('Code'), { target: { value: '654321' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect((await command).status).toBe(200);
  expect(api.appRequest).toHaveBeenNthCalledWith(1, 'auth/step-up/start', {});
  expect(api.appRequest).toHaveBeenNthCalledWith(2, 'auth/step-up/verify', { challengeId: '0b9f1b3e-8c1d-4a55-9a43-2f6f1a6f5e01', code: '654321' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][1].body).toBe('{"operation":"approve"}');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('returns the refusal when the person closes the dialog, and asks once for several commands at a time', async () => {
  fetchMock.mockResolvedValueOnce(refused()).mockResolvedValueOnce(refused());
  render(<StepUpDialog />);
  const first = hubFetch('/api/admin/team', { method: 'POST' });
  const second = hubFetch('/api/admin/growth', { method: 'POST' });
  fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
  expect((await first).status).toBe(403);
  expect((await second).status).toBe(403);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(screen.queryAllByRole('dialog')).toHaveLength(0);
});

it('shows a wrong code and keeps the dialog open; any other answer passes straight through', async () => {
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'You do not have access to this action.' }), { status: 403 }));
  render(<StepUpDialog />);
  expect((await hubFetch('/api/admin/team', { method: 'POST' })).status).toBe(403);
  expect(screen.queryByRole('dialog')).toBeNull();

  fetchMock.mockResolvedValueOnce(refused());
  api.appRequest.mockResolvedValueOnce({ challengeId: '0b9f1b3e-8c1d-4a55-9a43-2f6f1a6f5e01', retryAfter: 60, phoneEnding: '0123' })
    .mockRejectedValueOnce(new Error('The code is incorrect, expired, or already used. Request a new code.'));
  void hubFetch('/api/admin/team', { method: 'POST' });
  fireEvent.click(await screen.findByRole('button', { name: 'Text me a code' }));
  fireEvent.change(await screen.findByLabelText('Code'), { target: { value: '111111' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
  expect((await screen.findByRole('alert')).textContent).toContain('The code is incorrect');
  expect(screen.getByRole('dialog')).toBeTruthy();
});
