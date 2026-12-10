import { test } from 'vitest';
import assert from 'node:assert/strict';
import { intelOnboardingSegment, intelSegments, intelOnboardingTemplates, isIntelOnboarding, validIntelSegment, intelOnboardingFactsMatch, intelOnboardingStillCurrent, intelTrialEmail, intelNextStep, intelStepTemplates } from './intel-onboarding.mjs';
const examples = [ ['home_health','Home health agency','certify Medicare home health'], ['hospice','Hospice','hospice outreach'], ['skilled_nursing','Skilled nursing facility','hospitals your county\'s residents use most'], ['personal_care','Personal care home','send residents to homes like yours'], ['assisted_living','Assisted living','send residents to communities like yours'], ['general','Hospital or health system','refer to organizations like yours'] ];
const fixture = {tenantName:'Synthetic Example', productName:'CareMetric Intel', product:'caremetric-intel'};
const context = {help:{type:'button',label:'Open the Help page',url:'https://www.caremetricintel.com/Help'}, site:{label:'caremetricintel.com',url:'https://www.caremetricintel.com'}};
const render = (segment, template) => intelTrialEmail({...fixture,intelSegment:segment,template},context);
for (const [segment,label,expected] of examples) {
  test(`${segment}: documented industry and welcome workflow`,()=>{
    assert.equal(intelOnboardingSegment(label),segment);
    const output=render(segment,'welcome');
    assert.match(JSON.stringify(output),new RegExp(expected,'i'));
    assert.equal(output.blocks.find(b=>b.type==='steps').items.length,3);
  });
  for (const template of intelOnboardingTemplates) test(`${segment}: ${template} safe and deterministic`,()=>{
    const email=render(segment,template), body=JSON.stringify(email);
    assert.deepEqual(email,render(segment,template));
    assert.ok(email.subject && email.heading && email.preheader);
    assert.doesNotMatch(body,/\$\d|75%|50%|\b249\b|\b199\b|lifetime|founders sale|12 paid months|\bguarantee\b|\bcredit card\b|highest-ranked physicians|<script>/i);
    // Owner, 2026-12-10: the trial emails are written and signed by the founder (never "Dr."), with no disclaimer, and sent in
    // Intel's branded layout like every other customer email.
    assert.equal(email.layout,undefined);
    assert.deepEqual(email.signature.slice(0,2),['Kevin Deyarmin, ND, MSW, CHPCA, NCG','Founder, CareMetric Intel']);
    assert.doesNotMatch(body,/\bDr\.|coverage vary|vary by plan|not confirmed referrals|subscription agreement|where (data is )?available|\bAI\b/i);
    // Every sentence the reader sees is 30 words or fewer.
    for (const block of email.blocks) for (const item of block.type==='steps'?block.items:block.type==='paragraph'?[block.text]:[])
      for (const sentence of item.split(/(?<=[.?!:])\s+/)) assert.ok(sentence.split(/\s+/).length<=30,`${segment} ${template}: ${sentence}`);
    if(template==='trial_checkin') {
      assert.doesNotMatch(body,/starts automatically|regular renewal|not a billing notice/);
      assert.match(body,/Your plan is on the Billing page/); assert.equal(email.blocks.some(b=>b.type==='button'),false);
    } else assert.equal(email.blocks.filter(b=>b.type==='button').length,1);
  });
}
for (const value of [undefined,null,'','pch','Personal care or assisted living','home health and hospice','healthcare','DME','Senior living','nursing home / hospice','<script>','physician practice',{},['hospice'],'x'.repeat(181)]) test(`ambiguous/unsupported ${JSON.stringify(value)} falls back`,()=>assert.equal(intelOnboardingSegment(value),'general'));
test('exact industry aliases normalize',()=>{for(const [value,segment] of [[' HHA ','home_health'],['HOME-HEALTH','home_health'],['SNF','skilled_nursing'],['nursing homes','skilled_nursing'],['ALF','assisted_living'],['Personal Care Homes','personal_care']])assert.equal(intelOnboardingSegment(value),segment)});
test('six distinct welcome paths',()=>assert.equal(new Set(intelSegments.map(s=>JSON.stringify(render(s,'welcome')))).size,6));
test('unknown segment cannot select an arbitrary template',()=>assert.equal(validIntelSegment('__proto__'),false));
test('changed industry prevents execution of a previously tailored action',()=>{const input={...fixture,template:'welcome',intelSegment:'hospice'};assert.equal(intelOnboardingFactsMatch(input,{product:fixture.product,industry:'Hospice'}),true);assert.equal(intelOnboardingFactsMatch(input,{product:fixture.product,industry:'Home health'}),false);assert.equal(intelOnboardingFactsMatch(input,null),false);assert.equal(intelOnboardingFactsMatch({...input,intelSegment:undefined},{product:fixture.product,industry:'Hospice'}),false)});
test('non-Intel and unchanged lifecycle templates are not affected',()=>{assert.equal(isIntelOnboarding('carebase','welcome'),false);assert.equal(isIntelOnboarding('caremetric-intel','card_reminder'),false);assert.equal(intelOnboardingFactsMatch({product:'carebase',template:'welcome'},null),true)});
test('first-value email does not claim a completed report or referral',()=>{for(const s of intelSegments){const body=JSON.stringify(render(s,'value_followup'));assert.match(body,/Once Synthetic Example has a list of referral sources/);assert.doesNotMatch(body,/you (have )?(built|saved|got)/i)}});
test('no patient data or contact address in action copy inputs',()=>{assert.equal(validIntelSegment('person@example.invalid'),false);assert.equal(intelOnboardingSegment('person@example.invalid'),'general')});
test('expired or unverified trial end cannot authorize new onboarding send',()=>{const input={...fixture,template:'trial_checkin',intelSegment:'general'}; const asOf='2026-12-12T12:00:00Z'; for(const trialEnd of [null,'invalid','2026-12-12T12:00:00Z','2026-12-12T11:59:59Z'])assert.equal(intelOnboardingStillCurrent(input,{status:'trialing',trialEnd},asOf),false); assert.equal(intelOnboardingStillCurrent(input,{status:'trialing',trialEnd:'2026-12-12T12:00:01Z'},asOf),true); assert.equal(intelOnboardingStillCurrent(input,{status:'active',trialEnd:'2026-12-24T12:00:00Z'},asOf),false);});
test('the next step follows the milestones, and an email whose step is done no longer matches',()=>{
  const fact=over=>({product:fixture.product,industry:'Home health',countyChosen:false,agencySaved:false,activated:false,...over});
  assert.equal(intelNextStep(fact()),'setup');
  assert.equal(intelNextStep(fact({countyChosen:true})),'organization');
  assert.equal(intelNextStep(fact({countyChosen:true,agencySaved:true})),'explore');
  assert.equal(intelNextStep(fact({activated:true})),'explore');
  assert.equal(intelNextStep(fact({countyChosen:true,industry:'ALF'})),'explore');
  assert.equal(intelNextStep(fact({agencySaved:undefined})),null);
  assert.equal(intelNextStep({...fact(),product:'carebase'}),null);
  const input={...fixture,template:'welcome',intelSegment:'home_health',intelStep:'setup'};
  assert.equal(intelOnboardingFactsMatch(input,fact()),true);
  assert.equal(intelOnboardingFactsMatch(input,fact({countyChosen:true})),false);
  assert.equal(intelOnboardingFactsMatch({...input,intelStep:undefined},fact({countyChosen:true})),false);
  const {intelStep,...older}=input;
  assert.equal(intelOnboardingFactsMatch(older,fact({countyChosen:true})),true);
});
test('a step changes only the welcome, setup offer and mid-trial email',()=>{
  for(const template of ['value_followup','trial_checkin'])assert.deepEqual(intelTrialEmail({...fixture,template,intelSegment:'hospice',intelStep:'setup'},context),render('hospice',template));
  // Guided setup is the welcome's first step either way; the setup offer and mid-trial email name it as the next step.
  assert.deepEqual(intelTrialEmail({...fixture,template:'welcome',intelSegment:'hospice',intelStep:'setup'},context),render('hospice','welcome'));
  for(const template of ['setup_nudge','midtrial_nudge'])assert.notDeepEqual(intelTrialEmail({...fixture,template,intelSegment:'hospice',intelStep:'setup'},context),render('hospice',template));
  for(const template of intelStepTemplates)assert.notDeepEqual(intelTrialEmail({...fixture,template,intelSegment:'hospice',intelStep:'organization'},context),render('hospice',template));
  assert.deepEqual(intelTrialEmail({...fixture,template:'welcome',intelSegment:'hospice',intelStep:'nonsense'},context),render('hospice','welcome'));
});
