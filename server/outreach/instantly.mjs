/**
 * Instantly's API (v2) for state launches: create a campaign as a draft, add its leads, start it when the owner clicks Launch, and keep the
 * Hub's webhook subscribed so replies and opt-outs reach the Hub. INSTANTLY_API_KEY (Railway; an API key with all scopes from Instantly's
 * Settings → Integrations) goes in a header, never a URL, a log, an error or a result.
 */
import { live } from '../live.mjs';
import { reportOffer } from './report-offer.mjs';

const base = 'https://api.instantly.ai/api/v2';
const timeoutMs = 30_000;
const maxBytes = 2_000_000;
/** Instantly takes at most 1,000 leads in one request. */
export const leadsPerRequest = 500;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Which mailboxes may write to which recipients (Instantly's Provider Matching: `match_lead_esp` on, with `provider_routing_rules`):
 * a Google mailbox never writes to a recipient on Microsoft and writes to recipients on Google or another provider, and a mailbox that
 * is neither Google nor Microsoft writes to recipients on Microsoft. Instantly's inbox placement tests of December 8 to 10, 2026 put
 * all 132 emails from the Google mailboxes in Outlook's junk folder, with SPF, DKIM and DMARC passing on every one.
 * Two things are needed for the rules to count, both from Instantly's help article "Email Service Providers Matching" and both missing
 * until December 10, 2026, when follow-ups went from Google mailboxes to Microsoft recipients. The rules do nothing while
 * `match_lead_esp` is off. And a "send" rule alone keeps no mailbox off a recipient: when no mailbox of the campaign matches a lead's
 * provider, Instantly sends from whatever mailbox the campaign has. Only a "do_not_send" rule leaves the lead uncontacted, so a lead on
 * Microsoft waits until a campaign has a mailbox that may write to it. Sent only when a campaign is created: rules changed in Instantly
 * stay as they are.
 * The rules do not hold back a follow-up: on December 11, 2026, with Provider Matching on and these rules, Texas – Home health & hospice
 * owners sent 12 second emails from Google mailboxes to people on Microsoft whose first email went out on December 7, before the rules.
 * Whether they hold back a first email has not been seen. So those leads are also moved out of the campaigns (microsoft-hold.mjs).
 */
export function providerRouting() {
  return [
    { action: 'do_not_send', sender_esp: ['google'], recipient_esp: ['outlook'] },
    { action: 'send', sender_esp: ['google'], recipient_esp: ['google', 'other'] },
    { action: 'send', sender_esp: ['other'], recipient_esp: ['outlook'] },
  ];
}

/**
 * A draft campaign as Pennsylvania's were set up by hand: the owner's sequence, his Instantly mailboxes, weekdays 8:00 to 16:00 in the
 * state's time zone, ten minutes between emails, at most `dailyLimit` a day from each mailbox, stopping for a lead who replies (an
 * automatic reply does not stop it). Open tracking follows Settings → Customer growth → Track opens in Instantly campaigns
 * (`openTracking`, off unless passed true: Instantly's deliverability guide leaves open tracking and links out of a first email).
 * Link tracking stays off. `text_only` stays false. Google mailboxes are kept off Microsoft recipients (`providerRouting`).
 */
export function campaignBody({ name, sequences, senders, dailyLimit = 30, timezone = 'America/Detroit', openTracking = false }) {
  return {
    name: String(name).slice(0, 200), sequences, email_list: senders, daily_limit: dailyLimit, email_gap: 10,
    stop_on_reply: true, stop_on_auto_reply: false, open_tracking: openTracking === true, link_tracking: false, text_only: false,
    match_lead_esp: true, provider_routing_rules: providerRouting(),
    campaign_schedule: { schedules: [{ name: 'Weekdays', timing: { from: '08:00', to: '16:00' },
      days: { 0: false, 1: true, 2: true, 3: true, 4: true, 5: true, 6: false }, timezone }] },
  };
}

/**
 * A facility's person as an Instantly lead: the names and variables the copy fills ({{firstName}}, {{place}}, {{companyName}},
 * {{report_path}}, the lead's own part of its county report link: county-link.mjs, {{county_fact}}: county-fact.mjs, and the report
 * offer's {{report_lead}}, {{report_url}} and {{report_tail}}: report-offer.mjs). `place` is the county named whole (places.mjs
 * placeFor); `county` stays the bare word, which the campaigns built before December 15, 2026 write as "{{county}} County".
 */
export function leadFor(person, { state, reportPath = '', countyFact = '', place = '' } = {}) {
  const whole = typeof place === 'string' && place.trim() ? place.trim() : (person.county ? `${person.county} County` : '');
  return {
    email: person.email, first_name: person.firstName ?? '', last_name: person.lastName ?? '',
    company_name: person.segment === 'chain' || person.segment === 'regional' || ((person.segment === 'residential' || person.segment === 'personal_care') && person.chainName)
      ? (person.chainName ?? person.name) : person.name,
    website: person.domain ? `https://${person.domain}` : undefined,
    // A licensed home's launch id is not a CMS number, so it is not passed on as one.
    custom_variables: { county: person.county ?? '', place: whole, state: state ?? '', setting: person.setting,
      ccn: /^[0-9A-Z]{6}$/.test(person.ccn ?? '') ? person.ccn : '', title: person.title ?? '', facility: person.name,
      report_path: typeof reportPath === 'string' ? reportPath : '',
      // The first email's version B opens with it (county-fact.mjs): one real fact from the lead's county.
      county_fact: typeof countyFact === 'string' ? countyFact : '',
      // The home health and hospice owners' report offer (report-offer.mjs): every lead starts on its county report, as the email offered
      // it before, and agency-report.mjs moves an agency Intel draws a report for to its own once Intel answers it.
      ...reportOffer({ county: person.county, place: whole, reportPath: typeof reportPath === 'string' ? reportPath : '' }) },
  };
}

export function instantlyClient({ apiKey = '', fetchImpl = globalThis.fetch } = {}) {
  const key = () => String(live(apiKey) ?? '').trim();
  async function call(method, path, body = undefined, { signal } = {}) {
    if (!key()) throw Object.assign(new Error('Instantly is not configured'), { code: 'instantly_not_configured' });
    let response;
    try {
      response = await fetchImpl(`${base}${path}`, { method, redirect: 'error', cache: 'no-store',
        headers: { accept: 'application/json', authorization: `Bearer ${key()}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw Object.assign(new Error('Instantly could not be reached'), { code: 'instantly_unavailable', retryable: true });
    }
    const text = await response.text();
    if (!response.ok) {
      const code = [401, 403].includes(response.status) ? 'instantly_refused' : response.status === 429 ? 'instantly_limited' : response.status === 402 ? 'instantly_plan'
        : response.status >= 500 ? 'instantly_unavailable' : 'instantly_rejected';
      // Instantly's own words for a rejected request (a field it refused), never the request itself.
      let reason = '';
      try { reason = String(JSON.parse(text)?.message ?? '').slice(0, 200); } catch { /* Not JSON. */ }
      throw Object.assign(new Error(`Instantly answered ${response.status}${reason ? `: ${reason}` : ''}`), { code, retryable: code === 'instantly_unavailable' || code === 'instantly_limited' });
    }
    if (text.length > maxBytes) throw Object.assign(new Error('Instantly answered too much'), { code: 'instantly_invalid' });
    try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('Instantly answered something else'), { code: 'instantly_invalid' }); }
  }
  return {
    get configured() { return key().length > 0 && typeof fetchImpl === 'function'; },
    async createCampaign(body, { signal } = {}) {
      const created = await call('POST', '/campaigns', body, { signal });
      if (!/^[0-9a-f-]{36}$/.test(String(created?.id ?? ''))) throw Object.assign(new Error('Instantly gave no campaign id'), { code: 'instantly_invalid' });
      return { id: created.id, name: created.name ?? body.name };
    },
    /** Adds up to 1,000 leads, skipping any already anywhere in the workspace (and on its blocklist): { uploaded, skipped, remaining }. */
    async addLeads(campaignId, leads, { signal } = {}) {
      const answer = await call('POST', '/leads/add', { campaign_id: campaignId, skip_if_in_workspace: true, skip_if_in_campaign: true,
        verify_leads_on_import: false, leads }, { signal });
      const uploaded = Number(answer?.leads_uploaded ?? answer?.created_leads?.length ?? 0);
      return { uploaded, skipped: Math.max(0, leads.length - uploaded), remaining: Number.isFinite(Number(answer?.remaining_in_plan)) ? Number(answer.remaining_in_plan) : null,
        created: Array.isArray(answer?.created_leads) ? answer.created_leads.map(lead => String(lead?.email ?? '').toLowerCase()).filter(Boolean) : null };
    },
    /**
     * Adds an address or a domain to the workspace's blocklist (optouts.mjs): { id } or { already: true }. Instantly checks the
     * blocklist across ongoing campaigns, so a blocked address stops getting email even when it is already in a sequence (Instantly's
     * help, "How to Stop Sending to Specific Leads"). An entry Instantly refuses is looked for before it counts as a refusal: Instantly
     * may refuse one it already has (an unsubscribe in Instantly blocks the address itself).
     */
    async block(value, { signal } = {}) {
      const entry = String(value ?? '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$|^[a-z0-9][a-z0-9.-]*\.[a-z]{2,}$/.test(entry)) throw Object.assign(new Error('Not an address or a domain'), { code: 'instantly_invalid' });
      try {
        const created = await call('POST', '/block-lists-entries', { bl_value: entry }, { signal });
        return { id: typeof created?.id === 'string' ? created.id : null };
      } catch (error) {
        if (error?.code !== 'instantly_rejected') throw error;
        const answer = await call('GET', `/block-lists-entries?${new URLSearchParams({ search: entry, limit: '10' })}`, undefined, { signal });
        if ((Array.isArray(answer?.items) ? answer.items : []).some(item => String(item?.bl_value ?? '').trim().toLowerCase() === entry)) return { already: true };
        throw error;
      }
    },
    activate: (campaignId, { signal } = {}) => call('POST', `/campaigns/${campaignId}/activate`, {}, { signal }),
    pause: (campaignId, { signal } = {}) => call('POST', `/campaigns/${campaignId}/pause`, {}, { signal }),
    /**
     * Every campaign's figures in the workspace (GET /campaigns/analytics with no id): { [campaignId]: { status, leads, contacted, sent,
     * replies, autoReplies, bounced, unsubscribed, completed, opens, openRate } }. Replies count people (Instantly's unique replies),
     * not messages. `opens` is Instantly's open_count (leads who opened at least one email); `openRate` is that count divided by emails
     * sent, or null. An open is approximate: Apple Mail and spam filters can open mail on their own. `since` and `until` (YYYY-MM-DD)
     * count only the emails of those days (the bounce guard's last seven days, guard.mjs).
     */
    async analytics({ signal, since = null, until = null } = {}) {
      const day = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
      const range = new URLSearchParams(Object.entries({ start_date: day(since), end_date: day(until) }).filter(([, value]) => value)).toString();
      const answer = await call('GET', `/campaigns/analytics${range ? `?${range}` : ''}`, undefined, { signal });
      const rows = Array.isArray(answer) ? answer : Array.isArray(answer?.result) ? answer.result : Array.isArray(answer?.items) ? answer.items : [];
      const n = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
      return Object.fromEntries(rows.filter(row => /^[0-9a-f-]{36}$/.test(String(row?.campaign_id ?? ''))).map(row => {
        const sent = n(row.emails_sent_count);
        const opens = Number.isFinite(Number(row.open_count)) ? Number(row.open_count) : null;
        return [row.campaign_id, {
          status: Number.isFinite(Number(row.campaign_status)) ? Number(row.campaign_status) : null, leads: n(row.leads_count), contacted: n(row.contacted_count),
          sent, replies: n(row.reply_count_unique ?? row.reply_count), autoReplies: n(row.reply_count_automatic_unique),
          bounced: n(row.bounced_count), unsubscribed: n(row.unsubscribed_count), completed: n(row.completed_count),
          opens, openRate: opens != null && sent > 0 ? Math.round(opens / sent * 1000) / 10 : null,
          name: typeof row.campaign_name === 'string' ? row.campaign_name.slice(0, 200) : '' }];
      }));
    },
    /**
     * The newest inbox placement test with results (AI workforce review, 2026-12-09; read only: the Hub never creates or runs a test).
     * Instantly's tests are listed newest first (GET /inbox-placement-tests) and their results read in one call
     * (POST /inbox-placement-analytics/stats-by-test-id): { id, name, createdAt, emails, inbox, spam, other, inboxPercent, spamPercent }
     * for the newest one Instantly has results for, else null (no test, or none with results). Percents are whole numbers. A test's status
     * is not read: one paused at its daily limit still has the results of what it sent.
     */
    async placement({ signal, recent = 10 } = {}) {
      const answer = await call('GET', `/inbox-placement-tests?limit=${Math.min(Math.max(Number(recent) || 10, 1), 20)}&sort_order=desc`, undefined, { signal });
      const tests = (Array.isArray(answer?.items) ? answer.items : [])
        .filter(item => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(item?.id ?? '')))
        .map(item => ({ id: item.id, name: typeof item.name === 'string' ? item.name.slice(0, 120) : '', createdAt: Number.isNaN(Date.parse(item.timestamp_created)) ? null : new Date(item.timestamp_created).toISOString() }))
        .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
      if (!tests.length) return null;
      const stats = await call('POST', '/inbox-placement-analytics/stats-by-test-id', { test_ids: tests.map(test => test.id) }, { signal });
      const rows = Array.isArray(stats) ? stats : Array.isArray(stats?.result) ? stats.result : Array.isArray(stats?.items) ? stats.items : [];
      const n = value => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.round(Number(value)) : 0);
      for (const test of tests) {
        const row = rows.find(item => item?.test_id === test.id);
        const emails = n(row?.count);
        if (!emails) continue;
        const inbox = Math.min(n(row.inbox_count), emails), spam = Math.min(n(row.spam_count), emails - inbox);
        return { ...test, emails, inbox, spam, other: emails - inbox - spam, inboxPercent: Math.round(inbox / emails * 100), spamPercent: Math.round(spam / emails * 100) };
      }
      return null;
    },
    /**
     * The sending mailboxes' warm-up: [{ email, status, warmupStartedAt, dailyLimit, health }]. `health` is Instantly's warm-up health
     * score (0 to 100) from its warm-up analytics, else the account's own score; null when Instantly has none yet.
     */
    async mailboxes(emails, { signal } = {}) {
      const wanted = new Set((Array.isArray(emails) ? emails : []).map(email => String(email).trim().toLowerCase()).filter(Boolean));
      if (!wanted.size) return [];
      const accounts = [];
      let cursor = null;
      for (let page = 0; page < 5; page += 1) {
        const answer = await call('GET', `/accounts?limit=100${cursor ? `&starting_after=${encodeURIComponent(cursor)}` : ''}`, undefined, { signal });
        accounts.push(...(Array.isArray(answer?.items) ? answer.items : []));
        cursor = typeof answer?.next_starting_after === 'string' && answer.next_starting_after ? answer.next_starting_after : null;
        if (!cursor) break;
      }
      let health = {};
      try {
        const answer = await call('POST', '/accounts/warmup-analytics', { emails: [...wanted] }, { signal });
        health = answer?.aggregate_data && typeof answer.aggregate_data === 'object' ? answer.aggregate_data : {};
      } catch (error) { if (signal?.aborted) throw error; }
      const byEmail = new Map(accounts.map(account => [String(account?.email ?? '').toLowerCase(), account]));
      return [...wanted].map(email => {
        const account = byEmail.get(email);
        const score = Number(health[email]?.health_score ?? account?.stat_warmup_score);
        const started = Date.parse(account?.timestamp_warmup_start ?? '');
        return { email, found: Boolean(account), status: account ? Number(account.status) : null, warmup: account ? Number(account.warmup_status) === 1 : false,
          warmupStartedAt: Number.isFinite(started) ? new Date(started).toISOString() : null,
          dailyLimit: Number.isFinite(Number(account?.daily_limit)) ? Number(account.daily_limit) : null,
          health: Number.isFinite(score) && (health[email] || score > 0) ? Math.max(0, Math.min(100, score)) : null };
      });
    },
    /** The campaign's status in Instantly: 0 draft, 1 active, 2 paused, 3 completed (or another number Instantly adds). */
    async campaignStatus(campaignId, { signal } = {}) { const campaign = await call('GET', `/campaigns/${campaignId}`, undefined, { signal }); return Number(campaign?.status); },
    /**
     * Every campaign of the workspace with its copy, for the report link on campaigns built before it (report-links.mjs): [{ id, name,
     * status, sequences, senders }], 100 a page, at most ten pages. `senders`: the mailboxes the campaign sends from as Instantly has them
     * (its email_list, lower case), which can differ from Settings → Customer growth's list when a mailbox was added in Instantly itself.
     */
    async campaigns({ signal } = {}) {
      const found = [];
      let cursor = null;
      for (let page = 0; page < 10; page += 1) {
        const answer = await call('GET', `/campaigns?limit=100${cursor ? `&starting_after=${encodeURIComponent(cursor)}` : ''}`, undefined, { signal });
        for (const item of Array.isArray(answer?.items) ? answer.items : []) {
          if (!uuid.test(String(item?.id ?? ''))) continue;
          found.push({ id: item.id, name: typeof item.name === 'string' ? item.name.slice(0, 200) : '', status: Number(item.status),
            sequences: Array.isArray(item.sequences) ? item.sequences : [],
            senders: (Array.isArray(item.email_list) ? item.email_list : []).filter(email => typeof email === 'string' && email.includes('@'))
              .map(email => email.trim().toLowerCase()).slice(0, 200) });
        }
        cursor = typeof answer?.next_starting_after === 'string' && answer.next_starting_after ? answer.next_starting_after : null;
        if (!cursor) break;
      }
      return found;
    },
    /** One campaign as Instantly has it (GET /campaigns/{id}), its sequences whole. */
    async campaign(campaignId, { signal } = {}) {
      if (!uuid.test(String(campaignId ?? ''))) throw Object.assign(new Error('Not a campaign id'), { code: 'instantly_invalid' });
      return call('GET', `/campaigns/${campaignId}`, undefined, { signal });
    },
    /**
     * Replaces a campaign's sequences (PATCH /campaigns/{id}), the rest of the campaign left as it is. The sequences are sent as Instantly
     * gave them (report-links.mjs changes only the text of a step), so a step keeps its delay and its units.
     */
    async updateSequences(campaignId, sequences, { signal } = {}) {
      if (!uuid.test(String(campaignId ?? '')) || !Array.isArray(sequences) || !sequences.length) {
        throw Object.assign(new Error('Not a campaign\'s sequences'), { code: 'instantly_invalid' });
      }
      return call('PATCH', `/campaigns/${campaignId}`, { sequences }, { signal });
    },
    /**
     * Sets only whether the campaign records opens (PATCH /campaigns/{id} with open_tracking alone). Link tracking, the copy and the
     * schedule are not sent, so Instantly leaves them as they are.
     */
    async setOpenTracking(campaignId, open, { signal } = {}) {
      if (!uuid.test(String(campaignId ?? ''))) throw Object.assign(new Error('Not a campaign id'), { code: 'instantly_invalid' });
      return call('PATCH', `/campaigns/${campaignId}`, { open_tracking: open === true }, { signal });
    },
    /** One page of a campaign's leads (POST /leads/list), each with its variables in `payload`: { items, next }. */
    async campaignLeads(campaignId, { after = null, limit = 100, signal } = {}) {
      if (!uuid.test(String(campaignId ?? ''))) throw Object.assign(new Error('Not a campaign id'), { code: 'instantly_invalid' });
      const answer = await call('POST', '/leads/list', { campaign: campaignId, limit: Math.min(100, Math.max(1, limit)), ...(after ? { starting_after: after } : {}) },
        { signal });
      return { items: Array.isArray(answer?.items) ? answer.items : [],
        next: typeof answer?.next_starting_after === 'string' && answer.next_starting_after ? answer.next_starting_after : null };
    },
    /**
     * Moves leads of one campaign to a lead list (POST /leads/move; microsoft-hold.mjs). The ids are a filter inside the campaign, so a
     * lead already gone from it is left alone, and nothing but the ids decides which leads move. Instantly moves them in the background
     * and keeps each lead's id and variables. At most 100 ids a request. Returns { job }: Instantly's background job, or null.
     */
    async moveLeads({ campaignId, ids, listId } = {}, { signal } = {}) {
      const leads = Array.isArray(ids) ? ids.map(id => String(id ?? '').toLowerCase()) : [];
      if (!uuid.test(String(campaignId ?? '')) || !uuid.test(String(listId ?? '')) || !leads.length || leads.length > 100 || !leads.every(id => uuid.test(id))) {
        throw Object.assign(new Error('Not leads to move'), { code: 'instantly_invalid' });
      }
      const job = await call('POST', '/leads/move', { campaign: campaignId, ids: leads, to_list_id: listId, copy_leads: false }, { signal });
      return { job: typeof job?.id === 'string' ? job.id.slice(0, 100) : null };
    },
    /**
     * Sets a lead's custom variables (PATCH /leads/{id}). Every one of its variables is sent, not only the one that changes, so the lead
     * keeps them whether Instantly merges what it is sent or replaces the lot.
     */
    async updateLeadVariables(leadId, variables, { signal } = {}) {
      if (!uuid.test(String(leadId ?? '')) || !variables || typeof variables !== 'object' || Array.isArray(variables)) {
        throw Object.assign(new Error('Not a lead\'s variables'), { code: 'instantly_invalid' });
      }
      return call('PATCH', `/leads/${leadId}`, { custom_variables: variables }, { signal });
    },
    async webhooks({ signal } = {}) { const answer = await call('GET', '/webhooks?limit=100', undefined, { signal }); return Array.isArray(answer?.items) ? answer.items : []; },
    createWebhook: (body, { signal } = {}) => call('POST', '/webhooks', body, { signal }),
    /** A lead's emails in one campaign, oldest first (replies.mjs reads the thread): at most 100, whole bodies. */
    async emails({ lead, campaignId, limit = 100, signal } = {}) {
      const query = new URLSearchParams({ lead: String(lead), campaign_id: String(campaignId), limit: String(Math.min(100, Math.max(1, limit))), sort_order: 'asc', preview_only: 'false' });
      const answer = await call('GET', `/emails?${query}`, undefined, { signal });
      return Array.isArray(answer?.items) ? answer.items : [];
    },
    /** One lead in a campaign by its address ({ first_name, last_name, company_name, payload: the copy's variables }), or null. */
    async lead({ email, campaignId, signal } = {}) {
      const answer = await call('POST', '/leads/list', { campaign: campaignId, contacts: [String(email).toLowerCase()], limit: 1 }, { signal });
      const item = Array.isArray(answer?.items) ? answer.items.find(lead => String(lead?.email ?? '').toLowerCase() === String(email).toLowerCase()) : null;
      return item ?? null;
    },
    /**
     * Instantly's people search (SuperSearch), for state launches (supersearch.mjs): the people matching `filters` (Instantly's own
     * search_filters shape), at most 50, as [{ fullName, firstName, lastName, title, location, companyName }]. A preview: no credit is used
     * and no lead is made.
     */
    async searchPeople(filters, { signal } = {}) {
      const answer = await call('POST', '/supersearch-enrichment/preview-leads-from-supersearch', { search_filters: filters, skip_owned_leads: false }, { signal });
      const text = (value, max) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
      const leads = (Array.isArray(answer?.leads) ? answer.leads : []).slice(0, 50).map(lead => ({
        fullName: text(lead?.fullName, 200) || [text(lead?.firstName, 60), text(lead?.lastName, 100)].filter(Boolean).join(' '),
        firstName: text(lead?.firstName, 60), lastName: text(lead?.lastName, 100), title: text(lead?.jobTitle, 200),
        location: text(lead?.location, 200), companyName: text(lead?.companyName, 200) })).filter(lead => lead.fullName && lead.companyName);
      // Instantly found people but shows none of them: on December 8, 2026 its preview hid everyone in Florida, Texas, Ohio and California
      // (number_of_redacted_results) while it showed Pennsylvania's, North Carolina's and Georgia's, and a paid lookup in Florida
      // imported no one. That is not "nobody there".
      const hidden = Number(answer?.number_of_redacted_results);
      if (!leads.length && Number.isFinite(hidden) && hidden > 0) {
        throw Object.assign(new Error(`Instantly's people search hides the ${hidden} people it found`), { code: 'instantly_redacted', retryable: false });
      }
      return leads;
    },
    /**
     * One person's work email from Instantly's people search: the person `filters` name is imported into a lead list of its own with
     * Instantly's work email lookup (which checks the address; an address is a credit, a person without one is not imported), read back,
     * then the lead and its list are deleted, so the campaign can take the person later (leads are added with skip_if_in_workspace).
     * Answers { email, verified, title, companyName } or null when Instantly found no address within `waitMs`.
     */
    async lookupEmail(filters, { label = 'Hub people lookup', waitMs = 45_000, pollMs = 3_000, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
      now = () => Date.now(), signal } = {}) {
      const name = String(label).replace(/\s+/g, ' ').trim().slice(0, 100) || 'Hub people lookup';
      const started = await call('POST', '/supersearch-enrichment/enrich-leads-from-supersearch', { search_filters: filters, limit: 1, work_email_enrichment: true,
        skip_rows_without_email: true, auto_update: false, list_name: name, search_name: name }, { signal });
      const list = String(started?.resource_id ?? '');
      if (!/^[0-9a-f-]{36}$/.test(list)) throw Object.assign(new Error('Instantly gave no lead list'), { code: 'instantly_invalid' });
      const from = now();
      let leads = [];
      try {
        for (;;) {
          signal?.throwIfAborted();
          const answer = await call('POST', '/leads/list', { list_id: list, limit: 5 }, { signal });
          leads = Array.isArray(answer?.items) ? answer.items : [];
          if (leads.some(lead => lead?.email)) break;
          const state = await call('GET', `/supersearch-enrichment/${list}`, undefined, { signal });
          // Done with nobody: Instantly matched no one, or finished without an address (given a moment to start).
          if (state?.has_no_leads === true || (state?.in_progress === false && now() - from >= 15_000)) break;
          if (now() - from >= waitMs) break;
          await sleep(pollMs);
        }
      } finally {
        for (const lead of leads) if (/^[0-9a-f-]{36}$/.test(String(lead?.id ?? ''))) await call('DELETE', `/leads/${lead.id}`, undefined, { signal }).catch(() => {});
        await call('DELETE', `/lead-lists/${list}`, undefined, { signal }).catch(() => {});
      }
      const lead = leads.find(item => item?.email);
      if (!lead) return null;
      return { email: String(lead.email).trim().toLowerCase().slice(0, 320), verified: Number(lead.verification_status) === 1,
        title: typeof lead.job_title === 'string' ? lead.job_title.slice(0, 200) : '', companyName: typeof lead.company_name === 'string' ? lead.company_name.slice(0, 200) : '' };
    },
    /** Answers an email in its thread from the mailbox it reached (`replyTo` is the email's Instantly id). */
    reply: ({ eaccount, replyTo, subject, text, html, signal } = {}) => call('POST', '/emails/reply',
      { eaccount, reply_to_uuid: replyTo, subject, body: { text, html } }, { signal }),
    /**
     * One page of the Unibox (GET /emails; Instantly allows 20 of these a minute) for the unanswered-reply check (unanswered.mjs):
     * { items, next }. `query` takes Instantly's own filters (email_type received|sent|manual, min_timestamp_created, search
     * "thread:<id>", lead, sort_order, limit, starting_after).
     */
    async unibox(query = {}, { signal } = {}) {
      const params = new URLSearchParams();
      for (const [name, value] of Object.entries(query)) if (value !== undefined && value !== null && value !== '') params.set(name, String(value));
      const answer = await call('GET', `/emails?${params}`, undefined, { signal });
      return { items: Array.isArray(answer?.items) ? answer.items : [], next: typeof answer?.next_starting_after === 'string' && answer.next_starting_after ? answer.next_starting_after : null };
    },
  };
}
