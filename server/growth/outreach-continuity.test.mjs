import { describe, it, expect } from 'vitest';
import { safePreviousOutreach } from './outreach-continuity.mjs';
describe('bounded prior outreach context', () => {
  it('reconstructs only the closed metadata and discards every extra field', () => {
    expect(safePreviousOutreach({ previouslySent:true, plannedFocus:'territory', subject:'secret', body:'https://example.test/token', recipient:'somebody@example.test' }))
      .toEqual({ previouslySent:true, plannedFocus:'territory' });
    expect(safePreviousOutreach({ previouslySent:true, plannedFocus:'https://example.test/token' }))
      .toEqual({ previouslySent:true, plannedFocus:'unknown' });
  });
  it('does not turn arbitrary data or an unconfirmed send into history', () => {
    for (const value of [null, [], 'sent', {}, {previouslySent:false}, {previouslySent:'true'}, {plannedFocus:'territory'}]) expect(safePreviousOutreach(value)).toBeNull();
  });
});
