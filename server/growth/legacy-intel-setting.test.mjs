import {describe,it,expect} from 'vitest';
import {legacyIntelSetting,legacyIntelLabel} from './legacy-intel-setting.mjs';
const said=claim=>[{claim}];
describe('bounded Intel legacy care-setting context',()=>{
 it('keeps the five nationwide markets distinct and excludes adult family homes',()=>{
  for(const [name,expected] of [
   ['Ohio Home Health','home_health'],['Florida Hospice','hospice'],['Texas Skilled Nursing Facility','nursing_home'],
   ['Georgia Personal Care Home','personal_care'],['California Assisted Living Residence','assisted_living'],
   ['Washington Adult Family Home','excluded'],['Valley Home Health & Hospice','both'],
   ['Valley Personal Care Home & Assisted Living','general'],['Valley Senior Care','general'],['Valley Homecare','general']
  ])expect(legacyIntelSetting({name}),name).toBe(expected);
  expect(legacyIntelLabel('personal_care')).toBe('personal care home');
  expect(legacyIntelLabel('assisted_living')).toBe('assisted living facility');
 });
 it('uses direct source assertions, not mentions of other operators or unreviewed state labels',()=>{
  for(const [claim,expected] of [
   ['Valley Care is a state-licensed personal care home in Georgia.','personal_care'],
   ['Valley Care is a licensed assisted living facility in Texas.','assisted_living'],
   ['Valley Care is an adult family home.','excluded'],
   ['Valley Care is a family-owned adult family home.','excluded'],
   ['Valley Care is a 120-bed nursing home with short-term rehabilitation.','nursing_home'],
   ['Valley Care is a family-owned company partnering with adult family homes.','general'],
   ['Valley Care partners with home health and hospice agencies.','general'],
   ['Valley Care is an assisted living facility with hospice partners.','assisted_living'],
   ['Valley Care provides services to nursing homes.','general'],
   ['Valley Care provides hospice care.','hospice'],
   ['Valley Care is a residential care facility.','general'],
   ['A hospice.','hospice'],['A licensed personal care home.','personal_care'],
   ['Valley Care is not a personal care home.','general']
  ])expect(legacyIntelSetting({name:'Valley Care',evidence:said(claim)}),claim).toBe(expected);
 });
 it('does not let a stale brief or a conflicting Medicare record turn residential care into an agency',()=>{
  const record='CMS Provider of Services file, 2026Q3: Valley Care (CCN 397001) is a Medicare-certified home health agency in Erie, PA.';
  expect(legacyIntelSetting({name:'Valley Personal Care Home',evidence:said(record)})).toBe('general');
  expect(legacyIntelSetting({name:'Valley Assisted Living',rosterSettings:['hospice']})).toBe('general');
  expect(legacyIntelSetting({name:'Valley Adult Family Home',rosterSettings:['home_health']})).toBe('excluded');
  expect(legacyIntelSetting({name:'Valley Care',evidence:said(record)})).toBe('home_health');
  expect(legacyIntelSetting({name:'Valley Care',rosterSettings:['home_health','hospice']})).toBe('both');
  expect(legacyIntelSetting({name:'Valley Care',briefSetting:'hospice'})).toBe('general');
 });
});
