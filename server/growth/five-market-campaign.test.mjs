import {describe,it,expect,afterEach} from 'vitest';
import { loadFixedIntelFacts, resetAppCatalogFacts } from '../fixtures/intel-fixed-facts.mjs';
import {campaignBlock,campaignBlocks,readCampaign,reviewPage,withCampaign} from './campaign.mjs';
import {agencyTrialUrl,emailAngles,agencyFounderQuote} from './agency-campaign.mjs';
import {playbookFor} from './playbook.mjs';
import {outdatedWords,productNumbers} from './draft.mjs';
import {textProblems} from '../agents/content/validate.mjs';
afterEach(resetAppCatalogFacts);
const county=reviewPage();
const trial=agencyTrialUrl(playbookFor('caremetric-intel').nextStep.url);
const own='https://www.caremetricintel.com/report/abc.def';
const reports={accepts:url=>url===own};
const opening=touch=>touch===1?'The free county report is available here.\n'+county:'CareMetric Intel helps your team research local accounts.';
describe('version 4 setting-safe Intel campaign blocks',()=>{
 it('keeps personal care and assisted living distinct, and never uses Medicare-agency angle blocks for residential or unknown settings',()=>{
  for(const [setting,needle] of [['personal_care','personal care homes'],['assisted_living','assisted living communities'],['general','your setting']]){
   for(const angle of [null,...emailAngles]){
    const options={trialUrl:trial,reportUrl:county,setting,version:4,angle};
    const first=campaignBlock(1,options);
    expect(first).toContain(needle);
    expect(first.replace(agencyFounderQuote,'')).not.toMatch(/Medicare share|CMS (?:star|quality|rating)|physicians? who certify|certifications?|home health|hospice|nursing home|adult family home/i);
    expect(first).not.toMatch(/free trial|signup=true/);
    expect(textProblems(first.replace(/https?:\/\/\S+/g,' '),{product:'intel',numbers:productNumbers('caremetric-intel')})).toEqual([]);
    const body=withCampaign(opening(1),1,options);
    const read=readCampaign(body,{reports});
    expect(read).toMatchObject({touch:1,setting,version:4,ownReport:false,reportUrl:county});
    expect(campaignBlocks(read)[1]).toMatchObject({label:'Get your free county report',url:county});
    expect(outdatedWords({product:'caremetric-intel',purpose:'marketing',subject:'Your county report',body})).toBeNull();
   }
   expect(campaignBlock(1,{trialUrl:trial,reportUrl:own,ownReport:true,setting,version:4})).toBeNull();
   expect(campaignBlock(1,{trialUrl:trial,reportUrl:own,ownReport:false,setting,version:4})).toBeNull();
  }
  expect(campaignBlock(1,{trialUrl:trial,reportUrl:county,setting:'excluded',version:4})).toBeNull();
 });
 it('retains verified offer wording, the trial and report links, and exact readback of stored approved copy',()=>{
  loadFixedIntelFacts();
  const options={trialUrl:trial,reportUrl:county,setting:'personal_care',version:4};
  const second=withCampaign(opening(2),2,options);
  expect(second).toContain('first 12 paid months after the free trial');
  expect(second).toContain('Start your 30-day free trial');
  expect(second).toContain(county);
  const read=readCampaign(second,{reports});
  expect(read).toMatchObject({touch:2,setting:'personal_care',version:4,trialUrl:trial,reportUrl:county});
  expect(campaignBlocks(read).find(b=>b.type==='action')).toMatchObject({url:trial});
  const prior={...options,setting:'home_health',version:3,angle:'referral_sources'};
  const historic=withCampaign(opening(1),1,prior);
  expect(historic).toContain('The physicians who certify the most');
  expect(readCampaign(historic,{reports})).toMatchObject({version:3,angle:'referral_sources',setting:'home_health'});
  expect(campaignBlock(1,{...options,setting:'hospice',angle:'referral_sources'})).not.toContain('physicians who certify the most');
 });
});
