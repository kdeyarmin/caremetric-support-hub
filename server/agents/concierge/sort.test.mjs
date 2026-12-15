import { describe, expect, it, vi } from 'vitest';
import { schemaDefects } from '../runtime/schema.mjs';
import { buildSortMessage, junkKinds, sortEmail, sortPromptVersion, sortReadChars, sortSchema, sortSystemPrompt, sortVerdict } from './sort.mjs';

// Fake data only: example.test addresses, 555-01xx numbers, "Seller Example".
const canary = 'CANARY-5b81e2';
const pitch = `Hello,\n\nI am still waiting for your answer.\n\nCan I send you a price offer?\n\nRegards\n\nFrom: Seller Example <seller@example.test>\nSent: Monday\nSubject: Re: SEO services cost?\n\nWe can place your website on the first page of Google. Call +1 555 0142 or visit https://example.test/offer?t=${canary}`;
const snapshot = { reference: 1106, subject: 'Re: # Marketing Services |', senderVerified: true, sender: { machine: false } };
const answer = output => ({ outcome: 'completed', output, costCents: 0.4 });

describe('the inbox sort prompt', () => {
  it('asks for a closed answer the runtime accepts', () => {
    expect(schemaDefects(sortSchema)).toEqual([]);
    expect(sortPromptVersion).toMatch(/^[a-z0-9.-]{1,20}$/);
    expect(sortSchema.properties.junkKind.enum).toEqual(['none', ...junkKinds]);
  });

  it('tells the model what a cold pitch, phishing and a scam look like, and that a buyer is not a seller', () => {
    for (const words of ['Re:', 'still waiting for your answer', 'Can I send you a price?', 'voicemail', 'search engine "registration"', 'a buyer asking for CareMetric\'s pricing is a prospect', 'When in doubt, do not call it junk']) {
      expect(sortSystemPrompt).toContain(words);
    }
    // A vendor's real account notice is not junk, even when it asks the owner to act.
    expect(sortSystemPrompt).toMatch(/update a card[^]*is still automated_notice, not junk/);
  });

  it('gives the model the checked sender facts and the escaped email, never an address', () => {
    const message = buildSortMessage({ senderVerified: false, automated: true, subject: 'Voice Message', text: '&lt;b&gt;Duration 1m&lt;/b&gt;' });
    expect(message).toBe('<sender>\nverified: no\nautomated: yes\nrelationship: none on record\n</sender>\n\n<email>\nsubject: Voice Message\n\n&lt;b&gt;Duration 1m&lt;/b&gt;\n</email>');
  });
});

describe('reading the answer', () => {
  it('closes only a confident, consistent junk answer', () => {
    expect(sortVerdict({ kind: 'junk', junkKind: 'cold_pitch', confidence: 'high' })).toEqual({ state: 'junk', kind: 'junk', junkKind: 'cold_pitch' });
    expect(sortVerdict({ kind: 'junk', junkKind: 'phishing', confidence: 'medium' })).toEqual({ state: 'keep', kind: 'junk', unsure: true });
    expect(sortVerdict({ kind: 'junk', junkKind: 'none', confidence: 'high' })).toEqual({ state: 'keep', kind: 'junk', unsure: true });
    expect(sortVerdict({ kind: 'prospect', junkKind: 'cold_pitch', confidence: 'high' })).toEqual({ state: 'keep', kind: 'prospect' });
    expect(sortVerdict({ kind: 'automated_notice', junkKind: 'none', confidence: 'high' })).toEqual({ state: 'keep', kind: 'automated_notice' });
    expect(sortVerdict({ kind: 'spam' })).toEqual({ state: 'unavailable', reason: 'sort_invalid' });
  });
});

describe('one read', () => {
  const task = { id: 't1', agentKey: 'support_concierge', attempts: 1 };

  it('sends the scrubbed subject and body at low effort and returns the verdict', async () => {
    const model = { run: vi.fn(async () => answer({ kind: 'junk', junkKind: 'cold_pitch', confidence: 'high' })) };
    expect(await sortEmail({ model, task, snapshot, body: pitch })).toEqual({ state: 'junk', kind: 'junk', junkKind: 'cold_pitch' });
    const [, request] = model.run.mock.calls[0];
    expect(request).toMatchObject({ promptVersion: sortPromptVersion, schema: sortSchema, effort: 'low', tier: 'quality', maxTokens: 300 });
    expect(request.system).toEqual([{ text: sortSystemPrompt, cache: true }]);
    expect(request.user).toContain('subject: Re: # Marketing Services |');
    expect(request.user).toContain('We can place your website on the first page of Google.');
    // The link (and the token in it), the address and the phone number never leave the Hub.
    for (const gone of [canary, 'seller@example.test', '555 0142', 'https://']) expect(request.user).not.toContain(gone);
    expect(request.describe({ kind: 'junk', junkKind: 'cold_pitch', confidence: 'high' })).toBe('Sorted CM-1106: junk (cold_pitch), high confidence; 3 details removed first.');
  });

  it('never sorts a message too long to have been read whole', async () => {
    const model = { run: vi.fn() };
    expect(await sortEmail({ model, task, snapshot, body: 'x'.repeat(sortReadChars) })).toEqual({ state: 'unread' });
    expect(model.run).not.toHaveBeenCalled();
  });

  it('says why there is no answer, and lets the scheduler retry a passing failure', async () => {
    expect(await sortEmail({ model: { run: async () => ({ outcome: 'budget_exhausted' }) }, task, snapshot, body: pitch })).toEqual({ state: 'budget' });
    expect(await sortEmail({ model: { run: async () => ({ outcome: 'refused' }) }, task, snapshot, body: pitch })).toEqual({ state: 'refused' });
    const transient = Object.assign(new Error('overloaded'), { code: 'ai_overloaded', transient: true });
    await expect(sortEmail({ model: { run: async () => { throw transient; } }, task, snapshot, body: pitch })).rejects.toBe(transient);
    expect(await sortEmail({ model: { run: async () => { throw transient; } }, task: { ...task, attempts: 3 }, snapshot, body: pitch })).toEqual({ state: 'unavailable', reason: 'ai_overloaded' });
    expect(await sortEmail({ model: { run: async () => { throw new Error('bug with text'); } }, task, snapshot, body: pitch })).toEqual({ state: 'unavailable', reason: 'ai_error' });
  });
});
