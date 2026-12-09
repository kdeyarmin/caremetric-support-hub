import { describe, expect, it, vi } from 'vitest';
import { linkRefLead, syncOutreachLinkRefs } from './link-refs.mjs';

const campaign = { id: 'f00275f1-631f-4b7f-94e2-c121f78014a8', name: 'PA owners', status: 2, sequences: [] };
const lead = { id: '11111111-1111-4111-8111-111111111111', email: 'Ada@Valley.Example', payload: { state: 'PA', county_fips: '42003' } };

describe('Instantly lead references', () => {
  it('keeps the email, county and hand-built state, and nothing else about the person', () => {
    expect(linkRefLead(lead, campaign)).toEqual({
      leadId: lead.id, campaignId: campaign.id, campaignName: 'PA owners', email: 'ada@valley.example', countyFips: '42003', state: 'PA',
    });
    expect(linkRefLead({ id: lead.id, email: 'not-an-email' }, campaign)).toBeNull();
  });

  it('reads campaigns and leads and never writes to Instantly', async () => {
    const instantly = {
      configured: true,
      analytics: vi.fn(async () => ({ [campaign.id]: { name: 'PA owners', contacted: 4 } })),
      campaigns: vi.fn(async () => [campaign]),
      campaignLeads: vi.fn(async () => ({ items: [lead], next: null })),
      updateLeadVariables: vi.fn(),
      setOpenTracking: vi.fn(),
      updateSequences: vi.fn(),
    };
    const store = {
      outreachCampaignStats: vi.fn(async () => 1),
      outreachLinkRefCursor: vi.fn(async () => ({})),
      outreachLinkRefCursorSave: vi.fn(async () => {}),
      outreachLinkRefsEnsure: vi.fn(async rows => rows.length),
    };
    expect(await syncOutreachLinkRefs({ instantly, store })).toMatchObject({ leads: 1, emailedCampaigns: 1 });
    expect(store.outreachLinkRefsEnsure).toHaveBeenCalledWith([expect.objectContaining({ leadId: lead.id, email: 'ada@valley.example' })]);
    expect(store.outreachCampaignStats).toHaveBeenCalledWith([{ campaignId: campaign.id, campaignName: 'PA owners', emailed: 4 }]);
    expect(instantly.updateLeadVariables).not.toHaveBeenCalled();
    expect(instantly.setOpenTracking).not.toHaveBeenCalled();
    expect(instantly.updateSequences).not.toHaveBeenCalled();
  });
});
