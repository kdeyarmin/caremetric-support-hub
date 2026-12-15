import { describe, expect, it } from 'vitest';
import { placeFor, placeName } from './places.mjs';

// Until December 15, 2026 every cold email wrote "{{county}} County": a Louisiana parish read "Orleans County", a Virginia city "Richmond
// city County" and Washington "District of Columbia County". Each lead now carries its county named whole (`place`).
describe('a county as the cold emails name it', () => {
  it('keeps the Census name of a county, a parish, a borough, a census area and a Connecticut planning region', () => {
    expect(placeName('Cambria County')).toBe('Cambria County');
    expect(placeName('Orleans Parish')).toBe('Orleans Parish');
    expect(placeName('Matanuska-Susitna Borough')).toBe('Matanuska-Susitna Borough');
    expect(placeName('Bethel Census Area')).toBe('Bethel Census Area');
    expect(placeName('Capitol Planning Region')).toBe('Capitol Planning Region');
    expect(placeName('Carson City')).toBe('Carson City');
    expect(placeName('James City County')).toBe('James City County');
  });

  it('writes an independent city as its people say it, apart from the county of the same name', () => {
    expect(placeName('Richmond city')).toBe('Richmond City');
    expect(placeName('Baltimore city')).toBe('Baltimore City');
    expect(placeName('St. Louis city')).toBe('St. Louis City');
  });

  it('names Alaska\'s consolidated cities by the city, and Washington as Washington, DC', () => {
    expect(placeName('Juneau City and Borough')).toBe('Juneau');
    expect(placeName('Anchorage Municipality')).toBe('Anchorage');
    expect(placeName('District of Columbia')).toBe('Washington, DC');
    expect(placeName('  ')).toBeNull();
    expect(placeName(null)).toBeNull();
    // Never markup or a placeholder in an email.
    expect(placeName('<b>{{x}}</b> County')).toBe('bx/b County');
  });

  it('takes Intel\'s Census name first, else what the launch\'s word and county code say', () => {
    const names = new Map([['22071', 'Orleans Parish'], ['02050', 'Bethel Census Area'], ['51760', 'Richmond city']]);
    expect(placeFor({ county: 'Orleans', countyFips: '22071', state: 'LA', names })).toBe('Orleans Parish');
    expect(placeFor({ county: 'Bethel', countyFips: '02050', state: 'AK', names })).toBe('Bethel Census Area');
    expect(placeFor({ county: 'Richmond city', countyFips: '51760', state: 'VA', names })).toBe('Richmond City');
    // Without Intel's names.
    expect(placeFor({ county: 'Orleans', countyFips: '22071', state: 'LA' })).toBe('Orleans Parish');
    expect(placeFor({ county: 'Richmond city', countyFips: '51760', state: 'VA' })).toBe('Richmond City');
    expect(placeFor({ county: 'Richmond', countyFips: '51159', state: 'VA' })).toBe('Richmond County');
    expect(placeFor({ county: 'James City', countyFips: '51095', state: 'VA' })).toBe('James City County');
    expect(placeFor({ county: 'Carson City', countyFips: '32510', state: 'NV' })).toBe('Carson City');
    expect(placeFor({ county: 'Baltimore city', countyFips: '24510', state: 'MD' })).toBe('Baltimore City');
    expect(placeFor({ county: 'District of Columbia', countyFips: '11001', state: 'DC' })).toBe('Washington, DC');
    expect(placeFor({ county: 'Capitol Planning Region', countyFips: '09110', state: 'CT' })).toBe('Capitol Planning Region');
    expect(placeFor({ county: 'Cambria', countyFips: '42021', state: 'PA' })).toBe('Cambria County');
    // An Alaska county-equivalent can't be told without Intel's name, and a facility with no county has no place.
    expect(placeFor({ county: 'Bethel', countyFips: '02050', state: 'AK' })).toBeNull();
    expect(placeFor({ county: '', countyFips: '42021', state: 'PA' })).toBeNull();
  });
});
