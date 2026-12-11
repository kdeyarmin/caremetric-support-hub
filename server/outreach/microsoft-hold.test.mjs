import { describe, expect, it, vi } from 'vitest';
import { instantlyClient } from './instantly.mjs';
import { holdRecheckMs, leadsToHold, microsoftHold, unplacedLead } from './microsoft-hold.mjs';

const list = 'da9f5357-f58c-4c5b-af69-eba9a43b9047';
const id = n => `33333333-3333-4333-8333-${String(n).padStart(12, '0')}`;
const tx = { id: 'a878e21c-c8cc-4b20-baa3-c8742f6bfa62', name: 'Texas – Home health & hospice owners', status: 1 };
const ga = { id: '0e104dee-c598-4717-a74b-ca8f50a722d0', name: 'Georgia – Home health & hospice owners', status: 0 };
const done = { id: '7a91e577-2a32-4682-8510-f7d572414be6', name: 'Pennsylvania – Skilled nursing administrators', status: 3 };
const test = { id: 'e3cdc110-7957-4dfd-a4f5-48fe40d49a0b', name: 'TEST – Outlook inbox check – Google sender', status: 0 };
const lead = (n, fields = {}) => ({ id: id(n), email: `p${n}@valley.example`, status: 1, esp_code: 2, email_reply_count: 0, ...fields });

function harness({ campaigns = [tx, ga, done, test], built = [tx, ga, done], leads = {}, pages = {}, clock = { at: Date.UTC(2026, 11, 11, 16) } } = {}) {
  const instantly = {
    configured: true,
    campaigns: vi.fn(async () => campaigns),
    campaignLeads: vi.fn(async (campaignId, { after = null } = {}) => {
      if (pages[campaignId]) return pages[campaignId][after ?? 'first'];
      return { items: leads[campaignId] ?? [], next: null };
    }),
    moveLeads: vi.fn(async () => ({ job: 'job' })),
    updateLeadVariables: vi.fn(),
  };
  const store = { campaignIds: vi.fn(async () => built.map(c => ({ id: c.id, name: c.name }))) };
  const log = vi.fn();
  const hold = microsoftHold({ instantly, store, enabled: true, listId: list, now: () => clock.at, log });
  return { instantly, store, hold, log, clock };
}

describe('which leads are held', () => {
  it('takes people on Microsoft with email still to come who never replied', () => {
    expect(leadsToHold([
      lead(1),
      lead(2, { status: 2 }),
      lead(3, { esp_code: 1 }),
      lead(4, { esp_code: 999 }),
      lead(5, { status: 3 }),
      lead(6, { status: -1 }),
      lead(7, { status: -2 }),
      lead(8, { email_reply_count: 1 }),
      lead(9, { lt_interest_status: 0 }),
      lead(10, { id: 'not-an-id' }),
    ])).toEqual([id(1), id(2)]);
  });

  it('reads a lead Instantly has not placed yet as one to look at again', () => {
    expect(unplacedLead(lead(1, { esp_code: 0 }))).toBe(true);
    expect(unplacedLead(lead(1, { esp_code: undefined }))).toBe(true);
    expect(unplacedLead(lead(1, { esp_code: 2 }))).toBe(false);
    expect(unplacedLead(lead(1, { esp_code: 0, status: 3 }))).toBe(false);
  });
});

describe('holding people on Microsoft', () => {
  it('moves them from the Hub\'s draft, active and paused campaigns into the list, and changes nothing else', async () => {
    const { instantly, hold, log } = harness({ leads: { [tx.id]: [lead(1), lead(2, { esp_code: 999 })], [ga.id]: [lead(3)], [done.id]: [lead(4)], [test.id]: [lead(5)] } });
    expect(await hold.run()).toEqual({ held: 2, waiting: 0, campaigns: [{ name: tx.name, held: 1 }, { name: ga.name, held: 1 }] });
    expect(instantly.moveLeads.mock.calls.map(call => call[0])).toEqual([
      { campaignId: tx.id, ids: [id(1)], listId: list },
      { campaignId: ga.id, ids: [id(3)], listId: list },
    ]);
    // A finished campaign and one the Hub did not build (the TEST campaign) are not read.
    expect(instantly.campaignLeads.mock.calls.map(call => call[0])).toEqual([tx.id, ga.id]);
    expect(instantly.updateLeadVariables).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('"event":"instantly_microsoft_held"'));
  });

  it('reads a clear campaign again only after a while, or on the next run when the launch just added leads to it', async () => {
    const { instantly, hold, clock } = harness({ built: [tx], campaigns: [tx], leads: { [tx.id]: [lead(1, { esp_code: 1 })] } });
    expect(await hold.run()).toBeNull();
    expect(await hold.run()).toBeNull();
    expect(instantly.campaignLeads).toHaveBeenCalledTimes(1);
    hold.touched(tx.id.toUpperCase());
    await hold.run();
    expect(instantly.campaignLeads).toHaveBeenCalledTimes(2);
    clock.at += holdRecheckMs + 1;
    await hold.run();
    expect(instantly.campaignLeads).toHaveBeenCalledTimes(3);
  });

  it('reads a campaign again on the next run while Instantly has not placed a lead', async () => {
    const leads = { [tx.id]: [lead(1, { esp_code: 0 })] };
    const { instantly, hold } = harness({ built: [tx], campaigns: [tx], leads });
    expect(await hold.run()).toEqual({ held: 0, waiting: 1, campaigns: [] });
    leads[tx.id] = [lead(1)];
    expect(await hold.run()).toMatchObject({ held: 1 });
    expect(instantly.moveLeads).toHaveBeenCalledWith({ campaignId: tx.id, ids: [id(1)], listId: list }, expect.anything());
  });

  it('reads every page and moves at most a hundred a request', async () => {
    const first = Array.from({ length: 100 }, (_, n) => lead(n + 1));
    const second = Array.from({ length: 30 }, (_, n) => lead(n + 101));
    const { instantly, hold } = harness({ built: [tx], campaigns: [tx], pages: { [tx.id]: { first: { items: first, next: 'p2' }, p2: { items: second, next: null } } } });
    expect(await hold.run()).toMatchObject({ held: 130 });
    expect(instantly.moveLeads.mock.calls.map(call => call[0].ids.length)).toEqual([100, 30]);
  });

  it('goes on from the page it stopped at when a run runs out of time, so later leads are reached', async () => {
    const clock = { at: 0 };
    const first = { items: [lead(1, { esp_code: 1 })], next: id(1) };
    const second = { items: [lead(2)], next: id(2) };
    const third = { items: [lead(3)], next: null };
    const byCursor = { first, [id(1)]: second, [id(2)]: third };
    const { instantly, store } = harness({ built: [tx], campaigns: [tx] });
    // Each page takes 40 seconds to read: a run's 60 seconds covers two pages.
    instantly.campaignLeads = vi.fn(async (campaignId, { after = null } = {}) => { clock.at += 40_000; return byCursor[after ?? 'first']; });
    const hold = microsoftHold({ instantly, store, listId: list, now: () => clock.at, log: () => {} });
    expect(await hold.run()).toEqual({ held: 1, waiting: 1, campaigns: [{ name: tx.name, held: 1 }] });
    expect(instantly.campaignLeads.mock.calls.map(call => call[1].after)).toEqual([null, id(1)]);
    expect(await hold.run()).toEqual({ held: 1, waiting: 0, campaigns: [{ name: tx.name, held: 1 }] });
    expect(instantly.campaignLeads.mock.calls.map(call => call[1].after)).toEqual([null, id(1), id(2)]);
    expect(instantly.moveLeads.mock.calls.map(call => call[0].ids)).toEqual([[id(2)], [id(3)]]);
    // Finished and clear: not read again for half an hour.
    expect(await hold.run()).toBeNull();
    expect(instantly.campaignLeads).toHaveBeenCalledTimes(3);
  });

  it('runs once at a time', async () => {
    let release;
    const { instantly, hold } = harness({ built: [tx], campaigns: [tx] });
    instantly.campaigns = vi.fn(() => new Promise(resolve => { release = () => resolve([]); }));
    const first = hold.run();
    expect(await hold.run()).toBeNull();
    release();
    expect(await first).toBeNull();
    expect(instantly.campaigns).toHaveBeenCalledTimes(1);
  });

  it('stops at the most a run may move and finishes on a later run', async () => {
    const { instantly, store } = harness();
    instantly.campaigns = vi.fn(async () => [tx, ga]);
    store.campaignIds = vi.fn(async () => [tx, ga]);
    instantly.campaignLeads = vi.fn(async campaignId => ({ items: campaignId === tx.id ? [lead(1), lead(2)] : [lead(3)], next: null }));
    const hold = microsoftHold({ instantly, store, listId: list, maxLeads: 1, log: () => {} });
    expect(await hold.run()).toEqual({ held: 1, waiting: 2, campaigns: [{ name: tx.name, held: 1 }] });
  });

  it('does nothing while switched off, without a list, or before the campaigns can be read', async () => {
    const { instantly, store } = harness({ leads: { [tx.id]: [lead(1)] } });
    expect(await microsoftHold({ instantly, store, enabled: false, listId: list }).run()).toBeNull();
    expect(await microsoftHold({ instantly, store, listId: '' }).run()).toBeNull();
    expect(await microsoftHold({ instantly, store, listId: 'not-a-list' }).run()).toBeNull();
    expect(await microsoftHold({ instantly: { ...instantly, configured: false }, store, listId: list }).run()).toBeNull();
    const missing = { campaignIds: vi.fn(async () => { throw Object.assign(new Error('no function'), { code: '42883' }); }) };
    expect(await microsoftHold({ instantly, store: missing, listId: list }).run()).toBeNull();
    expect(instantly.moveLeads).not.toHaveBeenCalled();
  });
});

describe('Instantly\'s move', () => {
  it('moves leads by id from one campaign to a list, without copying', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ id: '6b1c1ca10b9ffea9e05c80ea', status: 'pending' }) }));
    const client = instantlyClient({ apiKey: 'inst-key', fetchImpl });
    expect(await client.moveLeads({ campaignId: tx.id, ids: [id(1).toUpperCase()], listId: list })).toEqual({ job: '6b1c1ca10b9ffea9e05c80ea' });
    expect(String(fetchImpl.mock.calls[0][0])).toBe('https://api.instantly.ai/api/v2/leads/move');
    expect(fetchImpl.mock.calls[0][1].method).toBe('POST');
    expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({ campaign: tx.id, ids: [id(1)], to_list_id: list, copy_leads: false });
  });

  it('refuses anything but one campaign, one list and one to a hundred lead ids', async () => {
    const fetchImpl = vi.fn();
    const client = instantlyClient({ apiKey: 'inst-key', fetchImpl });
    await expect(client.moveLeads({ campaignId: tx.id, ids: [], listId: list })).rejects.toMatchObject({ code: 'instantly_invalid' });
    await expect(client.moveLeads({ campaignId: tx.id, ids: Array.from({ length: 101 }, (_, n) => id(n)), listId: list })).rejects.toMatchObject({ code: 'instantly_invalid' });
    await expect(client.moveLeads({ campaignId: 'x', ids: [id(1)], listId: list })).rejects.toMatchObject({ code: 'instantly_invalid' });
    await expect(client.moveLeads({ campaignId: tx.id, ids: [id(1)], listId: '' })).rejects.toMatchObject({ code: 'instantly_invalid' });
    await expect(client.moveLeads({ campaignId: tx.id, ids: ['not-an-id'], listId: list })).rejects.toMatchObject({ code: 'instantly_invalid' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
