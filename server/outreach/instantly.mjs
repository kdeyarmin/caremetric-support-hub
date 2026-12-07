/**
 * Instantly's API (v2) for state launches: create a campaign as a draft, add its leads, start it when the owner clicks Launch, and keep the
 * Hub's webhook subscribed so replies and opt-outs reach the Hub. INSTANTLY_API_KEY (Railway; an API key with all scopes from Instantly's
 * Settings → Integrations) goes in a header, never a URL, a log, an error or a result.
 */
import { live } from '../live.mjs';

const base = 'https://api.instantly.ai/api/v2';
const timeoutMs = 30_000;
const maxBytes = 2_000_000;
/** Instantly takes at most 1,000 leads in one request. */
export const leadsPerRequest = 500;

/**
 * A draft campaign as Pennsylvania's were set up by hand: the owner's sequence, his Instantly mailboxes, weekdays 8:00 to 16:00 in the
 * state's time zone, ten minutes between emails, at most `dailyLimit` a day from each mailbox, stopping for a lead who replies (an
 * automatic reply does not stop it), no open or link tracking.
 */
export function campaignBody({ name, sequences, senders, dailyLimit = 30, timezone = 'America/Detroit' }) {
  return {
    name: String(name).slice(0, 200), sequences, email_list: senders, daily_limit: dailyLimit, email_gap: 10,
    stop_on_reply: true, stop_on_auto_reply: false, open_tracking: false, link_tracking: false, text_only: false,
    campaign_schedule: { schedules: [{ name: 'Weekdays', timing: { from: '08:00', to: '16:00' },
      days: { 0: false, 1: true, 2: true, 3: true, 4: true, 5: true, 6: false }, timezone }] },
  };
}

/** A facility's person as an Instantly lead: the names and variables the copy fills ({{firstName}}, {{county}}, {{companyName}}). */
export function leadFor(person, { state } = {}) {
  return {
    email: person.email, first_name: person.firstName ?? '', last_name: person.lastName ?? '',
    company_name: person.segment === 'chain' || person.segment === 'regional' || (person.segment === 'residential' && person.chainName)
      ? (person.chainName ?? person.name) : person.name,
    website: person.domain ? `https://${person.domain}` : undefined,
    // A licensed home's launch id is not a CMS number, so it is not passed on as one.
    custom_variables: { county: person.county ?? '', state: state ?? '', setting: person.setting,
      ccn: /^[0-9A-Z]{6}$/.test(person.ccn ?? '') ? person.ccn : '', title: person.title ?? '', facility: person.name },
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
     * replies, autoReplies, bounced, unsubscribed, completed } }. Replies count people (Instantly's unique replies), not messages.
     * `since` and `until` (YYYY-MM-DD) count only the emails of those days (the bounce guard's last seven days, guard.mjs).
     */
    async analytics({ signal, since = null, until = null } = {}) {
      const day = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
      const range = new URLSearchParams(Object.entries({ start_date: day(since), end_date: day(until) }).filter(([, value]) => value)).toString();
      const answer = await call('GET', `/campaigns/analytics${range ? `?${range}` : ''}`, undefined, { signal });
      const rows = Array.isArray(answer) ? answer : Array.isArray(answer?.result) ? answer.result : Array.isArray(answer?.items) ? answer.items : [];
      const n = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
      return Object.fromEntries(rows.filter(row => /^[0-9a-f-]{36}$/.test(String(row?.campaign_id ?? ''))).map(row => [row.campaign_id, {
        status: Number.isFinite(Number(row.campaign_status)) ? Number(row.campaign_status) : null, leads: n(row.leads_count), contacted: n(row.contacted_count),
        sent: n(row.emails_sent_count), replies: n(row.reply_count_unique ?? row.reply_count), autoReplies: n(row.reply_count_automatic_unique),
        bounced: n(row.bounced_count), unsubscribed: n(row.unsubscribed_count), completed: n(row.completed_count),
        name: typeof row.campaign_name === 'string' ? row.campaign_name.slice(0, 200) : '' }]));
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
