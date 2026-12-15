import { describe, expect, it } from 'vitest';
import { chainBuilding, countyIndex, countyWord, launchTargets, residentialId } from './segment.mjs';
import { nursingHomeRow } from './cms.mjs';

const home = (ccn, extra = {}) => ({ ccn, setting: 'nursing_home', name: `Home ${ccn}`, city: 'Akron', zip: '44301', county: 'Summit', ownership: 'For profit - Corporation',
  beds: 100, inHospital: false, chainId: null, chainName: null, chainSize: null, ...extra });
const agency = (ccn, extra = {}) => ({ ccn, name: `Agency ${ccn}`, setting: 'home_health', city: 'Akron', state: 'OH', zip: '44301', county_fips: '39153',
  control_type: 'Proprietary', termination_date: null, signals: [], volume: { medicare_patients: 50 }, ...extra });
const counties = [{ county_fips: '39153', county_name: 'Summit County', state: 'OH' }, { county_fips: '42021', county_name: 'Cambria County', state: 'PA' },
  { county_fips: '42013', county_name: 'Blair County', state: 'PA' }];
const byCcn = rows => Object.fromEntries(rows.map(row => [row.ccn, row]));
const licensed = (key, extra = {}) => ({ key: `license:OH|assisted_living|${key}`, market: 'assisted_living', source: 'state_licensing', name: `HOME ${key}`,
  operator: null, chain_id: null, category: 'Residential care facility', city: 'Akron', state: 'OH', zip: '44301', county_fips: '39153', phone: null,
  ccn: null, license_number: key, source_issues: [], as_of: '2026-11-19', use: 'permitted', beds: 60, ...extra });

describe('which campaign each facility belongs in', () => {
  it('reads CMS\'s nursing home rows', () => {
    const row = nursingHomeRow({ cms_certification_number_ccn: '365005', provider_name: 'EDITH LANE OF CINCINNATI', citytown: 'CINCINNATI', state: 'OH',
      zip_code: '45211', countyparish: 'Hamilton', ownership_type: 'For profit - Corporation', number_of_certified_beds: '167',
      provider_resides_in_hospital: 'N', chain_name: 'ARCADIA CARE', chain_id: '42', number_of_facilities_in_chain: '25' }, 'OH');
    expect(row).toMatchObject({ ccn: '365005', name: 'Edith Lane Of Cincinnati', city: 'Cincinnati', beds: 167, chainName: 'Arcadia Care', chainSize: 25, inHospital: false });
    expect(nursingHomeRow({ cms_certification_number_ccn: '365005', provider_name: 'X', state: 'PA' }, 'OH')).toBeNull();
    expect(nursingHomeRow({ provider_name: 'No CCN', state: 'OH' }, 'OH')).toBeNull();
  });

  it('writes each county as the copy does and finds its FIPS code', () => {
    expect(countyWord('Summit County')).toBe('Summit');
    expect(countyWord('Orleans Parish')).toBe('Orleans');
    // Not "Juneau City and", which the emails wrote "Juneau City and County".
    expect(countyWord('Juneau City and Borough')).toBe('Juneau');
    const index = countyIndex(counties);
    expect(index.fips('summit')).toBe('39153');
    expect(index.fips('Summit County')).toBe('39153');
    expect(index.name('39153')).toBe('Summit');
  });

  it('sorts nursing homes: hospitals and governments out, local ones local, one email per chain and per group', () => {
    const rows = byCcn(launchTargets({ counties, nursingHomes: [
      home('360001', { inHospital: true }),
      home('360002', { ownership: 'Government - County' }),
      home('360003', { chainId: '7', chainName: 'Big Chain', chainSize: 40, beds: 80 }),
      home('360004', { chainId: '7', chainName: 'Big Chain', chainSize: 40, beds: 200 }),
      home('360005', { chainId: '9', chainName: 'Small Group', chainSize: 3 }),
      home('360006', { chainId: '9', chainName: 'Small Group', chainSize: 3, beds: 50 }),
      home('360007'),
      home('390001', { county: 'Blair', chainId: '7', chainName: 'Big Chain', chainSize: 40, beds: 500 }),
    ] }));
    expect(rows['360001']).toMatchObject({ hold: 'hospital_based' });
    expect(rows['360002']).toMatchObject({ hold: 'government' });
    // The chain's largest building outside the owner's local counties represents it.
    expect(rows['360004']).toMatchObject({ segment: 'chain', hold: null, chainName: 'Big Chain', countyFips: '39153', county: 'Summit' });
    expect(rows['360005']).toMatchObject({ segment: 'regional', hold: null });
    // Owner, 2026-12-08: "yes chain and group": the other buildings are written to their own administrator, in the skilled nursing campaign.
    expect(rows['360003']).toMatchObject({ segment: 'snf', hold: null, chainName: 'Big Chain', chainSize: 40 });
    expect(rows['360006']).toMatchObject({ segment: 'snf', hold: null, chainName: 'Small Group', chainSize: 3 });
    expect(rows['360007']).toMatchObject({ segment: 'snf', hold: null, size: 100 });
    expect(['360003', '360006'].every(ccn => chainBuilding(rows[ccn]))).toBe(true);
    expect(['360004', '360005', '360007', '390001'].some(ccn => chainBuilding(rows[ccn]))).toBe(false);
    // A building named with its chain but told apart from it in no other way (no chain size) is one too; a single-building "chain" is not.
    expect(chainBuilding({ segment: 'snf', chainName: 'Big Chain' })).toBe(true);
    expect(chainBuilding({ segment: 'snf', chainName: 'Solo', chainSize: 1 })).toBe(false);
    // A building in a local county gets the local email, whatever chain runs it.
    expect(rows['390001']).toMatchObject({ segment: 'local', hold: null, countyFips: '42013' });
  });

  it('sorts agencies: closed and his own unlisted, his home county, national chains, governments and repeated names out', () => {
    const rows = launchTargets({ counties, now: new Date('2026-11-28T00:00:00Z'), agencies: [
      agency('361001', { name: 'Valley Home Health', volume: { medicare_patients: 30 } }),
      agency('361002', { name: 'Valley Home Health', setting: 'hospice', volume: { medicare_patients: 90 } }),
      agency('361003', { name: 'BAYADA Home Health Care' }),
      agency('361004', { control_type: 'Government - State/County' }),
      agency('421005', { county_fips: '42021' }),
      agency('361006', { termination_date: '2026-01-01' }),
      agency('398009'),
      agency('361007', { name: 'Comfort Hospice', setting: 'hospice' }),
    ] });
    const by = byCcn(rows);
    expect(by['361002']).toMatchObject({ segment: 'agency', hold: null, setting: 'hospice', county: 'Summit', size: 90 });
    expect(by['361001']).toMatchObject({ hold: 'same_name' });
    expect(by['361003']).toMatchObject({ hold: 'national_chain' });
    expect(by['361004']).toMatchObject({ hold: 'government' });
    expect(by['421005']).toMatchObject({ hold: 'home_area' });
    expect(by['361007']).toMatchObject({ hold: null, setting: 'hospice' });
    expect(by['361006']).toBeUndefined();
    expect(by['398009']).toBeUndefined();
  });

  // Owner, 2026-12-06: "this software is designed for home health, hospice, nursing homes, personal care and assisted living", and for
  // email "You can do assisted living"; 2026-12-08: "Also do personal care homes".
  // Owner, 2026-12-07: "no home health or hospice agencies in Cambria county should get an email. everybody else can".
  it('sorts assisted living and personal care homes: his home county in, one email per operator, only homes Intel may give, each kind in its campaign', () => {
    const rows = launchTargets({ counties, residentialHomes: [
      licensed('1001'),
      licensed('1002', { market: 'personal_care', key: 'license:OH|personal_care_home|1002' }),
      licensed('2001', { operator: 'Sunrise Senior Living, LLC', name: 'SUNRISE OF AKRON' }),
      licensed('2002', { operator: 'Sunrise Senior Living LLC', name: 'SUNRISE OF CANTON' }),
      licensed('3001', { county_fips: '42021', state: 'PA', key: 'license:PA|assisted_living|3001' }),
      licensed('4001', { use: 'restricted' }),
      licensed('5001', { market: 'adult_day' }),
    ] });
    const by = Object.fromEntries(rows.map(row => [row.name, row]));
    expect(rows).toHaveLength(5);
    expect(by['Home 1001']).toMatchObject({ setting: 'assisted_living', segment: 'residential', county: 'Summit', countyFips: '39153', hold: null, chainSize: null, size: 60 });
    expect(by['Home 1002']).toMatchObject({ setting: 'personal_care', segment: 'personal_care', hold: null, size: 60 });
    expect(by['Sunrise Of Akron']).toMatchObject({ hold: null, chainName: 'Sunrise Senior Living, LLC', chainSize: 2 });
    expect(by['Sunrise Of Canton']).toMatchObject({ hold: 'same_operator', chainSize: 2 });
    expect(by['Home 3001']).toMatchObject({ hold: null, segment: 'residential', county: 'Cambria', countyFips: '42021' });
    // A licensed home's id is never a six-character CMS number, and the same key always gives the same id.
    for (const row of rows) expect(row.ccn).toMatch(/^L[0-9A-Z]{9}$/);
    expect(residentialId('license:OH|assisted_living|1001')).toBe(by['Home 1001'].ccn);
    expect(new Set(rows.map(row => row.ccn)).size).toBe(5);
  });

  // Owner, 2026-12-08: "Don't search any assisted living/personal care under 40 beds".
  it('leaves out a home under the fewest beds, or with no bed count, and writes to its operator through a home that is looked up', () => {
    const homes = [
      licensed('1001', { beds: 39 }),
      licensed('1002', { beds: 40 }),
      licensed('1003', { beds: null }),
      licensed('1004', { beds: 0 }),
      // The operator's first home by name is small: its email goes with the larger one.
      licensed('2001', { operator: 'Maple Group LLC', name: 'A MAPLE COTTAGE', beds: 10 }),
      licensed('2002', { operator: 'Maple Group LLC', name: 'B MAPLE MANOR', beds: 80 }),
    ];
    const by = Object.fromEntries(launchTargets({ counties, residentialHomes: homes }).map(row => [row.name, row]));
    expect(by['Home 1001']).toMatchObject({ hold: 'too_few_beds', size: 39 });
    expect(by['Home 1002']).toMatchObject({ hold: null, size: 40 });
    expect(by['Home 1003']).toMatchObject({ hold: 'beds_unknown', size: null });
    expect(by['Home 1004']).toMatchObject({ hold: 'beds_unknown', size: null });
    expect(by['A Maple Cottage']).toMatchObject({ hold: 'too_few_beds' });
    expect(by['B Maple Manor']).toMatchObject({ hold: null, chainName: 'Maple Group LLC', chainSize: 2 });
    // 0 looks every home up; another number moves the line.
    const every = Object.fromEntries(launchTargets({ counties, residentialHomes: homes, residentialMinBeds: 0 }).map(row => [row.name, row]));
    expect(Object.values(every).filter(row => row.hold === 'too_few_beds' || row.hold === 'beds_unknown')).toEqual([]);
    const fifty = Object.fromEntries(launchTargets({ counties, residentialHomes: homes, residentialMinBeds: 50 }).map(row => [row.name, row]));
    expect(fifty['Home 1002']).toMatchObject({ hold: 'too_few_beds' });
    expect(fifty['B Maple Manor']).toMatchObject({ hold: null });
  });
});
