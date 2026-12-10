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

  // Owner, 2026-12-09: "Auto for launched states". A later batch in a state he already launched starts on its own; he is asked only
  // about one that waits, and told what it waits for.
  it('asks nothing about a later batch that starts on its own, and names what holds one back', () => {
    const starting = composeOutreach([{ state: 'PA', status: 'ready', leads: 610, waitingLeads: 37, autoStart: true, autoWaiting: null, hunterCredits: 12, creditsSaved: 3 }]);
    expect(starting.needs).toEqual([]);
    expect(starting.body).toContain('Pennsylvania\'s next batch is built (37 people, 12 Hunter credits, 3 from the facilities\' own sites) and starts sending on its own within ten minutes.');
    const held = composeOutreach([{ state: 'PA', status: 'ready', leads: 610, waitingLeads: 1, autoStart: true, autoWaiting: 'paused' }]);
    expect(held.needs.map(([, text]) => text)).toEqual([
      'Pennsylvania\'s next batch (1 person) starts on its own once none of the state\'s campaigns is paused in Instantly (resume it on State launches). To start it now, open State launches and click Launch.',
    ]);
    expect(held.body).toContain('and starts on its own once none of the state\'s campaigns is paused');
    // A mailbox still warming clears on its own: the owner is told, not asked.
    const warming = composeOutreach([{ state: 'PA', status: 'ready', leads: 610, waitingLeads: 1, autoStart: true, autoWaiting: 'mailboxes' }]);
    expect(warming.needs).toEqual([]);
    expect(warming.body).toContain('starts on its own once every sending mailbox has finished its warm-up');
    // A new state still waits for the Launch click, whatever the database says about others.
    expect(composeOutreach([{ state: 'GA', status: 'ready', leads: 40, autoStart: false }]).needs[0][1]).toContain('Open State launches and click Launch. Nothing is sent until you do.');
  });

  it('names a state whose people are bouncing at the pause line, and says nothing when no state is open', () => {
    const hot = composeOutreach([{ state: 'CA', status: 'launched', inCampaign: 40, bounced: 3, hunterCredits: 193, creditsSaved: 0 }], { pausePercent: 5 });
    expect(hot.needs[0][1]).toContain('3 of 40 people');
    expect(hot.needs[0][1]).toContain('Do not raise Most Hunter searches');
    expect(composeOutreach([])).toBeNull();
    expect(composeOutreach(null)).toBeNull();
  });
});
