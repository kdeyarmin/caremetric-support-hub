import { describe, expect, it, vi } from 'vitest';
import { briefHandlers, briefParts, figureSentence, figuresFor, growthBriefFeature } from './brief.mjs';
import { draftMessage } from './draft.mjs';
import { researchOnlyPrefix } from './roster.mjs';

const county = { county_fips: '42003', county_name: 'Allegheny County', state: 'PA', figures: [
  { key: 'home_health_agencies_in_county', label: 'Home health agencies located in the county', value: 48, unit: 'count', short_source: 'CMS Post-Acute Care Utilization, 2023', setting: 'home_health' },
  { key: 'hospices_in_county', label: 'Hospices located in the county', value: 21, unit: 'count', short_source: 'CMS Post-Acute Care Utilization, 2023', setting: 'hospice' },
  { key: 'nursing_homes_in_county', label: 'Nursing homes located in the county', value: 70, unit: 'count', short_source: 'CMS, 2023', setting: 'nursing_home' },
  { key: 'medicare_advantage_share', label: 'Medicare Advantage share of beneficiaries', value: 0.552, unit: 'fraction', short_source: 'CMS Medicare Monthly Enrollment, 2026', setting: 'general' },
] };
const evidence = [
  { id: 'e1', claim: 'Valley Home Health serves Allegheny and Butler counties from two offices.', sourceUrl: 'https://valleyhh.org/about', observedAt: '2026-11-10T00:00:00Z' },
  { id: 'e2', claim: 'Valley Home Health is hiring a community liaison. (job listing dated 2026-11-01)', sourceUrl: 'https://www.indeed.com/viewjob?jk=1', observedAt: '2026-11-12T00:00:00Z' },
  { id: 'e3', claim: `${researchOnlyPrefix} 312 Medicare patients, rank 9 of 48 in Allegheny County.`, sourceUrl: 'https://www.caremetricintel.com/data-use', observedAt: '2026-11-12T00:00:00Z' },
];
const output = {
  summary: 'Valley Home Health is a family-owned home health agency serving Allegheny and Butler counties.', serviceArea: 'Allegheny and Butler counties', ownership: 'Family-owned',
  triggers: [{ fact: 'It is hiring a community liaison.', sourceUrl: 'https://www.indeed.com/viewjob?jk=1', date: '2026-11-01' },
    { fact: 'It opened a third office.', sourceUrl: 'https://made-up.example.org/', date: '2026-10-01' }],
  leaders: [{ name: 'Jane Doe', title: 'Administrator' }, { name: 'Someone Invented', title: 'Owner' }],
  pains: [{ question: 'Do you know which physicians in Butler County certify the most home health patients?', capability: 'Physician certifications' },
    { question: 'With 312 patients and a 4.1% share, are you ninth for a reason?', capability: 'Market share' }],
  angle: 'referral_sources', angleReason: 'Ranked 9 of 48 with a new liaison to equip.',
  hook: 'Valley Home Health is hiring a community liaison for its Allegheny and Butler teams.', hookSourceUrl: 'https://www.indeed.com/viewjob?jk=1',
  countyFact: 'home_health_agencies_in_county', fit: 88, fitReasons: ['Independent, mid-sized, hiring a liaison'], questions: ['Who leads marketing?'], needsHuman: false,
};

describe('the county figures an agency may be told', () => {
  it('keeps its own setting\'s figures and the general ones, never another setting\'s, as sentences with their source', () => {
    const home = figuresFor(county, 'home_health');
    expect(home.map(figure => figure.key)).toEqual(['home_health_agencies_in_county', 'medicare_advantage_share']);
    expect(home[0].sentence).toBe('48 home health agencies located in Allegheny County (CMS Post-Acute Care Utilization, 2023).');
    expect(home[1].sentence).toBe('Medicare Advantage share of beneficiaries in Allegheny County: 55.2% (CMS Medicare Monthly Enrollment, 2026).');
    expect(figuresFor(county, 'hospice').map(figure => figure.key)).toEqual(['hospices_in_county', 'medicare_advantage_share']);
    // An older Intel that labels no setting: a figure naming another setting is left out.
    const unlabeled = { ...county, figures: county.figures.map(({ setting, ...figure }) => figure) };
    expect(figuresFor(unlabeled, 'hospice').map(figure => figure.key)).toEqual(['hospices_in_county', 'medicare_advantage_share']);
    // A nursing home is told its own setting's figures, never an agency's (owner decision 2026-11-16).
    expect(figuresFor(county, 'nursing_home').map(figure => figure.key)).toEqual(['nursing_homes_in_county', 'medicare_advantage_share']);
    expect(figuresFor(unlabeled, 'nursing_home').map(figure => figure.key)).toEqual(['nursing_homes_in_county', 'medicare_advantage_share']);
    for(const setting of ['personal_care','assisted_living','general','excluded'])expect(figuresFor(county,setting)).toEqual([]);
    expect(figuresFor({...county,figures:[...county.figures,{key:'personal_care_homes',label:'Personal care homes in the county',setting:'general',unit:'count',value:11}]},'home_health').map(figure=>figure.key)).toEqual(['home_health_agencies_in_county','medicare_advantage_share']);
    expect(figureSentence({ label: 'Standardized Medicare home health spending per FFS beneficiary', value: 1234.4, unit: 'usd_per_beneficiary' }, 'Erie County'))
      .toBe('Standardized Medicare home health spending per FFS beneficiary in Erie County: $1,234 per beneficiary.');
  });

  it('names the county where a billing count says "the county\'s", never after "located in other counties"', () => {
    // Intel's labels for the three billing counts (home health, hospice, skilled nursing), as production sent them on 2026-11-16.
    const billing = (label, value) => figureSentence({ label, value, unit: 'count', short_source: 'CMS Market Saturation and Utilization, 2025' }, 'Dallas County');
    expect(billing('Home health agencies billing for the county\'s Medicare FFS beneficiaries, including agencies located in other counties', 232))
      .toBe('232 home health agencies billing for Dallas County\'s Medicare FFS beneficiaries, including agencies located in other counties (CMS Market Saturation and Utilization, 2025).');
    expect(billing('Hospices billing for the county\'s Medicare FFS beneficiaries, including hospices located in other counties', 41))
      .toBe('41 hospices billing for Dallas County\'s Medicare FFS beneficiaries, including hospices located in other counties (CMS Market Saturation and Utilization, 2025).');
    expect(billing('Skilled nursing facilities billing for the county\'s Medicare FFS beneficiaries, including facilities located in other counties', 1250))
      .toBe('1,250 skilled nursing facilities billing for Dallas County\'s Medicare FFS beneficiaries, including facilities located in other counties (CMS Market Saturation and Utilization, 2025).');
    // A label that names no county still takes it at the end.
    expect(billing('Medicare beneficiaries', 400000)).toBe('400,000 Medicare beneficiaries in Dallas County (CMS Market Saturation and Utilization, 2025).');
  });
});

describe('the brief\'s two parts', () => {
  const parts = briefParts(output, { evidence, countyFigures: figuresFor(county, 'home_health'), people: [{ name: 'Jane Doe', title: 'Administrator' }], intel: { position: { county_rank: 9 } }, setting: 'home_health' });
  it('gives the writer only what a citable source states: never the agency\'s own figures, never a source it was not given', () => {
    expect(parts.writer.pains.map(pain => pain.question)).toEqual(['Do you know which physicians in Butler County certify the most home health patients?']);
    expect(parts.writer.triggers).toEqual([{ fact: 'It is hiring a community liaison.', sourceUrl: 'https://www.indeed.com/viewjob?jk=1', date: '2026-11-01' }]);
    expect(parts.writer.hook).toEqual({ sentence: output.hook, sourceUrl: 'https://www.indeed.com/viewjob?jk=1' });
    expect(parts.writer.countyFact).toEqual({ key: 'home_health_agencies_in_county', claim: '48 home health agencies located in Allegheny County (CMS Post-Acute Care Utilization, 2023).', source: 'CMS Post-Acute Care Utilization, 2023' });
    expect(parts.writer.angle).toBe('referral_sources');
    expect(JSON.stringify(parts.writer)).not.toMatch(/312|4\.1|ninth|rank/i);
  });
  it('requires exact named residential/general evidence, without reversing a denial or borrowing another operator',()=>{
    const name='Valley Care',sourceUrl='https://valley.example.org/about';
    const positive='Valley Care opened a new community location.';
    const inverted='Valley Care is a Medicare-certified home health agency.';
    const e=[{sourceUrl,claim:'It is false that '+inverted},{sourceUrl,claim:positive},{sourceUrl,claim:'Oak Care opened a new location.'}];
    const options={evidence:e,countyFigures:[],people:[],setting:'general',organizationName:name};
    const invalid=briefParts({...output,summary:inverted,hook:inverted,hookSourceUrl:sourceUrl,triggers:[{fact:inverted,sourceUrl,date:''}]},options).writer;
    expect(invalid.summary).toBe('');
    expect(invalid.hook).toBeNull();
    expect(invalid.triggers).toEqual([]);
    const valid=briefParts({...output,summary:positive,hook:positive,hookSourceUrl:sourceUrl,triggers:[{fact:positive,sourceUrl,date:''},{fact:'Oak Care opened a new location.',sourceUrl,date:''}]},options).writer;
    expect(valid.summary).toBe(positive);
    expect(valid.hook).toEqual({sentence:positive,sourceUrl});
    expect(valid.triggers.map(x=>x.fact)).toEqual([positive]);
  });

  it('keeps the team\'s part: fit, reasons, Intel\'s data and only the leaders the sources named', () => {
    expect(parts.research).toMatchObject({ fit: 88, angleReason: 'Ranked 9 of 48 with a new liaison to equip.', intel: { position: { county_rank: 9 } },
      leaders: [{ name: 'Jane Doe', title: 'Administrator' }], dropped: { triggers: 1, hook: false } });
  });
  it('drops a hook that states the agency\'s own figures or cites a page it was not given', () => {
    const own = briefParts({ ...output, hook: 'Valley Home Health ranks 9th of 48 agencies in Allegheny County.' }, { evidence, countyFigures: [], people: [], setting: 'home_health' });
    expect(own.writer.hook).toBeNull();
    const elsewhere = briefParts({ ...output, hookSourceUrl: 'https://made-up.example.org/' }, { evidence, countyFigures: [], people: [], setting: 'home_health' });
    expect(elsewhere.writer.hook).toBeNull();
  });
  it('keeps the people its sources name out of the writer part: the email addresses the agency, never a person', () => {
    const named = briefParts({ ...output,
      summary: 'Valley Home Health is a family-owned home health agency serving Allegheny and Butler counties. Its sources name Jane Doe as Administrator.',
      ownership: 'Owned by Jane  Doe and her family.', hook: 'Jane Doe leads Valley Home Health.' },
    { evidence, countyFigures: [], people: [{ name: 'Jane Doe', title: 'Administrator' }], setting: 'home_health' });
    expect(named.writer.summary).toBe('Valley Home Health is a family-owned home health agency serving Allegheny and Butler counties.');
    expect(named.writer.ownership).toBe('');
    expect(named.writer.hook).toBeNull();
    // The agency's own name is not a person's, and the team still sees who leads it.
    expect(named.research.leaders).toEqual([{ name: 'Jane Doe', title: 'Administrator' }]);
    // An initial or a title never splits a sentence, so neither leaves the name, nor a stray "Dr.", behind.
    const initial = briefParts({ ...output, summary: 'Valley Home Health is family-owned. Jane A. Doe is its president. Dr. John Roe is its medical director.' },
      { evidence, countyFigures: [], people: [{ name: 'Jane A. Doe', title: 'President' }, { name: 'John Roe', title: 'Medical Director' }], setting: 'home_health' });
    expect(initial.writer.summary).toBe('Valley Home Health is family-owned.');
  });

  it('keeps the agency\'s own rating, rank or share out of the writer part even with no number the check would catch', () => {
    const parts = briefParts({ ...output, summary: 'Valley Home Health has a 4.5-star quality rating.', serviceArea: 'It ranks ninth in Erie County.',
      ownership: 'It is the third-largest agency in the county.' }, { evidence, countyFigures: [], people: [], setting: 'home_health' });
    expect([parts.writer.summary, parts.writer.serviceArea, parts.writer.ownership]).toEqual(['', '', '']);
  });
});

describe('growth.brief', () => {
  const setup = ({ enabled = true, sending = undefined, pick = { id: 'o1', organizationId: 'g1', product: 'caremetric-intel', fit: 82, stage: 'qualified', name: 'Valley Home Health', domain: 'valleyhh.org',
    agencies: [{ ccn: '397001', name: 'VALLEY HOME HEALTH', setting: 'home_health', city: 'Pittsburgh', state: 'PA', countyFips: '42003' }], evidence, people: [{ name: 'Jane Doe', title: 'Administrator', source: 'website' }] } } = {}) => {
    const store = { briefNext: vi.fn(async () => pick), briefSave: vi.fn(async () => ({ version: 1 })), discover: vi.fn(async rows => rows.length) };
    const feed = { configured: true, agencyBrief: vi.fn(async () => ({ found: true, brief: { setting: 'home_health', county: { fips: '42003', name: 'Allegheny County', state: 'PA' }, year: '2024',
      position: { patients: 312, county_share: 0.041, county_rank: 9, county_providers: 48 }, history: [], competitors: [], figures: [], hospitals: [], ratings: [], moves: [] } })),
      countyFigures: vi.fn(async () => ({ counties: [county] })) };
    const model = { configured: true,
      research: vi.fn(async () => ({ outcome: 'completed', text: 'Valley Home Health is hiring a community liaison. https://www.indeed.com/viewjob?jk=1',
        sources: [{ url: 'https://www.indeed.com/viewjob?jk=1' }], searches: 2, fetches: 1, costCents: 9 })),
      run: vi.fn(async (_task, request) => (request.promptVersion.startsWith('research')
        ? { outcome: 'completed', output: { facts: [{ claim: 'Valley Home Health is hiring a community liaison.', url: 'https://www.indeed.com/viewjob?jk=1', kind: 'hiring', date: new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10) }] } }
        : { outcome: 'completed', model: 'claude-opus-5-5', costCents: 14, output })) };
    const growth = { store, roster: { feed }, briefs: { enabled, perDay: 25, cents: 60 }, ...(sending === undefined ? {} : { enabled: sending }) };
    const run = (task = { id: 't', agent: { autonomy: 'propose' } }) => briefHandlers({ growth, model, features: new Set([growthBriefFeature]), marketed: ['caremetric-intel'] })['growth.brief'](task);
    return { store, feed, model, run };
  };

  it('gathers Intel\'s data and the county\'s figures for the agency\'s setting, researches dated triggers, and writes the brief on the quality tier', async () => {
    const { store, feed, model, run } = setup();
    const { result } = await run();
    expect(store.briefNext).toHaveBeenCalledWith(25);
    expect(feed.agencyBrief).toHaveBeenCalledWith(expect.objectContaining({ ccn: '397001' }));
    expect(feed.countyFigures).toHaveBeenCalledWith(expect.objectContaining({ countyFips: ['42003'] }));
    expect(store.discover).toHaveBeenCalledWith('caremetric-intel', [expect.objectContaining({ url: 'https://www.indeed.com/viewjob?jk=1' })]);
    const synthesis = model.run.mock.calls.find(([, request]) => request.promptVersion === 'brief.4')[1];
    expect(synthesis).toMatchObject({ tier: 'quality', effort: 'high', timeoutMs: 180_000 });
    // Briefs are written about twenty minutes apart, so their instructions are cached for an hour, not five minutes.
    expect(synthesis.system.map(block => block.cache)).toEqual(['1h']);
    // The write-up holds what is left of the brief's 60 cents after the research (9 cents of search here).
    expect(synthesis.ceilingCents).toBeGreaterThan(0);
    expect(synthesis.ceilingCents).toBeLessThanOrEqual(51);
    const sent = JSON.parse(synthesis.user);
    expect(sent.countyFigures.map(figure => figure.key)).toEqual(['home_health_agencies_in_county', 'medicare_advantage_share']);
    expect(sent.intel.position.county_rank).toBe(9);
    expect(sent.evidence.find(item => item.claim.startsWith(researchOnlyPrefix)).teamOnly).toBe(true);
    const [opportunity, saved] = store.briefSave.mock.calls[0];
    expect(opportunity).toBe('o1');
    expect(saved).toMatchObject({ model: 'claude-opus-5-5', promptVersion: 'brief.4', costCents: 23, research: { fit: 88, intel: { position: { county_rank: 9 } } } });
    expect(JSON.stringify(saved.writer)).not.toMatch(/312|county_rank/);
    expect(result).toEqual({ briefed: 1, version: 1, facts: 1, triggers: 1, hook: true, countyFact: true, intel: true, cents: 23 });
  });

  it('briefs a nursing home found on the web as a nursing home: no market report to ask for, never an agency\'s figures', async () => {
    const { store, feed, model, run } = setup({ pick: { id: 'o2', organizationId: 'g2', product: 'caremetric-intel', fit: 80, stage: 'qualified',
      name: 'Maple Ridge Nursing and Rehabilitation Center', domain: 'mapleridge.example.org', agencies: [], evidence, people: [] } });
    await run();
    expect(feed.agencyBrief).not.toHaveBeenCalled();
    const sent = JSON.parse(model.run.mock.calls.find(([, request]) => request.promptVersion === 'brief.4')[1].user);
    expect(sent.agency.setting).toBe('nursing home');
    expect(sent.countyFigures).toEqual([]);
    expect(store.briefSave.mock.calls[0][1].writer.setting).toBe('nursing_home');
  });

  it('retains concrete roster context for dual-setting operators without presenting a single agency measure as a combined fact', async () => {
    const agencies=[{ccn:'397001',setting:'home_health',city:'Pittsburgh',state:'PA',countyFips:'42003'},
      {ccn:'391501',setting:'hospice',city:'Pittsburgh',state:'PA',countyFips:'42003'}];
    const h=setup({pick:{id:'dual',product:'caremetric-intel',name:'Valley Home Health and Hospice',domain:'valley.example.org',agencies,evidence,people:[]}});
    h.model.research=undefined;
    h.feed.agencyFacts=vi.fn(async()=>({agencies:[]}));
    await h.run();
    expect(h.feed.agencyBrief).toHaveBeenCalledTimes(1);
    expect(h.feed.agencyBrief).toHaveBeenCalledWith(expect.objectContaining({ccn:'397001'}));
    expect(h.feed.agencyFacts).toHaveBeenCalledWith(expect.objectContaining({ccns:['397001']}));
    const input=JSON.parse(h.model.run.mock.calls.find(([,request])=>request.promptVersion==='brief.4')[1].user);
    expect(input.agency.setting).toBe('both');
    expect(input.agency.city).toBe('Pittsburgh');
    expect(input.intel.setting).toBe('home_health');
    expect(input.countyFigures.map(x=>x.key)).toEqual(['home_health_agencies_in_county','hospices_in_county','medicare_advantage_share']);
    const saved=h.store.briefSave.mock.calls[0][1];
    expect(saved.writer.setting).toBe('both');
    expect(saved.writer).not.toHaveProperty('paymentCut');
    expect(saved.writer).not.toHaveProperty('positiveFact');
    expect(saved.research.selectedAgencySetting).toBe('home_health');
  });

  it('keeps residential and unknown brief context separate from Medicare agencies and excludes adult family homes', async () => {
    for(const [name,setting] of [['Valley Personal Care Home','personal_care'],['Valley Assisted Living Facility','assisted_living'],['Valley Senior Community','general'],['Valley Adult Family Home','excluded']]){
      const h=setup({pick:{id:'o3',organizationId:'g3',product:'caremetric-intel',fit:80,stage:'qualified',name,domain:'valley.example.org',agencies:[],evidence:[],people:[]}});
      // Do not introduce another organization's facts into this synthetic fixture.
      h.model.research=undefined;
      const {result}=await h.run();
      expect(h.feed.agencyBrief).not.toHaveBeenCalled();
      expect(h.feed.countyFigures).not.toHaveBeenCalled();
      if(setting==='excluded'){
        expect(result.skipped).toBe('excluded_setting');
        expect(h.model.run).not.toHaveBeenCalled();
        expect(h.store.briefSave).not.toHaveBeenCalled();
        continue;
      }
      const sent=JSON.parse(h.model.run.mock.calls.find(([,request])=>request.promptVersion==='brief.4')[1].user);
      expect(sent.agency.setting).toBe(setting.replace('_',' '));
      expect(sent.intel).toBeNull();
      expect(sent.countyFigures).toEqual([]);
      const writer=h.store.briefSave.mock.calls[0][1].writer;
      expect(writer.setting).toBe(setting);
      expect(writer.summary).toBe('');
      expect(writer.pains).toEqual([]);
      expect(writer.countyFact).toBeNull();
      expect(writer.angle).toBe('territory');
      expect(writer).not.toHaveProperty('paymentCut');
      expect(writer).not.toHaveProperty('positiveFact');
    }
  });

  it('writes the brief when Intel\'s shares carry every digit of a fraction, which the identifier screen read as a card number', async () => {
    const h = setup();
    // 12 / 912 is 0.013157894736842105 in JSON: its digits pass the card number check, so before 2026-11-16 the brief was skipped.
    h.feed.agencyBrief.mockResolvedValueOnce({ found: true, brief: { setting: 'home_health', county: { fips: '42003', name: 'Allegheny County', state: 'PA' }, year: '2024',
      position: { patients: 12, county_share: 12 / 912, county_rank: 30, county_providers: 48 }, history: [{ data_year: '2023', patients: 15, county_share: 15 / 912, county_rank: 28 }],
      competitors: [{ name: 'Another agency', patients: 120, share: 120 / 912, is_agency: false }], figures: [], hospitals: [], ratings: [], moves: [] } });
    const { result } = await h.run();
    expect(result).toMatchObject({ briefed: 1, intel: true });
    const sent = JSON.parse(h.model.run.mock.calls.find(([, request]) => request.promptVersion === 'brief.4')[1].user);
    expect(sent.intel.position).toEqual({ patients: 12, county_share: 0.0132, county_rank: 30, county_providers: 48 });
    expect(sent.intel.history[0].county_share).toBe(0.0164);
    expect(sent.intel.competitors[0].share).toBe(0.1316);
  });

  it('does nothing when off, in Observe, or with nobody to brief', async () => {
    expect((await setup({ enabled: false }).run()).result).toEqual({ skipped: 'off' });
    // While "Send growth email" is off no first email is written, so no brief is either (December 2, 2026).
    const paused = setup({ sending: false });
    expect((await paused.run()).result).toEqual({ skipped: 'sending_off' });
    expect(paused.store.briefNext).not.toHaveBeenCalled();
    expect(paused.model.run).not.toHaveBeenCalled();
    expect((await setup({ sending: true }).run()).result).not.toHaveProperty('skipped');
    expect((await setup().run({ id: 't', agent: { autonomy: 'observe' } })).result).toEqual({ skipped: 'observe_only' });
    const none = setup({ pick: null });
    expect((await none.run()).result).toEqual({ briefed: 0 });
    expect(none.model.run).not.toHaveBeenCalled();
  });
});

describe('a first email written from the brief', () => {
  const now = new Date().toISOString();
  const o = { id: 'opp', organization_id: 'org', product: 'caremetric-intel', name: 'Valley Home Health', domain: 'valleyhh.org', stage: 'qualified', touches: 0, contact_id: 'c1', memory: {},
    policy: { approved_claim: 'Intel shows every referral source in your county.', experiment_enabled: false, max_touches: 3 },
    evidence: [{ id: 'e1', claim: 'Valley Home Health serves Allegheny and Butler counties.', source_url: 'https://valleyhh.org/about', confidence: 'high', observed_at: now },
      { id: 'e2', claim: 'Valley Home Health is hiring a community liaison. (job listing dated 2026-11-01)', source_url: 'https://www.indeed.com/viewjob?jk=1', confidence: 'low', observed_at: now }] };
  const brief = { setting: 'home_health', summary: 'A family-owned home health agency in Allegheny and Butler counties.', triggers: [{ fact: 'It is hiring a community liaison.', sourceUrl: 'https://www.indeed.com/viewjob?jk=1', date: '2026-11-01' }],
    pains: [{ question: 'Do you know which physicians certify the most home health patients in Butler County?', capability: 'Physician certifications' }], angle: 'referral_sources',
    hook: { sentence: 'Valley Home Health is hiring a community liaison.', sourceUrl: 'https://www.indeed.com/viewjob?jk=1' },
    countyFact: { key: 'home_health_agencies_in_county', claim: '48 home health agencies located in Allegheny County (CMS Post-Acute Care Utilization, 2023).', source: 'CMS' }, briefVersion: 2 };
  // The first email to an agency is its market report and nothing else (draft.mjs, 2026-11-17): the report first, then its one link, the
  // brief's hook and county figure, and the brief's pain as a plain sentence (a first email asks no question, the Nov 24 measurement). This
  // agency has no roster report, so the link is Intel's free county report page.
  const body = 'A free report on Allegheny County, built from Medicare and Census data, is one step away. Choose the state and county and it is emailed to you as a PDF:\nhttps://www.caremetricintel.com/county-report\n\nI saw Valley Home Health is hiring a community liaison. Allegheny County has 48 home health agencies, by CMS\'s count.\n\nThe report shows which physicians certify the most home health patients in Butler County.';
  const draft = { subject: 'Your new liaison\'s first map', body, citations: ['e2', 'county'], needsHuman: false };
  const work = { kind: 'outreach', action: 'Write.', success: 'A reply.' };

  it('reads the brief, may state its county figure, cites the agency\'s evidence only, leads with its angle and writes on the quality tier', async () => {
    const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: draft })) };
    const result = await draftMessage({ opportunity: o, work, task: { id: 't' }, model, brief });
    expect(result).toBeTruthy();
    const [, request] = model.run.mock.calls[0];
    // 2,000 tokens are the email's own room: the runtime adds the room the model reasons in.
    expect(request).toMatchObject({ tier: 'quality', effort: 'high', maxTokens: 2000, promptVersion: 'growth.29' });
    expect(request).not.toHaveProperty('timeoutMs');
    const input = JSON.parse(request.user);
    expect(input.brief).toMatchObject({ hook: brief.hook.sentence, hookSourceId: 'e2', angle: 'referral_sources' });
    expect(input.sources.find(source => source.id === 'county').claim).toBe(brief.countyFact.claim);
    expect(input.focus).toBe('referral sources');
    expect(result.citations).toEqual(['e2']);
    expect(result.arms).toMatchObject({ angle: 'referral_sources', angle_by: 'brief' });
  });

  it('in the experiment\'s holdout, tells the writer the hashed angle it records, never the brief\'s', async () => {
    const seen = [];
    const differs = item => item.arms.angle_by === 'hash' && item.arms.angle !== 'referral_sources';
    for (let i = 0; i < 200 && !seen.some(differs); i += 1) {
      const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: draft })) };
      const opportunity = { ...o, id: `opp-${i}`, organization_id: `org-${i}`, policy: { ...o.policy, experiment_enabled: true } };
      const result = await draftMessage({ opportunity, work, task: { id: 't' }, model, brief });
      if (result) seen.push({ arms: result.arms, input: JSON.parse(model.run.mock.calls[0][1].user) });
    }
    // A holdout whose hashed angle is not the brief's, so the test tells the two apart.
    const holdout = seen.find(differs);
    expect(holdout).toBeTruthy();
    expect(holdout.input.brief.angle).toBe(holdout.arms.angle);
    for (const item of seen.filter(entry => entry.arms.angle_by === 'brief')) expect(item.input.brief.angle).toBe('referral_sources');
  });

  it('gives a nursing home only a county figure for nursing homes, never one from a brief written for an agency', async () => {
    const home = { ...o, name: 'Maple Ridge Nursing and Rehabilitation Center', domain: 'mapleridge.example.org',
      evidence: [{ id: 'e1', claim: 'Maple Ridge Nursing and Rehabilitation Center admits patients from Allegheny County hospitals.', source_url: 'https://mapleridge.example.org/about', confidence: 'high', observed_at: now }] };
    const sources = async given => {
      const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: { ...draft, citations: ['e1'] } })) };
      await draftMessage({ opportunity: home, work, task: { id: 't' }, model, brief: given });
      return JSON.parse(model.run.mock.calls[0][1].user).sources.map(source => source.id);
    };
    expect(await sources(brief)).toEqual(['e1']);
    const ownFigure = { ...brief, setting: 'nursing_home', countyFact: { key: 'nursing_homes_in_county', claim: '70 nursing homes located in Allegheny County (CMS, 2023).', source: 'CMS' } };
    expect(await sources(ownFigure)).toEqual(['e1', 'county']);
    // And an agency never reads a nursing home's.
    const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: draft })) };
    await draftMessage({ opportunity: o, work, task: { id: 't' }, model, brief: ownFigure });
    expect(JSON.parse(model.run.mock.calls[0][1].user).sources.map(source => source.id)).toEqual(['e1', 'e2']);
  });

  it('refuses a draft that cites only the county figure', async () => {
    const model = { configured: true, run: vi.fn(async () => ({ outcome: 'completed', output: { ...draft, citations: ['county'] } })) };
    expect(await draftMessage({ opportunity: o, work, task: { id: 't' }, model, brief })).toBeNull();
  });

  it('has a reader score the first email and rewrites it once around its weakest sentence when the score is under 4', async () => {
    const better = { ...draft, subject: 'Your liaison\'s first referral map' };
    const run = vi.fn(async (_task, request) => {
      if (request.promptVersion === 'critic.9') return { outcome: 'completed', output: JSON.parse(request.user).email.subject === better.subject
        ? { specific: 4, relevant: 4, clearAsk: 5, wouldReply: 4, weakestSentence: '' }
        : { specific: 2, relevant: 3, clearAsk: 4, wouldReply: 2, weakestSentence: 'The report shows which physicians certify the most home health patients in Butler County.' } };
      return { outcome: 'completed', output: request.promptVersion.endsWith('-c') ? better : draft };
    });
    const result = await draftMessage({ opportunity: o, work, task: { id: 't' }, model: { configured: true, run }, brief, critic: true });
    expect(result.subject).toBe(better.subject);
    expect(result.arms).toMatchObject({ critic: '4', rewritten: '1' });
    const rewrite = run.mock.calls.find(([, request]) => request.promptVersion === 'growth.29-c')[1];
    expect(JSON.parse(rewrite.user).fix).toMatch(/scored this email 2 of 5.*certify the most home health patients in Butler County/);
    // The rewrite is written exactly as the draft was, and the reader, who decides whether an email goes out unreviewed, reads on the top
    // tier with more than a glance.
    expect(rewrite).toMatchObject({ tier: 'quality', effort: 'high', maxTokens: 2000 });
    for (const [, request] of run.mock.calls.filter(([, request]) => request.promptVersion === 'critic.9')) expect(request).toMatchObject({ tier: 'quality', effort: 'medium' });
    // What the reader said on both reads travels with the draft, to be recorded beside it.
    expect(result.review).toEqual({ promptVersion: 'critic.9', outcome: 'kept',
      first: { specific: 2, relevant: 3, clearAsk: 4, wouldReply: 2, weakest: 'The report shows which physicians certify the most home health patients in Butler County.' },
      rewrite: { specific: 4, relevant: 4, clearAsk: 5, wouldReply: 4, weakest: '' } });
  });

  it('still rewrites an email whose draft and read took a minute and a half, and gives up only after two and a half', async () => {
    const { rewriteWindowMs } = await import('./draft.mjs');
    expect(rewriteWindowMs).toBe(150_000);
    const better = { ...draft, subject: 'Your liaison\'s first referral map' };
    const taking = async elapsed => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const run = vi.fn(async (_task, request) => {
          if (request.promptVersion === 'critic.9') return { outcome: 'completed', output: JSON.parse(request.user).email.subject === better.subject
            ? { specific: 4, relevant: 4, clearAsk: 5, wouldReply: 4, weakestSentence: '' } : { specific: 2, relevant: 3, clearAsk: 4, wouldReply: 2, weakestSentence: '' } };
          // The first draft takes this long at high effort.
          if (request.promptVersion === 'growth.29') vi.setSystemTime(Date.now() + elapsed);
          return { outcome: 'completed', output: request.promptVersion.endsWith('-c') ? better : draft };
        });
        return await draftMessage({ opportunity: o, work, task: { id: 't' }, model: { configured: true, run }, brief, critic: true });
      } finally { vi.useRealTimers(); }
    };
    // Ninety seconds: under the old one-minute window the reader's rewrite was skipped and the weaker email went to the owner.
    expect((await taking(90_000)).review.outcome).toBe('kept');
    // Past two and a half minutes the rewrite is skipped, and a first email the reader scored 2 is not kept (criticFloor): it is written
    // again later instead of waiting for the owner (December 2, 2026).
    expect(await taking(151_000)).toBeNull();
  });

  it('records what became of the rewrite: not needed, scored lower, failed its checks', async () => {
    const reader = scores => ({ outcome: 'completed', output: { specific: 3, relevant: 3, clearAsk: 3, weakestSentence: '  The last line.  ', ...scores } });
    const reviewOf = async (reads, rewritten = draft) => {
      let read = 0;
      const run = vi.fn(async (_task, request) => (request.promptVersion === 'critic.9' ? reader(reads[read++])
        : { outcome: 'completed', output: request.promptVersion.endsWith('-c') ? rewritten : draft }));
      return draftMessage({ opportunity: o, work, task: { id: 't' }, model: { configured: true, run }, brief, critic: true });
    };
    const good = await reviewOf([{ wouldReply: 4 }]);
    expect(good.review).toEqual({ promptVersion: 'critic.9', outcome: 'not_needed', rewrite: null,
      first: { specific: 3, relevant: 3, clearAsk: 3, wouldReply: 4, weakest: 'The last line.' } });
    const lower = await reviewOf([{ wouldReply: 3 }, { wouldReply: 2 }]);
    expect(lower.subject).toBe(draft.subject);
    expect(lower.arms).toMatchObject({ critic: '3' });
    expect(lower.arms.rewritten).toBeUndefined();
    expect(lower.review).toMatchObject({ outcome: 'scored_lower', first: { wouldReply: 3 }, rewrite: { wouldReply: 2 } });
    // A first read of 3 asks for the rewrite (under 4) and still goes on when the rewrite comes to nothing (at least 3, criticFloor).
    const failed = await reviewOf([{ wouldReply: 3 }], { ...draft, citations: ['nowhere'] });
    expect(failed.review).toMatchObject({ outcome: 'failed_checks', rewrite: null });
    expect(failed.review.problem).toMatch(/^[a-z_]+$/);
    // A rewrite refused for its words comes back without an answer, but it is a failed check, not the model's silence.
    const worded = await reviewOf([{ wouldReply: 3 }], { ...draft, body: `${draft.body} Ask your financial auditor.` });
    expect(worded.review).toMatchObject({ outcome: 'failed_checks', problem: 'vocabulary', rewrite: null });
    expect(worded.subject).toBe(draft.subject);
    // Under 3 with nothing better: not kept.
    expect(await reviewOf([{ wouldReply: 2 }], { ...draft, citations: ['nowhere'] })).toBeNull();
    let read = 0;
    const silent = vi.fn(async (_task, request) => (request.promptVersion === 'critic.9' ? reader([{ wouldReply: 3 }][read++])
      : request.promptVersion.endsWith('-c') ? { outcome: 'failed', output: null } : { outcome: 'completed', output: draft }));
    const unanswered = await draftMessage({ opportunity: o, work, task: { id: 't' }, model: { configured: true, run: silent }, brief, critic: true });
    expect(unanswered.review).toMatchObject({ outcome: 'no_answer', rewrite: null });
    expect(unanswered.review).not.toHaveProperty('problem');
  });
});

describe('the sweep and the brief', () => {
  const now = new Date().toISOString();
  const base = { product: 'caremetric-intel', stage: 'qualified', owner_agent: 'marketing_manager', internal: false, next_at: '2026-01-01T00:00:00Z', touches: 0, work: [], events: [],
    version: 4, contact_id: 'contact', contact_version: 7, eligibility: 'permitted', memory: {}, assessed_at: now, policy: { version: 9, approved_claim: 'Intel shows referral sources.' },
    evidence: [{ id: 'source', source_url: 'https://example.org', claim: 'A hospice in Erie.', observed_at: now }] };
  const sweep = async ({ brief = null, enabled = true, critic = false, extra = [], reviewRecord = vi.fn(async () => true),
    items = [{ ...base, id: 'a', organization_id: 'ga' }] } = {}) => {
    const { growthHandlers } = await import('./worker.mjs');
    const store = { snapshot: vi.fn(async () => ({ total: items.length, items })), plan: vi.fn(async () => 'work'), draft: vi.fn(async () => ({ id: 'message', status: 'draft' })), propose: vi.fn(),
      briefWriter: vi.fn(async () => brief), reviewRecord };
    // A first email in the form every Intel agency gets: a free report (here Intel's free county report page), and no question.
    const email = { subject: 'A free report on Erie County', citations: ['source'], needsHuman: false,
      body: 'A free report on Erie County, built from Medicare and Census data, is one step away. Choose the state and county and it is emailed to you as a PDF:\nhttps://www.caremetricintel.com/county-report\n\nIt shows the hospitals your county\'s residents use most.' };
    const model = { configured: true, run: vi.fn(async (_task, request) => ({ outcome: 'completed', output: request.promptVersion === 'critic.9'
      ? { specific: 3, relevant: 4, clearAsk: 4, wouldReply: 4, weakestSentence: 'It shows the hospitals your county\'s residents use most.' } : email })) };
    const growth = { store, model, signingReady: true, hash: x => x, unsubscribeToken: () => 'token', briefs: { enabled, critic } };
    const outcome = await growthHandlers({ growth, model, features: new Set([growthBriefFeature, ...extra]), marketed: ['caremetric-intel'] })['growth.pipeline']({ id: 'task', agent: { autonomy: 'propose' }, kind: 'growth.pipeline' });
    return { store, model, outcome };
  };
  it('holds a first email for its brief for a day while briefs are on, and writes as before when they are off', async () => {
    const waiting = await sweep();
    expect(waiting.model.run).not.toHaveBeenCalled();
    expect(waiting.outcome.result).toMatchObject({ drafted: 0, held: { brief_pending: 1 } });
    const off = await sweep({ enabled: false });
    expect(off.outcome.result).toMatchObject({ drafted: 1 });
    // With or without a brief, an email is written on the top tier at high effort.
    expect(off.model.run.mock.calls[0][1]).toMatchObject({ tier: 'quality', effort: 'high' });
  });
  it('writes at most three first emails from a brief a sweep, and leaves the rest for the next one', async () => {
    const brief = { angle: 'referral_sources', summary: 'A hospice in Erie.' };
    const items = ['a', 'b', 'c', 'd', 'e'].map(id => ({ ...base, id, organization_id: `g${id}` }));
    const { model, outcome } = await sweep({ brief, items });
    expect(model.run.mock.calls.filter(([, request]) => request.promptVersion === 'growth.29')).toHaveLength(3);
    expect(outcome.result).toMatchObject({ drafted: 3, held: { top_model_later: 2 } });
  });
  it('records the reader\'s review beside the proposed email once the diagnostics feature is declared, and never in the message itself', async () => {
    const brief = { angle: 'referral_sources', summary: 'A hospice in Erie.' };
    const { growthDiagnosticsFeature } = await import('./worker.mjs');
    const before = await sweep({ brief, critic: true });
    expect(before.store.draft.mock.calls[0][2]).not.toHaveProperty('review');
    expect(before.store.reviewRecord).not.toHaveBeenCalled();
    const after = await sweep({ brief, critic: true, extra: [growthDiagnosticsFeature] });
    expect(after.store.draft.mock.calls[0][2]).not.toHaveProperty('review');
    expect(after.store.propose).toHaveBeenCalledWith('task', 'message');
    expect(after.store.reviewRecord).toHaveBeenCalledWith('message', { promptVersion: 'critic.9', outcome: 'not_needed', rewrite: null,
      first: { specific: 3, relevant: 4, clearAsk: 4, wouldReply: 4, weakest: 'It shows the hospitals your county\'s residents use most.' } });
    // A review the database refuses never holds the email: it is counted.
    const refused = await sweep({ brief, critic: true, extra: [growthDiagnosticsFeature], reviewRecord: vi.fn(async () => { throw Object.assign(new Error('Invalid review'), { code: '22023' }); }) });
    expect(refused.store.propose).toHaveBeenCalledWith('task', 'message');
    expect(refused.outcome.result).toMatchObject({ drafted: 1, unreviewed: 1 });
  });
});
