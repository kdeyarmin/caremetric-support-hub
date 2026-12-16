// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ScreenStudio } from './ScreenStudio';
import type { CreativeClient } from './creativeClient';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
describe('screen studio review boundary', () => {
  it('requires separate source and finished-video attestations before the library handoff', async () => {
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:private-preview') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    const finished = new File(['preview'], 'preview.mp4', { type: 'video/mp4' });
    const screenRender = vi.fn(async () => finished);
    const client = { screenInfo: async () => ({ enabled: true, narration: true, workerAvailable: false, recipes: [] }), screenRender } as unknown as CreativeClient;
    const onUse = vi.fn();
    render(<ScreenStudio client={client} disabled={false} onUse={onUse} />);
    fireEvent.click(screen.getByRole('button', { name: 'Load recording options' }));
    await screen.findByRole('button', { name: 'Refresh recording options' });
    const file = new File(['footage'], 'demo.webm', { type: 'video/webm' });
    fireEvent.change(screen.getByLabelText('Import existing recording'), { target: { files: [file] } });
    const create = screen.getByRole('button', { name: 'Create private preview' }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText(/I am using only a synthetic demo account/));
    fireEvent.change(screen.getByLabelText('Opening title'), { target: { value: 'Explore Intel' } });
    fireEvent.change(screen.getByLabelText(/Caption and narration script/), { target: { value: 'Find referral sources' } });
    expect(create.disabled).toBe(false);
    fireEvent.click(create);
    const use = await screen.findByRole('button', { name: 'Use reviewed MP4 in library form' }) as HTMLButtonElement;
    expect(use.disabled).toBe(true);
    expect(onUse).not.toHaveBeenCalled();
    expect(screenRender).toHaveBeenCalledWith(file, expect.objectContaining({ attested: true, title: 'Explore Intel' }));
    fireEvent.click(screen.getByLabelText(/I reviewed the entire finished video/));
    await waitFor(() => expect(use.disabled).toBe(false));
    fireEvent.click(use);
    expect(onUse).toHaveBeenCalledWith(finished, 'caremetric-intel');
  });
});
