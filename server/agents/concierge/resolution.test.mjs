import { describe, expect, it } from 'vitest';
import { routineNoAction, ownerException } from './resolution.mjs';

const input = { snapshot: { channel: 'email', senderVerified: true, sender: { machine: true }, subject: 'Automatic reply: Hello' },
  body: 'I am currently out of the office.', category: 'auto_reply', reasons: ['auto_reply'], flagged: false, unread: false };

describe('resolution-first safeguards', () => {
  it('disposes only of an authenticated, clearly automatic and routine notice', () => {
    expect(routineNoAction(input)).toBe(true);
    for (const patch of [
      { snapshot: { ...input.snapshot, senderVerified: null } },
      { snapshot: { ...input.snapshot, senderVerified: false } },
      { snapshot: { ...input.snapshot, sender: { machine: false } } },
      { snapshot: { ...input.snapshot, subject: 'Delivery failure: invoice' } },
      { body: 'Please confirm the account.' }, { body: 'Action required: payment failed.' },
      { reasons: ['bounce'] }, { category: 'billing' }, { flagged: true }, { unread: true },
    ]) expect(routineNoAction({ ...input, ...patch })).toBe(false);
  });
  it('explains a required review without claiming delivery or exposing message text', () => {
    expect(ownerException({ reply: 'proposed', channel: 'email', senderVerified: null })).toContain('not been verified');
    expect(ownerException({ reply: 'acknowledgment_approved', draft: 'no_guides' })).toContain('not a resolution');
    expect(ownerException({ reply: 'machine_sender' })).toContain('business notice');
  });
});
