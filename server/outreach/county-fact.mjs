/**
 * One real fact from each lead's county, for the first email's version B (copy.mjs withCountyFact; owner, 2026-12-13: "yes" to opening
 * each cold email with one real fact from the reader's county, such as "most Cambria residents who go to the hospital go to Conemaugh").
 * The first email of the December 10 copy asked for a reply or a click before giving anything, and its first 401 readers gave neither.
 *
 * The fact is the lead's Instantly variable `county_fact`, one sentence, always set:
 * 1. the hospital that treated the most of the county's residents' Medicare hospital stays (Intel's county_figures `top_hospital`, named
 *    by the free county report's own rule: never for a tie or an estimated county), with "about N in 10 of them" when Intel sends the
 *    share (only when every state's hospitals are counted);
 * 2. else the county's Medicare beneficiaries aged 85 and over (`beneficiaries_85_plus`, a figure about everyone, so it fits every kind
 *    of organization the launches write to);
 * 3. else a plain sentence that states no figure.
 * No year is named: the emails cite none.
 *
 * New launches set it when their leads are added (launch.mjs). The campaigns a launch built before it are brought up to it here, a run
 * at a time, as report-links.mjs brought them the report link: every lead with emails still to come gets its fact (its county read from
 * its own report link, link-refs.mjs reportPathClaims), the lead's other variables sent with it; once every such lead has one, the
 * first email takes version B. A campaign is changed only when a state launch lists it (outreach_reply_context answers for it, as
 * report-links.mjs asks): a campaign copied by hand or run by someone else keeps its leads and copy even when it opens with the same
 * question. Pennsylvania's campaigns built by hand and the held batch are left (handBuiltCampaigns), and so is a campaign whose first
 * email opens with none of the copy's questions. A county whose request to Intel failed is not a county with nothing to say: its leads
 * wait for the next run, and the campaign keeps version A until they have their fact.
 */
import { countyFactCopy, withCountyFact } from './copy.mjs';
import { reportPathClaims } from './link-refs.mjs';
import { handBuiltCampaigns, leadVariables } from './report-links.mjs';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fipsPattern = /^\d{5}$/;
/** Intel answers up to 50 counties a request (FEED_MAX_COUNTIES). */
export const factCountiesPerRequest = 50;
/** How long a county's facts are kept: Intel's market files change a few times a year. */
export const factKeptMs = 12 * 60 * 60 * 1000;
/** Instantly's campaign statuses with emails still to send: draft, active and paused. */
const sendingCampaign = new Set([0, 1, 2]);
/** Instantly's lead statuses with nothing more to send: completed, bounced, unsubscribed and skipped. */
const finishedLead = new Set([3, -1, -2, -3]);

// A name or county as plain text in an email: no markup, one line.
const plainText = value => String(value ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();

/** "about 4 in 10 of them", "about half of them", "nearly all of them", or nothing for a share under 15% or none. */
function shareWords(share) {
  if (typeof share !== 'number' || !Number.isFinite(share) || share < 0.15 || share > 1) return '';
  if (share >= 0.95) return ', nearly all of them';
  const tenths = Math.round(share * 10);
  return tenths === 5 ? ', about half of them' : `, about ${tenths} in 10 of them`;
}

/**
 * The fact for a lead in `county` (the county's name as the lead's `county` variable holds it, "Cambria"), named whole as `place` when
 * the lead has one ("Orleans Parish": places.mjs placeName; a lead added before December 15, 2026 has none, and reads "<county> County"),
 * from the county's answer in Intel's county_figures (`{ top_hospital, figures }`), or null when there is none. Always a sentence.
 */
export function countyFactSentence({ county, place: whole = '', answer = null } = {}) {
  const given = plainText(whole).replace(/[{}]/g, '').slice(0, 120);
  const name = given || plainText(county);
  const place = given || (name ? `${name} County` : 'your county');
  const hospital = answer?.top_hospital;
  const hospitalName = plainText(hospital?.name);
  if (hospitalName && Number(hospital?.cases) > 0) {
    return `${hospitalName} treated more of ${name ? `${place} residents'` : "your county's residents'"} Medicare hospital stays than any other hospital${shareWords(hospital.share)}.`;
  }
  const oldest = (answer?.figures ?? []).find(figure => figure?.key === 'beneficiaries_85_plus' && figure.unit === 'count' && Number(figure.value) > 0);
  if (oldest) return `${name ? place : 'Your county'} has ${Math.round(Number(oldest.value)).toLocaleString('en-US')} Medicare beneficiaries aged 85 and over.`;
  return `I looked at the Medicare data for ${place}.`;
}

/**
 * Intel's county_figures answers for `fipsList`, by county code, read `factCountiesPerRequest` at a time, `paceMs` apart, kept in `cache`
 * for `factKeptMs`. A county Intel answered without (it has nothing for it) is left out and kept, so its leads get the plain sentence.
 * A request that fails leaves its counties out too, so a launch never waits on the feed, but they are not kept, and they are added to
 * `failed` when the caller passes a Set: the backfill leaves their leads for a run when Intel answers.
 */
export async function countyAnswers({ feed, fipsList, cache = new Map(), now = () => Date.now(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), signal, failed = null } = {}) {
  const out = new Map();
  const wanted = [];
  for (const fips of new Set((fipsList ?? []).filter(code => fipsPattern.test(String(code ?? ''))))) {
    const kept = cache.get(fips);
    if (kept && now() - kept.at < factKeptMs) { if (kept.answer) out.set(fips, kept.answer); continue; }
    wanted.push(fips);
  }
  if (!wanted.length) return out;
  if (!feed?.configured || typeof feed.countyFigures !== 'function') { for (const fips of wanted) failed?.add(fips); return out; }
  for (let at = 0; at < wanted.length; at += factCountiesPerRequest) {
    signal?.throwIfAborted();
    if (at) await sleep(feed.paceMs ?? 1000);
    const batch = wanted.slice(at, at + factCountiesPerRequest);
    let counties;
    try { counties = (await feed.countyFigures({ countyFips: batch, signal })).counties ?? []; } catch (error) {
      if (signal?.aborted) throw error;
      for (const fips of batch) failed?.add(fips);
      continue;
    }
    const byFips = new Map(counties.map(county => [String(county.county_fips), county]));
    for (const fips of batch) {
      const answer = byFips.get(fips) ?? null;
      cache.set(fips, { at: now(), answer });
      if (answer) out.set(fips, answer);
    }
  }
  return out;
}

/**
 * Brings the campaigns a launch built up to the county fact (see the top of this file). At most `maxLeads` leads are changed and
 * `budgetMs` spent a run; a campaign stopped part-way is read again on the next run. Nothing is done without Instantly, Intel's feed or
 * the launch store (`store.replyContext`, which says whether a launch lists a campaign).
 */
export function countyFactBackfill({ instantly = null, feed = null, store = null, now = () => Date.now(), maxLeads = 150, budgetMs = 90_000, sleep } = {}) {
  // The campaigns that need nothing more (not a launch's, finished, or already with version B), not read again until the server restarts.
  const settled = new Set();
  // The campaigns a launch was found to list, so it is asked once a campaign.
  const owned = new Set();
  const cache = new Map();

  // Whether a launch lists the campaign, asked with the first lead of `items` whose address the database takes: true, false (no launch
  // lists it), or null (no lead here to ask with). An address the database refuses (22023) is passed over, as report-links.mjs does.
  async function launchLists(campaignId, items) {
    for (const lead of items) {
      const email = String(lead?.email ?? '').trim().toLowerCase();
      if (!email) continue;
      let answer;
      try { answer = await store.replyContext(campaignId, email); } catch (error) {
        if (error?.code === '22023') continue;
        throw error;
      }
      if (answer === null) return false;
      if (answer?.launchId) return true;
    }
    return null;
  }

  async function run({ signal } = {}) {
    if (!instantly?.configured || typeof instantly.campaigns !== 'function' || typeof instantly.campaignLeads !== 'function'
      || typeof instantly.updateLeadVariables !== 'function' || typeof instantly.updateSequences !== 'function' || !feed?.configured
      || typeof store?.replyContext !== 'function') return null;
    const started = now();
    const result = { leads: 0, versions: [], waiting: 0 };
    const spent = () => result.leads >= maxLeads || now() - started > budgetMs;
    for (const campaign of await instantly.campaigns({ signal })) {
      if (settled.has(campaign?.id)) continue;
      if (!uuid.test(String(campaign?.id ?? '')) || handBuiltCampaigns.has(campaign.id) || !sendingCampaign.has(campaign.status)
        || countyFactCopy(campaign.sequences) !== 'ready') { settled.add(campaign?.id); continue; }
      if (spent()) { result.waiting += 1; continue; }
      let after = null; let complete = true; let pages = 0; let notLaunch = false;
      do {
        signal?.throwIfAborted();
        if (pages > 0 && spent()) { complete = false; break; }
        const { items, next } = await instantly.campaignLeads(campaign.id, { after, signal });
        pages += 1;
        // Nothing is written to a campaign until a launch is found to list it.
        if (!owned.has(campaign.id)) {
          const listed = await launchLists(campaign.id, items);
          if (listed === false) { notLaunch = true; break; }
          if (listed) owned.add(campaign.id);
          else { after = next ?? null; continue; }
        }
        const without = items.filter(lead => uuid.test(String(lead?.id ?? '')) && !finishedLead.has(lead?.status))
          .map(lead => ({ lead, payload: lead.payload && typeof lead.payload === 'object' && !Array.isArray(lead.payload) ? lead.payload : {} }))
          .filter(({ payload }) => !(typeof payload.county_fact === 'string' && payload.county_fact.trim()));
        if (without.length) {
          const failed = new Set();
          const answers = await countyAnswers({ feed, fipsList: without.map(({ payload }) => reportPathClaims(payload.report_path).fips), cache, now, sleep, signal, failed });
          // Until Intel sends each county's top hospital (its county_figures before 2026-12-13 has no `top_hospital`), nothing is written:
          // a lead given the weaker fact keeps it, because only leads without one are filled.
          if ([...answers.values()].some(answer => answer?.top_hospital === undefined)) { cache.clear(); return { ...result, waiting: result.waiting + 1, intel: 'not_ready' }; }
          for (const { lead, payload } of without) {
            if (spent()) { complete = false; break; }
            const fips = reportPathClaims(payload.report_path).fips;
            // Intel didn't answer for its county: the lead waits rather than take the plain sentence for good.
            if (failed.has(fips)) continue;
            const fact = countyFactSentence({ county: payload.county, place: payload.place, answer: answers.get(fips) ?? null });
            await instantly.updateLeadVariables(lead.id, { ...leadVariables(payload), county_fact: fact }, { signal });
            result.leads += 1;
          }
          // The rest waits for a run when Intel answers; the feed isn't asked again for the other pages and campaigns now.
          if (failed.size) return { ...result, waiting: result.waiting + 1, intel: 'unavailable' };
        }
        if (!complete) break;
        after = next ?? null;
      } while (after && pages < 100);
      // No launch lists it: its leads and copy are left as they are.
      if (notLaunch) { settled.add(campaign.id); continue; }
      if (after && pages >= 100) complete = false;
      if (!complete) { result.waiting += 1; continue; }
      // No lead to ask about it with: left as it is, as report-links.mjs leaves it.
      if (!owned.has(campaign.id)) { settled.add(campaign.id); continue; }
      // Every lead has its fact: the first email takes version B, read again just before so nothing changed in Instantly since is undone.
      const current = await instantly.campaign(campaign.id, { signal });
      if (countyFactCopy(current?.sequences) === 'ready') {
        await instantly.updateSequences(campaign.id, withCountyFact(current.sequences), { signal });
        result.versions.push(campaign.name || campaign.id);
      }
      settled.add(campaign.id);
    }
    return result.leads || result.versions.length || result.waiting ? result : null;
  }

  return { run };
}
