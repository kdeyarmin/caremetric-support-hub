import { generateKeyPairSync, verify } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adwordsScope, checkGooglePlan, competitorKeywords, editorCsv, fullPlan, googleAdsClient, googleSystem, searchAssets } from './google.mjs';
import { textProblems, unclearCopy } from '../content/validate.mjs';
import { resetAppCatalogFacts, useAppCatalogFacts } from '../content/facts.mjs';
import { parseAppCatalog } from '../../app-catalog-sync.mjs';
import { campaignDailyBudget } from './index.mjs';

it('reads Intel Ads actions by conversion date and preserves secondary credits, zero and blanks', async () => {
  const account = '3021386768', hub = '7909754311', ga4 = '7937439569';
  const row = (action, metrics, owner = account) => ({
    customer:{id:account}, campaign:{id:'24609947701'},
    segments:{date:'2026-12-14',conversionAction:`customers/${owner}/conversionActions/${action}`}, metrics,
  });
  const fetchImpl = vi.fn(async (url, init) => {
    if (String(url).includes('oauth2')) return Response.json({access_token:'synthetic-token'});
    const {query} = JSON.parse(init.body);
    if (query.endsWith('FROM customer')) return Response.json({results:[{customer:{id:account,autoTaggingEnabled:true,timeZone:'America/New_York'}}]});
    if (query.includes('FROM conversion_action')) return Response.json({results:[
      {conversionAction:{id:ga4,status:'ENABLED',primaryForGoal:false,includeInConversionsMetric:false}},
      {conversionAction:{id:hub,status:'ENABLED',primaryForGoal:true}},
    ]});
    expect(String(url)).toContain(`/customers/${account}/googleAds:search`);
    expect(query).toContain(`'customers/${account}/conversionActions/${hub}'`);
    expect(query).toContain('metrics.conversions_by_conversion_date, metrics.all_conversions_by_conversion_date');
    return Response.json({results:[row(hub,{conversionsByConversionDate:0,allConversionsByConversionDate:1.25}),
      row(ga4,{allConversionsByConversionDate:1})]});
  });
  const client = googleAdsClient({customerId:account,clientId:'example.apps',clientSecret:'synthetic-secret',
    refreshToken:'synthetic-refresh-token',fetchImpl});
  expect(Object.fromEntries(await client.conversionSettings())).toMatchObject({
    'Auto-tagging':'On','Reporting time zone':'America/New_York',
    [hub + ' primary']:'Yes',[hub + ' included']:null,[ga4 + ' primary']:'No',[ga4 + ' included']:'No',
  });
  expect(await client.leadConversionPerformance('2026-12-10','2026-12-16')).toEqual([
    ['2026-12-14','24609947701',hub,'Hub lead (Google ad click)',0,1.25],
    ['2026-12-14','24609947701',ga4,'GA4 generate_lead',null,1],
  ]);
  fetchImpl.mockImplementation(async url => String(url).includes('oauth2') ? Response.json({access_token:'synthetic-token'}) :
    Response.json({results:[row(hub,{conversionsByConversionDate:1},'1234567890')]}));
  await expect(client.leadConversionPerformance('2026-12-10','2026-12-16')).rejects.toMatchObject({code:'google_response_invalid'});
});

// Owner review, 2026-12-18: an ad group spent $31 on searches such as "cerner market share" and converted nothing, and nothing said so.
it('reads ad groups and the searches that cost money without a conversion, read-only and for CareMetric\'s account only', async () => {
  const account = '3021386768';
  const queries = [];
  const fetchImpl = vi.fn(async (url, init) => {
    if (String(url).includes('oauth2')) return Response.json({access_token:'synthetic-token'});
    const {query} = JSON.parse(init.body);
    queries.push(query);
    expect(String(url)).toContain(`/customers/${account}/googleAds:search`);
    if (/FROM ad_group\s/.test(query)) return Response.json({results:[{customer:{id:account,currencyCode:'USD'},campaign:{name:'Search'},
      adGroup:{id:'205740302147',name:'Market entry',status:'PAUSED'},metrics:{costMicros:'31200000',clicks:'5',conversions:0}}]});
    return Response.json({results:[{customer:{id:account,currencyCode:'USD'},adGroup:{name:'Market entry'},
      searchTermView:{searchTerm:'cerner market share'},metrics:{costMicros:'6000000',clicks:'1',conversions:0}}]});
  });
  const client = googleAdsClient({customerId:account,clientId:'example.apps',clientSecret:'synthetic-secret',refreshToken:'synthetic-refresh-token',fetchImpl});
  expect(await client.adGroupPerformance('2026-11-18','2026-12-15')).toEqual([['Search','Market entry','PAUSED','USD',31.2,5,0]]);
  expect(await client.searchTermsWithoutConversions('2026-11-18','2026-12-15')).toEqual([['cerner market share','Market entry','USD',6,1]]);
  expect(queries[1]).toContain("metrics.conversions = 0");
  expect(queries[1]).toContain('LIMIT 25');
  expect(queries.every(query => /^\s*SELECT /.test(query))).toBe(true);
  await expect(client.adGroupPerformance('2026-12-15','2026-11-18')).rejects.toMatchObject({code:'google_invalid_request'});
  await expect(googleAdsClient({customerId:'1234567890',clientId:'example.apps',clientSecret:'synthetic-secret',refreshToken:'synthetic-refresh-token',fetchImpl})
    .adGroupPerformance('2026-11-18','2026-12-15')).rejects.toMatchObject({code:'google_invalid_request'});
});

const plan = (over = {}) => ({
  headlines: ['Referral sources in one place', 'Plan visits by county', 'Free county report', 'See your territory'],
  descriptions: ['CareMetric Intel brings territory analysis and a marketing CRM into one place.', 'Start with the free county report for your market.'],
  keywords: [{ text: 'home health marketing software', match: 'PHRASE' }, { text: 'hospice referral tracking', match: 'PHRASE' }, { text: 'home health crm', match: 'EXACT' },
    { text: 'hospice marketing', match: 'BROAD' }, { text: 'referral source tracking', match: 'PHRASE' }, { text: 'Trella', match: 'EXACT' }],
  negatives: ['jobs', 'careers', 'Bad Negative!'], ...over,
});

describe('the Google search plan', () => {
  it('keeps checked headlines, descriptions and plain keywords, and competitor names only as keywords when allowed', () => {
    const checked = checkGooglePlan(plan(), { factsKey: 'intel' });
    expect(checked.ok).toBe(true);
    expect(checked.plan.keywords.map(k => k.text)).not.toContain('trella');
    expect(checked.plan.negatives).toEqual(['jobs', 'careers']);
    expect(checkGooglePlan(plan(), { factsKey: 'intel', competitors: true }).plan.keywords.map(k => k.text)).toContain('trella');
    // Ad text never names a competitor, whatever the setting.
    const named = checkGooglePlan(plan({ headlines: ['Better than Trella', ...plan().headlines] }), { factsKey: 'intel', competitors: true });
    expect(named.plan.headlines).not.toContain('Better than Trella');
    expect(named.problems).toContain('competitor_named');
  });

  it('refuses a plan too thin to run, and copy over the limits', () => {
    expect(checkGooglePlan(plan({ headlines: ['Only one'] }), { factsKey: 'intel' })).toMatchObject({ ok: false, reason: 'headlines' });
    const long = checkGooglePlan(plan({ headlines: [...plan().headlines, 'A headline that is far longer than thirty characters'] }), { factsKey: 'intel' });
    expect(long.problems).toContain('headline_length');
    expect(checkGooglePlan(plan({ keywords: plan().keywords.slice(0, 2) }), { factsKey: 'intel' })).toMatchObject({ ok: false, reason: 'keywords' });
  });

  it('writes an Editor import file with the campaign paused', () => {
    const csv = editorCsv(checkGooglePlan(plan(), { factsKey: 'intel' }).plan, { name: 'CareMetric Intel search 2026-11', finalUrl: 'https://www.caremetricintel.com/county-report', dailyBudgetCents: 1500 });
    const lines = csv.split('\n');
    expect(lines[0]).toMatch(/^Campaign,Campaign Type,Campaign Status,Budget/);
    expect(lines[1]).toContain('Search,Paused,15.00');
    expect(csv).toContain('home health crm,Exact');
    expect(csv).toContain('jobs,Campaign Negative Broad');
    expect(lines.at(-1)).toContain('Referral sources in one place');
  });

  it('keeps the roster states in the Editor import instead of silently targeting the whole country', () => {
    const csv = editorCsv(checkGooglePlan(plan(), { factsKey: 'intel' }).plan, {
      name: 'Intel search', finalUrl: 'https://www.caremetricintel.com/county-report', dailyBudgetCents: 500,
      states: [{ code: 'PA', name: 'Pennsylvania' }, { code: 'NJ', name: 'New Jersey' }],
    });
    const lines = csv.split('\n');
    expect(lines[1]).toContain('Search,Paused,5.00,Google search,"Pennsylvania, United States"');
    expect(lines[2]).toMatch(/^Intel search,,,,,"New Jersey, United States",/);
    expect(csv).not.toMatch(/,United States(?:,|$)/);
    expect(csv).toContain('home health crm,Exact');
    expect(lines.at(-1)).toContain('https://www.caremetricintel.com/county-report');
  });

  it('treats a successful response without a valid campaign receipt as unconfirmed, never as launched', async () => {
    const campaign = { name: 'Intel search', dailyBudgetCents: 500, finalUrl: 'https://www.caremetricintel.com/county-report',
      plan: checkGooglePlan(plan(), { factsKey: 'intel' }).plan, live: true, endDate: '2026-11-30' };
    for (const response of [null, {}, { mutateOperationResponses: {} }, { mutateOperationResponses: [{}] },
      { mutateOperationResponses: [{ campaignResult: { resourceName: 'customers/0987654321/campaigns/55' } }] },
      { mutateOperationResponses: [{ campaignResult: { resourceName: 'customers/1234567890/campaigns/' } }] }]) {
      const fetchImpl = vi.fn(async url => new Response(JSON.stringify(String(url).includes('oauth2') ? { access_token: 'ya29.token' } : response)));
      const client = googleAdsClient({ clientId: 'client.apps', clientSecret: 'secret-0123456789', refreshToken: '1//refresh-token-0123456789', customerId: '1234567890', fetchImpl });
      await expect(client.createSearchCampaign(campaign)).rejects.toMatchObject({ code: 'google_unconfirmed', transient: false });
      expect(fetchImpl.mock.calls.filter(([url]) => String(url).endsWith('googleAds:mutate'))).toHaveLength(1);
    }
  });

  it('creates the campaign paused in one mutate, with the developer token, after renewing its access token', async () => {
    const fetchImpl = vi.fn(async url => (String(url).includes('oauth2') ? new Response(JSON.stringify({ access_token: 'ya29.token' }))
      : new Response(JSON.stringify({ mutateOperationResponses: [{}, { campaignResult: { resourceName: 'customers/1234567890/campaigns/55' } }] }))));
    const client = googleAdsClient({ developerToken: 'dev-token-123', clientId: 'client.apps', clientSecret: 'secret-0123456789', refreshToken: '1//refresh-token-0123456789',
      customerId: '1234567890', loginCustomerId: '0987654321', version: 'v26', fetchImpl });
    expect(client.configured).toBe(true);
    const checked = checkGooglePlan(plan(), { factsKey: 'intel' }).plan;
    expect(await client.createSearchCampaign({ name: 'Intel search', dailyBudgetCents: 1500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: checked }))
      .toEqual({ campaign: 'customers/1234567890/campaigns/55' });
    const [url, init] = fetchImpl.mock.calls[1];
    expect(url).toBe('https://googleads.googleapis.com/v26/customers/1234567890/googleAds:mutate');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer ya29.token', 'developer-token': 'dev-token-123', 'login-customer-id': '0987654321' });
    const operations = JSON.parse(init.body).mutateOperations;
    expect(operations[0].campaignBudgetOperation.create.amountMicros).toBe('15000000');
    expect(operations[1].campaignOperation.create).toMatchObject({ status: 'PAUSED', advertisingChannelType: 'SEARCH', targetSpend: {} });
    expect(operations[1].campaignOperation.create).not.toHaveProperty('maximizeClicks');
    expect(operations.filter(op => op.adGroupCriterionOperation)).toHaveLength(checked.keywords.length);
    expect(operations.at(-1).adGroupAdOperation.create.ad.responsiveSearchAd.headlines).toHaveLength(checked.headlines.length);
    expect(googleAdsClient({ customerId: '1234567890' }).configured).toBe(false);
  });

  it('creates a campaign the owner handed over running, with its last day, and refuses one without a last day before asking Google', async () => {
    const fetchImpl = vi.fn(async url => (String(url).includes('oauth2') ? new Response(JSON.stringify({ access_token: 'ya29.token' }))
      : new Response(JSON.stringify({ mutateOperationResponses: [{}, { campaignResult: { resourceName: 'customers/1234567890/campaigns/56' } }] }))));
    const client = googleAdsClient({ clientId: 'client.apps', clientSecret: 'secret-0123456789', refreshToken: '1//refresh-token-0123456789', customerId: '1234567890', fetchImpl });
    const checked = checkGooglePlan(plan(), { factsKey: 'intel' }).plan;
    const campaign = { name: 'Intel search', dailyBudgetCents: 1000, finalUrl: 'https://www.caremetricintel.com/county-report', plan: checked };
    expect(await client.createSearchCampaign({ ...campaign, live: true, endDate: '2026-11-30' })).toEqual({ campaign: 'customers/1234567890/campaigns/56' });
    const operations = JSON.parse(fetchImpl.mock.calls[1][1].body).mutateOperations;
    expect(operations[1].campaignOperation.create).toMatchObject({ status: 'ENABLED', endDateTime: '2026-11-30 23:59:59', targetSpend: {} });
    expect(operations[0].campaignBudgetOperation.create.amountMicros).toBe('10000000');
    await expect(client.createSearchCampaign({ ...campaign, live: true })).rejects.toMatchObject({ code: 'google_invalid_request' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    // A flight the owner approved: paused, with its last day, so it ends on its own once started; a malformed day is refused first.
    await client.createSearchCampaign({ ...campaign, endDate: '2026-11-25' });
    expect(JSON.parse(fetchImpl.mock.calls.at(-1)[1].body).mutateOperations[1].campaignOperation.create).toMatchObject({ status: 'PAUSED', endDateTime: '2026-11-25 23:59:59' });
    const before = fetchImpl.mock.calls.length;
    await expect(client.createSearchCampaign({ ...campaign, endDate: 'next week' })).rejects.toMatchObject({ code: 'google_invalid_request' });
    expect(fetchImpl).toHaveBeenCalledTimes(before);
  });

  it('signs in as the Hub\'s service account when no refresh token is set, and sends no retired developer token', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const serviceAccount = JSON.stringify({ type: 'service_account', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      client_email: 'hub@caremetric-hub.iam.gserviceaccount.com' });
    const fetchImpl = vi.fn(async url => (String(url).includes('oauth2') ? new Response(JSON.stringify({ access_token: 'ya29.service' }))
      : new Response(JSON.stringify({ mutateOperationResponses: [{}, { campaignResult: { resourceName: 'customers/7579556529/campaigns/9' } }] }))));
    const client = googleAdsClient({ serviceAccount, customerId: '7579556529', loginCustomerId: '1840441372', fetchImpl });
    expect(client).toMatchObject({ configured: true, auth: 'service_account' });
    const checked = checkGooglePlan(plan(), { factsKey: 'intel' }).plan;
    expect(await client.createSearchCampaign({ name: 'Intel search', dailyBudgetCents: 1500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: checked }))
      .toEqual({ campaign: 'customers/7579556529/campaigns/9' });
    const [tokenUrl, tokenInit] = fetchImpl.mock.calls[0];
    expect(tokenUrl).toBe('https://oauth2.googleapis.com/token');
    const form = new URLSearchParams(tokenInit.body);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [header, claims, signature] = form.get('assertion').split('.');
    expect(JSON.parse(Buffer.from(claims, 'base64url'))).toMatchObject({ iss: 'hub@caremetric-hub.iam.gserviceaccount.com', scope: adwordsScope });
    expect(verify('RSA-SHA256', Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    const [, init] = fetchImpl.mock.calls[1];
    expect(init.headers).toMatchObject({ Authorization: 'Bearer ya29.service', 'login-customer-id': '1840441372' });
    expect(init.headers).not.toHaveProperty('developer-token');
    // An OAuth client with a refresh token still wins; a key that does not parse configures nothing.
    expect(googleAdsClient({ serviceAccount, clientId: 'client.apps', clientSecret: 'secret-0123456789', refreshToken: '1//refresh-token-0123456789', customerId: '7579556529' }).auth).toBe('oauth');
    expect(googleAdsClient({ serviceAccount: '{"type":"service_account"}', customerId: '7579556529' }).configured).toBe(false);
    expect(googleAdsClient({ serviceAccount }).configured).toBe(false);
  });

  it('enforces a bounded launch reservation with a campaign total budget and both dates', async () => {
    const fetchImpl = vi.fn(async url => new Response(JSON.stringify(String(url).includes('oauth2') ? { access_token: 'ya29.token' }
      : { mutateOperationResponses: [{ campaignResult: { resourceName: 'customers/1234567890/campaigns/55' } }] })));
    const client = googleAdsClient({ clientId: 'client.apps', clientSecret: 'secret-0123456789', refreshToken: '1//refresh-token-0123456789', customerId: '1234567890', fetchImpl });
    const campaign = { name: 'Intel flight', dailyBudgetCents: 500, totalBudgetCents: 5000, finalUrl: 'https://www.caremetricintel.com/county-report',
      plan: checkGooglePlan(plan(), { factsKey: 'intel' }).plan, live: true, startDate: '2026-11-16', endDate: '2026-11-25' };
    await client.createSearchCampaign(campaign);
    const operations = JSON.parse(fetchImpl.mock.calls.at(-1)[1].body).mutateOperations;
    expect(operations[0].campaignBudgetOperation.create).toMatchObject({ period: 'CUSTOM_PERIOD', totalAmountMicros: '50000000', explicitlyShared: false });
    expect(operations[0].campaignBudgetOperation.create).not.toHaveProperty('amountMicros');
    expect(operations[1].campaignOperation.create).toMatchObject({ status: 'ENABLED', targetSpend: {}, startDateTime: '2026-11-16 00:00:00', endDateTime: '2026-11-25 23:59:59' });
    // No request can accidentally turn a missing/invalid total or time window into an unrestricted live campaign.
    fetchImpl.mockClear();
    for (const changed of [{ totalBudgetCents: 0 }, { totalBudgetCents: -1 }, { totalBudgetCents: 50.5 }, { totalBudgetCents: '5000' },
      { dailyBudgetCents: 0 }, { dailyBudgetCents: -1 }, { dailyBudgetCents: 50.5 }, { dailyBudgetCents: '500' },
      { startDate: null }, { endDate: null }, { startDate: '2026-11-26' }, { startDate: '2026-02-30' }, { endDate: '2026-11-31' },
      { endDate: '2026-11-17' }, { endDate: '2027-02-14' }]) {
      await expect(client.createSearchCampaign({ ...campaign, ...changed })).rejects.toMatchObject({ code: 'google_invalid_request' });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('a new campaign\'s daily budget', () => {
  it('is a thirtieth of the monthly number, never above the daily ad-set limit, and none when too small', () => {
    expect(campaignDailyBudget({ monthlyBudgetCents: 90_000, maxDailyBudgetCents: 0 }, 'meta')).toBe(3000);
    expect(campaignDailyBudget({ monthlyBudgetCents: 90_000, maxDailyBudgetCents: 2000 }, 'meta')).toBe(2000);
    expect(campaignDailyBudget({ monthlyBudgetCents: 24_000, maxDailyBudgetCents: 0 }, 'linkedin')).toBeNull();
    expect(campaignDailyBudget({ monthlyBudgetCents: 24_000, maxDailyBudgetCents: 0 }, 'meta')).toBe(800);
    expect(campaignDailyBudget({ monthlyBudgetCents: 0 }, 'google')).toBeNull();
  });
});

describe('reach outside cold email (team review 2026-11-17, stage 6)', () => {
  const states = [{ code: 'PA', name: 'Pennsylvania' }, { code: 'NJ', name: 'New Jersey' }];
  const suggestion = (name, id, over = {}) => ({ geoTargetConstant: { resourceName: `geoTargetConstants/${id}`, name, countryCode: 'US', targetType: 'State', status: 'ENABLED', ...over } });
  const googleFetch = (suggestions = [suggestion('Pennsylvania', 21167), suggestion('Pennsylvania', 9999, { targetType: 'City' }), suggestion('New Jersey', 21164)]) => vi.fn(async url => {
    if (String(url).includes('oauth2')) return new Response(JSON.stringify({ access_token: 'ya29.token' }));
    if (String(url).endsWith('geoTargetConstants:suggest')) return new Response(JSON.stringify({ geoTargetConstantSuggestions: suggestions }));
    return new Response(JSON.stringify({ mutateOperationResponses: [{}, { campaignResult: { resourceName: 'customers/1234567890/campaigns/55' } }] }));
  });
  const make = fetchImpl => googleAdsClient({ developerToken: 'dev-token-123', clientId: 'client.apps', clientSecret: 'secret-0123456789', refreshToken: '1//refresh-token-0123456789',
    customerId: '1234567890', version: 'v26', fetchImpl });

  it('limits a new search campaign to the roster\'s states through Google\'s own location suggestions', async () => {
    const fetchImpl = googleFetch();
    const client = make(fetchImpl);
    const checked = checkGooglePlan(plan(), { factsKey: 'intel' }).plan;
    await client.createSearchCampaign({ name: 'Intel search', dailyBudgetCents: 1500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: checked, states });
    const suggest = fetchImpl.mock.calls.find(([url]) => String(url).endsWith('geoTargetConstants:suggest'));
    expect(JSON.parse(suggest[1].body)).toEqual({ locale: 'en', countryCode: 'US', locationNames: { names: ['Pennsylvania', 'New Jersey'] } });
    const mutate = fetchImpl.mock.calls.find(([url]) => String(url).endsWith('googleAds:mutate'));
    const places = JSON.parse(mutate[1].body).mutateOperations.filter(op => op.campaignCriterionOperation?.create?.location).map(op => op.campaignCriterionOperation.create.location.geoTargetConstant);
    expect(places).toEqual(['geoTargetConstants/21167', 'geoTargetConstants/21164']);
    expect(JSON.parse(mutate[1].body).mutateOperations.find(op => op.campaignOperation).campaignOperation.create.geoTargetTypeSetting)
      .toEqual({ positiveGeoTargetType: 'PRESENCE' });
    // Kept for the process: the next campaign asks Google only to create it.
    fetchImpl.mockClear();
    await client.createSearchCampaign({ name: 'Again', dailyBudgetCents: 1500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: checked, states });
    expect(fetchImpl.mock.calls.some(([url]) => String(url).endsWith('geoTargetConstants:suggest'))).toBe(false);
  });

  it('creates nothing when Google does not name a state exactly', async () => {
    const fetchImpl = googleFetch([suggestion('Pennsylvania', 21167), suggestion('New Jersey', 21164, { status: 'REMOVAL_PLANNED' })]);
    const checked = checkGooglePlan(plan(), { factsKey: 'intel' }).plan;
    await expect(make(fetchImpl).createSearchCampaign({ name: 'Intel search', dailyBudgetCents: 1500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: checked, states }))
      .rejects.toMatchObject({ code: 'google_geo_unresolved' });
    expect(fetchImpl.mock.calls.some(([url]) => String(url).endsWith('googleAds:mutate'))).toBe(false);
    await expect(make(googleFetch()).stateTargets([{ code: 'pa', name: 'Pennsylvania' }])).rejects.toMatchObject({ code: 'google_geo_unresolved' });
  });

  it('retries throttled location lookups and campaign requests without treating them as invalid campaigns', async () => {
    for (const target of ['geoTargetConstants:suggest', 'googleAds:mutate']) {
      const regular = googleFetch();
      const fetchImpl = vi.fn(async (url, init) => String(url).endsWith(target) ? new Response('{}', { status: 429 }) : regular(url, init));
      await expect(make(fetchImpl).createSearchCampaign({ name: 'Intel search', dailyBudgetCents: 500,
        finalUrl: 'https://www.caremetricintel.com/county-report', plan: checkGooglePlan(plan(), { factsKey: 'intel' }).plan, states }))
        .rejects.toMatchObject({ code: 'google_unavailable', transient: true });
      if (target === 'geoTargetConstants:suggest') expect(fetchImpl.mock.calls.some(([url]) => String(url).endsWith('googleAds:mutate'))).toBe(false);
    }
  });
});

describe('after the review of Intel\'s ads (2026-12-02)', () => {
  const strong = (over = {}) => plan({
    headlines: ['Referral sources in one place', 'Plan visits by county', 'Free county report', 'See Who Serves Each County', 'See Competitor Star Ratings',
      'Start a 30-Day Free Trial', 'No Credit Card Needed to Start', 'A Marketing CRM for Healthcare', 'Walk Into Every Visit Prepared', 'Physician & Hospital Insights'],
    descriptions: [...plan().descriptions, 'See which physicians and hospitals in your county matter, using Medicare data.'],
    keywords: [...plan().keywords, ...['nursing home referral sources', 'skilled nursing marketing', 'assisted living marketing software', 'assisted living referral sources',
      'personal care home marketing', 'healthcare referral crm', 'physician liaison software', 'hospice market report', 'home health competitor analysis', 'healthcare territory mapping']
      .map(text => ({ text, match: 'PHRASE' }))], ...over });

  it('proposes a new plan only with enough headlines, descriptions and keywords left after the checks', () => {
    expect(checkGooglePlan(strong(), { factsKey: 'intel', full: true }).ok).toBe(true);
    // November's headline: the founder manages a home health and hospice company and owns none.
    const owner = checkGooglePlan(strong({ headlines: [...strong().headlines.slice(1), 'Made by a Home Health Owner'] }), { factsKey: 'intel', full: true });
    expect(owner).toMatchObject({ ok: false, reason: 'headlines', problems: ['founder_owns'], kept: { headlines: fullPlan.headlines - 1 } });
    expect(checkGooglePlan(strong({ descriptions: plan().descriptions }), { factsKey: 'intel', full: true })).toMatchObject({ ok: false, reason: 'descriptions' });
    // A plan the owner already approved is held only to the floor a campaign can run with.
    expect(checkGooglePlan(plan(), { factsKey: 'intel' }).ok).toBe(true);
  });

  it('tells the model the whole audience, the founder rule and the competitor keywords', () => {
    expect(googleSystem).toContain('owns none, so never "made by an owner"');
    expect(googleSystem).toContain('never address the reader only as an agency');
    expect(googleSystem).toContain('add every name in its competitorKeywords as an EXACT keyword');
    expect(competitorKeywords['caremetric-intel']).not.toContain('aline');
    for (const name of competitorKeywords['caremetric-intel']) expect(checkGooglePlan(strong({ keywords: [...strong().keywords, { text: name, match: 'EXACT' }] }),
      { factsKey: 'intel', competitors: true, full: true }).plan.keywords.map(k => k.text)).toContain(name);
  });

  // Intel's live catalog as the Hub reads it (server/fixtures/intel-catalog.json), with the changes a test needs.
  const liveCatalog = (over = {}) => {
    const body = { ...JSON.parse(fs.readFileSync(new URL('../../fixtures/intel-catalog.json', import.meta.url), 'utf8')), ...over };
    body.trial = { ...body.trial, days: body.trial_days, card_required_to_start: false };
    useAppCatalogFacts('caremetric-intel', parseAppCatalog(body, 'caremetric-intel'));
  };
  afterEach(() => resetAppCatalogFacts());
  const checkedLikeCopy = own => {
    for (const link of own.sitelinks) {
      expect(link.text.length).toBeLessThanOrEqual(25);
      expect([0, 2]).toContain(link.lines.length);
      for (const line of link.lines) expect(line.length).toBeLessThanOrEqual(35);
      expect(link.url).toMatch(/^https:\/\/www\.caremetricintel\.com\//);
      for (const text of [link.text, ...link.lines]) expect([text, textProblems(text, { product: 'intel' }), unclearCopy(text)]).toEqual([text, [], []]);
    }
    for (const text of own.callouts) expect([text, text.length <= 25, textProblems(text, { product: 'intel' })]).toEqual([text, true, []]);
  };

  it('writes Intel\'s sitelinks and callouts from its live catalog, checked like ad copy', () => {
    liveCatalog();
    const own = searchAssets('caremetric-intel');
    expect(searchAssets('carebase')).toBeNull();
    checkedLikeCopy(own);
    expect(own.sitelinks.map(link => link.text)).toEqual(['Plans & Pricing', 'Product Tour', 'All Features', 'Compare Software', 'Start Free Trial']);
    expect(own.sitelinks[0].lines).toEqual(['Local, Team and Multi-state plans', 'Free onboarding on every plan']);
    expect(own.sitelinks[4].lines).toEqual(['Try it free for 30 days', 'No credit card needed to start']);
    expect(own.callouts).toEqual(['30-Day Free Trial', 'No Card Needed to Start', 'Free Onboarding', 'CMS and Census Data', 'Built for Healthcare']);
    expect(own.phone).toBe('(877) 521-2890');
  });

  it('follows a changed trial and leaves out terms the facts no longer support', () => {
    liveCatalog({ trial_days: 14, free_onboarding: false });
    const own = searchAssets('caremetric-intel');
    checkedLikeCopy(own);
    expect(own.sitelinks.find(link => link.text === 'Start Free Trial').lines).toEqual(['Try it free for 14 days', 'No credit card needed to start']);
    // Without free onboarding there is no second line about pricing, so the pricing sitelink carries none.
    expect(own.sitelinks[0].lines).toEqual([]);
    expect(own.callouts).toEqual(['14-Day Free Trial', 'No Card Needed to Start', 'CMS and Census Data', 'Built for Healthcare']);
  });

  it('states no plan names or onboarding before Intel\'s catalog is confirmed', () => {
    const own = searchAssets('caremetric-intel');
    checkedLikeCopy(own);
    expect(own.sitelinks[0]).toMatchObject({ text: 'Plans & Pricing', lines: ['Local, Team and Multi-state plans', 'Free onboarding on every plan'] });
    expect(own.callouts).toEqual(['30-Day Free Trial', 'No Card Needed to Start', 'Free Onboarding', 'CMS and Census Data', 'Built for Healthcare']);
  });

  const assetsFetch = ({ assets = 'ok', links = 'ok' } = {}) => vi.fn(async (url, init) => {
    if (String(url).includes('oauth2')) return new Response(JSON.stringify({ access_token: 'ya29.token' }));
    const ops = JSON.parse(init.body).mutateOperations;
    if (ops[0].campaignBudgetOperation) return new Response(JSON.stringify({ mutateOperationResponses: [{}, { campaignResult: { resourceName: 'customers/1234567890/campaigns/55' } }] }));
    if (ops[0].assetOperation) {
      if (assets === 'down') return new Response('{}', { status: 500 });
      return new Response(JSON.stringify({ mutateOperationResponses: ops.map((op, i) => (op.assetOperation.create.callAsset && assets === 'no_call' ? {} : { assetResult: { resourceName: `customers/1234567890/assets/${900 + i}` } })) }));
    }
    return new Response(JSON.stringify({ mutateOperationResponses: ops.map((op, i) => ({ campaignAssetResult: { resourceName: `customers/1234567890/campaignAssets/55~${900 + i}~X` } })) }));
  });
  const client = fetchImpl => googleAdsClient({ clientId: 'client.apps', clientSecret: 'secret-0123456789', refreshToken: '1//refresh-token-0123456789', customerId: '1234567890', fetchImpl });
  const campaign = () => ({ name: 'CareMetric Intel search 2026-12', dailyBudgetCents: 500, finalUrl: 'https://www.caremetricintel.com/county-report', plan: checkGooglePlan(plan(), { factsKey: 'intel' }).plan,
    maxCpcCents: 800, assets: { ...searchAssets('caremetric-intel') } });

  it('limits what a click may cost and links the sitelinks, callouts and call button to the new campaign', async () => {
    liveCatalog();
    const fetchImpl = assetsFetch();
    const made = await client(fetchImpl).createSearchCampaign(campaign());
    const bodies = fetchImpl.mock.calls.filter(([url]) => String(url).endsWith('googleAds:mutate')).map(([, init]) => JSON.parse(init.body));
    expect(bodies).toHaveLength(3);
    expect(bodies[0].mutateOperations.find(op => op.campaignOperation).campaignOperation.create.targetSpend).toEqual({ cpcBidCeilingMicros: '8000000' });
    expect(bodies[1]).toMatchObject({ partialFailure: true });
    expect(bodies[1].mutateOperations).toHaveLength(11);
    expect(bodies[1].mutateOperations[0].assetOperation.create).toEqual({ finalUrls: ['https://www.caremetricintel.com/pricing'],
      sitelinkAsset: { linkText: 'Plans & Pricing', description1: 'Local, Team and Multi-state plans', description2: 'Free onboarding on every plan' } });
    expect(bodies[1].mutateOperations.at(-1).assetOperation.create).toEqual({ callAsset: { countryCode: 'US', phoneNumber: '(877) 521-2890' } });
    expect(bodies[2].mutateOperations.map(op => op.campaignAssetOperation.create.fieldType)).toEqual([...Array(5).fill('SITELINK'), ...Array(5).fill('CALLOUT'), 'CALL']);
    expect(bodies[2].mutateOperations[0].campaignAssetOperation.create).toMatchObject({ campaign: 'customers/1234567890/campaigns/55', asset: 'customers/1234567890/assets/900' });
    expect(made).toEqual({ campaign: 'customers/1234567890/campaigns/55', assets: { linked: 11, of: 11 } });
  });

  it('keeps the campaign when Google refuses some or all of its assets, and says how many were not added', async () => {
    liveCatalog();
    expect(await client(assetsFetch({ assets: 'no_call' })).createSearchCampaign(campaign()))
      .toEqual({ campaign: 'customers/1234567890/campaigns/55', assets: { linked: 10, of: 11, code: 'google_assets_partly_refused' } });
    expect(await client(assetsFetch({ assets: 'down' })).createSearchCampaign(campaign()))
      .toEqual({ campaign: 'customers/1234567890/campaigns/55', assets: { linked: 0, of: 11, code: 'google_assets_refused' } });
    // Without a limit Google bids as before.
    const fetchImpl = assetsFetch();
    await client(fetchImpl).createSearchCampaign({ ...campaign(), maxCpcCents: null, assets: null });
    const bodies = fetchImpl.mock.calls.filter(([url]) => String(url).endsWith('googleAds:mutate'));
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0][1].body).mutateOperations.find(op => op.campaignOperation).campaignOperation.create.targetSpend).toEqual({});
    await expect(client(assetsFetch()).createSearchCampaign({ ...campaign(), maxCpcCents: 0 })).rejects.toMatchObject({ code: 'google_invalid_request' });
  });
});
