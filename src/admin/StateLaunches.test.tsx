// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StateLaunches, StateLaunchesPanel } from './StateLaunches';
const settings = vi.hoisted(() => ({ demoMode: false }));
vi.mock('../lib/config', () => ({ config: settings }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const services = { declared: true, instantly: true, hunter: true, feed: true, senders: 8, webhook: true, subscribed: true, controls: true, warmupDays: 14 };
const states = [{ code: 'OH', name: 'Ohio' }, { code: 'PA', name: 'Pennsylvania' }, { code: 'TX', name: 'Texas' }];
const warming = { ready: false, readyOn: '2026-12-12', mailboxes: [
  { email: 'kevin@getcaremetricintel.com', ready: false, reason: 'warming', days: 0, readyOn: '2026-12-12', health: 100, dailyLimit: 30 }] };
const warm = { ready: true, readyOn: null, mailboxes: [{ email: 'kevin@getcaremetricintel.com', ready: true, reason: null, days: 20, readyOn: '2026-12-12', health: 98, dailyLimit: 30 }] };
const reads = { instantly: 'ok', mailboxes: 'ok', intel: 'ok', intelCheckedAt: '2026-11-28T18:00:00Z' };
const live = (status: number, words: string, sent = 0, replies = 0) => ({ status, words, leads: 272, contacted: sent, sent, replies, autoReplies: 0, bounced: 0, unsubscribed: 0, completed: 0 });
const pa = { id: '00000000-0000-4000-8000-000000000001', state: 'PA', status: 'ready', stage: 'done', progress: {}, summary: { leads: 579, builtByHand: true, pendingLeft: false },
  error: null, createdAt: '2026-11-28T06:00:00Z', readyAt: '2026-11-28T06:00:00Z', launchedAt: null, counts: {},
  campaigns: { agency: { id: 'f00275f1-631f-4b7f-94e2-c121f78014a8', name: 'PA home health & hospice – owners, wave 1 (draft)', leads: 266, live: live(0, 'Draft') } } };
const row = (code: string, name: string, release: string, next: Record<string, unknown>, intel: Record<string, unknown> = { status: 'verified', gaps: [] }, launch: unknown = null) =>
  ({ code, name, release, intel, launch, next: { blocked: [], warnings: [], ...next } });
const board = [
  row('OH', 'Ohio', 'not_ready', { step: 'build', blocked: ['intel'] }, { status: 'blocked', gaps: ['Publish an actual statewide licensing roster.', 'Record passing application workflow checks on this data release.'] }),
  row('PA', 'Pennsylvania', 'built', { step: 'launch', blocked: ['mailboxes'] }, { status: 'verified', gaps: [] }, { id: pa.id, status: 'ready', stage: 'done', leads: 579, campaigns: 1 }),
  row('TX', 'Texas', 'waiting', { step: 'build', blocked: ['one_at_a_time'], waitingFor: 'PA' }),
];

function api(answers: Record<string, unknown>) {
  const calls: { operation: string; data: Record<string, unknown> }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as { operation: string; data: Record<string, unknown> };
    calls.push(body);
    return new Response(JSON.stringify(answers[body.operation] ?? {}));
  }));
  return calls;
}
const entry = (overrides: Record<string, unknown> = {}) => ({ enabled: true, launches: [pa], services, states, mailboxes: warming, reads, board, ...overrides });

it('says what is ready and what is not, with the fix for each', async () => {
  api({ launches: entry({ enabled: false, services: { ...services, instantly: false } }) });
  render(<StateLaunchesPanel revision={0} />);
  const checks = within(await screen.findByRole('region', { name: 'Ready to send?' }));
  expect(checks.getByText(/Build state launches in Instantly is on/).textContent).toContain('Turn it on in Settings → Customer growth');
  expect(checks.getByText(/The Hub can reach Instantly/).textContent).toContain('INSTANTLY_API_KEY');
  expect(checks.getByText(/sending mailboxes warmed up/).textContent).toContain('ready about December 12, 2026');
  fireEvent.click(checks.getByText('Sending mailboxes'));
  expect(checks.getByText(/Day 0 of 14/)).toBeTruthy();
});

it('says whether opt-outs reach Instantly\'s blocklist, and what to do when they do not', async () => {
  api({ launches: entry({ services: { ...services, optOuts: { on: true, blocked: 6, waiting: 0, failing: 0 } } }) });
  render(<StateLaunchesPanel revision={0} />);
  const checks = within(await screen.findByRole('region', { name: 'Ready to send?' }));
  const line = checks.getByText(/Opt-outs from any Hub email reach Instantly's blocklist/);
  expect(line.textContent).toContain('(6 so far)');
  expect(line.textContent).toContain('(done)');
  cleanup();
  api({ launches: entry({ services: { ...services, optOuts: { on: false, blocked: 0, waiting: 6, failing: 0 } } }) });
  render(<StateLaunchesPanel revision={0} />);
  expect((await screen.findByText(/Opt-outs from any Hub email reach/)).textContent).toContain('Tell Instantly about opt-outs');
  cleanup();
  api({ launches: entry({ services: { ...services, optOuts: { on: true, blocked: 5, waiting: 1, failing: 1 } } }) });
  render(<StateLaunchesPanel revision={0} />);
  expect((await screen.findByText(/Opt-outs from any Hub email reach/)).textContent).toContain('1 was refused by Instantly three times or more');
  cleanup();
  // Before the migration there is no line at all.
  api({ launches: entry() });
  render(<StateLaunchesPanel revision={0} />);
  await screen.findByRole('region', { name: 'Ready to send?' });
  expect(screen.queryByText(/Opt-outs from any Hub email reach/)).toBeNull();
});

it('lists every state with Intel\'s verdict, what is left and the next step, and builds a state with one click', async () => {
  const ready = row('TX', 'Texas', 'can_build', { step: 'build' });
  const calls = api({ launches: entry({ launches: [], board: [board[0], ready] }), launchRequest: { id: 'l-2' } });
  render(<StateLaunchesPanel revision={0} />);
  const checker = within(await screen.findByRole('region', { name: 'State checker' }));
  expect(checker.getByText(/0 sending · 0 ready to launch · 1 ready to build · 1 not ready yet/)).toBeTruthy();
  expect(checker.getByText(/Intel checked every state .*: 1 of 2 verified/)).toBeTruthy();
  const ohio = checker.getByText('Ohio').closest('tr') as HTMLElement;
  expect(within(ohio).getByText('Data not ready')).toBeTruthy();
  expect(within(ohio).getByText('Not started')).toBeTruthy();
  expect(within(ohio).getByText('Not yet')).toBeTruthy();
  expect(within(ohio).getByText('Intel has not verified this state yet')).toBeTruthy();
  fireEvent.click(within(ohio).getByText('2 things left'));
  expect(within(ohio).getByText('Publish an actual statewide licensing roster.')).toBeTruthy();
  expect(within(ohio).queryByRole('button')).toBeNull();
  fireEvent.change(checker.getByLabelText('Show'), { target: { value: 'ready' } });
  expect(checker.queryByText('Ohio')).toBeNull();
  fireEvent.click(checker.getByRole('button', { name: 'Build Texas' }));
  await waitFor(() => expect(calls.find(c => c.operation === 'launchRequest')?.data).toEqual({ state: 'TX' }));
  expect(await screen.findByText(/Texas is queued/)).toBeTruthy();
});

it('shows a built state\'s campaigns, and asks before launching while the mailboxes still warm', async () => {
  const calls = api({ launches: entry(), launchApprove: { id: pa.id, status: 'launching' }, launch: [] });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  render(<StateLaunchesPanel revision={0} />);
  const campaigns = within(await screen.findByRole('region', { name: 'Campaigns' }));
  expect(campaigns.getByText(/Ready: 579 people in draft campaigns, built by hand on November 28/)).toBeTruthy();
  expect(campaigns.getByText('272')).toBeTruthy();
  // Texas waits for Pennsylvania: one state at a time.
  expect(screen.getByText('Finish Pennsylvania first')).toBeTruthy();
  fireEvent.click(campaigns.getByRole('button', { name: 'Launch Pennsylvania' }));
  expect(confirm.mock.calls[0][0]).toContain('warming up until about December 12, 2026');
  expect(calls.some(c => c.operation === 'launchApprove')).toBe(false);
  fireEvent.click(campaigns.getByRole('button', { name: 'Launch Pennsylvania' }));
  await waitFor(() => expect(calls.find(c => c.operation === 'launchApprove')?.data).toEqual({ id: pa.id }));
  fireEvent.click(campaigns.getByRole('button', { name: 'Facilities' }));
  expect(await screen.findByText(/This state was built by hand/)).toBeTruthy();
});

it('shows Hunter credits spent and addresses taken from the facilities\' own sites', async () => {
  const ready = { ...pa, summary: { ...pa.summary, hunterCredits: 40, creditsSaved: 12 } };
  api({ launches: entry({ launches: [ready] }) });
  render(<StateLaunchesPanel revision={0} />);
  expect((await screen.findByText(/Ready: 579 people/)).textContent).toContain('40 Hunter credits, 12 from the facilities\' own sites');
});

it('looks up websites for a launched state when nothing else is open', async () => {
  const launched = { ...pa, status: 'launched', counts: { not_found: 1200 } };
  const calls = api({ launches: entry({ launches: [launched], mailboxes: warm }), launchWebsites: { state: 'PA', facilities: 1200 } });
  render(<StateLaunchesPanel revision={0} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Look up websites' }));
  await waitFor(() => expect(calls.find(c => c.operation === 'launchWebsites')?.data).toEqual({ id: pa.id }));
  expect(await screen.findByText(/Looking up websites in Pennsylvania/)).toBeTruthy();
});

it('launches without asking once everything is ready', async () => {
  const calls = api({ launches: entry({ mailboxes: warm, board: [row('PA', 'Pennsylvania', 'ready', { step: 'launch' })] }), launchApprove: {} });
  const confirm = vi.spyOn(window, 'confirm');
  render(<StateLaunchesPanel revision={0} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Launch Pennsylvania' }));
  await waitFor(() => expect(calls.some(c => c.operation === 'launchApprove')).toBe(true));
  expect(confirm).not.toHaveBeenCalled();
  expect(screen.getByText('Launch it in Campaigns above')).toBeTruthy();
});

it('shows approximate opens beside sent, replies and bounces', async () => {
  const sending = { ...pa, status: 'launched', launchedAt: '2026-12-15T13:00:00Z',
    campaigns: { agency: { ...pa.campaigns.agency, live: { ...live(1, 'Sending', 40, 2), opens: 8, openRate: 20 } } } };
  api({ launches: entry({ launches: [sending], mailboxes: warm }) });
  render(<StateLaunchesPanel revision={0} />);
  const campaigns = within(await screen.findByRole('region', { name: 'Campaigns' }));
  expect(campaigns.getByText(/40 emails sent · 2 people replied · 8 opens, approximate/)).toBeTruthy();
  expect(campaigns.getByText(/8 · 20%/)).toBeTruthy();
  expect(campaigns.getByText(/Apple Mail and spam filters can open mail on their own/)).toBeTruthy();
});

it('pauses and resumes a sending campaign, and shows its figures', async () => {
  const sending = { ...pa, status: 'launched', launchedAt: '2026-12-15T13:00:00Z',
    campaigns: { agency: { ...pa.campaigns.agency, live: live(1, 'Sending', 120, 4) }, snf: { id: 'd1dead79-7e80-44dd-850c-6c06fdb4732a', name: 'PA skilled nursing', leads: 216, live: live(2, 'Paused', 40, 1) } } };
  const calls = api({ launches: entry({ launches: [sending], mailboxes: warm, board: [row('PA', 'Pennsylvania', 'released', { step: 'watch' })] }), launchCampaign: {} });
  render(<StateLaunchesPanel revision={0} />);
  const campaigns = within(await screen.findByRole('region', { name: 'Campaigns' }));
  expect(campaigns.getByText(/160 emails sent · 5 people replied/)).toBeTruthy();
  fireEvent.click(campaigns.getByRole('button', { name: 'Pause' }));
  await waitFor(() => expect(calls.find(c => c.operation === 'launchCampaign')?.data).toEqual({ id: pa.id, campaign: 'f00275f1-631f-4b7f-94e2-c121f78014a8', action: 'pause' }));
  fireEvent.click(campaigns.getByRole('button', { name: 'Resume' }));
  await waitFor(() => expect(calls.filter(c => c.operation === 'launchCampaign').at(-1)?.data).toMatchObject({ campaign: 'd1dead79-7e80-44dd-850c-6c06fdb4732a', action: 'resume' }));
});

it('is its own page, linked back to Customer growth', async () => {
  api({ launches: entry() });
  render(<MemoryRouter><StateLaunches /></MemoryRouter>);
  expect(screen.getByRole('heading', { level: 1, name: 'State launches' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Customer growth' }).getAttribute('href')).toBe('/admin/growth');
  expect(await screen.findByRole('region', { name: 'State checker' })).toBeTruthy();
});

it('filters loaded state campaign groups by state or campaign name without changing campaigns', async () => {
 const calls=api({launches:entry()});
 render(<StateLaunchesPanel revision={0}/>);
 const input=await screen.findByRole('searchbox',{name:/Find a state campaign/});
 const region=screen.getByRole('region',{name:'Campaigns'});
 expect(within(region).getByText(pa.campaigns.agency.name)).toBeTruthy();
 fireEvent.change(input,{target:{value:'Texas'}});
 expect(within(region).queryByText(pa.campaigns.agency.name)).toBeNull();
 expect(within(region).getByText(/No active or draft state campaigns match/)).toBeTruthy();
 fireEvent.change(input,{target:{value:'hospice owners'}});
 expect(within(region).getByText(pa.campaigns.agency.name)).toBeTruthy();
 expect(calls.map(call=>call.operation)).toEqual(['launches']);
});
it('accepts the owner search handoff without a search term in the URL', async()=>{
 api({launches:entry()});
 render(<MemoryRouter initialEntries={[{pathname:'/admin/launches',state:{ownerSearch:'Texas'}}]}><StateLaunches/></MemoryRouter>);
 const input=await screen.findByRole('searchbox',{name:/Find a state campaign/}) as HTMLInputElement;
 expect(input.value).toBe('Texas');
 expect(within(screen.getByRole('region',{name:'Campaigns'})).queryByText(pa.campaigns.agency.name)).toBeNull();
});


it('matches displayed paused, started and draft campaign statuses instead of only the parent launch status', async () => {
  const paused = {...pa, status:'launched', launchedAt:'2026-12-15T13:00:00Z', campaigns:{agency:{...pa.campaigns.agency,name:'PA owners',live:live(2,'Paused')}}};
  const started = {...pa, id:'00000000-0000-4000-8000-000000000002', state:'OH', status:'launched', campaigns:{agency:{id:'started-id',name:'Ohio owners',leads:20,started:true}}};
  const draft = {...pa, id:'00000000-0000-4000-8000-000000000003', state:'TX', status:'ready', campaigns:{agency:{id:'draft-id',name:'Texas owners',leads:20}}};
  const calls=api({launches:entry({launches:[paused,started,draft]})});
  render(<StateLaunchesPanel revision={0}/>);
  const input=await screen.findByRole('searchbox',{name:/Find a state campaign/});
  const region=within(screen.getByRole('region',{name:'Campaigns'}));
  for(const [term,expected,other] of [['Paused','PA owners','Ohio owners'],['Started','Ohio owners','PA owners'],['Draft','Texas owners','PA owners']]){
    fireEvent.change(input,{target:{value:term}});
    expect(region.getByText(expected)).toBeTruthy();
    expect(region.queryByText(other)).toBeNull();
  }
  expect(calls.map(call=>call.operation)).toEqual(['launches']);
});

// Owner, 2026-12-08: "is there a way to find more email addresses?", then "Ok" to Instantly's people search.
it('offers "Find people with Instantly" on a launched state with facilities not found, while no other state is open', async () => {
  const launched = { ...pa, status: 'launched', launchedAt: '2026-12-08T01:49:01Z', counts: { added: 1, not_found: 56 },
    campaigns: { residential: { id: 'f2845b2e-27da-4783-9444-2d084a856245', name: 'Pennsylvania – Assisted living', leads: 1, started: true, live: live(1, 'Active') } } };
  const calls = api({ launches: entry({ launches: [launched], services: { ...services, people: true } }), launchLookUp: { id: pa.id, status: 'building' } });
  render(<StateLaunchesPanel revision={0} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Find people with Instantly' }));
  await waitFor(() => expect(calls.find(c => c.operation === 'launchLookUp')?.data).toEqual({ id: pa.id }));
  expect(await screen.findByText(/Each address found uses an Instantly credit/)).toBeTruthy();
  cleanup();
  // Off, or with another state open, there is no button.
  api({ launches: entry({ launches: [launched] }) });
  render(<StateLaunchesPanel revision={0} />);
  await screen.findByRole('region', { name: 'Campaigns' });
  expect(screen.queryByRole('button', { name: 'Find people with Instantly' })).toBeNull();
  cleanup();
  api({ launches: entry({ launches: [launched, { ...pa, id: '00000000-0000-4000-8000-000000000002', state: 'TX', status: 'building', counts: {}, campaigns: {} }], services: { ...services, people: true } }) });
  render(<StateLaunchesPanel revision={0} />);
  await screen.findByRole('region', { name: 'Campaigns' });
  expect(screen.queryByRole('button', { name: 'Find people with Instantly' })).toBeNull();
});

// Owner, 2026-12-09: "Auto for launched states". A later batch in a state already launched starts on its own; the Launch button stays.
it('says a later batch in a state already launched starts on its own, or what it waits for', async () => {
  const batch = { ...pa, summary: { leads: 37 }, autoStart: true };
  api({ launches: entry({ mailboxes: warm, launches: [batch] }) });
  render(<StateLaunchesPanel revision={0} />);
  const campaigns = within(await screen.findByRole('region', { name: 'Campaigns' }));
  expect(campaigns.getByText(/Ready: 37 people\. You launched this state before, so its new campaigns start sending on their own within ten minutes\./)).toBeTruthy();
  expect(campaigns.getByRole('button', { name: 'Launch Pennsylvania' })).toBeTruthy();
  cleanup();
  api({ launches: entry({ mailboxes: warm, launches: [{ ...batch, progress: { autoWaiting: 'paused' } }] }) });
  render(<StateLaunchesPanel revision={0} />);
  expect((await screen.findByText(/Ready: 37 people/)).textContent).toContain('once none of the state\'s campaigns is paused. Click Launch to start them now.');
});
