import { describe, expect, it, vi } from 'vitest';
import { guideLibrary, intelHelpGuides } from './knowledge.mjs';

const rows = [
  { kind: 'article', title: 'Export the staff roster', summary: 'Download the roster for a month.', body_markdown: 'Open Reports and select Export.' },
  { kind: 'article', title: 'Reset a password', summary: 'Reset your sign-in password.', body_markdown: 'Choose Forgot password on the sign-in page.' },
  { kind: 'article', title: 'Export the staff roster', summary: 'Download the roster for a month.', body_markdown: 'A duplicate placement of the same article.' },
  { kind: 'video', title: 'Roster export video', summary: 'Watch the roster export.', body_markdown: '' },
  { kind: 'course', title: 'Roster export course', summary: 'Learn about roster export.', body_markdown: '' },
  { kind: 'article', title: '   ', summary: 'Nameless', body_markdown: 'x' },
  { kind: 'article', title: 'Long article about rosters', summary: 'roster '.repeat(200), body_markdown: `Roster steps. ${'word '.repeat(1000)}` },
  null,
];

const library = (over = {}) => {
  let clock = 1_000_000;
  const load = vi.fn(async () => rows);
  const logs = [];
  const instance = guideLibrary({ load, now: () => clock, log: line => logs.push(line), ...over });
  return { instance, load, logs, advance: ms => { clock += ms; } };
};

describe('the published guides', () => {
  it('offers the best matching articles for a question, never a video or a course, and only once each', async () => {
    const { instance } = library();
    const top = await instance.top('How do I export the staff roster for last month?');
    expect(top.map(guide => guide.title)).toEqual(['Export the staff roster', 'Long article about rosters']);
    expect(top[0]).toEqual({ title: 'Export the staff roster', summary: 'Download the roster for a month.', body: 'Open Reports and select Export.' });
    expect((await instance.top('How can I reset my password?')).map(guide => guide.title)).toEqual(['Reset a password']);
  });

  it('clips each article so a request has a known size', async () => {
    const { instance } = library();
    const [, long] = await instance.top('How do I export the staff roster for last month?');
    expect(long.summary.length).toBeLessThanOrEqual(401);
    expect(long.body.length).toBeLessThanOrEqual(2001);
    expect(long.summary.endsWith('…')).toBe(true);
    expect(long.body).toContain('Roster steps.');
  });

  it('matches a question on its three-letter words, as whole words', async () => {
    const short = [
      { kind: 'article', title: 'Send the MAR by fax', summary: 'Fax a medication record to a pharmacy.', body_markdown: 'Open the MAR and choose Fax.' },
      { kind: 'article', title: 'Export a report as a PDF or a CSV', summary: 'Download any report.', body_markdown: 'Choose PDF or CSV.' },
      { kind: 'article', title: 'Sign in to the catalog', summary: 'Use your login.', body_markdown: 'Logins are per person. Remarks go in the notes.' },
    ];
    const { instance } = library({ load: vi.fn(async () => short) });
    // Until December 2, 2026 no word of this question counted, so it matched no guide and was left for a person.
    expect((await instance.top('How do I fax the MAR?')).map(item => item.title)).toEqual(['Send the MAR by fax']);
    expect((await instance.top('Can I get a CSV?')).map(item => item.title)).toEqual(['Export a report as a PDF or a CSV']);
    // Whole words only: "log" is not "login" or "catalog", and "mar" is not "remarks".
    expect(await instance.top('Where is the log?')).toEqual([]);
    expect((await instance.top('mar')).map(item => item.title)).toEqual(['Send the MAR by fax']);
    // Words that say nothing about the subject still match nothing.
    expect(await instance.top('How can you get the new one for our use?')).toEqual([]);
  });

  it('offers nothing when no article shares words with the question', async () => {
    const { instance } = library();
    expect(await instance.top('Zebra xylophone quantum')).toEqual([]);
    expect(await instance.top('')).toEqual([]);
    expect(await instance.top(undefined)).toEqual([]);
  });

  it('reads the list once for ten minutes, at once for simultaneous questions, and again afterwards', async () => {
    const { instance, load, advance } = library();
    await Promise.all([instance.top('export roster'), instance.top('reset password'), instance.top('export roster')]);
    expect(load).toHaveBeenCalledTimes(1);
    advance(599_000);
    await instance.top('export roster');
    expect(load).toHaveBeenCalledTimes(1);
    advance(2_000);
    await instance.top('export roster');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good list when a read fails, tries again in a minute and logs only that it failed', async () => {
    const { instance, load, logs, advance } = library();
    await instance.top('export roster');
    load.mockRejectedValue(new Error('database says Pat Example'));
    advance(601_000);
    expect((await instance.top('export roster')).map(guide => guide.title)).toContain('Export the staff roster');
    expect(logs).toEqual([JSON.stringify({ event: 'hub_agent_guides_unavailable', kept: 3 })]);
    expect(load).toHaveBeenCalledTimes(2);
    await instance.top('export roster');
    expect(load).toHaveBeenCalledTimes(2);
    advance(61_000);
    await instance.top('export roster');
    expect(load).toHaveBeenCalledTimes(3);
    expect(logs.join()).not.toContain('Pat Example');
  });

  it('offers nothing, without failing, when the list was never readable or is not a list', async () => {
    const never = library();
    never.load.mockRejectedValue(new Error('down'));
    expect(await never.instance.top('export roster')).toEqual([]);
    const odd = library();
    odd.load.mockResolvedValue({ not: 'a list' });
    expect(await odd.instance.top('export roster')).toEqual([]);
  });
});

it('retrieves a late answer from the correct product and retains its revision',async()=>{
 const instance=guideLibrary({load:async()=>[
  {id:'a',revision_no:2,kind:'article',title:'Getting started',summary:'Welcome',body_markdown:'Introduction. '.repeat(300)+'Export the roster using Reports.',product_slugs:['carebase']},
  {id:'b',revision_no:1,kind:'article',title:'Export roster',summary:'Intel only',body_markdown:'A different procedure.',product_slugs:['caremetric-intel']},
 ]});
 const results=await instance.top('export the roster',{productSlug:'carebase'});
 expect(results).toHaveLength(1);expect(results[0]).toMatchObject({sourceId:'a',revision:2});expect(results[0].body).toContain('Export the roster');
 expect(await instance.top('export roster',{productSlug:'breathe'})).toEqual([]);
});
it('expires cached evidence after the maximum stale interval despite repeated refresh failures',async()=>{
 const h=library({maxStaleMs:700000});await h.instance.top('roster');h.load.mockRejectedValue(new Error('offline'));h.advance(701000);
 expect(await h.instance.top('roster')).toEqual([]);
});

describe('Intel\'s Help in the guide search', () => {
  const help = { sections: [{ id: 'accounts', title: 'Accounts', topics: [
    { heading: 'Merge two accounts', summary: 'Keep one account and move the other\'s history to it.', text: 'Open the account, choose Merge and pick the duplicate.' },
    { heading: 'Claim an account', text: 'Press Claim on an unclaimed account.' }] }] };

  it('adds Intel\'s topics as Intel guides with no link, read at most every six hours, keeping them when a read fails', async () => {
    let clock = 0;
    const feed = { configured: true, helpTopics: vi.fn(async () => help) };
    const logs = [];
    const extra = intelHelpGuides(feed, { now: () => clock, log: line => logs.push(line) });
    const library = guideLibrary({ load: async () => rows, loadExtra: extra, now: () => clock });
    const found = await library.top('How do I merge duplicate accounts?', { productSlug: 'caremetric-intel' });
    expect(found[0]).toMatchObject({ title: 'Merge two accounts', summary: 'Keep one account and move the other\'s history to it.' });
    expect(found[0]).not.toHaveProperty('url');
    // Another product's conversation does not read Intel's Help.
    expect(await library.top('How do I merge duplicate accounts?', { productSlug: 'carebase' })).toEqual([]);
    clock += 3_600_000;
    await extra();
    expect(feed.helpTopics).toHaveBeenCalledTimes(1);
    clock += 6 * 3_600_000;
    feed.helpTopics.mockRejectedValueOnce(Object.assign(new Error('down'), { code: 'feed_unavailable' }));
    expect((await extra()).map(guide => guide.title)).toEqual(['Merge two accounts', 'Claim an account']);
    expect(logs.some(line => line.includes('hub_agent_intel_help_unavailable'))).toBe(true);
  });

  it('reads nothing while the feed is not configured, and a failing Intel read never drops the Hub\'s own guides', async () => {
    const off = { configured: false, helpTopics: vi.fn() };
    expect(await intelHelpGuides(off)()).toEqual([]);
    expect(off.helpTopics).not.toHaveBeenCalled();
    const library = guideLibrary({ load: async () => rows, loadExtra: async () => { throw new Error('down'); } });
    expect((await library.top('How do I export the staff roster?')).map(guide => guide.title)).toContain('Export the staff roster');
  });
});
