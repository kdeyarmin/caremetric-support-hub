import { HttpError, transaction, withSession } from './sms-auth.mjs';
import { validGrowthFromEmail, validGrowthFromName } from './growth/sender.mjs';
import { readProperties } from './agents/seo/search-console.mjs';
import { DEFAULT_MEDIA_IMPORT_HOSTS, isMediaImportHost, mediaImportHosts } from './learning-media-import.mjs';

/**
 * The Hub's settings (supabase/migrations/20261109150000_hub_settings.sql): every switch and value that is not a secret, changed by
 * the owner on the Settings page (/admin/settings) instead of in Railway variables. Ordinary settings never contain secrets.
 * Most secrets and the service's wiring stay in Railway; social-connections.mjs separately encrypts Meta/LinkedIn credentials.
 *
 * Once the database declares `platform.settings.v1`:
 * - at start the server copies the value of each Railway variable a setting replaces into the setting, once, and only into a setting
 *   nobody has set yet. A variable is never read again after that, so it can be deleted (the server says which at start);
 * - `get(key)` answers from the values read at start and every 30 seconds after, and at once after the owner saves on this server, so
 *   a change applies within a minute without a restart. A setting without a value, or with one the server cannot use, is its default.
 *
 * Until the feature is declared (the server deployed before the migration is applied), and while the values cannot be read at start,
 * `get(key)` reads the Railway variable exactly as the server did before, so nothing changes.
 *
 * To add a setting: a row in a migration (key and kind) and an entry here. Never add a Railway variable for anything that is not a
 * secret (CLAUDE.md).
 */
export const settingsFeature = 'platform.settings.v1';

const emailAddress = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const isEmail = value => typeof value === 'string' && value.length <= 320 && emailAddress.test(value);
const isHttps = value => {
  if (typeof value !== 'string' || value.length > 1000 || /[\s\u0000-\u001f\u007f]/.test(value)) return false;
  try { const url = new URL(value); return url.protocol === 'https:' && Boolean(url.hostname) && !url.username && !url.password; } catch { return false; }
};
const matches = pattern => value => typeof value === 'string' && pattern.test(value);
const wholeNumber = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;
const oneLine = max => value => typeof value === 'string' && value.length >= 1 && value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
const listOf = (test, max = 20) => value => Array.isArray(value) && value.length >= 1 && value.length <= max && value.every(test);
/** The five markets of the LinkedIn company lists (server/growth/linkedin-cohorts.mjs cohortMarkets), as the audience settings name them. */
/** The ad platforms Settings → Paid ads → Platforms to advertise on may name (server/agents/ads/index.mjs). */
export const adPlatformNames = Object.freeze(['google', 'linkedin', 'meta']);
export const audienceMarketNames = Object.freeze(['home_health', 'hospice', 'skilled_nursing', 'personal_care', 'assisted_living']);
const audienceMarket = value => audienceMarketNames.includes(value);

// How a Railway variable's text became the value the server used. `undefined` means there is nothing to copy.
const fromFlag = raw => raw === 'true';
const fromText = raw => raw.trim() || undefined;
const fromNumber = raw => { const number = Number(raw.trim()); return raw.trim() && Number.isFinite(number) ? number : undefined; };
const fromList = raw => { const items = raw.split(',').map(item => item.trim()).filter(Boolean); return items.length ? items : undefined; };
const fromSites = raw => { const items = raw.split(/[\s,]+/).filter(Boolean); return items.length ? items : undefined; };
// Intel's price catalog, or another Intel's: https, at exactly the address Intel publishes it, with nothing appended.
const isCatalogAddress = value => {
  if (!isHttps(value)) return false;
  const url = new URL(value);
  return url.pathname === '/api/billing/catalog' && !url.search && !url.hash;
};
const searchConsoleSite = value => typeof value === 'string' && value.length <= 300 && readProperties(value).properties.length === 1;

export const settingGroups = Object.freeze([
  { id: 'agents', label: 'AI team', description: 'Whether the AI team runs, where it reaches you, and what it may send to the model.' },
  { id: 'support', label: 'Customer support', description: 'Website chat and the AI help on support cases.' },
  { id: 'email', label: 'Email', description: 'Which service sends the Hub\'s email, who it comes from and where answers go. Each sender\'s domain must be verified with that service.' },
  { id: 'sms', label: 'Text messages', description: 'The Twilio sender staff replies and owner alerts are texted from.' },
  { id: 'growth', label: 'Customer growth', description: 'Finding prospects and sending reviewed prospecting and follow-up email.' },
  { id: 'billing', label: 'Billing', description: 'What customers can buy themselves, how prices stay in step with Intel, and where invited customers sign up.' },
  { id: 'ads', label: 'Paid ads', description: 'New ad campaigns on LinkedIn, Meta and Google search (always created paused, each approved by you), their monthly limit, and reporting leads from ads back to the ad platforms.' },
  { id: 'social', label: 'Social media', description: 'The Facebook Page, Instagram account, LinkedIn Page and ad accounts the Social Media Manager works on, and its ad limits. Connect the Pages and save encrypted access tokens here.' },
  { id: 'creative', label: 'Creative', description: 'The Creative Director: whether it works, how many images and videos it starts a day, and how videos are made. Video provider keys stay in Railway.' },
  { id: 'seo', label: 'Search', description: 'The Search Console properties the SEO Analyst and the Monday scorecard read. The service account key stays in Railway.' },
  { id: 'analytics', label: 'Website analytics', description: 'Read first-party measurements from the public marketing website. Signing keys stay in Railway.' },
  { id: 'learning', label: 'Course distribution', description: 'How shared courses reach CareBase, and where lesson videos may be imported from.' },
]);

/**
 * Every setting. `kind` is the database's (flag, text, number, list); `input` is how the Settings page shows it. `env` is the
 * Railway variable the setting replaces, or null for a setting that never was one (everything new is a setting from the start).
 * `valid` is the test a value must pass to be saved and to be used.
 */
export const settingsCatalog = Object.freeze([
  { key: 'agents.enabled', group: 'agents', kind: 'flag', input: 'toggle', default: false, env: 'HUB_AGENTS_ENABLED', fromEnv: fromFlag,
    label: 'Run the AI team', help: 'Runs the scheduler for the agents on the AI team page. Each agent also stays paused until you resume it there.' },
  { key: 'agents.customer_text_to_ai', group: 'agents', kind: 'flag', input: 'toggle', default: false, env: 'HUB_AGENTS_CUSTOMER_TEXT_TO_AI', fromEnv: fromFlag,
    label: 'Let agents send customer messages to the AI', help: 'The Support Concierge, Sales Executive and Social Media Manager may send a message\'s scrubbed text to the model to draft an answer for you to approve. Turn it on only when your Anthropic agreement covers support messages.' },
  { key: 'agents.auto_acknowledge', group: 'agents', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Send the support acknowledgment on its own',
    help: 'When a customer writes by email or chat, the Support Concierge sends the standard "we have your message" reply without waiting for you, once support answers are handed over. Only to a person: never a machine, a colleague or an answer to your own email. Reminders continue until someone actually answers.' },
  { key: 'agents.content_county_topics', group: 'agents', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Write articles about the roster\'s counties', help: 'The Content Marketer may also write about the counties with the most agencies on your Medicare roster: what an agency there should look at in its market, pointing to Intel\'s free county report. No figure is written that the fact sheet does not hold. Each article still waits for your approval unless you handed article publishing over.' },
  { key: 'agents.concurrent_tasks', group: 'agents', kind: 'number', input: 'number', default: 3, min: 1, max: 10, unit: 'tasks', env: null, valid: wholeNumber(1, 10),
    label: 'Tasks at once', help: 'How many agent tasks may run side by side (1 to 10). A slow task no longer holds up the rest of the team.' },
  // AI workforce review, 2026-12-09 (20261210120000_pause_and_ceiling.sql): the database reads this value and keeps the same default.
  { key: 'agents.monthly_budget_cents', group: 'agents', kind: 'number', input: 'cents', default: 30000, min: 1000, max: 1000000, env: null, valid: wholeNumber(1000, 1000000),
    label: 'Most the AI team may spend a month', help: 'The most all agents together may spend on AI in a calendar month, Eastern time ($10 to $10,000). You get a notice at 80% and another when it is reached; from then no agent makes an AI call until the next month or until you raise it. Each agent\'s daily budget still applies.' },
  { key: 'agents.watchdog_idle_days', group: 'agents', kind: 'number', input: 'number', default: 3, min: 1, max: 30, unit: 'days', env: null, valid: wholeNumber(1, 30),
    label: 'Days before an idle agent is flagged', help: 'The morning brief names an active agent that has not run for this many days, with the likely cause (1 to 30).' },
  { key: 'agents.strategist', group: 'agents', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Name the week\'s binding constraint', help: 'Each Monday at 7:35 the Chief of Staff reads last week\'s Intel funnel (agencies found, addresses, first emails, opens, replies, trials) and names the one stage holding the rest back, with one move for this week. The Monday scorecard opens with it. One call on the top model a week, about 10 to 20 cents; if it cannot be made, the rules pick the stage. Off: no note.' },
  { key: 'agents.owner_email', group: 'agents', kind: 'text', input: 'email', default: null, env: 'HUB_OWNER_EMAIL', fromEnv: fromText, valid: isEmail,
    label: 'Your email for alerts and the daily summary', help: 'Where the AI team emails you: the end-of-day summary (or the morning brief while the summary is off), and anything that cannot wait. Urgent items are also texted to your verified number.' },
  // Marketing review 2026-12-06 (20261206130000_owner_test_addresses.sql): sign-ups from the owner's other addresses are tests, not leads.
  { key: 'agents.owner_other_emails', group: 'agents', kind: 'list', input: 'lines', default: [], env: null, valid: listOf(isEmail, 20),
    label: 'Your other email addresses', help: 'Any other address you sign up or test with, one per line. Trials, report requests and form messages from these, or from any of your addresses with a +tag, count as your own tests, never as leads or in the growth figures.' },
  { key: 'agents.daily_summary', group: 'agents', kind: 'flag', input: 'toggle', default: true, env: null,
    label: 'One end-of-day summary', help: 'One email a day: what needs your decision, what the team did, what came in and what went out. Reports and news wait for it instead of arriving one at a time, and it replaces the morning brief. Urgent customer messages, a lead still unanswered after hours, anything only you can fix, and the Monday scorecard still come at once. Off: every update is emailed as it happens.' },
  { key: 'agents.summary_hour', group: 'agents', kind: 'number', input: 'number', default: 17, min: 12, max: 23, unit: 'hour', env: null, valid: wholeNumber(12, 23),
    label: 'Summary time', help: 'The hour the end-of-day summary is sent, Eastern time, on a 24-hour clock (12 to 23; 17 is 5 PM). Each summary covers the 24 hours since the one before.' },
  { key: 'agents.approvals_right_away', group: 'agents', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Email new messages and approvals right away', help: 'While the end-of-day summary is on: email each new customer or prospect message, and each batch of work waiting for your approval (the week\'s posts, new creative, ad changes, prospect emails), as soon as it arrives, instead of only in the summary.' },
  { key: 'support.chat', group: 'support', kind: 'flag', input: 'toggle', default: false, env: 'HUB_CHAT_ENABLED', fromEnv: fromFlag,
    label: 'Website chat', help: 'Shows the chat panel on every Help page. Conversations land in Communications.' },
  { key: 'support.ai_automation', group: 'support', kind: 'flag', input: 'toggle', default: false, env: 'HUB_AI_AUTOMATION_ENABLED', fromEnv: fromFlag,
    label: 'AI answers on new support cases', help: 'Drafts an answer for each new eligible case, asks the customer whether it fixed the problem, and follows up. Needs the Anthropic key.' },
  // The default was Standard until December 2, 2026 (owner direction: the highest intelligence on everything, with Opus 5.5 as the top model).
  { key: 'support.ai_draft_tier', group: 'support', kind: 'text', input: 'choice', default: 'quality', env: 'HUB_AI_DRAFT_TIER', fromEnv: fromText,
    choices: [{ value: 'quality', label: 'Best quality (Claude Opus 5.5)' }, { value: 'draft', label: 'Standard (Claude Sonnet 5.5: faster, lower cost)' }], valid: value => value === 'draft' || value === 'quality',
    label: 'AI answer quality', help: 'Which model drafts the answers on support cases. Best quality unless you choose otherwise.' },
  { key: 'support.ai_follow_up_hours', group: 'support', kind: 'number', input: 'number', default: 24, min: 1, max: 720, unit: 'hours', env: 'HUB_AI_FOLLOW_UP_DELAY_HOURS', fromEnv: fromNumber, valid: wholeNumber(1, 720),
    label: 'Follow up after', help: 'Hours to wait for the customer\'s answer before the AI checks in again (1 to 720).' },
  { key: 'support.unanswered_hours', group: 'support', kind: 'number', input: 'number', default: 8, min: 1, max: 72, unit: 'hours', env: null, valid: wholeNumber(1, 72),
    label: 'Remind me about unanswered messages after', help: 'Every half hour from 7 AM to 9 PM Eastern, the Hub reminds you of the conversations in Communications whose newest message is the customer\'s, came in this many hours ago or more (in the last 30 days) and has no reply or note after it: once a day, and again when a newer one joins them. Answering, adding a note or closing a conversation takes it off (1 to 72).' },
  { key: 'email.support_from', group: 'email', kind: 'text', input: 'email', default: 'support@caremetric.ai', env: 'HUB_SUPPORT_FROM_EMAIL', fromEnv: fromText, valid: isEmail,
    label: 'Support sender', help: 'The address staff replies, alerts, customer email and bulk email come from. Its domain must be verified with the email service.' },
  { key: 'email.reply_to', group: 'email', kind: 'text', input: 'email', default: null, env: 'HUB_SUPPORT_REPLY_TO', fromEnv: fromText, valid: isEmail,
    label: 'Reply-To', help: 'Where customers\' and prospects\' answers go. Leave empty: caremetric.ai\'s mail already reaches SendGrid Inbound Parse, so answers to the support sender join the conversation. Set it only to an address on a domain whose MX points to SendGrid Inbound Parse, or every answer is lost. Empty: the sender itself.' },
  { key: 'email.postal_address', group: 'email', kind: 'text', input: 'text', default: null, env: 'HUB_BULK_EMAIL_POSTAL_ADDRESS', fromEnv: fromText, valid: oneLine(300),
    label: 'Mailing address in email footers', help: 'Required by CAN-SPAM in marketing and growth email. Bulk, growth and customer emails are not sent without it.' },
  { key: 'email.growth_from', group: 'email', kind: 'text', input: 'email', default: null, env: 'HUB_GROWTH_FROM_EMAIL', fromEnv: fromText, valid: validGrowthFromEmail,
    label: 'Growth email sender', help: 'Cold email and sales follow-ups only, on a domain or subdomain of its own so prospecting never affects the support address. The domain must exist and be authenticated (DKIM) in the same SendGrid account as the Hub\'s key, with DMARC published; warm it up first, and check that a test email shows DMARC: pass. Answers still go to the Reply-To. Empty: the support sender.' },
  { key: 'email.growth_from_name', group: 'email', kind: 'text', input: 'text', default: null, env: 'HUB_GROWTH_FROM_NAME', fromEnv: fromText, valid: validGrowthFromName,
    label: 'Growth email display name', help: 'At most 64 characters, without quotes or angle brackets. Empty: a founder-signed email to a prospect arrives from "Kevin Deyarmin, CareMetric", and every other growth email from "CareMetric". A name set here is used for all of them. Do not put Dr. in this name.' },
  { key: 'email.provider', group: 'email', kind: 'text', input: 'choice', default: 'sendgrid', env: null,
    choices: [{ value: 'sendgrid', label: 'SendGrid' }, { value: 'ses', label: 'Amazon SES' }], valid: value => value === 'sendgrid' || value === 'ses',
    label: 'Email service', help: 'Which service sends the Hub\'s email: staff replies, alerts, customer, bulk and growth email. Amazon SES needs its access key in Railway and each sender\'s domain verified in SES. If the chosen service is not set up, the other one keeps sending.' },
  { key: 'email.growth_provider', group: 'email', kind: 'text', input: 'choice', default: 'sendgrid', env: null,
    choices: [{ value: 'sendgrid', label: 'SendGrid' }, { value: 'ses', label: 'Amazon SES' }], valid: value => value === 'sendgrid' || value === 'ses',
    label: 'Growth email service', help: 'Which service sends growth email (cold email and sales follow-ups). Keep SendGrid: Amazon SES does not allow unsolicited email, and an SES suspension would stop all of the Hub\'s email.' },
  { key: 'email.ses_region', group: 'email', kind: 'text', input: 'text', default: 'us-east-2', env: null, valid: matches(/^[a-z]{2}(-[a-z]+)+-\d$/),
    label: 'Amazon SES region', help: 'The AWS region your SES domains are verified in, for example us-east-2.' },
  { key: 'email.ses_configuration_set', group: 'email', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[A-Za-z0-9_-]{1,64}$/),
    label: 'Amazon SES configuration set', help: 'The configuration set that publishes delivery, bounce and complaint events (for example caremetric-hub). Empty: SES sends without one and the Hub hears no delivery events.' },
  { key: 'email.ses_events_topic', group: 'email', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^arn:aws:sns:[a-z]{2}(-[a-z]+)+-\d:\d{12}:[A-Za-z0-9_-]{1,256}$/),
    label: 'Amazon SES events topic', help: 'The SNS topic ARN the configuration set publishes to. The Hub accepts SES events only from this topic, at /api/growth/delivery/ses.' },
  { key: 'sms.messaging_service_sid', group: 'sms', kind: 'text', input: 'text', default: null, env: 'HUB_TWILIO_MESSAGING_SERVICE_SID', fromEnv: fromText, valid: matches(/^MG[0-9a-f]{32}$/),
    label: 'Twilio Messaging Service SID', help: 'MG followed by 32 characters. Preferred over a single sending number.' },
  { key: 'sms.from_number', group: 'sms', kind: 'text', input: 'text', default: null, env: 'HUB_TWILIO_FROM_NUMBER', fromEnv: fromText, valid: matches(/^\+[1-9][0-9]{7,14}$/),
    label: 'Twilio sending number', help: 'In +1… form. Used only when no Messaging Service SID is set.' },
  { key: 'growth.send', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: 'HUB_GROWTH_SEND_ENABLED', fromEnv: fromFlag,
    label: 'Send growth email', help: 'Master switch for the Hub\'s own prospecting and follow-up email. Off: nothing is sent, and no new prospect email or account brief is written, since it could only expire unsent. Instantly campaigns are not affected.' },
  { key: 'growth.hub_cold_email', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Hub cold email to prospects', help: 'The Marketing Manager\'s own emails to businesses that never wrote to you. Off (your choice, 2026-12-06: Instantly sends all cold email): it finds, researches and writes to no prospect, and withdraws one already approved. Website leads still get their follow-up, and replies and customers are unaffected. On also needs Send growth email.' },
  { key: 'growth.cold_email_daily_cap', group: 'growth', kind: 'number', input: 'number', default: 10, min: 1, max: 100, unit: 'emails', env: null, valid: wholeNumber(1, 100),
    label: 'Most cold emails a day', help: 'First-contact and follow-up emails to businesses that have not replied, per Eastern day, across every product (1 to 100). Raise it in steps (25, then 50) only while bounces stay under 2% and nobody marks the email as spam. Each product\'s own daily limit on the Growth page still applies beneath it.' },
  { key: 'growth.people_per_organization', group: 'growth', kind: 'number', input: 'number', default: 3, min: 1, max: 5, unit: 'people', env: null, valid: wholeNumber(1, 5),
    label: 'Most people to email at one organization', help: 'Each cold email to a business also goes, as its own email, to the other decision-makers there you permitted (owner, administrator, marketing lead first), up to this many people including the first contact (1 to 5). Each one counts toward "Most cold emails a day". 1: only the first contact.' },
  { key: 'growth.roster', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Find prospects from the Medicare roster', help: 'The Marketing Manager reads every Medicare-certified home health agency and hospice in your states from Intel\'s marketing feed each week, looks up the best-ranked ones\' own websites and adds those it confirms to Growth. Needs HUB_INTEL_FEED_SECRET in Railway, set to the same value as Intel\'s HUB_MARKETING_FEED_SECRET. Nothing is sent: drafts still wait for Send growth email and your approvals.' },
  { key: 'growth.roster_states', group: 'growth', kind: 'list', input: 'lines', default: [], env: null, valid: listOf(matches(/^[A-Z]{2}$/), 60),
    label: 'States to prospect in', help: 'Two-letter state codes, one per line (PA, OH, …), at most 60. Empty: the roster is not read.' },
  { key: 'growth.roster_daily_resolutions', group: 'growth', kind: 'number', input: 'number', default: 25, min: 0, max: 200, unit: 'agencies', env: null, valid: wholeNumber(0, 200),
    label: 'Most roster agencies to look up a day', help: 'Each look-up is a Brave web search (two when the agency\'s phone number is searched too) and a read of its own site, then Hunter\'s company search when Brave finds nothing that confirms (0 to 200 per Eastern day). 0 stops looking up.' },
  { key: 'growth.roster_match_daily', group: 'growth', kind: 'number', input: 'number', default: 40, min: 0, max: 200, unit: 'prospects', env: null, valid: wholeNumber(0, 200),
    label: 'Most web prospects to match a day', help: 'Agencies found on the web are matched to their Medicare record through Intel, by a phone number on their own website or their name and place, so each gets its own market report (0 to 200 per Eastern day). Only a certain match is kept. Runs while Find prospects from the Medicare roster is on; uses no web search. 0 stops matching.' },
  { key: 'growth.inbound_followup', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Follow up website leads by email', help: 'A county report, contact, savings model or newsletter request becomes a qualified prospect, and the Marketing Manager drafts a short follow-up to the person who asked (for your approval until you hand it over). A trial sign-up stops cold email to its business at once. Off: leads are counted and alerted as before.' },
  { key: 'growth.save_emails', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Win-back and cancellation emails', help: 'The Account Manager proposes, for your approval, one short email when a trial ends unpaid (within 14 days) and one when a customer sets a plan to cancel, asking what got in the way. Each is sent once per account and product, only after you approve it. Off: neither is proposed.' },
  { key: 'growth.recontact_days', group: 'growth', kind: 'number', input: 'number', default: 90, min: 30, max: 365, unit: 'days', env: null, valid: wholeNumber(30, 365),
    label: 'Ask again after "not now"', help: 'Days before the Marketing Manager asks once more, briefly, a prospect who said not now or did not answer three emails (30 to 365). Sooner when the Medicare roster shows the agency changed ownership. Never after a no, an opt-out or a trial, and never twice.' },
  // The key keeps its first name (it chose a contact-data service before the Hub found people itself); the page shows the label.
  { key: 'growth.enrichment_provider', group: 'growth', kind: 'text', input: 'choice', default: 'verify', env: null,
    choices: [{ value: 'none', label: 'Names only: never look for a person\'s own address' }, { value: 'published', label: 'Addresses businesses publish on their own websites' },
      { value: 'verify', label: 'Also guess and check addresses with the business\'s mail server' }], valid: value => ['none', 'published', 'verify'].includes(value),
    label: 'Finding people\'s addresses', help: 'Decision-makers are found free (CMS owners file, NPI registry, their websites). For a work address: keep one the business publishes, or ask its mail server which usual shape (jane.doe@, jdoe@) is real, sending nothing; kept only if it refuses a made-up one. Checking needs Railway\'s Pro plan (port 25). Each waits for you on Growth until you hand named people\'s addresses over on the AI team page.' },
  { key: 'growth.presend_check', group: 'growth', kind: 'text', input: 'choice', default: 'off', env: null,
    choices: [{ value: 'off', label: 'Off: write to addresses as they are found' },
      { value: 'check', label: 'Check: never write to a mailbox the business\'s mail server says does not exist' },
      { value: 'strict', label: 'Strict: also hold an address its mail server never answered for, and a shared address (info@) nobody confirmed, for your review' }],
    valid: value => ['off', 'check', 'strict'].includes(value),
    label: 'Check an address before the first email', help: 'Before the first cold email to an address, the Marketing Manager asks the business\'s mail server whether the mailbox exists, sending nothing. One that does not is never written to. A silent server is asked up to three times. Strict writes to a shared address (info@) only once its mail server confirmed it, and holds the rest for your review. Needs Railway\'s Pro plan (port 25).' },
  { key: 'growth.bounce_guard_percent', group: 'growth', kind: 'number', input: 'number', default: null, min: 1, max: 50, unit: 'percent', env: null, valid: wholeNumber(1, 50),
    label: 'Pause cold email at this bounce rate', help: 'When two or more cold emails sent in the last seven days bounced for good and they are more than this percent of those sent (at least 20), or anyone marks one as spam, cold email waits until you resume it on Growth; an Instantly campaign over it is paused in Instantly and you are told. 5 suits a small volume; empty: off. Saving the number starts the seven days afresh.' },
  { key: 'growth.enrichment_daily_credits', group: 'growth', kind: 'number', input: 'number', default: 10, min: 0, max: 500, unit: 'checks', env: null, valid: wholeNumber(0, 500),
    label: 'Most address checks a day', help: 'Businesses whose mail server is asked about a person\'s address, per Eastern day (0 to 500). Each check asks about at most six addresses and sends nothing. Addresses a business publishes are not counted. 0 stops checks.' },
  { key: 'growth.deep_research', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Research prospects with web search', help: 'The Marketing Manager researches one prospect at a time with the model\'s web search and page reading (services, service area, hiring, expansion, referral partners) and keeps what it finds as evidence. Uses the Marketing Manager\'s daily model budget; searches cost about a cent each.' },
  { key: 'growth.deep_research_per_day', group: 'growth', kind: 'number', input: 'number', default: 5, min: 0, max: 50, unit: 'prospects', env: null, valid: wholeNumber(0, 50),
    label: 'Most prospects to research a day', help: 'Per Eastern day (0 to 50).' },
  { key: 'growth.deep_research_cents', group: 'growth', kind: 'number', input: 'cents', default: 30, min: 5, max: 200, env: null, valid: wholeNumber(5, 200),
    label: 'Most to spend researching one prospect', help: 'A ceiling for one prospect\'s research, searches included (5 to 200 cents). What one round of reading search results and pages can cost is allowed on top (about 16 cents). Research stops before a round that could pass it.' },
  { key: 'growth.learning_memo', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Write from what is working', help: 'Each Monday the Marketing Manager writes a short memo from 90 days of replies, objections and your notes on drafts you turned down. Drafts use a memo only after you choose "Use this memo" on Growth, or as soon as it is written once you hand "Learning memo" over on the AI team page.' },
  { key: 'growth.report_views', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Learn which agencies opened their report', help: 'Every 15 minutes the Hub reads from Intel which market report links it emailed were opened (the agency and when, never who). You are told the first time an agency opens its report, and its second email follows up on the report. Uses the roster\'s shared secret. Nothing is sent by this alone.' },
  { key: 'growth.county_report_views', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'County report attribution', help: 'Every 15 minutes the Hub records a hidden reference for each Instantly lead and reads from Intel which county-report links a person opened. Customer growth shows leads, opens, trials and paid subscriptions by campaign. Nothing is sent; the state launch task signs each lead\'s report link with its reference. If Intel\'s open feed is not deployed yet, that read waits.' },
  { key: 'growth.owner_sequences', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Send your own email sequences', help: 'Sends the sequences you approve on Growth → Your own sequences: your words exactly, plain text, from the growth sender in your name, on weekdays in each sequence\'s morning window, one email every five minutes. Any reply, bounce or "no thanks" stops that person; a "no" keeps the address and the agency off every later list. Off holds every approved email where it is.' },
  { key: 'growth.owner_sequence_batches', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Build your next sequence batch', help: 'Weekly, the Marketing Manager builds your next Pennsylvania batch from any agency it never emailed, smaller ones first (outside Cambria County), each with an owner or administrator whose address it confirmed. Queued in your name for a Tuesday, Friday and the next Wednesday; you are told who is in it. Send your own email sequences sends it.' },
  { key: 'growth.owner_sequence_batch_size', group: 'growth', kind: 'number', input: 'number', default: 8, min: 1, max: 30, unit: 'agencies', env: null, valid: wholeNumber(1, 30),
    label: 'Agencies in each batch', help: 'How many agencies the Marketing Manager puts in each weekly batch (at most 10 emails go out a day from it). Fewer than three ready and it waits a week.' },
  { key: 'growth.hunter', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Find owners\' addresses with Hunter', help: 'For the agencies your next batch would take but for an address, the Marketing Manager asks Hunter for the owner\'s or administrator\'s work address, at most once in 180 days. Kept only on the agency\'s own domain and confirmed by Hunter; used for your batches, never by the Marketing Manager\'s own cold email. Needs HUNTER_API_KEY.' },
  { key: 'growth.hunter_daily', group: 'growth', kind: 'number', input: 'number', default: 5, min: 0, max: 100, unit: 'lookups', env: null, valid: wholeNumber(0, 100),
    label: 'Most Hunter lookups a day', help: 'Hunter lookups per Eastern day (0 to 100). Hunter charges a credit only when it finds an address; its free plan has about 25 a month. 0 stops asking.' },
  { key: 'growth.owner_sequence_batch_approve', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Approve the batches the AI team builds', help: 'On: each batch the Marketing Manager builds is approved as soon as it is prepared, and its emails go out on its dates. Off: it waits for you on Growth → Your own sequences. Either way you can stop anyone there.' },
  // State launches (docs/STATE_LAUNCHES.md): the owner picks a state on State launches; the AI team builds it in Instantly.
  { key: 'outreach.instantly', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Build state launches in Instantly', help: 'When you choose a state on State launches, the Marketing Manager finds its nursing homes, home health agencies and hospices, a decision-maker and a checked address at each (Hunter), and builds draft Instantly campaigns with your copy, as Pennsylvania was built. Nothing is sent until you click Launch. Needs INSTANTLY_API_KEY and HUNTER_API_KEY in Railway. Off: launches wait.' },
  // The four Google mailboxes bought with Instantly on 2026-11-28 (warming since then); the Airmail Rocket inbox is left out, as by hand.
  { key: 'outreach.instantly_senders', group: 'growth', kind: 'list', input: 'lines', env: null, valid: listOf(isEmail, 20),
    default: ['kevin@trycaremetricintel.com', 'kevin.deyarmin@trycaremetricintel.com', 'kevin@getcaremetricintel.com', 'kevin.deyarmin@getcaremetricintel.com'],
    label: 'Instantly mailboxes for state launches', help: 'The Instantly mailboxes that send each state\'s campaigns, one address per line, exactly as Instantly lists them. Keep them warmed up in Instantly.' },
  { key: 'outreach.instantly_daily_limit', group: 'growth', kind: 'number', input: 'number', default: 30, min: 1, max: 100, unit: 'emails', env: null, valid: wholeNumber(1, 100),
    label: 'Most emails a day from each Instantly mailbox', help: 'Per mailbox, for each state launch campaign (1 to 100). 30 suits a new mailbox.' },
  { key: 'outreach.instantly_states', group: 'growth', kind: 'list', input: 'lines', default: ['PA'], env: null, valid: listOf(matches(/^[A-Z]{2}$/), 60),
    label: 'States Instantly sends to', help: 'Two-letter state codes, one per line. Your own weekly sequence batches stop for these states, so an agency never gets both. Pennsylvania is Instantly\'s (your choice, 2026-11-28).' },
  // The order Intel's own rollout follows (Intel's docs/operations/state-rollout-2026-11-19.md: the ten largest states by Medicare
  // Advantage enrollment after Pennsylvania).
  { key: 'outreach.next_states', group: 'growth', kind: 'list', input: 'lines', default: ['TX', 'FL', 'CA', 'NY', 'OH', 'MI', 'NC', 'GA', 'IL', 'TN'], env: null,
    valid: listOf(matches(/^[A-Z]{2}$/), 60),
    label: 'States to build next', help: 'Two-letter codes, one per line, in order, for "Build the next state on its own": the first one here that never had a launch and that Intel has verified is built next. Clearing the list restores the default order.' },
  { key: 'outreach.auto_next_state', group: 'growth', kind: 'flag', input: 'toggle', default: true, env: null,
    label: 'Build the next state on its own', help: 'When no state is open on State launches, the Marketing Manager builds the next one in "States to build next", as if you had chosen it, and tells you. Each build uses Hunter searches. Nothing is sent until you click Launch. Off: you choose each state.' },
  { key: 'outreach.local_counties', group: 'growth', kind: 'list', input: 'lines', default: ['42021', '42033', '42027', '42013', '42009', '42111', '42129', '42063'], env: null,
    valid: listOf(matches(/^\d{5}$/), 60),
    label: 'Your local counties', help: 'County FIPS codes, one per line. Nursing homes here get the local email, signed without "Dr.", since they know you. Home health agencies and hospices in Cambria County are never written to. Default: Cambria and the seven counties around it.' },
  { key: 'outreach.warmup_days', group: 'growth', kind: 'number', input: 'number', default: 14, min: 0, max: 60, unit: 'days', env: null, valid: wholeNumber(0, 60),
    label: 'Days a mailbox warms up before Launch', help: 'State launches marks a state ready to launch only once every sending mailbox has warmed up this long in Instantly (0 to 60 days) with a warm-up health score of 90 or more. Until then Launch asks you to confirm. 14 suits a new mailbox.' },
  { key: 'outreach.hunter_per_launch', group: 'growth', kind: 'number', input: 'number', default: 400, min: 0, max: 5000, unit: 'searches', env: null, valid: wholeNumber(0, 5000),
    label: 'Most Hunter searches for one state', help: 'Hunter searches one state launch may use to find people (0 to 5,000). A search that returns another business does not spend this number. A search costs a Hunter credit only when Hunter returns an address. Raise it one step at a time, and only while bounces stay under Pause cold email at this bounce rate. The website pass asks Hunter only after a website is confirmed, and only up to this number.' },
  { key: 'outreach.website_pass', group: 'growth', kind: 'flag', input: 'toggle', default: true, env: null,
    label: 'Look up websites for facilities already gathered', help: 'When no state is open, looks up websites for one launched state\'s facilities that had none accepted, whose site named nobody who decides, and for chain buildings left out. Hunter is asked only about a confirmed domain, up to Most Hunter searches for one state. People found join campaigns already sending. Choose Look up websites again after raising that number. Off: those facilities wait.' },
  { key: 'outreach.residential_min_beds', group: 'growth', kind: 'number', input: 'number', default: 40, min: 0, max: 500, unit: 'beds', env: null, valid: wholeNumber(0, 500),
    label: 'Fewest beds for a home to be looked up', help: 'An assisted living or personal care home with fewer licensed beds than this, or whose state publishes no bed count, is left out of a state launch, so Hunter\'s searches go to homes large enough to have someone to find (0 to 500). 0 looks up every home.' },
  { key: 'outreach.instantly_lookups_per_month', group: 'growth', kind: 'number', input: 'number', default: 300, min: 0, max: 5000, unit: 'lookups', env: null, valid: wholeNumber(0, 5000),
    label: 'Most Instantly email lookups a month', help: 'Where Hunter finds no one at a facility, the Hub asks Instantly\'s people search for the operator\'s people and looks up a work address for one who decides (0 to 5,000 in a calendar month, Eastern time). Each address found uses one Instantly credit. Choose "Find people with Instantly" on a launch to look up the facilities Hunter missed. 0 turns it off.' },
  // Off by default since December 9, 2026 (owner): Outlook was putting these emails in junk, and Instantly's deliverability guide leaves
  // open tracking out of a first email. It was on by default for one day (December 8).
  { key: 'outreach.instantly_open_tracking', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Track opens in Instantly campaigns', help: 'Off is recommended: the tracking image can send cold email to spam, most of all at Outlook. On: new campaigns and the ones already built record when an email is opened. The count is approximate, because Apple Mail and spam filters can open mail on their own. Links in the email are not tracked. Nothing else on a campaign changes.' },
  // On since December 11, 2026 (owner: "yes"): the Google mailboxes land in Outlook's junk, and Instantly's Do Not Send rule does not hold
  // back a follow-up to someone a Google mailbox already wrote to. The list is the one made that day for the 709 moved by hand
  // (outreach/microsoft-hold.mjs).
  { key: 'outreach.hold_microsoft', group: 'growth', kind: 'flag', input: 'toggle', default: true, env: null,
    label: 'Hold Instantly recipients on Microsoft', help: 'Every five minutes the Hub moves people on Microsoft (Outlook, Microsoft 365) who have not replied out of the state launch campaigns into the Instantly list below, because your mailboxes land in Outlook\'s junk. Each keeps their details, so they can go back into a campaign once a placement test reaches the inbox. Off: they stay in the campaigns.' },
  { key: 'outreach.microsoft_hold_list', group: 'growth', kind: 'text', input: 'text', default: 'da9f5357-f58c-4c5b-af69-eba9a43b9047', env: null,
    valid: matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
    label: 'Instantly list for recipients on Microsoft', help: 'The id of the Instantly lead list that Hold Instantly recipients on Microsoft moves people to (in Instantly: Leads, the list, then the id in its address). Default: "Microsoft recipients – held (Google senders land in Outlook junk)", made on December 11, 2026.' },
  { key: 'outreach.instantly_optouts', group: 'growth', kind: 'flag', input: 'toggle', default: true, env: null,
    label: 'Tell Instantly about opt-outs', help: 'Every five minutes the Hub adds to Instantly\'s blocklist each address that unsubscribed, complained or bounced through any Hub email, each business on the do-not-contact list and each "no thanks" Instantly reported, so they stop getting email in every Instantly campaign, Pennsylvania\'s included. It only ever stops email. Off: Instantly keeps sending to them.' },
  { key: 'outreach.ai_replies', group: 'growth', kind: 'flag', input: 'toggle', default: true, env: null,
    label: 'Answer Instantly replies with the AI team', help: 'The Sales Executive answers replies to state launch campaigns, Pennsylvania\'s included: a "yes" gets the county report, a "no thanks" goes on the do-not-contact list, other replies get a checked answer in the same thread (on its own once AI team → Cold email replies is automatic). Negotiations and contracts still come to you. Off: you answer in Instantly.' },
  { key: 'growth.account_brief', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Write an account brief before the first email', help: 'Before an Intel agency is first written to, the Marketing Manager gathers Intel\'s data about it, its county\'s figures for its own setting and dated news or job listings from the web, and the top model writes a brief: what it is, its triggers, likely problems, the angle and a cited first sentence. Shown on Growth. Uses the Marketing Manager\'s daily budget.' },
  { key: 'growth.brief_per_day', group: 'growth', kind: 'number', input: 'number', default: 25, min: 0, max: 200, unit: 'agencies', env: null, valid: wholeNumber(0, 200),
    label: 'Most account briefs a day', help: 'Per Eastern day (0 to 200). Agencies about to be emailed are briefed first. About 30 to 45 cents each.' },
  { key: 'growth.brief_cents', group: 'growth', kind: 'number', input: 'cents', default: 60, min: 20, max: 300, env: null, valid: wholeNumber(20, 300),
    label: 'Most to spend on one account brief', help: 'A ceiling for one brief\'s web research (20 to 300 cents); half of it goes to the search for dated triggers.' },
  { key: 'growth.draft_critic', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Have a reader review each first email', help: 'Before a first email is kept, a second model reads it as the agency\'s owner would and scores it 1 to 5. Below 4 it is rewritten once around its weakest sentence. If it is still below 4, it waits for you even when cold email is handed over. The score is kept with the email. About a cent an email.' },
  { key: 'growth.email_one_fact', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'One fact about the agency in the first email', help: 'Off: the first email never states the agency\'s own rating or patient counts. On: code may add one sentence from Intel, and only a good one: a quality of patient care rating of 4 stars or higher, or a rise in Medicare patients. Never a rank, a share, a drop, or a rating under 4.' },
  { key: 'growth.email_one_offer', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Trial and Founders Sale on the first email', help: 'Off: the first email asks only that they open the report. The trial and the Founders Sale stay on the second email. On: the first email adds a short P.S. with the free trial and, while Intel\'s catalog offers it, the Founders Sale introductory rate, in the fact sheet\'s own words.' },
  { key: 'growth.booking_url', group: 'growth', kind: 'text', input: 'text', default: null, env: null, valid: isHttps,
    label: 'Walkthrough booking link (retired)', help: 'Retired: selling is self-serve and nobody offers a call, a meeting or a walkthrough to book (owner, 2026-11-08), so the first email never adds a booking link, whatever is here.' },
  { key: 'growth.send_priority', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Send to the best prospects first', help: 'The day\'s cold emails go first to a follow-up for an agency that opened its report, then to first emails with a brief and a checked named person, then with a brief, then the rest; by fit within each, and nothing waits forever. An email over the day\'s cap waits for the next day, and an opened report brings its follow-up forward.' },
  { key: 'growth.send_from_hour', group: 'growth', kind: 'number', input: 'number', default: null, min: 0, max: 23, unit: 'hour', env: null, valid: wholeNumber(0, 23),
    label: 'Send cold email from this hour', help: 'Eastern time, 0 to 23, Monday to Friday. With "until this hour", cold email waits outside these hours for the next opening; replies and customer emails are not held. Empty, with the other empty too: any time. The hours are Eastern for every agency unless "Send cold email in each agency\'s own time zone" is on, and then they are the agency\'s own.' },
  { key: 'growth.send_until_hour', group: 'growth', kind: 'number', input: 'number', default: null, min: 1, max: 24, unit: 'hour', env: null, valid: wholeNumber(1, 24),
    label: 'Send cold email until this hour', help: 'Eastern time (the agency\'s own with "Send cold email in each agency\'s own time zone"), 1 to 24, Monday to Friday; the hour itself is outside (16 stops at 4 pm). Must be later than "from this hour", or the hours are not used. Empty, with the other empty too: any time.' },
  { key: 'growth.send_spread', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Spread the day\'s cold emails over the send hours', help: 'Off: each day\'s cold emails go as soon as the hours open. On: each waits until the day\'s last one is the send hours divided by "Most cold emails a day" old (8 to 16 and 10 a day: one every 48 minutes), so a burst from one sender never reaches the mail providers at once. Needs both send hours. Replies and customer emails are not held.' },
  { key: 'growth.send_local_time', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Send cold email in each agency\'s own time zone', help: 'Off: the send hours are Eastern for every agency. On: they are read where the agency is, from the state of its Medicare record, so 8 to 16 reaches each agency between 8 am and 4 pm its own time. An agency with no Medicare record stays Eastern. A state in two zones uses the zone most of its people live in, so an agency near the line can be reached an hour early or late.' },
  { key: 'growth.quiet_followup', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Follow up when a prospect who replied goes quiet', help: 'When a prospect replied with interest or a question and has not written since, the Marketing Manager drafts at most two short follow-ups, a few days apart, through the same checks, caps and opt-out link as every growth email. Any reply, opt-out or "no" stops them.' },
  { key: 'growth.sales_context', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Give the Sales Executive the account brief', help: 'When drafting a reply to a prospect, the Sales Executive also reads the agency\'s account brief (the writer\'s part, never a person\'s name), which of our emails was answered and whether the report was opened. It never says it knows the report was opened.' },
  { key: 'growth.roster_site_research', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Search the web for roster agencies not found', help: 'For a Medicare roster agency the name and phone searches did not find, the Marketing Manager searches the web and proposes up to two sites. A site is used only when its page shows the agency\'s CMS phone number or its name and place, as today; an unconfirmed suggestion is only shown on Growth.' },
  { key: 'growth.roster_site_research_per_day', group: 'growth', kind: 'number', input: 'number', default: 10, min: 0, max: 50, unit: 'agencies', env: null, valid: wholeNumber(0, 50),
    label: 'Most agencies to search the web for a day', help: 'Per Eastern day (0 to 50), the agencies not found waiting longest first. Each search is held inside "Most to spend on one website search".' },
  { key: 'growth.roster_site_research_cents', group: 'growth', kind: 'number', input: 'cents', default: 10, min: 5, max: 50, env: null, valid: wholeNumber(5, 50),
    label: 'Most to spend on one website search', help: 'A ceiling for one agency\'s web search (5 to 50 cents), from the Marketing Manager\'s daily budget. What one round of reading search results and pages can cost is allowed on top (about 11 cents).' },
  { key: 'growth.audience', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Confirm websites for the LinkedIn company lists', help: 'The Marketing Manager reads Intel\'s company directory each week and looks up providers\' own websites for the LinkedIn company lists only: nobody it confirms becomes a prospect or gets an email. A look-up is a Brave search and a read of the site, then Hunter within its monthly number. Nothing is uploaded. Needs HUB_INTEL_FEED_SECRET.' },
  { key: 'growth.audience_markets', group: 'growth', kind: 'list', input: 'lines', default: ['skilled_nursing', 'home_health', 'assisted_living', 'hospice'], env: null,
    valid: listOf(audienceMarket, 5),
    label: 'Markets to confirm websites for', help: 'One per line, in order: skilled_nursing, home_health, assisted_living, hospice, personal_care. Each market\'s first 100 look-ups come first, then the markets in this order. Nursing home chains come first within skilled nursing, one look-up a chain.' },
  { key: 'growth.audience_states', group: 'growth', kind: 'list', input: 'lines', default: [], env: null, valid: listOf(matches(/^[A-Z]{2}$/), 60),
    label: 'States to confirm websites in', help: 'Two-letter codes, one per line, looked up in this order. Empty: every state, spread evenly. The directory is still read for every state. Agencies the Medicare roster looks up (States to prospect in) are never looked up twice.' },
  { key: 'growth.audience_daily', group: 'growth', kind: 'number', input: 'number', default: 100, min: 0, max: 400, unit: 'look-ups', env: null, valid: wholeNumber(0, 400),
    label: 'Most audience look-ups a day', help: 'Per Eastern day (0 to 400). A look-up is one or two Brave searches and a read of the provider\'s own site, about $0.0075 at Brave\'s listed price. 0 stops looking up.' },
  { key: 'growth.audience_monthly', group: 'growth', kind: 'number', input: 'number', default: 3000, min: 0, max: 20000, unit: 'look-ups', env: null, valid: wholeNumber(0, 20000),
    label: 'Most audience look-ups a month', help: 'Per calendar month, Eastern (0 to 20,000): the ceiling on what the look-ups spend at Brave. 3,000 is about $23 at Brave\'s listed price.' },
  { key: 'growth.audience_hunter_monthly', group: 'growth', kind: 'number', input: 'number', default: 0, min: 0, max: 1000, unit: 'searches', env: null, valid: wholeNumber(0, 1000),
    label: 'Most Hunter searches a month for the lists', help: 'Hunter company searches a month when Brave finds no site that confirms (0 to 1,000). They use the same Hunter credits as your batches\' owner look-ups. 0: Brave only.' },
  { key: 'growth.audience_keep_low_yield', group: 'growth', kind: 'list', input: 'lines', default: [], env: null, valid: listOf(audienceMarket, 5),
    label: 'Keep looking up a market with a low yield', help: 'Markets (named as above) to keep looking up after their first 100 look-ups confirmed less than half the expected share: home health 19%, hospice 13%, skilled nursing 30%, assisted living and personal care 20%. Empty: such a market stops.' },
  { key: 'growth.live_evaluation', group: 'growth', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Run a live writing evaluation each Monday', help: 'Each Monday 12 made-up Intel agencies are written to on the real writer and scored by the reader. It passes when every draft passes the checks and the average "would reply" is at least 3.5 with none below 2. Never holds up sending; the result is in the Monday scorecard. About $2 to $3 a week.' },
  { key: 'billing.customer_purchasing', group: 'billing', kind: 'flag', input: 'toggle', default: false, env: 'HUB_CUSTOMER_PURCHASING_ENABLED', fromEnv: fromFlag,
    label: 'Customers can buy subscriptions', help: 'Lets a customer administrator start a new subscription from the Hub. Existing subscriptions and payment methods work either way.' },
  { key: 'billing.intel_price_sync', group: 'billing', kind: 'flag', input: 'toggle', default: true, env: 'HUB_APP_CATALOG_SYNC', fromEnv: raw => raw.trim() !== 'off',
    label: 'Keep Stripe in step with Intel\'s prices', help: 'Every 15 minutes the Hub reads Intel\'s plan prices and updates Stripe, keeping current subscribers on their price.' },
  { key: 'billing.intel_catalog_url', group: 'billing', kind: 'text', input: 'text', default: null, env: 'INTEL_CATALOG_URL', fromEnv: fromText, valid: isCatalogAddress,
    label: 'Intel price catalog address', help: 'Leave empty: the Hub reads Intel\'s live prices from https://www.caremetricintel.com/api/billing/catalog. Only a staging Hub sets another Intel\'s https address ending in /api/billing/catalog, because the prices it publishes are written into this Hub\'s Stripe.' },
  { key: 'billing.portal_configuration', group: 'billing', kind: 'text', input: 'text', default: null, env: 'STRIPE_PORTAL_CONFIGURATION_ID', fromEnv: fromText, valid: matches(/^bpc_[A-Za-z0-9]{1,200}$/),
    label: 'Stripe customer portal configuration', help: 'The portal configuration customers see (bpc_…). Empty: the Stripe account\'s default.' },
  // Customer invitations (Billing → Invite a customer, docs/CUSTOMER_INVITATIONS.md): where an invited customer creates their sign-in.
  { key: 'billing.invite_carebase_signup', group: 'billing', kind: 'text', input: 'text', default: 'https://cmcarebase.com/signup', env: null, valid: isHttps,
    label: 'CareBase sign-up address for invitations', help: 'Where an invited CareBase customer creates their sign-in once their plan is active. The Hub adds the invitation\'s code (?hub_invite=…) so the new account joins the plan instead of starting a trial.' },
  { key: 'billing.invite_breathe_signup', group: 'billing', kind: 'text', input: 'text', default: 'https://cmbreathe.com/breathe/signup', env: null, valid: isHttps,
    label: 'Breathe sign-up address for invitations', help: 'Where an invited Breathe customer creates their sign-in once their plan is active, with the invitation\'s code added.' },
  { key: 'billing.invite_intel_signup', group: 'billing', kind: 'text', input: 'text', default: 'https://www.caremetricintel.com/login?signup=true', env: null, valid: isHttps,
    label: 'CareMetric Intel sign-up address for invitations', help: 'Where an invited Intel customer creates their sign-in once their plan is active, with the invitation\'s code added.' },
  { key: 'billing.invite_days', group: 'billing', kind: 'number', input: 'number', default: 30, min: 1, max: 90, unit: 'days', env: null, valid: wholeNumber(1, 90),
    label: 'Invitations last', help: 'How many days an invitation link can be accepted (1 to 90). Sending it again starts a new period.' },
  { key: 'learning.media_import_hosts', group: 'learning', kind: 'list', input: 'lines', default: DEFAULT_MEDIA_IMPORT_HOSTS, env: 'HUB_MEDIA_IMPORT_HOSTS',
    fromEnv: raw => mediaImportHosts(raw) ?? undefined, valid: listOf(isMediaImportHost, 20),
    label: 'Lesson video import hosts', help: 'The exact host names bulk lesson-video import may download MP4s from, one per line in lowercase, without https:// (at most 20). Empty: HeyGen\'s asset hosts, resource2.heygen.ai, files.heygen.ai and files2.heygen.ai.' },
  { key: 'learning.legacy_distribution_opt_in', group: 'learning', kind: 'flag', input: 'toggle', default: false, env: 'HUB_LEGACY_DISTRIBUTION_OPT_IN', fromEnv: fromFlag,
    label: 'Allow legacy opt-in distribution', help: 'Lets a course distribution use the older opt-in mode for facilities that have not moved to entitlements. Leave off unless you were told to use it.' },
  { key: 'social.meta_page_id', group: 'social', kind: 'text', input: 'text', default: null, env: 'HUB_META_PAGE_ID', fromEnv: fromText, valid: matches(/^[0-9]{1,40}$/),
    label: 'Facebook Page id', help: 'Your Facebook Page\'s numeric id. Connect it using the Meta setup card.' },
  { key: 'social.instagram_id', group: 'social', kind: 'text', input: 'text', default: null, env: 'HUB_META_INSTAGRAM_ID', fromEnv: fromText, valid: matches(/^[0-9]{1,40}$/),
    label: 'Instagram account id', help: 'The numeric id of the Instagram professional account linked to the Page. Empty: Instagram is left out.' },
  { key: 'social.meta_ad_account_id', group: 'social', kind: 'text', input: 'text', default: null, env: 'HUB_META_AD_ACCOUNT_ID', fromEnv: fromText, valid: matches(/^(act_)?[0-9]{1,40}$/),
    label: 'Meta ad account id', help: 'act_ followed by digits, or the digits. Empty: Meta ads are left out.' },
  { key: 'social.meta_graph_version', group: 'social', kind: 'text', input: 'text', default: 'v23.0', env: 'HUB_META_GRAPH_VERSION', fromEnv: fromText, valid: matches(/^v\d{1,2}\.\d$/),
    label: 'Meta Graph API version', help: 'Change it only when Meta retires the current one.' },
  { key: 'social.linkedin_organization_id', group: 'social', kind: 'text', input: 'text', default: null, env: 'HUB_LINKEDIN_ORGANIZATION_ID', fromEnv: fromText, valid: matches(/^(urn:li:organization:)?\d{1,30}$/),
    label: 'LinkedIn Company Page id', help: 'The numeric organization id (the digits in the Page\'s admin address). Connect it using the LinkedIn setup card.' },
  { key: 'social.linkedin_ad_account_id', group: 'social', kind: 'text', input: 'text', default: null, env: 'HUB_LINKEDIN_AD_ACCOUNT_ID', fromEnv: fromText, valid: matches(/^(urn:li:sponsoredAccount:)?\d{1,30}$/),
    label: 'LinkedIn ad account id', help: 'The numeric id from Campaign Manager. Empty: LinkedIn ads are left out.' },
  { key: 'social.linkedin_client_id', group: 'social', kind: 'text', input: 'text', default: null, env: 'HUB_LINKEDIN_CLIENT_ID', fromEnv: fromText, valid: matches(/^[A-Za-z0-9_-]{4,100}$/),
    label: 'LinkedIn app client id', help: 'Used only to renew the Page access token by itself, with the refresh token and client secret in the LinkedIn setup card.' },
  { key: 'social.linkedin_ads_client_id', group: 'social', kind: 'text', input: 'text', default: null, env: 'HUB_LINKEDIN_ADS_CLIENT_ID', fromEnv: fromText, valid: matches(/^[A-Za-z0-9_-]{4,100}$/),
    label: 'LinkedIn advertising app client id', help: 'Only when ads use a second LinkedIn app. Empty: the Page app\'s client id.' },
  { key: 'social.linkedin_api_version', group: 'social', kind: 'text', input: 'text', default: '202609', env: 'HUB_LINKEDIN_API_VERSION', fromEnv: fromText, valid: matches(/^20\d{4}$/),
    label: 'LinkedIn API version', help: 'YYYYMM. Change it only when LinkedIn retires the current one.' },
  { key: 'social.linkedin_api_tier', group: 'social', kind: 'text', input: 'choice', default: 'development', env: null,
    choices: [{ value: 'development', label: 'Development (100 LinkedIn requests a day)' }, { value: 'standard', label: 'Standard' }],
    valid: value => value === 'development' || value === 'standard',
    label: 'LinkedIn API tier', help: 'The tier LinkedIn shows for the Community Management API on your app\'s Products tab. On Development, the Social Media Manager checks LinkedIn comments every two hours on the three newest posts and reads engagement for the eight newest posts, one at a time. Choose Standard once LinkedIn upgrades the app.' },
  { key: 'social.event_posts', group: 'social', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Post about new CMS data and observances', help: 'The weekly plan may write a post when Intel loads a new CMS or Census release, or a healthcare observance (such as Nurse Practitioner Week) is coming up. Every post still waits for your approval.' },
  { key: 'social.ad_comments', group: 'social', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Read and answer comments on ads', help: 'The Social Media Manager also reads comments on your running Meta ads, drafts a reply for each like any other comment, and tells you when one shows interest or asks about price. Every reply still waits for your approval unless you handed replies over.' },
  { key: 'social.founder_posts', group: 'social', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Write posts for my LinkedIn profile', help: 'The weekly plan also writes a few posts in your own voice for your personal LinkedIn profile. You approve each one, until you hand "Founder posts" over on the AI team page; then they publish at their time slots on their own. Without your personal token on the LinkedIn connection they are emailed for you to copy.' },
  { key: 'social.founder_posts_per_week', group: 'social', kind: 'number', input: 'number', default: 3, min: 0, max: 5, unit: 'posts', env: null, valid: wholeNumber(0, 5),
    label: 'Posts for my profile a week', help: 'How many posts for your personal LinkedIn profile the weekly plan writes (0 to 5).' },
  { key: 'ads.monthly_budget_cents', group: 'ads', kind: 'number', input: 'cents', default: null, min: 0, max: 10000000, env: null, valid: wholeNumber(0, 10000000),
    label: 'Most to spend on new campaigns a month', help: 'New LinkedIn, Meta and Google search campaigns only while this is set, each at most a thirtieth of it a day (or one short flight a month, below; never above the daily ad-set limit), created paused after you approve it. Handed over on the AI team page, they start on their own with your approved creative, together within this number. Empty: none.' },
  { key: 'ads.flight_days', group: 'ads', kind: 'number', input: 'number', default: null, min: 3, max: 30, unit: 'days', env: null, valid: wholeNumber(3, 30),
    label: 'Run each month\'s campaign as a short flight', help: 'Spends the monthly number in one campaign over about this many days (3 to 30), never below the platform\'s least daily budget (LinkedIn $10, Meta and Google $5), then it ends on its own. At $50, about 10 days on Meta or 5 on LinkedIn. Empty: each campaign gets a thirtieth a day.' },
  { key: 'ads.meta_audience_id', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[0-9]{5,30}$/),
    label: 'Meta retargeting audience', help: 'The id of a Custom Audience of your website visitors (Ads Manager → Audiences). New Meta campaigns show ads only to it.' },
  { key: 'ads.meta_pixel_id', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[0-9]{5,30}$/),
    label: 'Meta Pixel (dataset) id', help: 'Where leads from Meta ads are reported, when reporting leads is on.' },
  // Microsoft Advertising reporting (server/marketing/microsoft-connection.mjs): not secrets. The developer token and the sign-in are on
  // the Microsoft Advertising card on this page.
  { key: 'ads.microsoft_client_id', group: 'ads', kind: 'text', input: 'text', default: null, env: 'HUB_MSADS_CLIENT_ID', fromEnv: fromText,
    valid: matches(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
    label: 'Microsoft Advertising app client ID', help: 'The Application (client) ID of the app registration the Hub signs in to Microsoft Advertising with (Microsoft Entra → App registrations). Its redirect address is shown on the Microsoft Advertising card. Used only to read reports.' },
  { key: 'ads.microsoft_customer_id', group: 'ads', kind: 'text', input: 'text', default: '255204751', env: 'HUB_MSADS_CUSTOMER_ID', fromEnv: fromText,
    valid: matches(/^[1-9]\d{0,14}$/),
    label: 'Microsoft Advertising customer ID', help: 'The customer (manager) ID the Intel ad account 189422935 belongs to: the cid in a Microsoft Advertising address.' },
  { key: 'ads.linkedin_intel_identity', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[1-9]\d{0,29}:[1-9]\d{0,29}$/),
    label: 'Intel LinkedIn ad account and Company Page', help: 'Enter the Intel ad account id, a colon, and the Intel Company Page id. This selects Intel only for LinkedIn paid campaigns, leaving organic publishing unchanged. The provider must confirm the account belongs to the Page. Leads are reported to Intel LinkedIn conversion rule id, not the other account\'s rule. Clear this setting to use the other paid connection.' },
  { key: 'ads.linkedin_conversion_id', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[0-9]{3,30}$/),
    label: 'LinkedIn conversion rule id', help: 'The conversion in Campaign Manager that leads from LinkedIn ads are reported to when Intel LinkedIn ad account and Company Page is empty (its token needs the rw_conversions permission).' },
  { key: 'ads.linkedin_intel_conversion_id', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[0-9]{3,30}$/),
    label: 'Intel LinkedIn conversion rule id', help: 'The conversion in the Intel LinkedIn ad account that leads from its ads are reported to, while Intel LinkedIn ad account and Company Page is set. The advertising token needs the rw_conversions permission. Empty: those leads are not reported.' },
  { key: 'ads.google_conversion_action', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[0-9]{1,20}$/),
    label: 'Google Ads conversion action id', help: 'Where leads from Google search ads are reported: a conversion action that imports conversions from clicks (Google Ads → Goals → Conversions → New → Import → API or uploads → Track conversions from clicks). Its id is the number after ctId= in its page\'s address. Only the click ID and time are sent, by Google\'s Data Manager API: enable it in the Hub service account\'s Cloud project.' },
  { key: 'ads.server_conversions', group: 'ads', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Report leads to the ad platforms', help: 'Tells Meta and LinkedIn, by a hashed work email and the ad click ID, and Google by the ad click ID alone, when a county report or trial request came from their ad. Turn on only after your privacy notice says so (Intel\'s does).' },
  { key: 'ads.google_customer_id', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[0-9]{10}$/),
    label: 'Google Ads customer id', help: 'The 10-digit account number, without dashes. The Hub signs in as its Google service account (the Search Console key), which needs Standard access to this account or its manager. Until then, approved search campaigns are emailed as an import file instead.' },
  { key: 'ads.google_login_customer_id', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[0-9]{10}$/),
    label: 'Google Ads manager account id', help: 'Optional: the manager account the API signs in through, without dashes.' },
  { key: 'ads.google_client_id', group: 'ads', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^[0-9A-Za-z._-]{10,200}$/),
    label: 'Google Ads OAuth client id', help: 'Optional, and only to sign in as a person instead of the service account: from the Google Cloud project that has Google Ads API access.' },
  { key: 'ads.google_api_version', group: 'ads', kind: 'text', input: 'text', default: 'v26', env: null, valid: matches(/^v[0-9]{2}$/),
    label: 'Google Ads API version', help: 'Change when Google retires this version.' },
  { key: 'ads.google_competitor_keywords', group: 'ads', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Bid on competitor names', help: 'Lets search campaigns include competitors\' names as keywords. Ad text never names a competitor.' },
  // Empty is the default ($8.00); 0 is the owner's explicit "no limit", since an emptied setting reads as its default (review 2026-12-02).
  { key: 'ads.google_max_cpc_cents', group: 'ads', kind: 'number', input: 'cents', default: 800, min: 0, max: 100000, env: null, valid: wholeNumber(0, 100000),
    label: 'Most to pay for one click', help: 'The most a new Google search campaign may pay for one click (Maximize clicks, with this as its limit). Empty: $8.00. 0: no limit, so Google may bid any amount.' },
  // Google and LinkedIn (2026-12-08). Meta stays off until it is added here. A saved list is left as the owner set it, except a list that was only google, which returns to this default.
  { key: 'ads.platforms', group: 'ads', kind: 'list', input: 'lines', default: ['google', 'linkedin'], env: null, valid: listOf(value => adPlatformNames.includes(value), 3),
    label: 'Platforms to advertise on', help: 'One per line: google, linkedin, meta. The month\'s new campaigns are planned only on these, in the order LinkedIn, Meta, Google search. Default: google and linkedin. Campaigns already running are not changed.' },
  { key: 'ads.google_call_button', group: 'ads', kind: 'flag', input: 'toggle', default: true, env: null,
    label: 'Call button on search ads', help: 'Adds the product\'s published phone number (Intel: (877) 521-2890) as a call button on new Google search campaigns, beside their sitelinks and callouts. Google reviews the number before it shows.' },
  { key: 'social.image_urls', group: 'social', kind: 'list', input: 'lines', default: [], env: 'HUB_SOCIAL_IMAGE_URLS', fromEnv: fromList, valid: listOf(isHttps),
    label: 'Approved brand images', help: 'Https addresses of images approved for Instagram posts, one per line (at most 20). Instagram posts need an image; without any, Instagram is left out of the plan.' },
  { key: 'social.target_cost_cents', group: 'social', kind: 'number', input: 'cents', default: null, min: 1, max: 10_000_000, env: 'HUB_SOCIAL_TARGET_COST_PER_RESULT_CENTS', fromEnv: fromNumber, valid: wholeNumber(1, 10_000_000),
    label: 'Target cost per lead or sign-up', help: 'The daily ad review judges ads against it. Empty: ads are judged against each other only.' },
  { key: 'social.max_daily_budget_cents', group: 'social', kind: 'number', input: 'cents', default: null, min: 1, max: 10_000_000, env: 'HUB_SOCIAL_AD_MAX_DAILY_BUDGET_CENTS', fromEnv: fromNumber, valid: wholeNumber(1, 10_000_000),
    label: 'Most any ad may spend per day', help: 'The Social Media Manager may propose a budget increase only up to this, and only you can approve one. Empty: no increase is ever proposed.' },
  { key: 'creative.enabled', group: 'creative', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Turn on the Creative Director', help: 'Lets the Creative Director turn the marketing plans into ad images and videos for your approval. It also needs "Run the AI team" on and the agent resumed on the AI team page. Off: creative you already approved is still handed over.' },
  { key: 'creative.daily_render_cap', group: 'creative', kind: 'number', input: 'number', default: 40, min: 0, max: 1000, unit: 'renders', env: null, valid: wholeNumber(0, 1000),
    label: 'Most renders a day', help: 'Images and videos started per Eastern day, across every server (0 to 1,000). 0 renders nothing.' },
  { key: 'creative.vision_review', group: 'creative', kind: 'flag', input: 'toggle', default: false, env: null,
    label: 'Have a model look at each image before you see it', help: 'A model reads each finished ad image as a person in a feed would. Cut-off, overlapping, unreadable or garbled text, or a wrong figure, is never shown to you; a weak image comes with a warning and the model\'s note. About a cent an image, from the Creative Director\'s budget.' },
  { key: 'creative.vision_min_score', group: 'creative', kind: 'number', input: 'number', default: 3, min: 1, max: 5, unit: 'points', env: null, valid: wholeNumber(1, 5),
    label: 'Least score from the image review', help: 'The image review scores each image 1 to 5 as its audience would. Below this, the image comes to you with a warning, so it is never approved on its own (1 to 5).' },
  // AI workforce review, 2026-12-09 (20261210130000_creative_stock.sql).
  { key: 'creative.stock_weeks', group: 'creative', kind: 'number', input: 'number', default: 2, min: 0, max: 8, unit: 'weeks', env: null, valid: wholeNumber(0, 8),
    label: 'Weeks of creative to keep ready', help: 'How many weeks of approved, unused images the Creative Director keeps ready for each product and platform, counted from the week\'s planned posts (0 to 8). While that much is ready it opens no new brief for the week\'s posts; ads are always made. 0 means it makes creative for the posts only when none is ready.' },
  { key: 'creative.video_provider', group: 'creative', kind: 'text', input: 'choice', default: 'internal', env: null,
    choices: [{ value: 'internal', label: 'Made by the Hub (no paid narration)' }, { value: 'heygen', label: 'HeyGen presenter videos' }, { value: 'narrated', label: 'Hub videos with ElevenLabs narration' }, { value: 'hybrid', label: 'Hybrid: narrated Hub videos and selected presenters' }], valid: value => ['internal', 'heygen', 'narrated', 'hybrid'].includes(value),
    label: 'How videos are made', help: 'Narrated and hybrid modes require HUB_ELEVENLABS_API_KEY and HUB_ELEVENLABS_VOICE_ID in Railway and consume provider credits. Hybrid uses HeyGen only for longer proof videos with a configured presenter; six-second bumpers use the Hub. New Studio narrated and hybrid presenter videos require your review. HeyGen-only mode retains its existing behavior.' },
  { key: 'seo.search_console_sites', group: 'seo', kind: 'list', input: 'lines', default: [], env: 'HUB_SEARCH_CONSOLE_SITES', fromEnv: fromSites, valid: listOf(searchConsoleSite, 10),
    label: 'Search Console properties', help: 'One per line, exactly as Search Console names them: sc-domain:cmcarebase.com for a domain property, https://www.caremetricintel.com/ (with its final /) for an address prefix. At most 10.' },
  { key: 'analytics.intel_visitors', group: 'analytics', kind: 'flag', input: 'toggle', default: true, env: null,
    label: 'Read Intel website sessions', help: 'Adds anonymous public-site session counts to the Monday scorecard. Requires the native Intel measurement endpoint and the same HUB_VISITOR_METRICS_KEY on both services. Counts begin when collection starts; missing historical weeks stay unavailable.' },
  { key: 'analytics.google_carebase_property', group: 'analytics', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^(properties\/)?\d{4,20}$/),
    label: 'CareBase Google Analytics property ID', help: 'The number in Google Analytics → Admin → Property details (for example 564318607). The Monday scorecard reads CareBase\'s weekly website visitors from it with the Search Console service account, which needs Viewer access in Google Analytics. Empty: CareBase visitors are not read.' },
  { key: 'analytics.google_intel_property', group: 'analytics', kind: 'text', input: 'text', default: null, env: null, valid: matches(/^(properties\/)?\d{4,20}$/),
    label: 'Intel Google Analytics property ID', help: 'Intel\'s property number in Google Analytics. Used for Intel\'s weekly website visitors only while Read Intel website sessions is off or not set up. Empty: Intel is read from its own measurement alone.' },
]);

const byKey = new Map(settingsCatalog.map(entry => [entry.key, entry]));
// Variables nothing reads any more and no setting replaces. HUB_BOOKING_URL: CareMetric offers no demos, calls or meetings (owner
// decision 2026-11-09), so no message carries a booking page. HUB_APOLLO_API_KEY: the Hub finds people and addresses itself (owner
// decision 2026-11-13). ZEROBOUNCE_API_KEY and BOUNCER_API_KEY: the Hub asks no address verification service (owner decision
// 2026-11-28).
export const retiredVariables = Object.freeze(['HUB_BULK_EMAIL_FROM', 'HUB_BOOKING_URL', 'HUB_APOLLO_API_KEY', 'ZEROBOUNCE_API_KEY', 'BOUNCER_API_KEY',
  'INTEL_FIXED_INTRO_ENABLED']);
/**
 * Settings nothing reads any more. Their rows stay in the database, because the release gates that created them still check for them,
 * and no page shows them. growth.short_first_email ("Test a short first email") was a half-and-half test of a first email that holds
 * only the agency's market report: every such first email is that form since 2026-11-17 (growth/draft.mjs), by the owner's decision.
 * creative.county_snapshots_per_week ("County snapshots a week") drew one county's figure for ads and posts that reach the roster's
 * whole states: no marketing names one county unless it is shown only in that county (owner decision 2026-11-20), so none is drawn.
 * growth.address_service ("Ask a verification service when a mail server won't answer") and growth.address_service_daily ("Most
 * verification service checks a day") asked ZeroBounce or Bouncer about an address a business's mail server would not confirm: the Hub
 * uses no verification service (owner decision 2026-11-28), so only the mail server is asked.
 */
// growth.quality_writer ("Write first emails on the top model") was retired on December 2, 2026, when every email, first or not, moved
// to the top model: there was nothing left for it to choose.
// billing.intel_first_year_rates ("Intel first-year introductory rates") was retired on December 13, 2026: Intel's prices are permanent
// (owner direction 2026-12-08), Hub #454 stopped loading the first-year rates, and while the setting stayed on every new Intel trial and
// checkout was refused for want of them. Billing no longer reads it (server/billing.mjs), so it can't be turned back on.
export const retiredSettings = Object.freeze([Object.freeze({ key: 'growth.short_first_email', kind: 'flag' }), Object.freeze({ key: 'growth.quality_writer', kind: 'flag' }),
  Object.freeze({ key: 'creative.county_snapshots_per_week', kind: 'number' }),
  Object.freeze({ key: 'growth.address_service', kind: 'flag' }), Object.freeze({ key: 'growth.address_service_daily', kind: 'number' }),
  Object.freeze({ key: 'billing.intel_first_year_rates', kind: 'flag' })]);
const usable = (entry, value) => {
  if (value === null || value === undefined) return false;
  if (entry.kind === 'flag') return typeof value === 'boolean';
  return entry.valid ? entry.valid(value) : false;
};
const present = value => typeof value === 'string' && value.trim().length > 0;

/** The value a Railway variable gave, the way the server read it before settings, or undefined when it gives none the server can use. */
export function settingFromEnv(entry, env) {
  if (!entry.env) return undefined;
  const raw = env?.[entry.env];
  if (!present(raw)) return undefined;
  const value = entry.fromEnv(raw);
  return usable(entry, value) ? value : undefined;
}

/** A value from the Settings page, tidied (trimmed text, whole lines) and checked; null clears the setting. Throws 400 when unusable. */
export function settingInput(entry, value) {
  if (value === null) return null;
  let tidy = value;
  if (entry.kind === 'text' && typeof value === 'string') tidy = value.trim();
  if (entry.kind === 'list' && Array.isArray(value)) tidy = [...new Set(value.filter(item => typeof item === 'string').map(item => item.trim()).filter(Boolean))];
  if ((entry.kind === 'text' && tidy === '') || (entry.kind === 'list' && Array.isArray(tidy) && tidy.length === 0)) return null;
  if (!usable(entry, tidy)) throw new HttpError(400, `${entry.label}: ${entry.help}`);
  return tidy;
}

const keyPattern = /^[a-z][a-z0-9_]{1,30}\.[a-z][a-z0-9_]{1,60}$/;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

export function hubSettings({
  pool = null, features = new Set(), env = process.env, refreshMs = 30_000, log = console,
  call = (operation, args = []) => transaction(pool, async client =>
    (await client.query(`select ${operation}(${args.map((_, index) => `$${index + 1}`).join(', ')}) as result`, args)).rows[0].result),
  session = (token, work) => withSession(pool, token, work),
}) {
  const declared = features?.has?.(settingsFeature) === true;
  // The values read from the database, or null until they have been read once (then the Railway variables are used, as before).
  let stored = null;
  let timer = null;

  function get(key) {
    const entry = byKey.get(key);
    if (!entry) throw new Error(`Unknown Hub setting ${key}.`);
    if (declared && stored !== null) return usable(entry, stored[key]) ? stored[key] : entry.default;
    const value = settingFromEnv(entry, env);
    return value === undefined ? entry.default : value;
  }

  // Copies the Railway values into settings nobody has set, once per process. It must succeed before the database's values replace
  // the variables: otherwise a copy that failed would let the still-empty settings turn everything back to its default.
  let copiedIn = false;
  async function copyIn() {
    if (copiedIn) return;
    const copies = {};
    const unusable = [];
    for (const entry of settingsCatalog) {
      const value = settingFromEnv(entry, env);
      if (value !== undefined) copies[entry.key] = { value, from: entry.env };
      else if (entry.env && present(env?.[entry.env])) unusable.push(entry);
    }
    const copied = Object.keys(copies).length ? await call('private.hub_settings_import', [copies]) : [];
    copiedIn = true;
    for (const entry of unusable) log.warn?.(`${entry.env} has a value the Hub cannot use, so it was not copied into "${entry.label}". Set it on the Settings page.`);
    if (Array.isArray(copied) && copied.length) log.info?.(`Hub settings: copied ${copied.length} Railway variable(s) into Settings: ${copied.map(key => byKey.get(key)?.env).join(', ')}.`);
    const leftover = settingsCatalog.map(entry => entry.env).filter(name => name && present(env?.[name]));
    if (leftover.length) log.info?.(`Hub settings: these Railway variables are no longer read and can be deleted: ${leftover.join(', ')}. Change them on the Settings page.`);
  }

  async function refresh() {
    if (!declared) return false;
    await copyIn();
    const values = await call('private.hub_settings_values');
    stored = values && typeof values === 'object' && !Array.isArray(values) ? values : {};
    return true;
  }

  /** Copies the Railway values in (once), reads the settings, and keeps reading them. Never throws: the variables apply until it works. */
  async function start() {
    for (const name of retiredVariables) if (present(env?.[name])) log.warn?.(`${name} is set but no longer used. Remove it from the service.`);
    if (!declared) {
      log.info?.('Hub settings: the Railway variables apply until supabase/migrations/20261109150000_hub_settings.sql is applied.');
      return;
    }
    try {
      // Every refresh copies the Railway values in first until that has worked, so a failure here is retried by the timer.
      await refresh();
    } catch {
      log.warn?.('Hub settings could not be read; the Railway variables apply until they can. It will retry.');
    }
    timer = setInterval(() => { refresh().catch(() => log.warn?.('Hub settings could not be refreshed; the last values apply. It will retry.')); }, refreshMs);
    timer.unref?.();
  }

  function stop() { if (timer) clearInterval(timer); timer = null; }

  /** The owner's view: every setting with its group, what it means, its value and where it came from. */
  async function list(token) {
    if (!declared) {
      // Before the migration, the page shows what the Railway variables give, read-only.
      await session(token, db => db.query('select hub.authorize_app_admin()'));
      return view(new Map(), false);
    }
    const rows = await session(token, async db => (await db.query('select hub.get_hub_settings() as result')).rows[0].result);
    return view(new Map((Array.isArray(rows) ? rows : []).map(row => [row.key, row])), true);
  }

  function view(rows, editable) {
    return {
      editable,
      groups: settingGroups.map(group => ({
        ...group,
        settings: settingsCatalog.filter(entry => entry.group === group.id).map(entry => {
          const row = rows.get(entry.key) ?? null;
          const fromEnv = settingFromEnv(entry, env);
          const value = editable ? (usable(entry, row?.value) ? row.value : null) : (fromEnv ?? null);
          return {
            key: entry.key, label: entry.label, help: entry.help, input: entry.input, default: entry.default,
            ...(entry.choices ? { choices: entry.choices } : {}), ...(entry.min !== undefined ? { min: entry.min, max: entry.max } : {}), ...(entry.unit ? { unit: entry.unit } : {}),
            value, effective: value ?? entry.default,
            source: value === null ? 'default' : editable ? (row?.importedFrom ? 'copied' : 'hub') : 'railway',
            variable: entry.env ?? null, variableSet: Boolean(entry.env) && present(env?.[entry.env]),
            changedAt: row?.changedAt ?? null,
          };
        }),
      })),
    };
  }

  /** Saves one setting (or clears it with null) and applies it on this server at once. Returns the owner's view. */
  async function save(token, input) {
    const keys = Object.keys(input ?? {});
    if (keys.length !== 3 || !['key', 'value', 'expectedChangedAt'].every(key => keys.includes(key))) throw new HttpError(400, 'Invalid setting.');
    if (!declared) throw new HttpError(409, 'Apply the Hub settings migration (20261109150000_hub_settings.sql) before changing settings here.');
    const entry = typeof input.key === 'string' && keyPattern.test(input.key) ? byKey.get(input.key) : null;
    if (!entry) throw new HttpError(404, 'Unknown setting.');
    if (typeof input.expectedChangedAt !== 'string' || !instant.test(input.expectedChangedAt)) throw new HttpError(400, 'Invalid setting version.');
    const value = settingInput(entry, input.value);
    await session(token, db => db.query('select hub.set_hub_setting($1, $2::jsonb, $3) as result', [entry.key, JSON.stringify(value), input.expectedChangedAt]));
    await refresh().catch(() => log.warn?.('The saved setting applies within a minute; it could not be read back at once.'));
    return list(token);
  }

  async function admin(token, input) {
    if (input?.action === 'list' && Object.keys(input).length === 1) return list(token);
    if (input?.action === 'save') { const { action: _action, ...rest } = input; return save(token, rest); }
    throw new HttpError(400, 'Invalid settings request.');
  }

  /** A function that reads one setting each time it is called, for services that take live values (server/live.mjs). */
  const reader = key => { get(key); return () => get(key); };

  return { declared, get, reader, refresh, start, stop, admin, list, save };
}
