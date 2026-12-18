/**
 * Google search ads (owner decision 2026-11-13): the Social Media Manager writes one search campaign a month per marketed product (keywords,
 * negative keywords and a responsive search ad, from the fact sheet), proposed for the owner's approval. On approval it is created PAUSED
 * through the Google Ads API when the API is set up (Settings → Paid ads → Google Ads customer id, and the Hub's Google service account
 * added as a Standard user in Google Ads); until then the same plan is emailed as an import file for Google Ads Editor. Competitors' names may be keywords only with
 * Settings → Paid ads → "Bid on competitor names" on, and never appear in ad text.
 *
 * Review of Intel's ads (owner direction 2026-12-02, "fix everything"): the November campaign ran with 6 headlines, one of which ("Made by a
 * Home Health Owner") broke the founder's story, keywords for home health and hospice only, no competitor keywords and no sitelinks,
 * callouts or call button. So a plan is now proposed only with at least 10 headlines and 3 descriptions (`checkGooglePlan` with `full`),
 * the prompt names the product's whole audience, its offers and the competitor keywords to add, and every campaign gets the product's
 * own sitelinks, callouts and call button (`searchAssets`) and, when set, a most-per-click limit (Settings → Paid ads).
 */
import { callsMarketingEstimate, namesCompetitor, textProblems } from '../content/validate.mjs';
import { readCredentials, signAssertion, tokenUrl } from '../seo/search-console.mjs';
import { factSheetText, onFactsChange, products, trialCardTerms } from '../content/facts.mjs';
import { playbookText } from '../../growth/playbook.mjs';

export const googlePromptVersion = 'google-search.3';
export const matchTypes = Object.freeze(['EXACT', 'PHRASE', 'BROAD']);
const limits = { headline: 30, description: 90, keyword: 80, headlines: 15, descriptions: 4, keywords: 40, negatives: 40 };
/** The least a campaign is proposed with (review 2026-12-02): Google mixes up to 15 headlines, and an ad with few of them shows less. */
export const fullPlan = Object.freeze({ headlines: 10, descriptions: 3, keywords: 15 });

const buildGoogleSystem = () => `You write one Google search campaign for a CareMetric product: the keywords people type when they look for what it does, negative keywords that keep away searches it cannot help, and one responsive search ad. CareMetric's owner approves the campaign before it exists; code checks every word.

Rules:
- Headlines: write 15, each at most 30 characters, each able to stand alone; Google mixes them, so no two may say the same thing. Descriptions: 4, each at most 90 characters, complete sentences. Code drops any line that breaks a rule below, and a campaign left with fewer than ${fullPlan.headlines} headlines or ${fullPlan.descriptions} descriptions is not proposed.
- Across the headlines, cover what makes a searcher click: the free report or trial on the landing page; the free trial's length; that no credit card is needed to start (CareMetric Intel); the offer in the fact sheet's Offers when there is one, named as written and never with an amount or a percent; and the reasons to choose the product from the fact sheet, one per headline.
- State facts about CareMetric only from the fact sheet below, exactly as written. No number, price, discount or claim that is not there; no promise of referrals, revenue or compliance; never a competitor's name in a headline or description.
- Tell the founder's story only as the fact sheet tells it: the founder manages a home health and hospice company and owns none, so never "made by an owner", "built by an agency owner" or anything like it.
- Speak to the product's whole audience in the request (audience). For CareMetric Intel, never address the reader only as an agency: write for healthcare organizations that depend on referrals, and name a kind of organization only in a headline meant for it.
- Name CareMetric Intel's datasets as the fact sheet does: "CMS and other datasets". Never say "public data", "publicly available data", "public datasets", or "open data". Intel's reports and rankings are built with proprietary formulas. Do not call the datasets themselves proprietary, exclusive, or licensed. In outreach and marketing, never say "estimates" or "labeled estimates". Say the figure is built with our proprietary formulas using CMS data.
- Keywords: 25 to 40 short phrases the request's audience would search for, with a match type: EXACT, PHRASE or BROAD. Prefer PHRASE and EXACT. For CareMetric Intel, cover every kind of organization in its audience (owners, administrators, marketers and liaisons of each), plus healthcare referral marketing, market research and competitor research in general; for CareBase, a Pennsylvania personal care home or assisted living owner.
- Negative keywords: 10 to 40 words or phrases for searches the product cannot help: jobs and careers, patient care at home, free software lists, logins of other products, and similar.
- When the request says competitors are allowed, add every name in its competitorKeywords as an EXACT keyword, in lowercase (at most five); when it lists none, you may add up to five competitor product names as EXACT keywords. When competitors are not allowed, none.

Answer with one JSON object: keywords, negatives, headlines, descriptions.

${factSheetText()}

${playbookText()}`;
/** Built again whenever the facts change (onFactsChange), so the model quotes the prices the checks hold it to. */
export let googleSystem = buildGoogleSystem();
onFactsChange(() => { googleSystem = buildGoogleSystem(); });

export const googleSchema = { type: 'object', additionalProperties: false, required: ['keywords', 'negatives', 'headlines', 'descriptions'], properties: {
  keywords: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'match'], properties: { text: { type: 'string' }, match: { type: 'string', enum: [...matchTypes] } } } },
  negatives: { type: 'array', items: { type: 'string' } }, headlines: { type: 'array', items: { type: 'string' } }, descriptions: { type: 'array', items: { type: 'string' } },
} };

const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const unique = list => [...new Map(list.map(item => [JSON.stringify(item).toLowerCase(), item])).values()];

/**
 * The plan as code keeps it, or the reason it cannot be used: lengths and counts, every headline and description through the fact-sheet
 * checks (a competitor named, a number or price not on the sheet, a promise), keywords plain words, competitor keywords only when allowed.
 */
export function checkGooglePlan(raw, { factsKey, competitors = false, full = false }) {
  const problems = new Set();
  const fits = (text, max) => text && text.length <= max && !/[<>{}\n]/.test(text);
  const copy = (list, max, kind) => unique((Array.isArray(list) ? list : []).map(clean).filter(text => {
    if (!fits(text, max)) { problems.add(`${kind}_length`); return false; }
    const found = textProblems(text, { product: factsKey });
    if (factsKey === 'intel' && callsMarketingEstimate(text)) found.unshift('estimate_claim');
    if (namesCompetitor(text)) found.unshift('competitor_named');
    if (found.length) { problems.add(found[0]); return false; }
    return true;
  }));
  const headlines = copy(raw?.headlines, limits.headline, 'headline').slice(0, limits.headlines);
  const descriptions = copy(raw?.descriptions, limits.description, 'description').slice(0, limits.descriptions);
  const keywords = unique((Array.isArray(raw?.keywords) ? raw.keywords : []).map(item => ({ text: clean(item?.text).toLowerCase(), match: matchTypes.includes(item?.match) ? item.match : 'PHRASE' }))
    .filter(item => /^[a-z0-9][a-z0-9 &'+-]{1,79}$/.test(item.text) && (competitors || !namesCompetitor(item.text)))).slice(0, limits.keywords);
  const negatives = unique((Array.isArray(raw?.negatives) ? raw.negatives : []).map(item => clean(item).toLowerCase()).filter(text => /^[a-z0-9][a-z0-9 &'+-]{0,79}$/.test(text))).slice(0, limits.negatives);
  // `full` is the bar a new plan must clear (fullPlan); a plan the owner already approved is held only to the floor a campaign can run with.
  const least = full ? fullPlan : { headlines: 3, descriptions: 2, keywords: 5 };
  if (headlines.length < least.headlines || descriptions.length < least.descriptions || keywords.length < least.keywords) {
    return { ok: false, reason: headlines.length < least.headlines ? 'headlines' : descriptions.length < least.descriptions ? 'descriptions' : 'keywords', problems: [...problems],
      kept: { headlines: headlines.length, descriptions: descriptions.length, keywords: keywords.length } };
  }
  return { ok: true, plan: { keywords, negatives, headlines, descriptions }, problems: [...problems] };
}

const csvCell = value => (/[",\n]/.test(String(value ?? '')) ? `"${String(value).replace(/"/g, '""')}"` : String(value ?? ''));

/**
 * Each product's sitelinks, callouts and call button (review 2026-12-02), added to every new search campaign: its own published pages and
 * support line, never written by the model. Anything commercial (the trial's length, that no card is needed to start, the plan names, free
 * onboarding) is read from the product's facts as they stand when the campaign is made (Intel's live catalog, facts.mjs), so a term that
 * changes or is not confirmed is left out rather than repeated; and every line must pass the same checks as ad copy (`textProblems`), or
 * it is dropped too. Sitelink text is at most 25 characters and each description line at most 35 (both lines or none); a callout at most 25.
 * CareBase has none yet.
 */
const intelSite = 'https://www.caremetricintel.com';
const careMetricAdsCustomer = '3021386768';
export const intelLeadActionIds = Object.freeze({ hub: '7909754311', ga4: '7937439569' });
const intelLeadActions = {
  [intelLeadActionIds.hub]: 'Hub lead (Google ad click)',
  [intelLeadActionIds.ga4]: 'GA4 generate_lead',
};

function reportedMetric(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  if ((typeof value !== 'number' && typeof value !== 'string') || !Number.isFinite(Number(value)))
    throw failure('google_response_invalid');
  return Number(value);
}
// Intel's published sales and support line (caremetricintel.com footer), never anyone's own number.
const intelPhone = '(877) 521-2890';
const passes = (text, max) => typeof text === 'string' && text.length > 0 && text.length <= max && textProblems(text, { product: 'intel' }).length === 0;
const bothLines = lines => (lines.length === 2 && lines.every(line => passes(line, 35)) ? lines : []);

/** The product's sitelinks, callouts and call button from its facts as they stand now, or null when it has none. */
export function searchAssets(product) {
  if (product !== 'caremetric-intel') return null;
  const intel = products.intel;
  const days = Number.isSafeInteger(intel.trialDays) && intel.trialDays > 0 ? intel.trialDays : null;
  const offers = Array.isArray(intel.offers) ? intel.offers : [];
  const trialLine = days ? offers.find(line => line.startsWith(`A ${days}-day free trial`)) ?? null : null;
  const noCard = Boolean(trialLine?.includes(trialCardTerms));
  const planLine = offers.find(line => line.startsWith('Intel plans: ')) ?? null;
  const plans = planLine?.match(/^Intel plans: ([^.]+)\./)?.[1] ?? null;
  const freeOnboarding = Boolean(planLine?.includes('Onboarding is free on every plan.'));
  const sitelinks = [
    { text: 'Plans & Pricing', url: `${intelSite}/pricing`, lines: bothLines([plans && `${plans} plans`, freeOnboarding && 'Free onboarding on every plan'].filter(Boolean)) },
    { text: 'Product Tour', url: `${intelSite}/product-tour`, lines: bothLines(['See how CareMetric Intel works', 'Short videos of each feature']) },
    { text: 'All Features', url: `${intelSite}/features`, lines: bothLines(['Market research, CRM and reports', 'Everything Intel does, by area']) },
    { text: 'Compare Software', url: `${intelSite}/compare`, lines: bothLines(['See how Intel compares', 'Side by side with other tools']) },
    ...(trialLine ? [{ text: 'Start Free Trial', url: `${intelSite}/login?signup=true`, lines: bothLines([`Try it free for ${days} days`, noCard && 'No credit card needed to start'].filter(Boolean)) }] : []),
  ].filter(link => passes(link.text, 25));
  const callouts = [trialLine && `${days}-Day Free Trial`, noCard && 'No Card Needed to Start', freeOnboarding && 'Free Onboarding', 'CMS and Census Data', 'Built for Healthcare']
    .filter(text => passes(text, 25));
  return { sitelinks, callouts, phone: intelPhone };
}
/** Competitors whose names Intel's search campaigns bid on when Settings → Paid ads → "Bid on competitor names" is on: the products its own
 * comparison pages name. "Aline" is left out: alone it is too common a word to bid on. */
export const competitorKeywords = Object.freeze({ 'caremetric-intel': Object.freeze(['trella health', 'definitive healthcare', 'marketware', 'welcomehome software']) });

/** The plan as one CSV for Google Ads Editor (Account → Import → From file): the campaign (paused), its keywords and negatives, and the ad. */
export function editorCsv(plan, { name, finalUrl, dailyBudgetCents, states = [] }) {
  const header = ['Campaign', 'Campaign Type', 'Campaign Status', 'Budget', 'Networks', 'Location', 'Ad Group', 'Keyword', 'Criterion Type', 'Final URL',
    ...Array.from({ length: 15 }, (_, i) => `Headline ${i + 1}`), ...Array.from({ length: 4 }, (_, i) => `Description ${i + 1}`)];
  const row = values => header.map(column => csvCell(values[column] ?? '')).join(',');
  const group = `${name} - search`;
  const matchName = { EXACT: 'Exact', PHRASE: 'Phrase', BROAD: 'Broad' };
  // Keep the same locations as an API launch. Each location needs its own campaign row in Editor; qualifying the state with its
  // country also keeps a state name from being interpreted as a city. Only an unscoped campaign gets the whole country.
  const locations = states.length ? [...new Set(states.map(state => `${state.name}, United States`))] : ['United States'];
  return [header.map(csvCell).join(','),
    row({ Campaign: name, 'Campaign Type': 'Search', 'Campaign Status': 'Paused', Budget: (dailyBudgetCents / 100).toFixed(2), Networks: 'Google search', Location: locations[0] }),
    ...locations.slice(1).map(location => row({ Campaign: name, Location: location })),
    ...plan.keywords.map(keyword => row({ Campaign: name, 'Ad Group': group, Keyword: keyword.text, 'Criterion Type': matchName[keyword.match] })),
    ...plan.negatives.map(text => row({ Campaign: name, Keyword: text, 'Criterion Type': 'Campaign Negative Broad' })),
    row({ Campaign: name, 'Ad Group': group, 'Final URL': finalUrl, ...Object.fromEntries(plan.headlines.map((text, i) => [`Headline ${i + 1}`, text])),
      ...Object.fromEntries(plan.descriptions.map((text, i) => [`Description ${i + 1}`, text])) }),
  ].join('\n');
}

const failure = (code, transient = false) => Object.assign(new Error('Google Ads refused the request.'), { code, transient });
const calendarDay = value => typeof value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;

// Google's own enum names (SERVING, DISAPPROVED, NOT_CONVERSION_TRACKED, …): kept only when they look like one.
const enumWord = value => (typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,59}$/.test(value) ? value : null);
const count = value => { const n = Number(value); return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0; };
const cents = micros => { const n = Number(micros); return Number.isFinite(n) && n >= 0 ? Math.round(n / 10_000) : null; };
const dayOf = value => (typeof value === 'string' && calendarDay(value.slice(0, 10)) ? value.slice(0, 10) : null);
// Why the Data Manager API refused a request: the reason of its google.rpc.ErrorInfo (SERVICE_DISABLED, ACCESS_TOKEN_SCOPE_INSUFFICIENT),
// else the first field violation's reason (INVALID_NUMBER_FORMAT). Only the enum is kept, never the message or a field's value.
const dataManagerRefusal = data => {
  const details = Array.isArray(data?.error?.details) ? data.error.details : [];
  const info = details.find(detail => String(detail?.['@type'] ?? '').endsWith('google.rpc.ErrorInfo'));
  const violation = details.flatMap(detail => (Array.isArray(detail?.fieldViolations) ? detail.fieldViolations : []))[0];
  for (const value of [info?.reason, violation?.reason, data?.error?.status]) if (enumWord(value) && value !== 'INVALID_ARGUMENT') return value;
  return enumWord(data?.error?.status);
};
// A refused search keeps only Google's error enum (e.g. queryError.UNRECOGNIZED_FIELD), never its message text.
const searchRefusal = data => {
  for (const detail of Array.isArray(data?.error?.details) ? data.error.details : []) {
    for (const item of Array.isArray(detail?.errors) ? detail.errors : []) {
      for (const [kind, value] of Object.entries(item?.errorCode ?? {})) {
        const reason = `${kind}.${value}`;
        if (/^[a-zA-Z]{1,40}\.[A-Z][A-Z0-9_]{0,59}$/.test(reason)) return reason;
      }
    }
  }
  return null;
};

const clickText = value => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 200) : null);
const clickEnum = (value, allowed) => (allowed.includes(value) ? value : null);

/**
 * The Google ad behind each click of one day (owner, 2026-12-10: see how each lead found the website on the dashboard): from the day's
 * click_view rows, by gclid, the campaign, ad group, keyword and its match type, and the device; and from keyword_view, what that keyword
 * had that day in clicks and cost (cents), which is the click's own cost only when the keyword had one click. Exported for tests. A row
 * whose gclid is not a gclid is skipped; a keyword Google does not name is null, never guessed.
 */
export function clicksFromRows({ clicks = [], keywords = [] } = {}) {
  const spent = new Map();
  for (const row of keywords) {
    const key = `${row?.adGroup?.id ?? ''}~${row?.adGroupCriterion?.criterionId ?? ''}`;
    const before = spent.get(key) ?? { clicks: 0, micros: 0 };
    spent.set(key, { clicks: before.clicks + (Number(row?.metrics?.clicks) || 0), micros: before.micros + (Number(row?.metrics?.costMicros) || 0) });
  }
  const found = {};
  for (const row of clicks) {
    const gclid = row?.clickView?.gclid;
    if (typeof gclid !== 'string' || !/^[A-Za-z0-9_-]{10,200}$/.test(gclid)) continue;
    const criterion = /\/adGroupCriteria\/([0-9]{1,20})~([0-9]{1,20})$/.exec(String(row?.clickView?.keyword ?? ''));
    const keyword = criterion ? spent.get(`${criterion[1]}~${criterion[2]}`) : undefined;
    found[gclid] = {
      campaign: clickText(row?.campaign?.name), adGroup: clickText(row?.adGroup?.name), keyword: clickText(row?.clickView?.keywordInfo?.text),
      matchType: clickEnum(row?.clickView?.keywordInfo?.matchType, ['EXACT', 'PHRASE', 'BROAD']),
      device: clickEnum(row?.segments?.device, ['DESKTOP', 'MOBILE', 'TABLET', 'CONNECTED_TV']),
      keywordClicks: keyword && Number.isSafeInteger(keyword.clicks) ? keyword.clicks : null,
      keywordCostCents: keyword && Number.isFinite(keyword.micros) ? Math.round(keyword.micros / 10_000) : null,
    };
  }
  return found;
}

/**
 * The read-back of the account's running campaigns (review 2026-11-18): the raw rows of deliveryReport's searches, keyed by campaign id.
 * Exported for tests. `rows` is { account, campaigns, metrics, ads, locations }, each the `results` of one search.
 */
export function deliveryFromRows({ account = [], campaigns = [], metrics = [], ads = [], locations = [] }) {
  const customer = account[0]?.customer ?? {};
  const byId = new Map();
  for (const row of campaigns) {
    const id = String(row?.campaign?.id ?? '');
    if (!/^[0-9]{1,20}$/.test(id) || byId.has(id)) continue;
    const campaign = row.campaign;
    const budget = row.campaignBudget ?? {};
    byId.set(id, {
      id, name: String(campaign.name ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 120),
      status: enumWord(campaign.status), serving: enumWord(campaign.servingStatus), primary: enumWord(campaign.primaryStatus),
      reasons: (Array.isArray(campaign.primaryStatusReasons) ? campaign.primaryStatusReasons : []).map(enumWord).filter(Boolean).slice(0, 10),
      startDay: dayOf(campaign.startDateTime), endDay: dayOf(campaign.endDateTime),
      budget: { period: enumWord(budget.period), dailyCents: cents(budget.amountMicros), totalCents: cents(budget.totalAmountMicros) },
      locations: [], ads: { approved: 0, limited: 0, disapproved: 0, underReview: 0, other: 0 },
      impressions: 0, clicks: 0, costCents: 0, conversions: 0,
    });
  }
  for (const row of metrics) {
    const item = byId.get(String(row?.campaign?.id ?? ''));
    if (!item) continue;
    item.impressions += count(row.metrics?.impressions);
    item.clicks += count(row.metrics?.clicks);
    item.costCents += cents(row.metrics?.costMicros) ?? 0;
    item.conversions += Number.isFinite(Number(row.metrics?.conversions)) && Number(row.metrics.conversions) > 0 ? Number(row.metrics.conversions) : 0;
  }
  for (const row of ads) {
    const item = byId.get(String(row?.campaign?.id ?? ''));
    if (!item) continue;
    const approval = enumWord(row.adGroupAd?.policySummary?.approvalStatus);
    const review = enumWord(row.adGroupAd?.policySummary?.reviewStatus);
    if (approval === 'DISAPPROVED') item.ads.disapproved += 1;
    else if (approval === 'APPROVED') item.ads.approved += 1;
    else if (approval === 'APPROVED_LIMITED' || approval === 'AREA_OF_INTEREST_ONLY') item.ads.limited += 1;
    else if (review === 'REVIEW_IN_PROGRESS' || review === 'UNDER_APPEAL') item.ads.underReview += 1;
    else item.ads.other += 1;
  }
  for (const row of locations) {
    const item = byId.get(String(row?.campaign?.id ?? ''));
    const place = row?.campaignCriterion?.location?.geoTargetConstant;
    if (item && /^geoTargetConstants\/[0-9]{1,12}$/.test(String(place ?? '')) && !item.locations.includes(place)) item.locations.push(place);
  }
  for (const item of byId.values()) item.conversions = Math.round(item.conversions * 100) / 100;
  return {
    // JSON leaves out a field at its default, so a customer row without autoTaggingEnabled means false; no row at all means unknown.
    account: { autoTagging: account.length ? customer.autoTaggingEnabled === true : null,
      conversionTracking: enumWord(customer.conversionTrackingSetting?.conversionTrackingStatus) },
    campaigns: [...byId.values()],
  };
}

export const adwordsScope = 'https://www.googleapis.com/auth/adwords';
/** Google's Data Manager API, where offline click conversions go since the Google Ads API stopped taking new adopters (June 15, 2026). */
export const dataManagerScope = 'https://www.googleapis.com/auth/datamanager';
export const dataManagerIngestUrl = 'https://datamanager.googleapis.com/v1/events:ingest';

/**
 * The Google Ads API: an access token, and one atomic mutate that creates a PAUSED search campaign (its budget, United States targeting,
 * negative keywords, one ad group with its keywords and the responsive search ad). Nothing runs until the owner enables it in Google Ads,
 * unless the owner handed ad campaign launch over: then it is created ENABLED and ends with its month. `deliveryReport` reads back, and
 * never changes, what Google reports about the enabled campaigns.
 *
 * The token comes from an OAuth client's refresh token when all three are set, else from the Hub's Google service account
 * (`serviceAccount`, the HUB_SEARCH_CONSOLE_CREDENTIALS key) added as a Standard user in Google Ads, which needs no refresh token. API
 * access follows the Google Cloud project whose credentials make the call; developer tokens were retired on September 9, 2026, so one is
 * sent only when it is still set.
 */
export function googleAdsClient({ developerToken = '', clientId = '', clientSecret = '', refreshToken = '', serviceAccount = '', customerId = '', loginCustomerId = '', version = 'v26', fetchImpl = fetch, timeoutMs = 20_000, clock = () => Date.now() } = {}) {
  const customer = /^[0-9]{10}$/.test(customerId) ? customerId : null;
  const login = /^[0-9]{10}$/.test(loginCustomerId) ? loginCustomerId : null;
  const apiVersion = /^v[0-9]{2}$/.test(version) ? version : 'v26';
  const oauth = Boolean(clientId && clientSecret.length >= 10 && refreshToken.length >= 20);
  const account = oauth ? { state: 'unused' } : readCredentials(serviceAccount);
  const auth = oauth ? 'oauth' : account.state === 'ready' ? 'service_account' : null;
  const configured = Boolean(customer && auth);
  const devToken = developerToken.length >= 10 ? developerToken : '';
  // The service account asks for the scope the call needs (the Google Ads API's, or the Data Manager API's for conversions); a person's
  // refresh token carries the scopes they granted when they signed in.
  async function accessToken(signal, scope = adwordsScope) {
    const body = auth === 'oauth'
      ? new URLSearchParams({ grant_type: 'refresh_token', client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken }).toString()
      : new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signAssertion(account, { issuedAt: Math.floor(clock() / 1000), scope }) }).toString();
    let response;
    try {
      response = await fetchImpl(tokenUrl, { method: 'POST', redirect: 'error', signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(timeoutMs)]),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    } catch (error) { if (signal?.aborted) throw error; throw failure('google_unavailable', true); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok || typeof data?.access_token !== 'string' || !data.access_token) throw failure(response.status === 400 || response.status === 401 ? 'google_token_invalid' : 'google_unavailable', response.status === 429 || response.status >= 500 || response.ok);
    return data.access_token;
  }
  // Google's location for each US state, from its location suggestions (geoTargetConstants:suggest), never written by hand; kept for the
  // process. `states` is [{ code, name }]. A state without an exact enabled US State match fails as google_geo_unresolved.
  const stateCache = new Map();
  async function stateTargets(states, signal) {
    const missing = states.filter(state => !stateCache.has(state?.code));
    if (states.some(state => !/^[A-Z]{2}$/.test(String(state?.code ?? '')) || !state?.name)) throw failure('google_geo_unresolved');
    if (missing.length) {
      const token = await accessToken(signal);
      let response;
      try {
        response = await fetchImpl(`https://googleads.googleapis.com/${apiVersion}/geoTargetConstants:suggest`, { method: 'POST', redirect: 'error',
          signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(timeoutMs)]),
          headers: { Authorization: `Bearer ${token}`, ...(devToken ? { 'developer-token': devToken } : {}), 'Content-Type': 'application/json', ...(login ? { 'login-customer-id': login } : {}) },
          body: JSON.stringify({ locale: 'en', countryCode: 'US', locationNames: { names: missing.map(state => state.name) } }) });
      } catch (error) { if (signal?.aborted) throw error; throw failure('google_unavailable', true); }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw failure(response.status === 401 || response.status === 403 ? 'google_permission'
        : response.status === 429 || response.status >= 500 ? 'google_unavailable' : 'google_geo_unresolved', response.status === 429 || response.status >= 500);
      for (const state of missing) {
        const match = (data?.geoTargetConstantSuggestions ?? []).map(item => item?.geoTargetConstant ?? {})
          .find(item => item.targetType === 'State' && item.countryCode === 'US' && item.status === 'ENABLED' && String(item.name ?? '').toLowerCase() === state.name.toLowerCase()
            && /^geoTargetConstants\/[0-9]{1,12}$/.test(String(item.resourceName ?? '')));
        if (!match) throw failure('google_geo_unresolved');
        stateCache.set(state.code, match.resourceName);
      }
    }
    return states.map(state => stateCache.get(state.code));
  }
  // One GAQL search (googleAds:search), every page of it (at most five): read only, with the credentials that create campaigns.
  async function search(query, token, signal) {
    const rows = [];
    let pageToken = null;
    for (let page = 0; page < 5; page += 1) {
      let response;
      try {
        response = await fetchImpl(`https://googleads.googleapis.com/${apiVersion}/customers/${customer}/googleAds:search`, { method: 'POST', redirect: 'error',
          signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(timeoutMs)]),
          headers: { Authorization: `Bearer ${token}`, ...(devToken ? { 'developer-token': devToken } : {}), 'Content-Type': 'application/json', ...(login ? { 'login-customer-id': login } : {}) },
          body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }) });
      } catch (error) { if (signal?.aborted) throw error; throw failure('google_unavailable', true); }
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const refused = failure(response.status === 401 || response.status === 403 ? 'google_permission' : response.status === 429 || response.status >= 500 ? 'google_unavailable' : 'google_query_refused',
          response.status === 429 || response.status >= 500);
        const reason = searchRefusal(data);
        throw reason ? Object.assign(refused, { reason }) : refused;
      }
      // Google omits an empty results array in its protobuf JSON, so {} is valid. An unreadable body or malformed field is not
      // evidence of zero campaigns or zero spend, and a capped paginated read must never be reported as a complete account.
      if (!data || typeof data !== 'object' || Array.isArray(data) || (data.results !== undefined && !Array.isArray(data.results))
        || (data.nextPageToken !== undefined && typeof data.nextPageToken !== 'string')) throw failure('google_response_invalid', true);
      if (data.results?.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw failure('google_response_invalid', true);
      rows.push(...(data.results ?? []));
      pageToken = typeof data?.nextPageToken === 'string' && data.nextPageToken ? data.nextPageToken : null;
      if (!pageToken) break;
    }
    if (pageToken) throw failure('google_query_incomplete');
    return rows;
  }

  /** One googleAds:mutate in which each operation may fail on its own (partialFailure): the responses, aligned with the operations. */
  async function mutateEach(mutateOperations, token, signal) {
    const response = await fetchImpl(`https://googleads.googleapis.com/${apiVersion}/customers/${customer}/googleAds:mutate`, { method: 'POST', redirect: 'error',
      signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(timeoutMs)]),
      headers: { Authorization: `Bearer ${token}`, ...(devToken ? { 'developer-token': devToken } : {}), 'Content-Type': 'application/json', ...(login ? { 'login-customer-id': login } : {}) },
      body: JSON.stringify({ mutateOperations, partialFailure: true }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw failure(response.status === 401 || response.status === 403 ? 'google_permission' : 'google_assets_refused');
    const responses = Array.isArray(data?.mutateOperationResponses) ? data.mutateOperationResponses : [];
    return mutateOperations.map((_, index) => responses[index] ?? {});
  }

  /**
   * A new campaign's sitelinks, callouts and call button (searchAssets): the assets first, then a link from the campaign to each one made.
   * Each may be refused on its own (Google reviews a call number before it shows), and none is ever a reason to fail the campaign, which
   * already exists: returns how many were linked of how many, and why, if not all were. Never throws, except when the work is stopped.
   */
  async function attachAssets(campaign, assets, token, signal) {
    const wanted = [
      ...(assets.sitelinks ?? []).map(link => ({ field: 'SITELINK', asset: { finalUrls: [link.url], sitelinkAsset: { linkText: link.text,
        ...(link.lines?.length === 2 ? { description1: link.lines[0], description2: link.lines[1] } : {}) } } })),
      ...(assets.callouts ?? []).map(text => ({ field: 'CALLOUT', asset: { calloutAsset: { calloutText: text } } })),
      ...(assets.phone ? [{ field: 'CALL', asset: { callAsset: { countryCode: 'US', phoneNumber: assets.phone } } }] : []),
    ];
    if (!wanted.length) return null;
    try {
      const made = await mutateEach(wanted.map(item => ({ assetOperation: { create: item.asset } })), token, signal);
      const pairs = wanted.map((item, index) => ({ field: item.field, asset: made[index]?.assetResult?.resourceName }))
        .filter(item => typeof item.asset === 'string' && item.asset.startsWith(`customers/${customer}/assets/`));
      if (!pairs.length) return { linked: 0, of: wanted.length, code: 'google_assets_refused' };
      const linked = await mutateEach(pairs.map(item => ({ campaignAssetOperation: { create: { campaign, asset: item.asset, fieldType: item.field } } })), token, signal);
      const count = linked.filter(item => typeof item?.campaignAssetResult?.resourceName === 'string').length;
      return { linked: count, of: wanted.length, ...(count < wanted.length ? { code: 'google_assets_partly_refused' } : {}) };
    } catch (error) {
      if (signal?.aborted) throw error;
      return { linked: 0, of: wanted.length, code: typeof error?.code === 'string' && error.code.startsWith('google_') ? error.code : 'google_assets_unconfirmed' };
    }
  }

  return {
    configured, auth,

    /** Current Google Ads settings for the authorized account and its two Intel lead actions. */
    async conversionSettings(signal) {
      if (!configured || customer !== careMetricAdsCustomer) throw failure('google_not_configured');
      const token = await accessToken(signal);
      const [tags,actions] = await Promise.all([
        search('SELECT customer.id, customer.auto_tagging_enabled, customer.time_zone FROM customer',token,signal),
        search(`SELECT conversion_action.id, conversion_action.status, conversion_action.include_in_conversions_metric,
          conversion_action.primary_for_goal FROM conversion_action
          WHERE conversion_action.id IN (${Object.values(intelLeadActionIds).join(', ')})`,token,signal)
      ]);
      if (tags.length !== 1 || String(tags[0]?.customer?.id) !== careMetricAdsCustomer) throw failure('google_response_invalid');
      const byId = new Map();
      for (const {conversionAction} of actions) {
        const id = String(conversionAction?.id ?? '');
        if (!Object.hasOwn(intelLeadActions,id) || byId.has(id)) throw failure('google_response_invalid');
        byId.set(id,conversionAction);
      }
      const flag = (value, on, off) => typeof value === 'boolean' ? (value ? on : off) : null;
      return [['Auto-tagging',flag(tags[0].customer.autoTaggingEnabled,'On','Off')],
        ['Reporting time zone',tags[0].customer.timeZone ?? null],
        ...Object.values(intelLeadActionIds).flatMap(id => {
          const action = byId.get(id);
          return [[id + ' status',action?.status ?? 'No action row'],
            [id + ' included',flag(action?.includeInConversionsMetric,'Yes','No')],
            [id + ' primary',flag(action?.primaryForGoal,'Yes','No')]];
        })];
    },
    async leadConversionPerformance(since, until, signal) {
      if (!configured || customer !== careMetricAdsCustomer || !calendarDay(since) || !calendarDay(until) || since > until)
        throw failure('google_invalid_request');
      const prefix = `customers/${customer}/conversionActions/`;
      const resources = Object.values(intelLeadActionIds).map(id => `'${prefix}${id}'`).join(', ');
      const rows = await search(`SELECT segments.date, customer.id, campaign.id, segments.conversion_action,
        metrics.conversions_by_conversion_date, metrics.all_conversions_by_conversion_date FROM campaign
        WHERE segments.date BETWEEN '${since}' AND '${until}' AND segments.conversion_action IN (${resources})
        ORDER BY segments.date, campaign.id`, await accessToken(signal), signal);
      return rows.map(row => {
        const date = row.segments?.date, campaign = String(row.campaign?.id ?? '');
        const resource = row.segments?.conversionAction;
        const id = typeof resource === 'string' && resource.startsWith(prefix) ? resource.slice(prefix.length) : '';
        if (String(row.customer?.id) !== customer || !Object.hasOwn(intelLeadActions,id) || !/^\d+$/.test(campaign) ||
            !calendarDay(date) || date < since || date > until) throw failure('google_response_invalid');
        return [date,campaign,id,intelLeadActions[id],reportedMetric(row.metrics?.conversionsByConversionDate),
          reportedMetric(row.metrics?.allConversionsByConversionDate)];
      });
    },
    async deliveredAds({ since, until }, signal) {
      if (!configured || !calendarDay(since) || !calendarDay(until)) throw failure('google_invalid_request');
      const token = await accessToken(signal);
      const rows = await search(`SELECT segments.date, customer.id, customer.currency_code, campaign.id, ad_group_ad.ad.final_urls,
        metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM ad_group_ad
        WHERE segments.date BETWEEN '${since}' AND '${until}' AND metrics.impressions > 0`, token, signal);
      return rows.map(row => ({ account: row.customer.id, campaign: String(row.campaign.id), date: row.segments.date, currency: row.customer.currencyCode,
        spend: Number(row.metrics.costMicros ?? 0) / 1e6, clicks: Number(row.metrics.clicks ?? 0),
        impressions: Number(row.metrics.impressions), conversions: Number(row.metrics.conversions ?? 0),
        urls: row.adGroupAd?.ad?.finalUrls ?? [] }));
    },
    async campaignPerformance(since, until, signal) {
      if (!configured || !calendarDay(since) || !calendarDay(until) || since > until) throw failure('google_invalid_request');
      const rows = await search(`SELECT segments.date, customer.id, customer.currency_code, campaign.id, campaign.name,
        metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.all_conversions, metrics.conversions_value
        FROM campaign WHERE segments.date BETWEEN '${since}' AND '${until}'`, await accessToken(signal), signal);
      return rows.map(row => {
        const date = row.segments?.date, id = String(row.campaign?.id ?? ''), currency = row.customer?.currencyCode;
        if (String(row.customer?.id) !== careMetricAdsCustomer || !/^\d+$/.test(id) || !calendarDay(date) ||
            date < since || date > until || !/^[A-Z]{3}$/.test(currency)) throw failure('google_response_invalid');
        const metrics = ['costMicros','impressions','clicks','conversions','allConversions','conversionsValue']
          .map(key => reportedMetric(row.metrics?.[key]));
        if (metrics[0] !== null) metrics[0] /= 1e6;
        return [date,id,row.campaign.name ?? null,currency,...metrics];
      });
    },
    /**
     * Each ad group's spend, clicks and primary conversions over the dates, totalled (owner, 2026-12-18: an ad group spent $31 on 5 clicks
     * of searches such as "health insurance profits" and converted nothing, and nothing said so). Read-only.
     */
    async adGroupPerformance(since, until, signal) {
      if (!configured || customer !== careMetricAdsCustomer || !calendarDay(since) || !calendarDay(until) || since > until) throw failure('google_invalid_request');
      const rows = await search(`SELECT customer.id, customer.currency_code, campaign.name, ad_group.id, ad_group.name, ad_group.status,
        metrics.cost_micros, metrics.clicks, metrics.conversions FROM ad_group
        WHERE segments.date BETWEEN '${since}' AND '${until}' AND metrics.impressions > 0`, await accessToken(signal), signal);
      return rows.map(row => {
        const currency = row.customer?.currencyCode;
        if (String(row.customer?.id) !== careMetricAdsCustomer || !/^\d+$/.test(String(row.adGroup?.id ?? '')) || !/^[A-Z]{3}$/.test(currency)) throw failure('google_response_invalid');
        const spend = reportedMetric(row.metrics?.costMicros);
        return [row.campaign?.name ?? null, row.adGroup?.name ?? String(row.adGroup.id), row.adGroup?.status ?? null, currency,
          spend === null ? null : spend / 1e6, reportedMetric(row.metrics?.clicks), reportedMetric(row.metrics?.conversions)];
      });
    },
    /** The searches that cost money over the dates without a primary conversion, most spent first, at most `limit`. Read-only. */
    async searchTermsWithoutConversions(since, until, signal, limit = 25) {
      if (!configured || customer !== careMetricAdsCustomer || !calendarDay(since) || !calendarDay(until) || since > until) throw failure('google_invalid_request');
      const rows = await search(`SELECT customer.id, customer.currency_code, ad_group.name, search_term_view.search_term,
        metrics.cost_micros, metrics.clicks, metrics.conversions FROM search_term_view
        WHERE segments.date BETWEEN '${since}' AND '${until}' AND metrics.cost_micros > 0 AND metrics.conversions = 0
        ORDER BY metrics.cost_micros DESC LIMIT ${Math.max(1, Math.min(100, Math.floor(limit)))}`, await accessToken(signal), signal);
      return rows.map(row => {
        const currency = row.customer?.currencyCode;
        if (String(row.customer?.id) !== careMetricAdsCustomer || !/^[A-Z]{3}$/.test(currency)) throw failure('google_response_invalid');
        const spend = reportedMetric(row.metrics?.costMicros);
        return [String(row.searchTermView?.searchTerm ?? '').slice(0, 200), row.adGroup?.name ?? null, currency,
          spend === null ? null : spend / 1e6, reportedMetric(row.metrics?.clicks)];
      });
    },
    async analyticsReport({ since, until }, { signal } = {}) {
      if (!configured || !calendarDay(since) || !calendarDay(until) || since > until) throw failure('google_invalid_request');
      const token = await accessToken(signal);
      const [identity, rows] = await Promise.all([
        search('SELECT customer.currency_code FROM customer', token, signal),
        search(`SELECT metrics.cost_micros, metrics.impressions, metrics.clicks FROM customer WHERE segments.date BETWEEN '${since}' AND '${until}'`, token, signal),
      ]);
      const currency = identity[0]?.customer?.currencyCode;
      if (identity.length !== 1 || !/^[A-Z]{3}$/.test(currency ?? '')) throw failure('google_response_invalid', true);
      const read = value => {
        if (value === undefined) return 0n;
        if ((typeof value === 'string' && /^[0-9]+$/.test(value)) || (Number.isSafeInteger(value) && value >= 0)) return BigInt(value);
        throw failure('google_response_invalid', true);
      };
      const totals = [0n, 0n, 0n];
      for (const row of rows) {
        if (row.metrics !== undefined && (!row.metrics || typeof row.metrics !== 'object' || Array.isArray(row.metrics))) throw failure('google_response_invalid', true);
        totals[0] += read(row.metrics?.costMicros); totals[1] += read(row.metrics?.impressions); totals[2] += read(row.metrics?.clicks);
      }
      totals[0] = (totals[0] + 5000n) / 10000n;
      if (totals.some(value => value > BigInt(Number.MAX_SAFE_INTEGER))) throw failure('google_response_invalid', true);
      return { currency, spendCents: Number(totals[0]), impressions: Number(totals[1]), clicks: Number(totals[2]) };
    },

    /** All account spend for the requested account-calendar days, including campaigns paused or removed after they spent. */
    async spendReport({ since, until }, { signal } = {}) {
      if (!configured) throw failure('google_not_configured');
      if (!calendarDay(since) || !calendarDay(until) || since > until) throw failure('google_invalid_request');
      const token = await accessToken(signal);
      const rows = await search(`SELECT metrics.cost_micros FROM customer WHERE segments.date BETWEEN '${since}' AND '${until}'`, token, signal);
      let micros = 0n;
      for (const row of rows) {
        // Omitted protobuf scalar fields mean zero; invalid values mean an unreadable report.
        if (row.metrics !== undefined && (!row.metrics || typeof row.metrics !== 'object' || Array.isArray(row.metrics))) throw failure('google_response_invalid', true);
        const amount = row.metrics?.costMicros === undefined ? '0' : row.metrics.costMicros;
        if (!(typeof amount === 'string' && /^[0-9]+$/.test(amount))
          && !(typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0)) throw failure('google_response_invalid', true);
        micros += BigInt(amount);
      }
      const spend = (micros + 5000n) / 10000n;
      if (spend > BigInt(Number.MAX_SAFE_INTEGER)) throw failure('google_response_invalid', true);
      return { spendCents: Number(spend) };
    },

    /**
     * Whether `conversionActionId` is a conversion action leads can be uploaded to (owner request 2026-11-19): it exists in this account,
     * is enabled and imports conversions from clicks (UPLOAD_CLICKS, Google Ads → Goals → Conversions → New → Import → "Manual import
     * using API or uploads"). Read only. `{ ready: true }`, or `{ ready: false, reason }` with reason missing, not_enabled or not_click_import.
     */
    async conversionActionReady(conversionActionId, { signal } = {}) {
      if (!configured) throw failure('google_not_configured');
      if (!/^[0-9]{1,20}$/.test(String(conversionActionId ?? ''))) throw failure('google_invalid_request');
      const token = await accessToken(signal);
      const rows = await search(`SELECT conversion_action.id, conversion_action.type, conversion_action.status FROM conversion_action WHERE conversion_action.id = ${conversionActionId}`, token, signal);
      const action = rows[0]?.conversionAction;
      if (!action) return { ready: false, reason: 'missing' };
      if (action.status !== 'ENABLED') return { ready: false, reason: 'not_enabled' };
      if (action.type !== 'UPLOAD_CLICKS') return { ready: false, reason: 'not_click_import' };
      return { ready: true };
    },

    /**
     * Reports one lead from a Google ad click to `conversionActionId` as an offline click conversion, through Google's Data Manager API
     * (review 2026-11-20: since June 15, 2026 the Google Ads API refuses offline conversions from a new adopter with
     * CUSTOMER_NOT_ALLOWLISTED_FOR_THIS_FEATURE, and it refused this Hub's first lead). One event: its gclid, when the lead happened
     * (`happenedAt`, milliseconds) and the lead's id as the transaction id, which Google deduplicates on; nothing else about the person,
     * so no user data and no encoding. The destination is this account and the conversion action, through the manager account when one
     * is set, as the Google Ads API calls sign in.
     *
     * `{ accepted: true }` once Google takes the request for processing: Google matches the click later, and the outcome shows in
     * Google Ads. A refusal is a fixed code: google_datamanager_disabled (the Data Manager API is not enabled in the Google Cloud
     * project of the Hub's credentials), google_datamanager_scope (a person's sign-in without the Data Manager scope), google_permission,
     * google_request_refused (with the enum `reason` only), google_unavailable (transient), or google_unconfirmed when the answer
     * confirms nothing. Nothing Google writes is kept.
     */
    async sendClickConversion({ conversionActionId, gclid, happenedAt, transactionId }, { signal } = {}) {
      if (!configured) throw failure('google_not_configured');
      if (!/^[0-9]{1,20}$/.test(String(conversionActionId ?? '')) || !/^[A-Za-z0-9_.-]{1,500}$/.test(String(gclid ?? ''))
        || !Number.isFinite(happenedAt) || !/^[0-9A-Za-z-]{1,64}$/.test(String(transactionId ?? ''))) throw failure('google_invalid_request');
      const googleAds = id => ({ accountType: 'GOOGLE_ADS', accountId: id });
      const request = {
        destinations: [{ operatingAccount: googleAds(customer), ...(login ? { loginAccount: googleAds(login) } : {}), productDestinationId: String(conversionActionId) }],
        events: [{ adIdentifiers: { gclid }, eventTimestamp: new Date(happenedAt).toISOString(), transactionId, eventSource: 'WEB' }],
      };
      const token = await accessToken(signal, dataManagerScope);
      let response;
      try {
        response = await fetchImpl(dataManagerIngestUrl, { method: 'POST', redirect: 'error',
          signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(timeoutMs)]),
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(request) });
      } catch (error) { if (signal?.aborted) throw error; throw failure('google_unavailable', true); }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const reason = dataManagerRefusal(data);
        const transient = response.status === 429 || response.status >= 500;
        const code = transient ? 'google_unavailable'
          : reason === 'SERVICE_DISABLED' ? 'google_datamanager_disabled'
            : reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ? 'google_datamanager_scope'
              : response.status === 401 || response.status === 403 ? 'google_permission' : 'google_request_refused';
        throw Object.assign(failure(code, transient), reason ? { reason } : {});
      }
      if (typeof data?.requestId !== 'string' || !data.requestId) throw failure('google_unconfirmed');
      return { accepted: true };
    },

    /**
     * What Google reports about the account's enabled campaigns (review 2026-11-18: campaign 24493303819 was created through this client,
     * but its approval, delivery and the account's conversion tracking could be checked only in a browser session Google refused). Read
     * only, five searches: the account's auto-tagging and conversion tracking; each enabled campaign's status, serving status, budget,
     * dates; its impressions, clicks, cost and conversions from `since` to `until` (YYYY-MM-DD, the account's days); its enabled ads'
     * policy approval; and the places it targets. At most 20 campaigns, newest first. Nothing is changed in Google Ads.
     */
    async deliveryReport({ since, until }, { signal } = {}) {
      if (!configured) throw failure('google_not_configured');
      if (!calendarDay(since) || !calendarDay(until) || since > until) throw failure('google_invalid_request');
      const token = await accessToken(signal);
      const rows = {};
      rows.account = await search('SELECT customer.auto_tagging_enabled, customer.conversion_tracking_setting.conversion_tracking_status FROM customer LIMIT 1', token, signal);
      rows.campaigns = await search('SELECT campaign.id, campaign.name, campaign.status, campaign.serving_status, campaign.primary_status, campaign.primary_status_reasons, '
        + 'campaign.start_date_time, campaign.end_date_time, campaign_budget.period, campaign_budget.amount_micros, campaign_budget.total_amount_micros '
        + "FROM campaign WHERE campaign.status = 'ENABLED' ORDER BY campaign.id DESC LIMIT 20", token, signal);
      const ids = [...new Set(rows.campaigns.map(row => String(row?.campaign?.id ?? '')).filter(id => /^[0-9]{1,20}$/.test(id)))];
      if (ids.length) {
        const which = `campaign.id IN (${ids.join(', ')})`;
        rows.metrics = await search(`SELECT campaign.id, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE ${which} AND segments.date BETWEEN '${since}' AND '${until}'`, token, signal);
        rows.ads = await search(`SELECT campaign.id, ad_group_ad.policy_summary.approval_status, ad_group_ad.policy_summary.review_status FROM ad_group_ad WHERE ${which} AND ad_group_ad.status = 'ENABLED'`, token, signal);
        rows.locations = await search(`SELECT campaign.id, campaign_criterion.location.geo_target_constant FROM campaign_criterion WHERE ${which} AND campaign_criterion.type = 'LOCATION' AND campaign_criterion.negative = FALSE`, token, signal);
      }
      return { since, until, ...deliveryFromRows(rows) };
    },

    /** The account's own time zone: Google reports every day, and keeps every click, in it. */
    async accountTimeZone({ signal } = {}) {
      if (!configured) throw failure('google_not_configured');
      const rows = await search('SELECT customer.time_zone FROM customer LIMIT 1', await accessToken(signal), signal);
      const zone = rows[0]?.customer?.timeZone;
      if (typeof zone !== 'string' || !/^[A-Za-z_]{1,30}(\/[A-Za-z0-9_+-]{1,30}){0,2}$/.test(zone)) throw failure('google_response_invalid', true);
      return zone;
    },

    /**
     * Every Google ad click of one day (YYYY-MM-DD, the account's day) by gclid, with its ad group, keyword and the keyword's clicks and
     * cost that day (clicksFromRows). Read only, two searches; Google keeps clicks for 90 days and reports one day at a time.
     */
    async clickDay(day, { signal } = {}) {
      if (!configured) throw failure('google_not_configured');
      if (!calendarDay(day)) throw failure('google_invalid_request');
      const token = await accessToken(signal);
      const clicks = await search('SELECT click_view.gclid, click_view.keyword, click_view.keyword_info.text, click_view.keyword_info.match_type, '
        + `campaign.name, ad_group.id, ad_group.name, segments.device FROM click_view WHERE segments.date = '${day}'`, token, signal);
      const keywords = clicks.length
        ? await search(`SELECT ad_group.id, ad_group_criterion.criterion_id, metrics.clicks, metrics.cost_micros FROM keyword_view WHERE segments.date = '${day}'`, token, signal)
        : [];
      return { day, clicks: clicksFromRows({ clicks, keywords }) };
    },

    /**
     * Creates the campaign PAUSED in one mutate; returns its resource name. `live` (a launch the owner handed over) creates it ENABLED with
     * its last day `endDate` (YYYY-MM-DD, the account's time zone), so it can never spend past its month; the mutate is atomic, so a
     * refusal creates nothing. A paused campaign may carry its last day too (a flight, which ends on its own). A bounded automatic launch
     * supplies totalBudgetCents and startDate as well: a campaign total budget enforces its reservation, unlike an average daily budget.
     */
    stateTargets,

    async createSearchCampaign({ name, dailyBudgetCents, totalBudgetCents = null, finalUrl, plan, live = false, startDate = null, endDate = null, states = [],
      maxCpcCents = null, assets = null }, { signal } = {}) {
      if (!configured) throw failure('google_not_configured');
      if (!Number.isSafeInteger(dailyBudgetCents) || dailyBudgetCents <= 0) throw failure('google_invalid_request');
      if (maxCpcCents !== null && (!Number.isSafeInteger(maxCpcCents) || maxCpcCents <= 0)) throw failure('google_invalid_request');
      if ((live || endDate !== null || totalBudgetCents !== null) && !calendarDay(endDate)) throw failure('google_invalid_request');
      if (startDate !== null && (!calendarDay(startDate) || (endDate !== null && startDate > endDate))) throw failure('google_invalid_request');
      if (totalBudgetCents !== null && (!Number.isSafeInteger(totalBudgetCents) || totalBudgetCents <= 0 || !calendarDay(startDate))) throw failure('google_invalid_request');
      if (totalBudgetCents !== null) {
        const days = (Date.parse(endDate) - Date.parse(startDate)) / 86_400_000 + 1;
        if (days < 3 || days > 90) throw failure('google_invalid_request');
      }
      // Limited to the roster's states (team review 2026-11-17, stage 6), each found through Google's own location suggestions before
      // anything is created: a state it cannot name stops the campaign rather than letting it run nationwide.
      const places = states.length ? await stateTargets(states, signal) : ['geoTargetConstants/2840'];
      const base = `customers/${customer}`;
      const budget = `${base}/campaignBudgets/-1`, campaign = `${base}/campaigns/-2`, adGroup = `${base}/adGroups/-3`;
      const mutateOperations = [
        { campaignBudgetOperation: { create: { resourceName: budget, name: `${name} budget`.slice(0, 250),
          ...(totalBudgetCents === null ? { amountMicros: String(dailyBudgetCents * 10_000) }
            : { period: 'CUSTOM_PERIOD', totalAmountMicros: String(BigInt(totalBudgetCents) * 10_000n) }),
          deliveryMethod: 'STANDARD', explicitlyShared: false } } },
        // Google's API calls the Maximize clicks bidding strategy targetSpend; maximizeClicks is not a campaign field. Its bid limit is the
        // most a click may cost (Settings → Paid ads → "Most to pay for one click"); without it Google may bid any amount.
        { campaignOperation: { create: { resourceName: campaign, name: name.slice(0, 250), status: live ? 'ENABLED' : 'PAUSED', advertisingChannelType: 'SEARCH', campaignBudget: budget,
          targetSpend: maxCpcCents === null ? {} : { cpcBidCeilingMicros: String(maxCpcCents * 10_000) },
          ...(startDate !== null ? { startDateTime: `${startDate} 00:00:00` } : {}),
          ...(endDate !== null ? { endDateTime: `${endDate} 23:59:59` } : {}),
          // A roster-state campaign reaches people in those states; Google's default also includes people elsewhere interested in them.
          ...(states.length ? { geoTargetTypeSetting: { positiveGeoTargetType: 'PRESENCE' } } : {}),
          networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false, targetPartnerSearchNetwork: false },
          containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING' } } },
        ...places.map(geoTargetConstant => ({ campaignCriterionOperation: { create: { campaign, location: { geoTargetConstant } } } })),
        ...plan.negatives.map(text => ({ campaignCriterionOperation: { create: { campaign, negative: true, keyword: { text, matchType: 'BROAD' } } } })),
        { adGroupOperation: { create: { resourceName: adGroup, name: `${name} - search`.slice(0, 250), campaign, status: 'ENABLED', type: 'SEARCH_STANDARD' } } },
        ...plan.keywords.map(keyword => ({ adGroupCriterionOperation: { create: { adGroup, status: 'ENABLED', keyword: { text: keyword.text, matchType: keyword.match } } } })),
        { adGroupAdOperation: { create: { adGroup, status: 'ENABLED', ad: { finalUrls: [finalUrl], responsiveSearchAd: {
          headlines: plan.headlines.map(text => ({ text })), descriptions: plan.descriptions.map(text => ({ text })) } } } } },
      ];
      const token = await accessToken(signal);
      let response;
      try {
        response = await fetchImpl(`https://googleads.googleapis.com/${apiVersion}/${base}/googleAds:mutate`, { method: 'POST', redirect: 'error',
          signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(timeoutMs)]),
          headers: { Authorization: `Bearer ${token}`, ...(devToken ? { 'developer-token': devToken } : {}), 'Content-Type': 'application/json', ...(login ? { 'login-customer-id': login } : {}) },
          body: JSON.stringify({ mutateOperations }) });
      } catch (error) { if (signal?.aborted) throw error; throw failure('google_unconfirmed'); }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw failure(response.status === 401 || response.status === 403 ? 'google_permission'
        : response.status >= 500 ? 'google_unconfirmed' : response.status === 429 ? 'google_unavailable' : 'google_invalid_request', response.status === 429);
      const responses = Array.isArray(data?.mutateOperationResponses) ? data.mutateOperationResponses : [];
      const created = responses.map(item => item?.campaignResult?.resourceName).find(Boolean);
      // A 2xx response without a campaign receipt is not confirmation that it was launched. It may already be running, so preserve
      // its reservation and require reconciliation, just as for a timeout after sending the atomic mutate.
      if (typeof created !== 'string' || !new RegExp(`^${base}/campaigns/[0-9]+$`).test(created)) throw failure('google_unconfirmed');
      // The campaign exists now; its sitelinks, callouts and call button follow and never undo or fail it.
      const added = assets ? await attachAssets(created, assets, token, signal) : null;
      return { campaign: created, ...(added ? { assets: added } : {}) };
    },
  };
}
