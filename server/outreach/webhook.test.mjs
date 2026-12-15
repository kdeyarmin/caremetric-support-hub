import { describe, expect, it, vi } from 'vitest';
import { classifyReply, keyMatches, ownWords, plainYes, readEvent, replyKey, reportProblem, reportRetryMinutes, sendCountyReport, webhookKeyFor } from './webhook.mjs';
import { campaignBody, instantlyClient, leadFor, providerRouting } from './instantly.mjs';

describe('what a reply says', () => {
  it('reads only the sender\'s own words', () => {
    expect(ownWords('Yes please\n\nOn Tue, Dec 1, 2026 at 9:00 AM Kevin wrote:\n> Want a free report? Just reply "no thanks"')).toBe('Yes please');
    expect(ownWords('Sure!\n-----Original Message-----\nFrom: Kevin')).toBe('Sure!');
  });

  it('tells a yes from a no and from everything else', () => {
    for (const text of ['Yes', 'yes please!', 'Sure, send it', 'Please send', 'ok', 'Yes, I would like the Hamilton report']) expect(classifyReply(text), text).toBe('yes');
    for (const text of ['No thanks', 'not interested', 'Please remove me from your list', 'Unsubscribe', 'STOP', 'no']) expect(classifyReply(text), text).toBe('no');
    for (const text of ['Who are you?', 'Yes but not now', 'Can we talk next week?', '', 'Call me']) expect(classifyReply(text), text).toBe('other');
    for (const text of ['I am out of the office until Monday', 'Automatic reply: thank you for your email', 'Jane is no longer with the company',
      // December 8, 2026: a retirement notice was listed as waiting for the owner's answer twice a day.
      'Hello,\nAs of March 2025 Jane Smith retired from Valley Home. If you are reaching out to this email as a main contact please visit our website to update your contact appropriately.',
      'Bob no longer works at Arcadia Manor.', 'Our administrator has retired; please update your records.']) expect(classifyReply(text), text).toBe('auto');
    // A question that only mentions retirement is not a notice.
    for (const text of ['Do you work with retired nurses?', 'Is this for retirement communities too?']) expect(classifyReply(text), text).toBe('other');
    // A quoted "no thanks" from the email itself is never the sender's answer.
    expect(classifyReply('What does it cost?\n\nOn Mon Kevin wrote:\n> Not a fit? Reply "no thanks"')).toBe('other');
  });

  // Codex on #333: "Yes, please send Franklin County instead" is a yes, but not to the county on file.
  it('tells a bare yes from a yes that asks for something else', () => {
    for (const text of ['Yes', 'yes please!', 'Sure, send it', 'Please send', 'ok', 'Yes please, send it.', 'Sure thing, thanks!', "Yes, I'd love the report. Thank you",
      'Yes please\n\nOn Mon Kevin wrote:\n> Want the Franklin County report?']) expect(plainYes(text), text).toBe(true);
    for (const text of ['Yes, please send Franklin County instead', 'Yes, I would like the Hamilton report', 'yes but for our other location',
      'Sure, can you send it to my assistant?', 'No thanks', 'Who are you?', '']) expect(plainYes(text), text).toBe(false);
  });

  // Review of the free reports, December 15, 2026: most people sign their replies, and a signed "yes" was never read as a bare one.
  it('reads a yes over a greeting, a sign-off and a signature as a bare yes, and not one that asks for more', () => {
    // The signature may carry the sender's own address.
    expect(plainYes('Yes please\n\nThanks,\nJane Smith, RN\nAdministrator\nSunrise Manor\n123 Main St, Altoona, PA 16601\n814-555-0100\njane@sunrise.example.org',
      { sender: 'Jane@Sunrise.example.org' })).toBe(true);
    for (const text of [
      'Yes please\n\nThanks,\nJane Smith, RN\nAdministrator\nSunrise Manor\n123 Main St, Altoona, PA 16601\n814-555-0100',
      'Yes please\n\nJane Smith, RN, BSN | Director of Nursing\nValley View Rehabilitation Center\nP: (814) 555-0100 | www.valleyview.example.org',
      'Hi Kevin,\n\nYes please!\n\nBest regards,\nJane',
      'Hi Kevin, yes please.\nJane Smith | Executive Director',
      'Sure, send it\n--\nJane Smith\nCONFIDENTIALITY NOTICE: This email is not intended for anyone else. Do not forward it.',
      'Yes\n\nSent from my iPhone',
      'Yes please\n\nJane Smith\n\nOn Mon Kevin wrote:\n> Want the Blair County report?',
    ]) expect(plainYes(text), text).toBe(true);
    for (const text of [
      'Yes please\nFranklin County instead',
      'Yes please\n\nfor our Altoona office too\nJane',
      'Yes please\n\nCan you send it to my assistant?\nJane',
      'Hi Kevin,\n\nWho are you?\n\nJane',
      // Codex on #495: only what reads as a signature is set aside.
      'Yes please\nJust Allegheny please',
      'Yes please\nUse jane@example.com',
      'Yes please\n\nThanks,\nJane Smith\nother.person@example.org',
      'Yes please\nAllegheny',
      'Yes please\nWestmoreland County',
      // An opt-out anywhere in the sender's words wins.
      'Yes please\n\nJane Smith\nTo unsubscribe from our mailings, reply STOP',
    ]) expect(plainYes(text), text).toBe(false);
    expect(readEvent({ event_type: 'reply_received', lead_email: 'jane@valley.org',
      reply_text: 'Yes please\n\nJane Smith\nAdministrator\nThis email is confidential and not intended for anyone else.' }))
      .toMatchObject({ answer: 'yes', plainYes: true });
    // Instantly's lead address is the sender a signature may carry.
    expect(readEvent({ event_type: 'reply_received', lead_email: 'Jane@Valley.org', reply_text: 'Yes please\n\nJane Smith\njane@valley.org' }))
      .toMatchObject({ plainYes: true });
    expect(readEvent({ event_type: 'reply_received', lead_email: 'jane@valley.org', reply_text: 'Yes please\n\nJane Smith\nmark@valley.org' }))
      .toMatchObject({ plainYes: false });
  });

  it('reads Instantly\'s events the Hub acts on, and leaves the rest', () => {
    const campaign = '01a22025-ddd5-70e2-97ec-decc9bca9484';
    expect(readEvent({ event_type: 'reply_received', lead_email: 'Jane@Valley.org', campaign_id: campaign, reply_text: 'Yes please' }))
      .toMatchObject({ kind: 'reply', email: 'jane@valley.org', campaign, answer: 'yes', plainYes: true });
    expect(readEvent({ event_type: 'reply_received', lead_email: 'jane@valley.org', reply_text: 'Yes, but send Franklin County' })).toMatchObject({ answer: 'yes', plainYes: false });
    expect(readEvent({ event_type: 'reply_received', lead_email: 'jane@valley.org', reply_text_snippet: 'no thanks' })).toMatchObject({ answer: 'no', campaign: null });
    expect(readEvent({ event_type: 'lead_unsubscribed', lead_email: 'jane@valley.org' })).toMatchObject({ kind: 'opted_out' });
    expect(readEvent({ event_type: 'lead_not_interested', lead_email: 'jane@valley.org' })).toMatchObject({ kind: 'opted_out' });
    expect(readEvent({ event_type: 'email_bounced', lead_email: 'jane@valley.org' })).toMatchObject({ kind: 'bounced' });
    expect(readEvent({ event_type: 'email_sent', lead_email: 'jane@valley.org' })).toBeNull();
    expect(readEvent({ event_type: 'lead_out_of_office', lead_email: 'jane@valley.org' })).toBeNull();
    expect(readEvent({ event_type: 'reply_received', lead_email: 'not an address' })).toBeNull();
    expect(readEvent([])).toBeNull();
  });

  it('keeps the reply\'s time and Instantly\'s own thread link, and keys each reply apart', () => {
    const base = { event_type: 'reply_received', lead_email: 'jane@valley.org', campaign_id: '01a22025-ddd5-70e2-97ec-decc9bca9484', reply_text: 'What does it cost?' };
    const item = readEvent({ ...base, timestamp: '2026-12-01T15:04:00Z', unibox_url: 'https://app.instantly.ai/app/unibox?thread=1' });
    expect(item).toMatchObject({ at: '2026-12-01T15:04:00.000Z', unibox: 'https://app.instantly.ai/app/unibox?thread=1' });
    expect(readEvent({ ...base, unibox_url: 'https://app.instantly.ai.evil.example/x', timestamp: 'soon' })).toMatchObject({ at: null, unibox: null });
    expect(replyKey(item)).toMatch(/^[a-f0-9]{24}$/);
    expect(replyKey(readEvent({ ...base, timestamp: '2026-12-01T15:04:00Z' }))).toBe(replyKey(item));
    expect(replyKey(readEvent({ ...base, timestamp: '2026-12-02T09:00:00Z', reply_text: 'And a contract?' }))).not.toBe(replyKey(item));
  });

  it('checks the key Instantly carries, made from the growth signing key', () => {
    const key = webhookKeyFor('s'.repeat(40));
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(webhookKeyFor('short')).toBeNull();
    expect(keyMatches(key, key)).toBe(true);
    expect(keyMatches(`${key.slice(0, -1)}0`, key)).toBe(key.endsWith('0'));
    expect(keyMatches(undefined, key)).toBe(false);
  });

  it('asks Intel for the county report as the Pennsylvania workflows do', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, body: null }));
    expect(await sendCountyReport({ state: 'OH', countyFips: '39061', email: 'jane@valley.org', utmCampaign: 'oh-snf', fetchImpl })).toEqual({ sent: true });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://www.caremetricintel.com/api/public/county-report');
    expect(JSON.parse(init.body)).toEqual({ state: 'OH', county_fips: '39061', email: 'jane@valley.org',
      attribution: { utmSource: 'cold-email', utmMedium: 'email', utmCampaign: 'oh-snf', utmContent: 'reply-yes' } });
    expect(await sendCountyReport({ state: 'OH', countyFips: null, email: 'x@y.org', fetchImpl })).toEqual({ sent: false, why: 'no_county' });
  });

  it('asks through Intel\'s signed route when the feed is set up, and falls back to the public form only while that route is missing', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, body: null }));
    const signed = { countyReport: vi.fn(async () => ({ sent: true })) };
    expect(await sendCountyReport({ state: 'OH', countyFips: '39061', email: 'jane@valley.org', utmCampaign: 'oh-snf', fetchImpl, feed: signed })).toEqual({ sent: true });
    expect(signed.countyReport).toHaveBeenCalledWith(expect.objectContaining({ state: 'OH', countyFips: '39061', email: 'jane@valley.org',
      attribution: { utmSource: 'cold-email', utmMedium: 'email', utmCampaign: 'oh-snf', utmContent: 'reply-yes' } }));
    expect(fetchImpl).not.toHaveBeenCalled();
    const refused = { countyReport: vi.fn(async () => ({ sent: false, why: 'status_429' })) };
    expect(await sendCountyReport({ state: 'OH', countyFips: '39061', email: 'jane@valley.org', utmCampaign: 'oh-snf', fetchImpl, feed: refused })).toEqual({ sent: false, why: 'status_429' });
    expect(fetchImpl).not.toHaveBeenCalled();
    const missing = { countyReport: vi.fn(async () => ({ missing: true })) };
    expect(await sendCountyReport({ state: 'OH', countyFips: '39061', email: 'jane@valley.org', utmCampaign: 'oh-snf', fetchImpl, feed: missing })).toEqual({ sent: true });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://www.caremetricintel.com/api/public/county-report');
  });
});

describe('Instantly', () => {
  it('builds a draft campaign as Pennsylvania\'s were set up', () => {
    const body = campaignBody({ name: 'Ohio – Skilled nursing administrators', sequences: [{ steps: [] }], senders: ['kevin@getcaremetricintel.com'], dailyLimit: 30, timezone: 'America/Detroit' });
    // Opens are not tracked unless the owner turns the setting on (Outlook junked these emails, December 2026).
    expect(body).toMatchObject({ email_list: ['kevin@getcaremetricintel.com'], daily_limit: 30, email_gap: 10, stop_on_reply: true, open_tracking: false, link_tracking: false, text_only: false });
    expect(campaignBody({ name: 'Tracked', sequences: [], senders: ['kevin@getcaremetricintel.com'], openTracking: true }).open_tracking).toBe(true);
    // Google mailboxes never write to Microsoft recipients; a mailbox that is neither Google nor Microsoft takes Microsoft's. Provider
    // Matching must be on for the rules to count, and only the "do_not_send" rule keeps a Google mailbox off a Microsoft recipient
    // when the campaign has no other mailbox (December 10, 2026: follow-ups went from Google mailboxes to Microsoft recipients).
    expect(body.match_lead_esp).toBe(true);
    expect(body.provider_routing_rules).toEqual([
      { action: 'do_not_send', sender_esp: ['google'], recipient_esp: ['outlook'] },
      { action: 'send', sender_esp: ['google'], recipient_esp: ['google', 'other'] },
      { action: 'send', sender_esp: ['other'], recipient_esp: ['outlook'] },
    ]);
    expect(providerRouting()).not.toBe(providerRouting());
    expect(body.campaign_schedule.schedules[0]).toEqual({ name: 'Weekdays', timing: { from: '08:00', to: '16:00' },
      days: { 0: false, 1: true, 2: true, 3: true, 4: true, 5: true, 6: false }, timezone: 'America/Detroit' });
  });

  it('fills the copy\'s variables from each person', () => {
    expect(leadFor({ email: 'jane@valley.org', firstName: 'Jane', lastName: 'Doe', name: 'Valley Hospice', segment: 'agency', county: 'Summit', setting: 'hospice',
      ccn: '361001', title: 'Owner', domain: 'valley.org' }, { state: 'OH' })).toEqual({ email: 'jane@valley.org', first_name: 'Jane', last_name: 'Doe', company_name: 'Valley Hospice',
      website: 'https://valley.org', custom_variables: { county: 'Summit', place: 'Summit County', state: 'OH', setting: 'hospice', ccn: '361001', title: 'Owner', facility: 'Valley Hospice', report_path: '', county_fact: '',
        // Every lead starts on its county report offer, as the email offered it before (report-offer.mjs).
        report_url: 'https://www.caremetricintel.com/county-report', report_tail: '.',
        report_lead: 'Want a free Summit County report? It shows the hospitals residents use most, the physicians who see the most Medicare patients, and the county\'s largest agencies, hospices and nursing homes. Just reply "yes" and I\'ll send it, or' } });
    expect(leadFor({ email: 'lee@arcadia.com', name: 'Edith Lane', chainName: 'Arcadia Care', segment: 'chain' }).company_name).toBe('Arcadia Care');
    expect(leadFor({ email: 'jane@valley.org', county: 'Summit' }, { state: 'OH', countyFact: 'Summit County has 9,800 Medicare beneficiaries aged 85 and over.' }).custom_variables.county_fact)
      .toBe('Summit County has 9,800 Medicare beneficiaries aged 85 and over.');
    // A parish is named whole ({{place}}), and keeps its bare word for the campaigns built before December 15, 2026 ("{{county}} County").
    const parish = leadFor({ email: 'ann@river.org', name: 'River Home Health', segment: 'agency', county: 'Orleans', setting: 'home_health' },
      { state: 'LA', place: 'Orleans Parish' }).custom_variables;
    expect(parish).toMatchObject({ county: 'Orleans', place: 'Orleans Parish' });
    expect(parish.report_lead).toMatch(/^Want a free Orleans Parish report\?/);
    expect(leadFor({ email: 'no@county.org' }).custom_variables.place).toBe('');
  });

  it('sends the key as a bearer header and reads Instantly\'s answers', async () => {
    const fetchImpl = vi.fn(async (url, init) => ({ ok: true, status: 200, text: async () => JSON.stringify(String(url).endsWith('/campaigns') ? { id: '01a22025-ddd5-70e2-97ec-decc9bca9484', name: 'x' }
      : { leads_uploaded: 1, remaining_in_plan: 400, created_leads: [{ email: 'Jane@Valley.org' }] }) }));
    const client = instantlyClient({ apiKey: 'inst-key', fetchImpl });
    expect(await client.createCampaign({ name: 'x' })).toEqual({ id: '01a22025-ddd5-70e2-97ec-decc9bca9484', name: 'x' });
    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe('Bearer inst-key');
    expect(String(fetchImpl.mock.calls[0][0])).not.toContain('inst-key');
    expect(await client.addLeads('01a22025-ddd5-70e2-97ec-decc9bca9484', [{ email: 'jane@valley.org' }, { email: 'old@valley.org' }]))
      .toEqual({ uploaded: 1, skipped: 1, remaining: 400, created: ['jane@valley.org'] });
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toMatchObject({ campaign_id: '01a22025-ddd5-70e2-97ec-decc9bca9484', skip_if_in_workspace: true });
    const refused = instantlyClient({ apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 401, text: async () => '{"message":"Invalid API key"}' }) });
    await expect(refused.activate('01a22025-ddd5-70e2-97ec-decc9bca9484')).rejects.toMatchObject({ code: 'instantly_refused' });
    await expect(instantlyClient({ apiKey: '' }).webhooks()).rejects.toMatchObject({ code: 'instantly_not_configured' });
  });

  it('reads a page of the Unibox with Instantly\'s own filters', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ items: [{ id: 'e1' }], next_starting_after: 'e1' }) }));
    const client = instantlyClient({ apiKey: 'inst-key', fetchImpl });
    expect(await client.unibox({ email_type: 'received', min_timestamp_created: '2026-11-18T00:00:00.000Z', limit: 100, starting_after: undefined }))
      .toEqual({ items: [{ id: 'e1' }], next: 'e1' });
    const url = new URL(fetchImpl.mock.calls[0][0]);
    expect(url.pathname).toBe('/api/v2/emails');
    expect(Object.fromEntries(url.searchParams)).toEqual({ email_type: 'received', min_timestamp_created: '2026-11-18T00:00:00.000Z', limit: '100' });
    expect(fetchImpl.mock.calls[0][1].method).toBe('GET');
  });
});

describe('Instantly\'s figures for State launches', () => {
  const reply = body => vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }));
  it('reads every campaign\'s figures, counting people who replied', async () => {
    const fetchImpl = reply([{ campaign_id: '01a22025-ddd5-70e2-97ec-decc9bca9484', campaign_status: 1, leads_count: 272, contacted_count: 40, emails_sent_count: 41,
      reply_count: 5, reply_count_unique: 3, reply_count_automatic_unique: 1, bounced_count: 1, unsubscribed_count: 0, completed_count: 0 }, { campaign_id: 'not-a-campaign' }]);
    expect(await instantlyClient({ apiKey: 'k', fetchImpl }).analytics()).toEqual({ '01a22025-ddd5-70e2-97ec-decc9bca9484':
      { status: 1, leads: 272, contacted: 40, sent: 41, replies: 3, autoReplies: 1, bounced: 1, unsubscribed: 0, completed: 0, opens: null, openRate: null, name: '' } });
    expect(new URL(fetchImpl.mock.calls[0][0]).pathname).toBe('/api/v2/campaigns/analytics');
    expect(new URL(fetchImpl.mock.calls[0][0]).search).toBe('');
  });

  it('counts only the days asked for, and ignores anything that is not a day', async () => {
    const fetchImpl = reply([{ campaign_id: '01a22025-ddd5-70e2-97ec-decc9bca9484', campaign_name: 'PA chain', campaign_status: 1, emails_sent_count: 30, bounced_count: 2 }]);
    const client = instantlyClient({ apiKey: 'k', fetchImpl });
    expect((await client.analytics({ since: '2026-11-29', until: '2026-12-05' }))['01a22025-ddd5-70e2-97ec-decc9bca9484']).toMatchObject({ name: 'PA chain', sent: 30, bounced: 2, opens: null, openRate: null });
    const asked = new URL(fetchImpl.mock.calls[0][0]);
    expect([asked.searchParams.get('start_date'), asked.searchParams.get('end_date')]).toEqual(['2026-11-29', '2026-12-05']);
    await client.analytics({ since: '2026-11-29&x=1', until: null });
    expect(new URL(fetchImpl.mock.calls[1][0]).search).toBe('');
  });

  it('reads the sending mailboxes\' warm-up and health, and says which Instantly does not have', async () => {
    const fetchImpl = vi.fn(async url => ({ ok: true, status: 200, text: async () => JSON.stringify(String(url).includes('warmup-analytics')
      ? { aggregate_data: { 'kevin@getcaremetricintel.com': { health_score: 100 } } }
      : { items: [{ email: 'kevin@getcaremetricintel.com', status: 1, warmup_status: 1, timestamp_warmup_start: '2026-11-28T03:13:07.333Z', daily_limit: 30, stat_warmup_score: 0 }] }) }));
    expect(await instantlyClient({ apiKey: 'k', fetchImpl }).mailboxes(['Kevin@getcaremetricintel.com', 'gone@trycaremetricintel.com'])).toEqual([
      { email: 'kevin@getcaremetricintel.com', found: true, status: 1, warmup: true, warmupStartedAt: '2026-11-28T03:13:07.333Z', dailyLimit: 30, health: 100 },
      { email: 'gone@trycaremetricintel.com', found: false, status: null, warmup: false, warmupStartedAt: null, dailyLimit: null, health: null }]);
    expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({ emails: ['kevin@getcaremetricintel.com', 'gone@trycaremetricintel.com'] });
  });

  it('counts opens and their rate, and sets open tracking without sending anything else', async () => {
    const id = '01a22025-ddd5-70e2-97ec-decc9bca9484';
    const fetchImpl = vi.fn(async url => ({ ok: true, status: 200, text: async () => JSON.stringify(
      String(url).endsWith('/analytics') ? [{ campaign_id: id, emails_sent_count: 40, open_count: 8 }] : {}) }));
    const client = instantlyClient({ apiKey: 'k', fetchImpl });
    expect((await client.analytics())[id]).toMatchObject({ sent: 40, opens: 8, openRate: 20 });
    await client.setOpenTracking(id, true);
    const patch = fetchImpl.mock.calls.at(-1);
    expect(patch[1].method).toBe('PATCH');
    expect(JSON.parse(patch[1].body)).toEqual({ open_tracking: true });
    await expect(client.setOpenTracking('not-an-id', false)).rejects.toMatchObject({ code: 'instantly_invalid' });
  });

  it('pauses a campaign', async () => {
    const fetchImpl = reply({});
    await instantlyClient({ apiKey: 'k', fetchImpl }).pause('01a22025-ddd5-70e2-97ec-decc9bca9484');
    expect(String(fetchImpl.mock.calls[0][0])).toBe('https://api.instantly.ai/api/v2/campaigns/01a22025-ddd5-70e2-97ec-decc9bca9484/pause');
    expect(fetchImpl.mock.calls[0][1].method).toBe('POST');
  });
});

// Review of the free reports, December 15, 2026: every failed report was "send it from Intel", an opted-out address included.
describe('why Intel did not send a county report', () => {
  it('asks again only for what can pass, and words what cannot', () => {
    for (const why of ['unreachable', 'status_503', 'status_500', 'feed_failed', 'status_429']) expect(reportProblem(why).retry, why).toBe(true);
    expect(reportProblem('status_429').words).toBe('Intel\'s limit on county reports was reached');
    expect(reportProblem('suppressed')).toMatchObject({ retry: false, reason: 'report_suppressed' });
    expect(reportProblem('status_409')).toMatchObject({ retry: false, reason: 'report_suppressed' });
    expect(reportProblem('status_404')).toMatchObject({ retry: false, reason: 'report_no_data' });
    expect(reportProblem('status_400')).toMatchObject({ retry: false, reason: 'report_invalid' });
    expect(reportProblem('status_401')).toMatchObject({ retry: false, reason: 'report_refused' });
    expect(reportProblem(undefined)).toMatchObject({ retry: true, reason: 'report_failed' });
    expect(reportRetryMinutes).toEqual([15, 60, 120]);
  });
});
