import { stateNames } from '../../outreach/places.mjs';
import { autoStartClears, autoStartClearsItself } from '../../outreach/readiness.mjs';

const count = value => (Number.isFinite(Number(value)) && Number(value) >= 0 ? Math.floor(Number(value)) : 0);
const named = state => stateNames[state] ?? String(state ?? 'A state');

/**
 * The state launches, in the owner's words, for the one end-of-day email (summary.mjs). The team keeps building and sending.
 * The owner is asked only to start a new state that is ready, to start over one that stopped, to clear what only he can clear for a
 * later batch in a state he already launched (a paused campaign or a broken connection; it starts on its own otherwise: launch.mjs
 * autoStart, readiness.mjs autoStartClearsItself), or to hold off raising Hunter searches when
 * people already in the campaigns are bouncing at or over Pause cold email at this bounce rate.
 * `rows` are private.state_launch_picture(): state, status, and the counts the launch stored; since 20261210110000_state_launch_auto_start.sql
 * also whether a ready launch starts on its own (autoStart), why it waits (autoWaiting) and its people not yet sending (waitingLeads).
 * Null when there is nothing to say.
 */
export function composeOutreach(rows, { pausePercent = 5 } = {}) {
  const list = (Array.isArray(rows) ? rows : []).filter(row => row && ['queued', 'building', 'ready', 'launching', 'launched', 'failed'].includes(row.status)).slice(0, 8);
  if (!list.length) return null;
  const pause = Number.isFinite(Number(pausePercent)) && Number(pausePercent) > 0 ? Number(pausePercent) : 5;
  const needs = [];
  const lines = [];
  for (const row of list) {
    const name = named(row.state);
    const leads = count(row.leads);
    const found = count(row.found);
    const credits = row.hunterCredits == null ? null : count(row.hunterCredits);
    const saved = count(row.creditsSaved);
    const inCampaign = count(row.inCampaign);
    const bounced = count(row.bounced);
    const creditWords = credits == null ? '' : `, ${credits} Hunter ${credits === 1 ? 'credit' : 'credits'}, ${saved} from the facilities' own sites`;
    const auto = row.status === 'ready' && row.autoStart === true;
    const batch = row.waitingLeads == null ? leads : count(row.waitingLeads);
    const clears = autoStartClears[row.autoWaiting] ?? 'its checks pass';
    if (row.status === 'ready' && !auto) needs.push(['State launch', `${name} is ready (${leads} ${leads === 1 ? 'person' : 'people'}). Open State launches and click Launch. Nothing is sent until you do.`]);
    if (auto && row.autoWaiting && !autoStartClearsItself.has(row.autoWaiting)) needs.push(['State launch', `${name}'s next batch (${batch} ${batch === 1 ? 'person' : 'people'}) starts on its own once ${clears}. To start it now, open State launches and click Launch.`]);
    if (row.status === 'failed') needs.push(['State launch', `${name} stopped. Open State launches and choose it again. Nothing new was sent.`]);
    if (row.status === 'launched' && inCampaign >= 20 && bounced / inCampaign * 100 >= pause) {
      needs.push(['State launch', `${name}: ${bounced} of ${inCampaign} people in the campaigns have bounced. Do not raise Most Hunter searches until Instantly's bounce rate is under Pause cold email at this bounce rate.`]);
    }
    if (row.status === 'queued') lines.push(`${name} is waiting to be built. The team starts it on its own.`);
    else if (row.status === 'building') lines.push(`${name} is being built: ${found} people found so far${creditWords}. The team is doing this.`);
    else if (row.status === 'launching') lines.push(`${name} is starting in Instantly.`);
    else if (auto) lines.push(`${name}'s next batch is built (${batch} ${batch === 1 ? 'person' : 'people'}${creditWords}) and ${row.autoWaiting ? `starts on its own once ${clears}` : 'starts sending on its own within ten minutes'}.`);
    else if (row.status === 'ready') lines.push(`${name} is built and waiting for your Launch click (${leads} ${leads === 1 ? 'person' : 'people'}${creditWords}).`);
    else if (row.status === 'launched') lines.push(`${name} is sending: ${inCampaign} people in the campaigns, ${bounced} bounced${creditWords}.`);
    else if (row.status === 'failed') lines.push(`${name} stopped before it finished.`);
  }
  return {
    needs,
    body: `State launches:\n${lines.map(line => `- ${line}`).join('\n')}`,
    blocks: [{ type: 'paragraph', text: 'State launches' }, ...lines.map(text => ({ type: 'paragraph', text: `• ${text}` }))],
  };
}
