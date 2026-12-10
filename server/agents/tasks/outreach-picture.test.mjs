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

  // The end-of-day email of December 9 listed Pennsylvania three times (one line a batch, the November batch as 0 people) and said every
  // state "is sending" after the owner paused every campaign in Instantly that afternoon.
  it('gives each state one line, says when its campaigns are paused in Instantly, and does not ask to resume what the owner stopped', () => {
    const a = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const rows = [
      { state: 'NC', status: 'launched', inCampaign: 70, bounced: 2, hunterCredits: 270, creditsSaved: 0, campaignIds: [a(1), a(2)], tracked: true },
      { state: 'PA', status: 'launched', inCampaign: 5, bounced: 0, hunterCredits: 4, creditsSaved: 0, campaignIds: [a(3)], tracked: true },
      { state: 'PA', status: 'ready', leads: 7, waitingLeads: 1, autoStart: true, autoWaiting: 'paused', hunterCredits: 48, creditsSaved: 0, campaignIds: [a(4)], tracked: true },
      { state: 'TX', status: 'launched', inCampaign: 295, bounced: 2, hunterCredits: 1295, creditsSaved: 5, campaignIds: [a(5), a(6)], tracked: true },
      { state: 'PA', status: 'launched', leads: 573, inCampaign: 0, bounced: 0, hunterCredits: null, campaignIds: [a(7), a(8)], tracked: false },
    ];
    const paused = { status: 2, bounced: 0 };
    const campaigns = { [a(1)]: { status: 1 }, [a(2)]: { status: 2 }, [a(3)]: paused, [a(4)]: paused, [a(5)]: { status: 3 }, [a(6)]: { status: 3 },
      [a(7)]: { status: 2, bounced: 6 }, [a(8)]: { status: -2, bounced: 1 } };
    const picture = composeOutreach(rows, { campaigns });
    expect(picture.body.split('\n')).toEqual([
      'State launches:',
      '- North Carolina is sending: 70 people in the campaigns, 2 bounced, 270 Hunter credits, 0 from the facilities\' own sites. 1 of its 2 campaigns is paused in Instantly.',
      '- Pennsylvania is paused in Instantly: 578 people in the campaigns, 7 bounced, 4 Hunter credits, 0 from the facilities\' own sites, in 2 batches. Nothing more goes out until its campaigns are resumed.',
      '- Pennsylvania\'s next batch is built (1 person, 48 Hunter credits, 0 from the facilities\' own sites) and waits while the state\'s campaigns are paused in Instantly; it starts on its own once they are resumed.',
      '- Texas has sent every step of its campaigns: 295 people in the campaigns, 2 bounced, 1295 Hunter credits, 5 from the facilities\' own sites.',
    ]);
    expect(picture.needs).toEqual([]);
    // Without Instantly's figures the block says what the Hub recorded, and a paused campaign it cannot see still asks.
    const unread = composeOutreach(rows);
    expect(unread.body).toContain('- Pennsylvania is sending: 578 people in the campaigns, 0 bounced, 4 Hunter credits, 0 from the facilities\' own sites, in 2 batches.');
    expect(unread.needs.map(([, text]) => text)).toEqual([
      'Pennsylvania\'s next batch (1 person) starts on its own once none of the state\'s campaigns is paused in Instantly (resume it on State launches). To start it now, open State launches and click Launch.',
    ]);
    // One campaign paused, not the owner's whole stop: the batch still asks.
    const one = composeOutreach(rows, { campaigns: { ...campaigns, [a(7)]: { status: 1 } } });
    expect(one.needs).toHaveLength(1);
    expect(one.body).toContain('Pennsylvania is sending: 578 people in the campaigns, 1 bounced');
    expect(one.body).toContain('3 of its 4 campaigns are paused in Instantly.');
  });

  it('names a state whose people are bouncing at the pause line, and says nothing when no state is open', () => {
    const hot = composeOutreach([{ state: 'CA', status: 'launched', inCampaign: 40, bounced: 3, hunterCredits: 193, creditsSaved: 0 }], { pausePercent: 5 });
    expect(hot.needs[0][1]).toContain('3 of 40 people');
    expect(hot.needs[0][1]).toContain('Do not raise Most Hunter searches');
    expect(composeOutreach([])).toBeNull();
    expect(composeOutreach(null)).toBeNull();
  });
});
