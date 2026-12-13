import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ownerSearchText } from '../ownerWorkspaces';
import '../ownerWorkspace.css';
import type { z } from 'zod';
import { growthMutation, growthPost, launchDetailSchema, launchListSchema, type LaunchBoardRow } from './growthClient';

type Entry = z.infer<typeof launchListSchema>;
type Launch = Entry['launches'][number];

const segmentWords: Record<string, string> = {
  agency: 'Home health & hospice owners', snf: 'Skilled nursing administrators', local: 'Local nursing homes', chain: 'Chains – corporate',
  regional: 'Regional groups – leadership', residential: 'Assisted living', personal_care: 'Personal care homes',
};
const settingWords: Record<string, string> = {
  nursing_home: 'Nursing home', home_health: 'Home health', hospice: 'Hospice', personal_care: 'Personal care home', assisted_living: 'Assisted living',
};
/** Why a facility is not in a campaign, in the owner's words. */
const noteWords: Record<string, string> = {
  hospital_based: 'In a hospital', government: 'Run by a government', same_chain: 'Its chain\'s head office gets the email',
  same_group: 'Its group\'s leadership gets the email', same_operator: 'Its operator gets one email, for all its homes',
  too_few_beds: 'Fewer licensed beds than Settings → Customer growth → Fewest beds for a home to be looked up',
  beds_unknown: 'The state publishes no bed count for it', under_forty_beds: 'Fewer than 40 licensed beds',
  hunter_low_yield: 'Not looked up: Hunter finds almost no one at these in this state',
  home_area: 'In Cambria County, your home county', national_chain: 'A national chain',
  same_name: 'The same business as another agency', no_domain: 'No website of its own found', domain_mismatch: 'The website Hunter found was another business\'s',
  domain_elsewhere: 'The website Hunter found was a business of the same name in another state',
  site_unconfirmed: 'The website Hunter found does not show this facility\'s state and care', site_unreadable: 'The website Hunter found could not be read to confirm it',
  wrong_business: 'Taken out: its website was a different business\'s',
  no_person: 'Nobody who decides found', site_found: 'Website found; Hunter searches for this pass are used',
  website_pass: 'Looking up its website',
  instantly_none: 'Not found in Instantly\'s people search either',
  instantly_no_email: 'Instantly found someone who decides, but no checked work address',
  instantly_same_business: 'Someone at the same business was already found',
  instantly_unconfirmed: 'The address Instantly found is at a website that does not show this facility\'s state and care', search_limit: 'Not looked up: the state\'s Hunter searches ran out', do_not_contact: 'On the do-not-contact list',
  suppressed: 'On the suppression list', in_sequence: 'In one of your own sequences', growth_contacted: 'The Marketing Manager emailed it in the last 90 days',
  same_person: 'The same person as another facility', same_business: 'The same business as another facility', already_in_instantly: 'Already in Instantly',
  no_county: 'No county on file, and every email names the reader\'s county',
};
const sourceWords: Record<string, string> = {
  site_published: 'On the facility\'s site', hunter_finder: 'Hunter Email Finder', hunter_domain: 'Hunter Domain Search', instantly_search: 'Instantly',
};
const statusWords: Record<string, string> = {
  pending: 'To look up', held: 'Left out', found: 'Found', not_found: 'Not found', added: 'In a campaign', skipped: 'Left out', replied: 'Replied',
  opted_out: 'Said no: never again', bounced: 'Bounced',
};
/** What stops a state's next step, in the owner's words. */
const blockedWords: Record<string, string> = {
  switch_off: 'Turn on Settings → Customer growth → Build state launches in Instantly',
  instantly: 'Paste an Instantly API key (all scopes) into Railway as INSTANTLY_API_KEY',
  hunter: 'Set HUNTER_API_KEY in Railway so people can be found',
  feed: 'Set HUB_INTEL_FEED_SECRET in Railway so agencies, hospices, assisted living homes and county reports are included',
  senders: 'Choose the sending mailboxes in Settings → Customer growth → Instantly mailboxes for state launches',
  webhook: 'Set HUB_GROWTH_SIGNING_KEY in Railway so replies and opt-outs come back',
  intel: 'Intel has not verified this state yet',
  mailboxes: 'The mailboxes are still warming up',
  one_at_a_time: 'One state at a time',
};
const intelWords: Record<string, string> = {
  verified: 'Verified', needs_review: 'Reviews to record', blocked: 'Data not ready', unknown: 'Intel could not check', not_listed: 'Not in Intel\'s rollout',
  unreachable: 'Could not ask Intel',
};
/** The checker's answer: is the state ready to release? */
const releaseWords: Record<string, string> = {
  released: 'Released: sending', ready: 'Yes: ready to launch', built: 'Not yet', can_build: 'Ready to build', waiting: 'Ready to build next', not_ready: 'Not yet',
};
/** Where the state's cold email is. */
const coldEmailWords: Record<string, string> = {
  queued: 'Queued', building: 'Being built', ready: 'Built', launching: 'Starting', launched: 'Sending', failed: 'Stopped', cancelled: 'Cancelled',
};
const mailboxWords: Record<string, string> = {
  not_in_instantly: 'Not in Instantly', not_active: 'Instantly reports a problem', warmup_off: 'Warm-up is off', low_health: 'Warm-up health under 90',
};
const num = (value: unknown) => (typeof value === 'number' ? value : Number(value ?? 0) || 0);
const day = (iso: string | null | undefined) => (iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' }) : '');
const ok = (value: boolean) => (value ? '✓' : '✗');

// Why a later batch in a state already launched waits instead of starting on its own (server/outreach/readiness.mjs autoStartClears).
const autoWaitWords: Record<string, string> = {
  instantly: 'the Hub can reach Instantly again', webhook: 'Instantly\'s webhook is set up', senders: 'sending mailboxes are listed in Settings',
  mailboxes: 'every sending mailbox has finished its warm-up', intel: 'Intel shows the state as ready again',
  paused: 'none of the state\'s campaigns is paused', unreadable: 'Instantly\'s figures can be read again',
};

function stateOf(l: Launch) {
  const p = l.progress as Record<string, unknown>;
  const looked = num(p.looked);
  if (l.status === 'queued') return 'Waiting to start';
  if (l.status === 'building') {
    if (p.waiting === 'instantly') return 'Waiting for the Instantly API key in Railway';
    if (p.waiting === 'senders') return 'Waiting for Instantly mailboxes in Settings';
    if (p.waiting === 'web_search') return `Waiting for the web search (Brave), which is out of credits or refusing its key: ${looked} looked up, ${num(p.found)} found. It goes on by itself once the search answers`;
    if (l.stage === 'gather') return 'Gathering the state\'s facilities';
    if (l.stage === 'contacts') return `Finding people: ${looked} looked up, ${num(p.found)} found, ${num(p.hunterSearches)} Hunter credits${num(p.creditsSaved) ? `, ${num(p.creditsSaved)} from the facilities' own sites` : ''}`;
    return 'Building the Instantly campaigns';
  }
  if (l.status === 'ready') {
    const summary = l.summary as Record<string, unknown>;
    const credits = typeof summary.hunterCredits === 'number' ? ` ${num(summary.hunterCredits)} Hunter credits${num(summary.creditsSaved) ? `, ${num(summary.creditsSaved)} from the facilities' own sites` : ''}.` : '';
    if (l.autoStart) {
      const waiting = typeof p.autoWaiting === 'string' ? autoWaitWords[p.autoWaiting] ?? 'its checks pass' : null;
      return `Ready: ${num(summary.leads)} people.${credits} You launched this state before, so its new campaigns start sending on their own ${waiting ? `once ${waiting}. Click Launch to start them now.` : 'within ten minutes.'}`;
    }
    return `Ready: ${num(summary.leads)} people in draft campaigns${summary.builtByHand ? ', built by hand on November 28' : ''}.${credits} Nothing is sent until you click Launch.`;
  }
  if (l.status === 'launching') return 'Starting the campaigns in Instantly';
  if (l.status === 'launched') return `Sending since ${l.launchedAt ? new Date(l.launchedAt).toLocaleDateString() : 'launch'}`;
  if (l.status === 'failed') return `Stopped: ${l.error ?? 'unknown'}. Nothing was sent.`;
  return 'Cancelled';
}

function LaunchDetail({ id, revision }: { id: string; revision: number }) {
  const [rows, setRows] = useState<z.infer<typeof launchDetailSchema> | null>(null);
  const [failure, setFailure] = useState(''); const [show, setShow] = useState<'people' | 'all'>('people');
  useEffect(() => {
    const c = new AbortController();
    void growthPost('launch', { id }, launchDetailSchema, c.signal).then(data => { if (!c.signal.aborted) { setRows(data); setFailure(''); } })
      .catch(e => { if (!c.signal.aborted) setFailure(e instanceof Error ? e.message : 'The launch could not be loaded.'); });
    return () => c.abort();
  }, [id, revision]);
  if (failure) return <p role="alert">{failure}</p>;
  if (!rows) return <p role="status">Loading the facilities…</p>;
  if (!rows.length) return <p>This state was built by hand: its people are in its Instantly campaigns and on your cold email sheet.</p>;
  const shown = (show === 'people' ? rows.filter(r => r.email) : rows).slice(0, 500);
  return <div>
    <p><button className="button" onClick={() => setShow(show === 'people' ? 'all' : 'people')}>{show === 'people' ? `Show all ${rows.length} facilities` : 'Show only the people found'}</button></p>
    <table><thead><tr><th>Facility</th><th>Campaign</th><th>Person</th><th>Status</th></tr></thead><tbody>
      {shown.map(r => <tr key={r.id}><td>{r.name}<br /><small>{settingWords[r.setting] ?? 'Home health'}{r.city ? ` · ${r.city}` : ''}{r.county ? ` · ${r.county} County` : ''}{r.chainName ? ` · ${r.chainName}` : ''}</small></td>
        <td>{segmentWords[r.segment] ?? r.segment}</td>
        <td>{r.personName ?? '—'}{r.title && <><br /><small>{r.title}</small></>}{r.email && <><br /><small>{r.email}</small></>}{r.emailSource && <><br /><small>{sourceWords[r.emailSource] ?? r.emailSource}{typeof r.searches === 'number' ? ` · ${r.searches} Hunter ${r.searches === 1 ? 'credit' : 'credits'}` : ''}</small></>}</td>
        <td>{statusWords[r.status] ?? r.status}{r.note && <><br /><small>{noteWords[r.note] ?? r.note}</small></>}</td></tr>)}
    </tbody></table>
    {shown.length < (show === 'people' ? rows.filter(r => r.email).length : rows.length) && <p>The first 500 are shown.</p>}
  </div>;
}

/** Why a state cannot take its next step, as one sentence. */
function blockedSentence(row: LaunchBoardRow, entry: Entry) {
  return row.next.blocked.map(reason => {
    if (reason === 'one_at_a_time') return `Finish ${entry.board.find(r => r.code === row.next.waitingFor)?.name ?? row.next.waitingFor} first`;
    if (reason === 'mailboxes' && entry.mailboxes.readyOn) return `The mailboxes are warming up until about ${day(entry.mailboxes.readyOn)}`;
    return blockedWords[reason] ?? reason;
  }).join('. ');
}

/** Opt-outs through any Hub email reach Instantly's blocklist (server/outreach/optouts.mjs). */
function optOutCheck(o: NonNullable<Entry['services']['optOuts']>): [boolean, string, string] {
  const told = o.blocked ? ` (${o.blocked} so far)` : '';
  return [o.on && o.failing === 0, `Opt-outs from any Hub email reach Instantly's blocklist${told}`,
    !o.on ? 'Turn on Settings → Customer growth → Tell Instantly about opt-outs'
      : `${o.failing} ${o.failing === 1 ? 'was' : 'were'} refused by Instantly three times or more; the Hub keeps trying, or add ${o.failing === 1 ? 'it' : 'them'} in Instantly (Settings → Blocklist)`];
}

function Checks({ entry }: { entry: Entry }) {
  const s = entry.services;
  const boxes = entry.mailboxes;
  const items: [boolean, string, string][] = [
    [entry.enabled, 'Build state launches in Instantly is on', 'Turn it on in Settings → Customer growth'],
    [s.instantly, 'The Hub can reach Instantly', 'Paste an Instantly API key (all scopes, from Instantly\'s Settings → Integrations) into Railway as INSTANTLY_API_KEY'],
    [s.hunter, 'Hunter finds the people', 'Set HUNTER_API_KEY in Railway'],
    [s.feed, 'Intel\'s feed is connected (agencies, hospices, assisted living homes, county reports, state readiness)', 'Set HUB_INTEL_FEED_SECRET in Railway'],
    [s.webhook && s.subscribed, 'Replies and opt-outs come back to the Hub', s.webhook ? 'The Hub subscribes to Instantly\'s webhook on its next run' : 'Set HUB_GROWTH_SIGNING_KEY in Railway'],
    [boxes.ready, boxes.mailboxes.length ? `${boxes.mailboxes.length} sending mailboxes warmed up (${s.warmupDays} days, health 90 or more)` : 'Sending mailboxes chosen',
      boxes.error ? 'Instantly\'s mailboxes could not be read just now' : !boxes.mailboxes.length ? 'Choose them in Settings → Customer growth → Instantly mailboxes for state launches'
        : boxes.readyOn ? `Still warming up: ready about ${day(boxes.readyOn)}. Keep warm-up on in Instantly.` : 'See each mailbox below'],
    ...(s.optOuts ? [optOutCheck(s.optOuts)] : []),
  ];
  return <section className="panel" aria-labelledby="launch-checks-title"><h2 id="launch-checks-title">Ready to send?</h2>
    <ul className="launch-checks">{items.map(([pass, label, fix]) => <li key={label}><span aria-hidden="true">{ok(pass)}</span> {label}{pass ? '' : <>: <strong>{fix}</strong></>}<span className="sr-only">{pass ? ' (done)' : ' (not done)'}</span></li>)}</ul>
    {boxes.mailboxes.length > 0 && <details><summary>Sending mailboxes</summary>
      <table><thead><tr><th>Mailbox</th><th>Warm-up</th><th>Health</th><th>Most a day</th><th>Status</th></tr></thead><tbody>
        {boxes.mailboxes.map(box => <tr key={box.email}><td>{box.email}</td>
          <td>{box.days === null ? '—' : `Day ${box.days} of ${s.warmupDays}`}</td>
          <td>{box.health === null ? '—' : `${box.health}`}</td><td>{box.dailyLimit ?? '—'}</td>
          <td>{box.ready ? 'Ready' : box.reason === 'warming' ? `Warming, ready about ${day(box.readyOn)}` : mailboxWords[box.reason ?? ''] ?? box.reason}</td></tr>)}
      </tbody></table></details>}
  </section>;
}

function Campaigns({ entry, busy, act, onFacilities, open, search }: { entry: Entry; busy: boolean; act: (operation: string, input: unknown, done: string) => Promise<void>; onFacilities: (id: string) => void; open: string | null; search: string }) {
  const names = new Map(entry.states.map(x => [x.code, x.name]));
  const current = entry.launches.filter(l => ['queued', 'building', 'ready', 'launching', 'launched'].includes(l.status) && campaignMatches(l, names, search));
  const board = new Map(entry.board.map(row => [row.code, row]));
  // One state at a time: a launched state is looked up again only while no other is open.
  const openOther = (l: Launch) => entry.launches.some(x => x.id !== l.id && ['queued', 'building', 'ready', 'launching'].includes(x.status));
  function launch(l: Launch) {
    const name = names.get(l.state) ?? l.state;
    const row = board.get(l.state);
    const worries = (row?.next.blocked ?? []).filter(reason => ['mailboxes', 'intel'].includes(reason)).map(reason => blockedSentence({ ...row!, next: { ...row!.next, blocked: [reason] } }, entry));
    if (worries.length && !window.confirm(`${worries.join('. ')}. Launch ${name} anyway?`)) return;
    void act('launchApprove', { id: l.id }, `${name} is starting. The campaigns begin sending within five minutes, on weekdays from 8:00.`);
  }
  return <section className="panel" aria-labelledby="launch-campaigns-title"><h2 id="launch-campaigns-title">Campaigns</h2>
    {!current.length && <p>{search.trim() ? 'No active or draft state campaigns match your search.' : 'No state is being built or sending. Choose one in the State checker below.'}</p>}
    {entry.reads.instantly !== 'ok' && entry.reads.instantly !== 'not_configured' && <p role="status">Instantly's figures could not be read just now; the counts below are the Hub's own.</p>}
    {current.map(l => {
      const name = names.get(l.state) ?? l.state;
      const campaigns = Object.entries(l.campaigns);
      const pendingLeft = (l.summary as Record<string, unknown>).pendingLeft === true;
      const websitesLeft = (l.counts.not_found ?? 0) + (l.counts.held ?? 0) + (l.counts.pending ?? 0) > 0;
      const total = campaigns.reduce((sum, [, c]) => ({ sent: sum.sent + (c.live?.sent ?? 0), replies: sum.replies + (c.live?.replies ?? 0), opens: sum.opens + (c.live?.opens ?? 0), opensKnown: sum.opensKnown || c.live?.opens != null }), { sent: 0, replies: 0, opens: 0, opensKnown: false });
      return <article key={l.id} className="launch-card" aria-labelledby={`launch-${l.id}`}>
        <h3 id={`launch-${l.id}`}>{name}</h3>
        <p>{stateOf(l)}{l.status === 'launched' ? ` · ${total.sent} emails sent · ${total.replies} people replied${total.opensKnown ? ` · ${total.opens} opens, approximate` : ''}` : ''}</p>
        {campaigns.length > 0 && <div className="owner-campaign-table"><table><thead><tr><th>Campaign</th><th>Status</th><th>People</th><th>Contacted</th><th>Sent</th><th>Replied</th><th>Bounced</th><th>Opened</th><th>Unsubscribed</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
          {campaigns.map(([segment, c]) => {
            const live = c.live;
            const sending = live && [1, 4].includes(live.status ?? -100);
            const paused = live?.status === 2;
            return <tr key={segment}><td>{c.name}<br /><small>{segmentWords[segment] ?? segment}</small></td>
              <td>{campaignStatus(c)}</td><td>{live?.leads ?? c.leads}</td><td>{live?.contacted ?? '—'}</td><td>{live?.sent ?? '—'}</td>
              <td>{live?.replies ?? '—'}</td><td>{live?.bounced ?? '—'}</td>
              <td>{live?.opens == null ? '—' : <>{live.opens}{live.openRate != null ? ` · ${live.openRate}%` : ''}<br /><small>Approximate. Apple Mail and spam filters can open mail on their own.</small></>}</td>
              <td>{live?.unsubscribed ?? '—'}</td>
              <td>{entry.services.controls && l.status === 'launched' && sending && <button className="button" disabled={busy} onClick={() => void act('launchCampaign', { id: l.id, campaign: c.id, action: 'pause' }, `${c.name} is paused in Instantly.`)}>Pause</button>}
                {entry.services.controls && l.status === 'launched' && paused && <button className="button" disabled={busy} onClick={() => void act('launchCampaign', { id: l.id, campaign: c.id, action: 'resume' }, `${c.name} is sending again.`)}>Resume</button>}</td></tr>;
          })}
        </tbody></table></div>}
        <p>
          {l.status === 'ready' && campaigns.length > 0 && <button className="button button-primary" disabled={busy} onClick={() => launch(l)}>Launch {name}</button>}
          {l.status === 'ready' && pendingLeft && <button className="button" disabled={busy} onClick={() => void act('launchMore', { id: l.id }, `Looking for more people in ${name}.`)}>Find more people</button>}
          {entry.services.people && ['ready', 'launched'].includes(l.status) && (l.counts.not_found ?? 0) > 0 && !openOther(l) && <button className="button" disabled={busy}
            onClick={() => void act('launchLookUp', { id: l.id }, `Looking up ${name}'s facilities Hunter missed in Instantly. Each address found uses an Instantly credit.`)}>Find people with Instantly</button>}
          {['ready', 'launched'].includes(l.status) && !openOther(l) && websitesLeft && <button className="button" disabled={busy}
            onClick={() => void act('launchWebsites', { id: l.id }, `Looking up websites in ${name}. Hunter is asked only after a website is confirmed.`)}>Look up websites</button>}
          {['queued', 'building', 'ready'].includes(l.status) && <button className="button" disabled={busy} onClick={() => void act('launchCancel', { id: l.id }, `${name} cancelled. Campaigns already made stay in Instantly as drafts.`)}>Cancel</button>}
          <button className="button" onClick={() => onFacilities(l.id)}>{open === l.id ? 'Hide facilities' : 'Facilities'}</button>
        </p>
      </article>;
    })}
  </section>;
}

function Checker({ entry, busy, act }: { entry: Entry; busy: boolean; act: (operation: string, input: unknown, done: string) => Promise<void> }) {
  const [show, setShow] = useState<'all' | 'ready' | 'not_ready' | 'sending'>('all');
  const counts = useMemo(() => entry.board.reduce<Record<string, number>>((c, row) => ({ ...c, [row.release]: (c[row.release] ?? 0) + 1 }), {}), [entry.board]);
  const verified = entry.board.filter(row => row.intel.status === 'verified').length;
  const rows = entry.board.filter(row => show === 'all' ? true : show === 'ready' ? ['ready', 'can_build', 'waiting'].includes(row.release)
    : show === 'sending' ? row.release === 'released' : ['not_ready', 'built'].includes(row.release));
  const intelNote = entry.reads.intel === 'ok' ? `Intel checked every state ${entry.reads.intelCheckedAt ? `at ${new Date(entry.reads.intelCheckedAt).toLocaleTimeString()}` : 'recently'}: ${verified} of ${entry.board.length} verified.`
    : entry.reads.intel === 'checking' ? 'Intel is checking every state now (it takes about a minute). Refresh shortly.'
      : entry.reads.intel === 'not_configured' ? 'Intel\'s feed is not connected, so states are not checked against Intel\'s data (set HUB_INTEL_FEED_SECRET in Railway).'
        : 'Intel could not be asked just now. Building a state is still allowed; check it in Intel\'s Data Center first.';
  return <section className="panel" aria-labelledby="launch-checker-title"><h2 id="launch-checker-title">State checker</h2>
    <p>A state is ready to release when Intel has verified its data (Intel's Data Center, 50-state rollout) and its cold email is built, with your mailboxes warmed up. {intelNote}</p>
    <p role="status">{counts.released ?? 0} sending · {counts.ready ?? 0} ready to launch · {(counts.can_build ?? 0) + (counts.waiting ?? 0)} ready to build · {(counts.not_ready ?? 0) + (counts.built ?? 0)} not ready yet</p>
    <label>Show<select value={show} onChange={e => setShow(e.target.value as typeof show)}>
      <option value="all">Every state</option><option value="ready">Ready to build or launch</option><option value="not_ready">Not ready yet</option><option value="sending">Sending</option>
    </select></label>
    <table><thead><tr><th>State</th><th>Intel's data</th><th>Cold email</th><th>Ready to release?</th><th>Next step</th></tr></thead><tbody>
      {rows.map(row => <tr key={row.code}>
        <td>{row.name}</td>
        <td>{intelWords[row.intel.status] ?? row.intel.status}{row.intel.partial && <><br /><small>Partial list: {row.intel.partial}</small></>}
          {row.intel.gaps.length > 0 && <details><summary>{row.intel.gaps.length === 1 ? 'One thing left' : `${row.intel.gaps.length} things left`}</summary><ul>{row.intel.gaps.map(gap => <li key={gap}>{gap}</li>)}</ul></details>}</td>
        <td>{row.launch ? coldEmailWords[row.launch.status] ?? row.launch.status : 'Not started'}{row.launch && row.launch.leads > 0 ? ` · ${row.launch.leads} people` : ''}</td>
        <td>{['released', 'ready'].includes(row.release) && <span aria-hidden="true">✓ </span>}{releaseWords[row.release]}</td>
        <td>{row.next.step === 'build' && row.release === 'can_build'
          ? <button className="button button-primary" disabled={busy} onClick={() => void act('launchRequest', { state: row.code }, `${row.name} is queued. You'll be told when it is ready to launch.`)}>Build {row.name}</button>
          : row.next.step === 'watch' ? 'Watch its campaigns above'
            : row.next.step === 'building' ? 'Being built: see Campaigns above'
              : row.next.step === 'starting' ? 'Starting in Instantly'
                : row.next.step === 'launch' && !row.next.blocked.length ? 'Launch it in Campaigns above'
                  : blockedSentence(row, entry) || '—'}
          {row.next.warnings.includes('intel_unchecked') && row.release !== 'released' && <><br /><small>Not checked against Intel</small></>}</td>
      </tr>)}
    </tbody></table>
  </section>;
}

/** State launches: is everything ready, the campaigns and their figures, and every state with its next step. */
/** The same status label appears in both the table and its search index. */
function campaignStatus(campaign: Launch["campaigns"][string]) {
  return campaign.live?.words ?? (campaign.started ? "Started" : "Draft");
}

function campaignMatches(launch: Launch, names: Map<string, string>, search: string) {
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const text = [launch.state, names.get(launch.state) ?? '', launch.status, ...Object.entries(launch.campaigns).flatMap(([segment, campaign]) => [segment, segmentWords[segment] ?? '', campaign.name, campaignStatus(campaign)])].join(' ').toLowerCase();
  return terms.every(term => text.includes(term));
}

export function StateLaunchesPanel({ revision, initialSearch = '' }: { revision: number; initialSearch?: string }) {
  const [search, setSearch] = useState(initialSearch);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [reload, setReload] = useState(0); const [failure, setFailure] = useState(''); const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false); const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const c = new AbortController();
    void growthPost('launches', {}, launchListSchema, c.signal).then(data => { if (!c.signal.aborted) { setEntry(data); setFailure(''); } })
      .catch(e => { if (!c.signal.aborted) setFailure(e instanceof Error ? e.message : 'State launches could not be loaded.'); });
    return () => c.abort();
  }, [revision, reload]);
  async function act(operation: string, input: unknown, done: string) {
    setBusy(true); setFailure(''); setNotice('');
    try { await growthMutation(operation, input); setNotice(done); setReload(n => n + 1); }
    catch (e) { setFailure(e instanceof Error ? e.message : 'Result unconfirmed. Refresh before retrying.'); } finally { setBusy(false); }
  }
  if (!entry) return <section className="panel"><h2>State launches</h2>{failure ? <p role="alert">{failure}</p> : <p role="status">Loading state launches…</p>}</section>;
  const names = new Map(entry.states.map(x => [x.code, x.name]));
  const earlier = entry.launches.filter(l => ['failed', 'cancelled'].includes(l.status) && campaignMatches(l, names, search));
  return <>
    {notice && <p role="status">{notice}</p>}{failure && <p role="alert">{failure}</p>}
    <Checks entry={entry} />
    <label className="owner-campaign-search">Find a state campaign<input type="search" maxLength={100} value={search} onChange={event => {setSearch(event.target.value);setOpen(null);}} placeholder="State, campaign name or status"/><small>Searches the state campaigns loaded by the Hub. A match shows the complete state campaign group.</small></label>
    <Campaigns entry={entry} busy={busy} act={act} open={open} search={search} onFacilities={id => setOpen(open === id ? null : id)} />
    {open && <section className="panel" aria-label="Facilities"><LaunchDetail id={open} revision={revision + reload} /></section>}
    <Checker entry={entry} busy={busy} act={act} />
    {earlier.length > 0 && <details className="panel" open={search.trim() ? true : undefined}><summary>Earlier launches</summary><ul>{earlier.map(l => <li key={l.id}>{names.get(l.state) ?? l.state}: {stateOf(l)}
      {l.status === 'failed' && <> <button className="button" disabled={busy} onClick={() => void act('launchCancel', { id: l.id }, `${names.get(l.state) ?? l.state} cancelled.`)}>Cancel</button></>}</li>)}</ul></details>}
  </>;
}

/** State launches (/admin/launches), its own page: choose a state, check it, launch it, and run its campaigns. */
export function StateLaunches() {
  const [revision, setRevision] = useState(0);
  const location = useLocation();
  return <div className="admin-workspace growth-workspace"><header className="admin-page-header"><h1>State launches</h1>
    <p>Choose a state, and the Marketing Manager builds its cold email in Instantly: its facilities, a decision-maker with a checked address at each, and your campaigns. Check it here, launch it with one click, and watch its campaigns. A new state sends nothing until you click Launch; a later batch in a state you already launched starts on its own after the same checks. A "yes" gets its county report; a "no thanks" goes on the do-not-contact list; every other reply is emailed to you.</p>
    <Link to="/admin/growth">Customer growth</Link></header>
    <button className="button" onClick={() => setRevision(n => n + 1)}>Refresh</button>
    <StateLaunchesPanel key={location.key} revision={revision} initialSearch={ownerSearchText(location.state)} />
  </div>;
}
