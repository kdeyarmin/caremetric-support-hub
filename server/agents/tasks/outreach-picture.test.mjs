import { describe, expect, it } from 'vitest';
import { composeOutreach } from './outreach-picture.mjs';

describe('the state launches in the end-of-day summary', () => {
  it('asks the owner only to launch a ready state, restart a stopped one, or hold Hunter when people are bouncing', () => {
    const picture = composeOutreach([
      { state: 'TX', status: 'launched', leads: 105, hunterCredits: 400, creditsSaved: 0, found: 129, inCampaign: 105, bounced: 2 },
      { state: 'FL', status: 'ready', leads: 88, hunterCredits: 220, creditsSaved: 12, found: 88, inCampaign: 0, bounced: 0 },
      { state: 'NC', status: 'building', leads: 0, hunterCredits: 40, creditsSaved: 9, found: 30, inCampaign: 0, bounced: 0 },
      { state: 'OH', status: 'cancelled' },
    ]);
    expect(picture.needs.map(([, text]) => text)).toEqual([
      'Florida is ready (88 people). Open State launches and click Launch. Nothing is sent until you do.',
    ]);
    expect(picture.body).toContain('Texas is sending: 105 people in the campaigns, 2 bounced, 400 Hunter credits, 0 from the facilities\' own sites.');
    expect(picture.body).toContain('North Carolina is being built: 30 people found so far, 40 Hunter credits, 9 from the facilities\' own sites. The team is doing this.');
    expect(picture.body).not.toContain('Ohio');
  });

  it('names a state whose people are bouncing at the pause line, and says nothing when no state is open', () => {
    const hot = composeOutreach([{ state: 'CA', status: 'launched', inCampaign: 40, bounced: 3, hunterCredits: 193, creditsSaved: 0 }], { pausePercent: 5 });
    expect(hot.needs[0][1]).toContain('3 of 40 people');
    expect(hot.needs[0][1]).toContain('Do not raise Most Hunter searches');
    expect(composeOutreach([])).toBeNull();
    expect(composeOutreach(null)).toBeNull();
  });
});
