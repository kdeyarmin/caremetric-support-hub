import {describe,it,expect,vi} from 'vitest';
import {draftMessage,draftProblem} from './draft.mjs';
import {readCampaign} from './campaign.mjs';
import {untaggedUrl} from '../agents/links.mjs';
import {countyReportAngles} from './playbook.mjs';
import {boundIntelSources,currentIntelBrief,intelCountySource,mismatchedIntelCopy} from './intel-outreach-context.mjs';
const url='https://www.caremetricintel.com/county-report', wrongReport={url:'https://www.caremetricintel.com/report/other.report'};
const work={kind:'outreach',action:'Offer one useful next step.',success:'A reply.'};
const now=new Date().toISOString();
const source=(claim,id='s')=>({id,claim,source_url:'https://operator.example/about',confidence:'high',observed_at:now});
const opportunity=(name,claim,touches=0)=>({id:'o',organization_id:'g',product:'caremetric-intel',name,contact_id:'c',stage:'qualified',touches,memory:{},events:[],policy:{approved_claim:'CareMetric Intel helps your team plan outreach.',max_touches:3},evidence:[source(claim)]});
const oldBrief={setting:'home_health',summary:'The organization is a Medicare-certified home health agency.',paymentCut:true,positiveFact:'Medicare quality rating is 4.5 stars.',angle:'hospital_outcomes',countyFact:{claim:'48 home health agencies located in Erie County (CMS).',source:'CMS'},triggers:[]};
describe('five-market legacy Intel writer',()=>{
 it('gives residential and unknown organizations distinct copy, the county report, and no stale agency brief',async()=>{
  for(const [name,setting,label,needle] of [
   ['Georgia Personal Care Home','personal_care','personal care home','personal care homes'],
   ['Texas Assisted Living Facility','assisted_living','assisted living facility','assisted living communities'],
   ['Valley Healthcare Group','general','healthcare organization','healthcare providers around you'],
  ]){
   const o=opportunity(name,name+' operates in its local community.');
   const model={configured:true,run:vi.fn(async()=>({outcome:'completed',output:{subject:'Your county report',body:'A free county report is available for your area.\n'+url,citations:['s'],needsHuman:false}}))};
   const draft=await draftMessage({opportunity:o,work,task:{},model,report:wrongReport,brief:oldBrief,offers:{oneFact:true}});
   expect(draft,name).not.toBeNull();
   const input=JSON.parse(model.run.mock.calls[0][1].user);
   expect(input.organization.setting).toBe(label);
   expect(input.touchPlan).toBe(countyReportAngles[0]);
   expect(input).not.toHaveProperty('brief');
   expect(input).not.toHaveProperty('report');
   expect(input).not.toHaveProperty('reasonNow');
   expect(input.sources.map(s=>s.id)).toEqual(['s']);
   expect(draft.body).toContain(needle);
   expect(draft.body).not.toContain(wrongReport.url);
   expect(draft.body).not.toMatch(/Medicare-certified|Medicare share|CMS quality|physicians who certify|4\.5 stars/);
   // The founder's letter (2026-12-05) is sent as a letter, never read back as a designed campaign; its link is the county report page.
   expect(readCampaign(draft.body),setting).toBeNull();
   const reportUrl=draft.body.split('\n').map(line=>line.trim()).find(line=>untaggedUrl(line)===url);
   expect(reportUrl,setting).toBeTruthy();
   expect(new URL(reportUrl).searchParams.get('utm_campaign')).toBe('growth-intel-touch1');
   const fallback=await draftMessage({opportunity:o,work,task:{},report:wrongReport,brief:oldBrief});
   expect(fallback.body).toContain(needle);
   expect(fallback.body).not.toContain(wrongReport.url);
  }
 });
 it('excludes adult family homes before either the model or fallback',async()=>{
  const o=opportunity('Valley Care','Valley Care is an adult family home. (dated 2026-12-01)');
  o.evidence.push(source('CMS Provider of Services file, 2026Q3: Another Care (CCN 397001) is a Medicare-certified home health agency.','other'));
  const model={configured:true,run:vi.fn()};
  const rejected=[];
  expect(await draftMessage({opportunity:o,work,task:{},model,report:wrongReport,onReject:x=>rejected.push(x)})).toBeNull();
  expect(await draftMessage({opportunity:o,work,task:{}})).toBeNull();
  expect(model.run).not.toHaveBeenCalled();
  expect(rejected).toEqual(['excluded_setting']);
 });
 it('refuses residential cross-setting copy without removing legitimate partner references',()=>{
  const check=body=>draftProblem({subject:'Local outreach',body,citations:['s'],needsHuman:false},{product:'caremetric-intel',outreach:true,sources:[source('Operator evidence.')],setting:'personal_care'});
  expect(check('Your home health agency can compare local providers.')).toBe('care_setting');
  expect(check('Compare Medicare market share for your organization.')).toBe('care_setting');
  expect(check('Your assisted living facility can research providers.')).toBe('care_setting');
  expect(mismatchedIntelCopy('Research nearby home health agencies as potential community partners.','personal_care')).toBe(false);
  expect(mismatchedIntelCopy('Research nearby Medicare-certified home health agencies as potential community partners.','personal_care')).toBe(false);
  expect(mismatchedIntelCopy('Identify Medicare-certified hospices in your county as potential referral partners.','assisted_living')).toBe(false);
  expect(mismatchedIntelCopy('Your facility is Medicare-certified. Research nearby Medicare-certified home health agencies as potential community partners.','personal_care')).toBe(true);
  expect(mismatchedIntelCopy('Research nearby Medicare-certified home health agencies as potential community partners and compare Medicare market share for your organization.','personal_care')).toBe(true);
  expect(mismatchedIntelCopy('Your personal care home can research community partners.','personal_care')).toBe(false);
 });
 it('withholds mismatched data and revalidates residential brief text',()=>{
  const other=source('CMS Provider of Services file, 2026Q3: Other (CCN 397001) is a Medicare-certified home health agency.','other');
  const own=source('Valley Care opened a local location.');
  expect(boundIntelSources([own,other],'Valley Care','personal_care')).toEqual([own]);
  expect(currentIntelBrief(oldBrief,'hospice','Valley Care',[own])).toBeNull();
  expect(intelCountySource(oldBrief.countyFact,'personal_care')).toBeNull();
  expect(intelCountySource(oldBrief.countyFact,'hospice')).toBeNull();
  expect(intelCountySource(oldBrief.countyFact,'home_health')).toBe('https://data.cms.gov/');
  expect(intelCountySource({key:'population',claim:'Local population (Census).',source:'U.S. Census Bureau'},'hospice')).toBe('https://www.census.gov/');
  const brief=currentIntelBrief({...oldBrief,setting:'personal_care',summary:own.claim,hook:{sentence:'Wrong claim',sourceUrl:own.source_url}},'personal_care','Valley Care',[own]);
  expect(brief).toMatchObject({summary:own.claim,hook:null,angle:'territory',pains:[]});
  expect(brief).not.toHaveProperty('countyFact');
  expect(brief).not.toHaveProperty('paymentCut');
 });
});
