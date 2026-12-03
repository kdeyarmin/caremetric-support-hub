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
  expect(legacyIntelSetting({name:'Valley Personal Care Home',evidence:said(record)})).toBe('personal_care');
  expect(legacyIntelSetting({name:'Valley Personal Care Home',evidence:said(record.replace('Valley Care (CCN','Valley Personal Care Home (CCN'))})).toBe('general');
  expect(legacyIntelSetting({name:'Valley Assisted Living',rosterSettings:['hospice']})).toBe('general');
  expect(legacyIntelSetting({name:'Valley Adult Family Home',rosterSettings:['home_health']})).toBe('excluded');
  expect(legacyIntelSetting({name:'Valley Care',evidence:said(record)})).toBe('home_health');
  expect(legacyIntelSetting({name:'Valley Care',rosterSettings:['home_health','hospice']})).toBe('both');
  expect(legacyIntelSetting({name:'Valley Care',briefSetting:'hospice'})).toBe('general');
 });
});

it('binds evidence to the current operator, recognizes conjoined labels and rejects partner/service predicates',()=>{
 const name='Valley Care';
 for(const [claim,expected] of [
  ['The hospice sends referrals to Valley Care.','general'],
  ['The adult family home refers residents to Valley Care.','general'],
  ['An adult family home refers residents to Valley Care.','general'],
  ['A personal care home in Erie refers residents to Valley Care.','general'],
  ['Valley Care provides adult family homes with consulting services.','general'],
  ['Valley Care provides hospice referrals to local partners.','general'],
  ['Valley Care provides home health care in Erie.','home_health'],
  ['Valley Care is a personal care facility and an assisted living facility.','general'],
  ['Valley Care is a nursing home and assisted living facility.','general'],
  ['Valley Care is an assisted living facility and a personal care home.','general'],
  ['Valley Care is an assisted living facility and an adult family home.','excluded'],
  ['Valley Care operates a personal care home and a family-owned adult family care home.','excluded'],
  ['Valley Care is a home health agency and a hospice agency.','both'],
  ['A licensed adult family home.','excluded'],
  ['Valley Care is a personal care home with hospice partners.','personal_care'],
  ['Valley Care is an assisted living placement agency.','general'],
  ['CMS Provider of Services file, 2026Q3: Oak Care (CCN 397001) is a Medicare-certified hospice in Erie, PA.','general'],
 ])expect(legacyIntelSetting({name,evidence:said(claim)}),claim).toBe(expected);
 expect(legacyIntelSetting({name,evidence:said('An adult family home refers residents to Valley Care.'),rosterSettings:['home_health']})).toBe('home_health');
 expect(legacyIntelSetting({name,evidence:said('CMS Provider of Services file, 2026Q3: Oak Care (CCN 397001) is a Medicare-certified hospice in Erie, PA.'),rosterSettings:['home_health']})).toBe('home_health');
});

it('recognizes the existing deep-research date suffix without relaxing identity parsing',()=>{
 const name='Valley Care';
 const evidence=claim=>[{claim}];
 expect(legacyIntelSetting({name,evidence:evidence('Valley Care is an adult family home. (dated 2026-12-01)')})).toBe('excluded');
 expect(legacyIntelSetting({name,evidence:evidence('Valley Care is an adult family home. (dated 2026-12-01)'),rosterSettings:['home_health']})).toBe('excluded');
 expect(legacyIntelSetting({name,evidence:evidence('Valley Care is an assisted living facility. (dated 2026-12-01)')})).toBe('assisted_living');
 expect(legacyIntelSetting({name,evidence:evidence('An adult family home refers residents to Valley Care. (dated 2026-12-01)')})).toBe('general');
});
