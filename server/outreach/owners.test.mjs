import { describe, expect, it, vi } from 'vitest';
import { directoryPerson, licenseKey, licenseePerson, nursingHomeOwners, ownershipPeople } from './owners.mjs';

describe('names to look up once a domain is known', () => {
  it('takes a licensee who is a person, and not a company', () => {
    expect(licenseePerson('Jane A. Smith')).toMatchObject({ name: 'Jane A. Smith', kind: 'individual', role: 'Owner' });
    expect(licenseePerson('SMITH, JANE')).toMatchObject({ name: 'SMITH, JANE' });
    expect(licenseePerson('Maple Ridge LLC')).toBeNull();
    expect(licenseePerson('Brookstone Living')).toBeNull();
    expect(licenseePerson('Care')).toBeNull();
  });

  it('prefers the administrator the license names, then a person licensee', () => {
    expect(directoryPerson({ administrator: { name: 'Pat Kim', title: 'Administrator' }, operator: 'Pat Kim LLC' }))
      .toEqual({ name: 'Pat Kim', kind: 'individual', role: 'Administrator' });
    expect(directoryPerson({ operator: 'Ann Ortiz' })).toMatchObject({ name: 'Ann Ortiz', role: 'Owner' });
    expect(directoryPerson({ operator: 'Ann Ortiz Homes' })).toBeNull();
  });

  it('keeps CMS individual owners and matches a home to its directory row', () => {
    expect(ownershipPeople([
      { owner_type: 'Organization', owner_name: 'BURNS NURSING HOME, INC.', role_played_by_owner_or_manager_in_facility: 'Owner' },
      { owner_type: 'Individual', owner_name: 'DEARMAN, MARTHA', role_played_by_owner_or_manager_in_facility: '5% OR GREATER DIRECT OWNERSHIP INTEREST' },
      { owner_type: 'Individual', owner_name: 'DEARMAN, MARTHA', role_played_by_owner_or_manager_in_facility: 'W-2 MANAGING EMPLOYEE' },
      { owner_type: 'Individual', owner_name: 'X', role_played_by_owner_or_manager_in_facility: 'Owner' },
    ])).toEqual([{ name: 'DEARMAN, MARTHA', kind: 'individual', role: '5% OR GREATER DIRECT OWNERSHIP INTEREST' }]);
    expect(licenseKey({ name: 'Brookstone Living of Pembroke', zip: '28372' })).toBe(licenseKey({ name: 'BROOKSTONE LIVING OF PEMBROKE', zip: '28372' }));
    expect(licenseKey({ name: 'Brookstone', zip: 'nope' })).not.toContain('nope');
  });

  it('reads one nursing home\'s owners from CMS and keeps nothing it cannot read', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, text: async () => JSON.stringify({ results: [
      { owner_type: 'Individual', owner_name: 'ORTIZ, SAM', role_played_by_owner_or_manager_in_facility: 'OPERATIONAL/MANAGERIAL CONTROL' }] }) }));
    const owners = nursingHomeOwners({ fetchImpl });
    expect(await owners.forCcn('365005')).toEqual([{ name: 'ORTIZ, SAM', kind: 'individual', role: 'OPERATIONAL/MANAGERIAL CONTROL' }]);
    expect(String(fetchImpl.mock.calls[0][0])).toContain('cms_certification_number_ccn');
    expect(await owners.forCcn('nope')).toEqual([]);
    expect(await nursingHomeOwners({ fetchImpl: async () => { throw new Error('down'); } }).forCcn('365005')).toEqual([]);
  });
});
