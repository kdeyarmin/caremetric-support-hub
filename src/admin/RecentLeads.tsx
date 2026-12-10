import { useCallback, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { Loading, ReadFailure } from "./AdminReads";
import { leadsClient } from "./leadsClient";
import type { LeadsClient } from "./leadsClient";
import { askedFor, howFound, leadSourceLabels, timeBeforeAsking } from "./leadsProtocol";
import type { Lead } from "./leadsProtocol";
import { timeLabel } from "./readState";
import { useAdminRead } from "./useAdminRead";
import { mailtoHref } from "../lib/mailto";
import "../ownerWorkspace.css";

/** How many of the newest leads the dashboard shows; the Leads screen has every one. */
export const recentLeadCount = 10;

/** A router link, or a plain one where there is no router (as in tests). */
function To({ to, children }: { to: string; children: string }) {
  return useInRouterContext() ? <Link to={to}>{children}</Link> : <a href={to}>{children}</a>;
}

function RecentLead({ lead }: { lead: Lead }) {
  const found = howFound(lead);
  const before = timeBeforeAsking(lead);
  const who = lead.contact.name ?? lead.contact.organization ?? lead.contact.email;
  return <li className="owner-lead">
    <div className="owner-lead-head"><strong>{who}</strong><span className="muted">{timeLabel(lead.receivedAt)}</span></div>
    <dl>
      <div><dt>Asked for</dt><dd>{leadSourceLabels[lead.source]} · {askedFor(lead)}</dd></div>
      <div><dt>Found you through</dt><dd><strong>{found.channel}</strong>{found.detail.length > 0 && <> · {found.detail.join(" · ")}</>}</dd></div>
      <div><dt>On the site before asking</dt><dd>{before ?? "First visit not recorded"}</dd></div>
      <div><dt>Contact</dt><dd><a href={mailtoHref(lead.contact.email)}>{lead.contact.email}</a>
        {lead.contact.organization && lead.contact.organization !== who && <> · {lead.contact.organization}</>}{lead.contact.phone && <> · {lead.contact.phone}</>}</dd></div>
      <div><dt>Conversation</dt><dd>{lead.conversation
        ? <To to={`/communications?search=${encodeURIComponent(lead.conversation.reference)}&status=all`}>{`${lead.conversation.reference} (${lead.conversation.status})`}</To>
        : "None"}</dd></div>
    </dl>
  </li>;
}

/**
 * The newest people who asked for something on the CareBase, Intel or Advisors websites, tests left out, each with what they asked for,
 * how they found the website and how long they were on it first (owner, 2026-12-10: "I want to see all that detail on the people
 * requested info on my dashboard in the support hub"). Read through the Leads screen's own list.
 */
export function RecentLeads({ client = leadsClient, revision = 0 }: { client?: LeadsClient; revision?: number }) {
  const [again, setAgain] = useState(0);
  const reader = useCallback((signal: AbortSignal) => {
    void revision; void again;
    return client.list({ kind: null, source: null, includeTest: false, offset: 0, limit: recentLeadCount }, { signal });
  }, [client, revision, again]);
  const state = useAdminRead(reader);
  return <section className="panel" aria-labelledby="owner-leads-title">
    <div className="admin-section-title"><h2 id="owner-leads-title">People who asked for information</h2><To to="/admin/leads">All leads</To></div>
    <p className="muted">The newest {recentLeadCount}, tests left out. Where each came from is what their visit recorded; for a Google ad, the keyword and cost are what Google Ads reports for that click.</p>
    {state.status === "loading" && <Loading label="Loading leads" app="Hub" />}
    {state.status === "error" && <ReadFailure error={state.error} retry={() => setAgain(value => value + 1)} />}
    {state.status === "ready" && (state.data.items.length
      ? <ul className="owner-leads">{state.data.items.map(lead => <RecentLead key={lead.id} lead={lead} />)}</ul>
      : <p>No one has asked yet. They appear here as soon as CareBase, Intel or Advisors forwards a request.</p>)}
  </section>;
}
