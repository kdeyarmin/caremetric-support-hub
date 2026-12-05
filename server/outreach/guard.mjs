/**
 * Instantly's bounce guard (owner decision of 2026-12-05, before the Pennsylvania launch: "pause if bounces go over 5%").
 *
 * The Hub's own cold email waits when its bounces pass Settings → Customer growth → "Pause cold email at this bounce rate"
 * (growth.bounce_guard_percent), but Instantly, the main cold-email channel since the state launches, was watched by nobody: a bad list
 * could burn the sending domains before anyone looked. Every half hour, while that setting holds a number, the Hub reads the last seven
 * days of every sending campaign in the Instantly workspace (the state launches and the campaigns built by hand alike: the workspace is
 * cold outreach only) and pauses one whose emails bounced past it: two or more bounces, at least 20 sent, more than the percent. The
 * owner is told once a day per campaign, with the figures and how to resume. Nothing is ever sent by it, only stopped.
 *
 * It judges the last seven days, never the campaign's whole life, so a campaign resumed after its list was cleaned is paused again only
 * while its last week is still over the line; raising or clearing the setting lets it run at once. Instantly down, limiting or refusing
 * the key ends the round and the next one tries again.
 */
import { live } from '../live.mjs';

export const bounceGuardEveryMs = 30 * 60_000;
/** The fewest emails sent in the seven days before a rate is judged, and the fewest bounces, as the Hub's own guard counts them. */
export const leastSent = 20;
export const leastBounced = 2;
export const guardDays = 7;
// Instantly's campaign statuses that are sending (readiness.mjs campaignStatusWords: 1 sending, 4 sending follow-ups).
const sending = new Set([1, 4]);

const isoDay = moment => moment.toISOString().slice(0, 10);

/** The campaigns over the line, from Instantly's figures for the last seven days: [{ id, sent, bounced, percent }], worst first. */
export function overTheLine(figures, percent) {
  if (!Number.isFinite(percent) || percent <= 0) return [];
  return Object.entries(figures ?? {})
    .filter(([, row]) => sending.has(row?.status) && row.sent >= leastSent && row.bounced >= leastBounced && (row.bounced / row.sent) * 100 > percent)
    .map(([id, row]) => ({ id, sent: row.sent, bounced: row.bounced, percent: Math.round((row.bounced / row.sent) * 1000) / 10 }))
    .sort((a, b) => b.percent - a.percent || a.id.localeCompare(b.id));
}

export function instantlyBounceGuard({ instantly = null, percent = null, notify = null, now = () => new Date() }) {
  let running = false;

  async function tell(campaign, names, day, paused) {
    if (typeof notify !== 'function') return;
    const name = names[campaign.id] ? `"${names[campaign.id]}"` : `campaign ${campaign.id}`;
    await notify({ severity: 'warning', attention: 'now',
      subject: paused ? 'Instantly campaign paused for bounces' : 'Instantly campaign is bouncing',
      body: `${campaign.bounced} of the ${campaign.sent} emails ${name} sent in the last ${guardDays} days bounced (${campaign.percent}%), over your limit of ${live(percent)}% `
        + `(Settings → Customer growth → Pause cold email at this bounce rate). ${paused
          ? 'The Hub paused it in Instantly so the sending domains are not hurt. Clean its list in Instantly, then resume it on State launches or in Instantly; while its last seven days stay over the line it is paused again, unless you raise or clear the setting.'
          : 'The Hub could not pause it; pause it in Instantly or on State launches.'}`,
      dedupeKey: `instantly-bounce:${campaign.id}:${day}` }).catch(() => {});
  }

  async function tick({ signal } = {}) {
    const limit = live(percent);
    if (!Number.isFinite(limit) || limit <= 0) return { skipped: 'off' };
    if (!instantly?.configured || typeof instantly.analytics !== 'function' || typeof instantly.pause !== 'function') return { skipped: 'instantly_not_configured' };
    if (running) return { skipped: 'running' };
    running = true;
    try {
      const moment = now();
      const since = isoDay(new Date(moment.getTime() - (guardDays - 1) * 86_400_000));
      const figures = await instantly.analytics({ signal, since, until: isoDay(moment) });
      const over = overTheLine(figures, limit);
      const names = Object.fromEntries(Object.entries(figures ?? {}).map(([id, row]) => [id, typeof row?.name === 'string' ? row.name : '']));
      const paused = [];
      const failed = [];
      for (const campaign of over) {
        signal?.throwIfAborted?.();
        try { await instantly.pause(campaign.id, { signal }); paused.push(campaign.id); await tell(campaign, names, isoDay(moment), true); }
        catch (error) {
          if (signal?.aborted) throw error;
          failed.push({ id: campaign.id, code: String(error?.code ?? 'failed').slice(0, 60) });
          await tell(campaign, names, isoDay(moment), false);
        }
      }
      return { checked: Object.keys(figures ?? {}).length, paused, failed };
    } finally { running = false; }
  }

  return { tick };
}
