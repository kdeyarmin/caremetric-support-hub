import { stateNames } from '../../outreach/places.mjs';
import { autoStartClears, autoStartClearsItself } from '../../outreach/readiness.mjs';

const count = value => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.floor(Number(value)) : 0);
const named = state => stateNames[state] ?? String(state ?? 'A state');
const people = n => `${n} ${n === 1 ? 'person' : 'people'}`;
const ids = row => (Array.isArray(row?.campaignIds) ? row.campaignIds.filter(id => typeof id === 'string' && id) : []);
// Instantly's campaign status: 2 paused (by the owner, the bounce guard or the State launches page), below 0 stopped by Instantly itself
// (accounts unhealthy, bounce protection, suspended); 3 completed, every step sent.
const stopped = status => status === 2 || (Number.isFinite(status) && status < 0);

/**
 * The state launches, in the owner's words, for the one end-of-day email (summary.mjs). The team keeps building and sending.
 * The owner is asked only to start a new state that is ready, to start over one that stopped, to clear what only he can clear for a
 * later batch in a state he already launched (a paused campaign or a broken connection; it starts on its own otherwise: launch.mjs
 * autoStart, readiness.mjs autoStartClearsItself), or to hold off raising Hunter searches when
 * people already in the campaigns are bouncing at or over Pause cold email at this bounce rate.
 * `rows` are private.state_launch_picture(), newest first: state, status, and the counts the launch stored; since
 * 20261210110000_state_launch_auto_start.sql also whether a ready launch starts on its own (autoStart), why it waits (autoWaiting) and
 * its people not yet sending (waitingLeads); since 20261210190000_state_launch_picture_states.sql the Instantly campaigns it started
 * (campaignIds) and whether the team recorded the people it added (tracked).
 * `campaigns` is Instantly's figures by campaign id (instantly.mjs analytics), or null when they could not be read.
 * A state's launched batches are one line (owner's email of December 9 listed Pennsylvania three times), which says when its campaigns
 * are paused in Instantly. A state whose every campaign is paused is the owner's own stop: a batch waiting on it is told, not asked.
 * Null when there is nothing to say.
 */
export function composeOutreach(rows, { pausePercent = 5, campaigns = null } = {}) {
  const open = (Array.isArray(rows) ? rows : []).filter(row => row && ['queued', 'building', 'ready', 'launching', 'launched', 'failed'].includes(row.status));
  if (!open.length) return null;
  const pause = Number.isFinite(Number(pausePercent)) && Number(pausePercent) > 0 ? Number(pausePercent) : 5;
  const figures = campaigns && typeof campaigns === 'object' ? campaigns : null;
  const creditWords = (credits, saved) => (credits == null ? '' : `, ${credits} Hunter ${credits === 1 ? 'credit' : 'credits'}, ${saved} from the facilities' own sites`);

  // Each state's launched batches added up, and the state of the Instantly campaigns they and its later batches started.
  const states = new Map();
  for (const row of open) {
    if (!states.has(row.state)) states.set(row.state, { batches: 0, inCampaign: 0, bounced: 0, credits: null, saved: 0, campaignIds: new Set() });
    const group = states.get(row.state);
    for (const id of ids(row)) group.campaignIds.add(id);
    if (row.status !== 'launched') continue;
    group.batches += 1;
    // A batch from before the team recorded each person it added (tracked false) counts the people its summary gave, and its bounces
    // as Instantly counts them when Instantly could be read.
    const untracked = row.tracked === false;
    group.inCampaign += untracked ? count(row.leads) : count(row.inCampaign);
    group.bounced += untracked && figures ? ids(row).reduce((sum, id) => sum + count(figures[id]?.bounced), 0) : count(row.bounced);
    if (row.hunterCredits != null) group.credits = (group.credits ?? 0) + count(row.hunterCredits);
    group.saved += count(row.creditsSaved);
  }
  for (const group of states.values()) {
    const known = figures ? [...group.campaignIds].map(id => figures[id]).filter(Boolean) : [];
    const status = known.map(figure => (Number.isFinite(Number(figure?.status)) ? Number(figure.status) : null));
    group.known = known.length;
    group.paused = status.filter(stopped).length;
    group.completed = status.filter(value => value === 3).length;
    group.allPaused = group.known > 0 && group.paused === group.known;
  }

  const needs = [];
  const lines = [];
  const said = new Set();
  for (const row of open) {
    const name = named(row.state);
    const group = states.get(row.state);
    if (row.status === 'launched') {
      if (said.has(row.state)) continue;
      said.add(row.state);
      const { inCampaign, bounced } = group;
      const figuresWords = `${inCampaign} people in the campaigns, ${bounced} bounced${creditWords(group.credits, group.saved)}${group.batches > 1 ? `, in ${group.batches} batches` : ''}`;
      if (group.allPaused) lines.push(`${name} is paused in Instantly: ${figuresWords}. Nothing more goes out until its campaigns are resumed.`);
      else if (group.known > 0 && group.completed === group.known) lines.push(`${name} has sent every step of its campaigns: ${figuresWords}.`);
      else if (group.paused > 0) lines.push(`${name} is sending: ${figuresWords}. ${group.paused} of its ${group.known} campaigns ${group.paused === 1 ? 'is' : 'are'} paused in Instantly.`);
      else lines.push(`${name} is sending: ${figuresWords}.`);
      if (inCampaign >= 20 && bounced / inCampaign * 100 >= pause) {
        needs.push(['State launch', `${name}: ${bounced} of ${inCampaign} people in the campaigns have bounced. Do not raise Most Hunter searches until Instantly's bounce rate is under Pause cold email at this bounce rate.`]);
      }
      continue;
    }
    const leads = count(row.leads);
    const found = count(row.found);
    const credits = row.hunterCredits == null ? null : count(row.hunterCredits);
    const words = creditWords(credits, count(row.creditsSaved));
    const auto = row.status === 'ready' && row.autoStart === true;
    const batch = row.waitingLeads == null ? leads : count(row.waitingLeads);
    const clears = autoStartClears[row.autoWaiting] ?? 'its checks pass';
    // The owner paused every campaign of the state: the batch waits with them, and he is not asked to resume what he stopped.
    const heldByOwner = auto && row.autoWaiting === 'paused' && group?.allPaused;
    if (row.status === 'ready' && !auto) needs.push(['State launch', `${name} is ready (${people(leads)}). Open State launches and click Launch. Nothing is sent until you do.`]);
    if (auto && row.autoWaiting && !heldByOwner && !autoStartClearsItself.has(row.autoWaiting)) needs.push(['State launch', `${name}'s next batch (${people(batch)}) starts on its own once ${clears}. To start it now, open State launches and click Launch.`]);
    if (row.status === 'failed') needs.push(['State launch', `${name} stopped. Open State launches and choose it again. Nothing new was sent.`]);
    if (row.status === 'queued') lines.push(`${name} is waiting to be built. The team starts it on its own.`);
    else if (row.status === 'building') lines.push(`${name} is being built: ${found} people found so far${words}. The team is doing this.`);
    else if (row.status === 'launching') lines.push(`${name} is starting in Instantly.`);
    else if (heldByOwner) lines.push(`${name}'s next batch is built (${people(batch)}${words}) and waits while the state's campaigns are paused in Instantly; it starts on its own once they are resumed.`);
    else if (auto) lines.push(`${name}'s next batch is built (${people(batch)}${words}) and ${row.autoWaiting ? `starts on its own once ${clears}` : 'starts sending on its own within ten minutes'}.`);
    else if (row.status === 'ready') lines.push(`${name} is built and waiting for your Launch click (${people(leads)}${words}).`);
    else if (row.status === 'failed') lines.push(`${name} stopped before it finished.`);
  }
  const shown = lines.slice(0, 12);
  if (lines.length > shown.length) shown.push(`${lines.length - shown.length} more on State launches.`);
  return {
    needs,
    body: `State launches:\n${shown.map(line => `- ${line}`).join('\n')}`,
    blocks: [{ type: 'paragraph', text: 'State launches' }, ...shown.map(text => ({ type: 'paragraph', text: `• ${text}` }))],
  };
}
