import { z } from "zod";

/**
 * What the Hub returns for the Leads screen: `POST /api/rpc/list_leads` (a page) and `POST /api/admin/leads/status`
 * (one lead). A lead carries the contact's details and short facts only. What the visitor wrote lives only in the
 * lead's conversation in Communications, never here. The server integration test parses the real database output
 * with these same schemas, so the stored JSON cannot change on one side alone.
 */
export const leadKinds = ["demo_request", "consultation", "contact", "trial_signup", "newsletter", "savings_model", "county_report"] as const;
export const leadSources = ["carebase", "intel", "advisors"] as const;
export const leadStatuses = ["new", "contacted", "qualified", "won", "lost", "spam"] as const;
export type LeadKind = (typeof leadKinds)[number];
export type LeadSource = (typeof leadSources)[number];
export type LeadStatus = (typeof leadStatuses)[number];

export const leadKindLabels: Record<LeadKind, string> = {
  demo_request: "Demo request", consultation: "Consultation request", contact: "Contact request", trial_signup: "Trial sign-up",
  newsletter: "Newsletter sign-up", savings_model: "Savings calculator", county_report: "County report",
};
export const leadSourceLabels: Record<LeadSource, string> = { carebase: "CareBase", intel: "Intel", advisors: "Healthcare Advisors" };
export const leadStatusLabels: Record<LeadStatus, string> = {
  new: "New", contacted: "Contacted", qualified: "Qualified", won: "Won", lost: "Lost", spam: "Spam",
};

/**
 * A lead's address, exactly as the Hub's intake and its table check it (20261103120000_lead_desk.sql): lowercase letters,
 * digits and . _ ' + - in dot-separated parts before one @, and dot-separated labels of letters, digits and hyphens
 * after it. Nothing that means something in a URL or a mailto: link (? & # % / \ , ; : = and the like).
 */
export const leadEmailPattern = /^[a-z0-9_'+-]+(\.[a-z0-9_'+-]+)*@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

const instant = z.string().min(10).max(64);
const optional = z.string().nullable();
/**
 * What Google Ads reported for a lead's Google ad click (20261210230000_lead_ad_clicks.sql): the ad group and keyword behind it, and
 * what that keyword had that day in clicks and cost; or `found: false` while Google has no record of the click yet. Absent before that
 * migration, and null for a lead that came from no Google ad or is not looked up yet.
 */
export const adClickSchema = z.object({
  found: z.boolean(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), readAt: instant.optional(),
  campaign: optional.optional(), adGroup: optional.optional(), keyword: optional.optional(), matchType: optional.optional(), device: optional.optional(),
  keywordClicks: z.number().int().nonnegative().nullable().optional(), keywordCostCents: z.number().int().nonnegative().nullable().optional(),
});
export type AdClick = z.infer<typeof adClickSchema>;
export const leadSchema = z.object({
  id: z.uuid(),
  source: z.enum(leadSources),
  kind: z.enum(leadKinds),
  externalId: z.string().min(1).max(100),
  /** A probe from the AI team's end-to-end form check. Never a real person. */
  test: z.boolean(),
  occurredAt: instant,
  receivedAt: instant,
  contact: z.object({ name: optional, email: z.string().min(3).max(320).regex(leadEmailPattern), phone: optional, organization: optional, role: optional }),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  attribution: z.object({
    utmSource: optional, utmMedium: optional, utmCampaign: optional, utmTerm: optional, utmContent: optional,
    referrerHost: optional, landingPath: optional, firstSeenAt: instant.nullable(),
  }),
  /** Which ad platforms' click ids the lead carries (never the ids): gclid for Google, fbclid for Meta, liFatId for LinkedIn. */
  clickIds: z.array(z.enum(["gclid", "fbclid", "liFatId"])).optional(),
  adClick: adClickSchema.nullable().optional(),
  productId: z.uuid().nullable(),
  conversation: z.object({ id: z.uuid(), reference: z.string().regex(/^CM-\d+$/), status: z.enum(["new", "open", "waiting", "closed"]) }).nullable(),
  status: z.enum(leadStatuses),
  createdAt: instant,
  /** Handed back untouched with a status change so the database can refuse a stale one. */
  updatedAt: instant,
});
export const leadPageSchema = z.object({
  items: z.array(leadSchema), total: z.number().int().nonnegative(), offset: z.number().int().nonnegative(), limit: z.number().int().positive(),
  /** The deepest offset hub.list_leads serves. The screen reads it from each page and stops paging there. */
  maxOffset: z.number().int().nonnegative(),
});
export type Lead = z.infer<typeof leadSchema>;
export type LeadPage = z.infer<typeof leadPageSchema>;

/** Where the person came from, in a few words: the campaign first, then the site that sent them and the page they landed on. */
export function attributionSummary(attribution: Lead["attribution"]): string {
  const campaign = [attribution.utmSource, attribution.utmMedium].filter(Boolean).join(" / ");
  const parts = [
    campaign ? `${campaign}${attribution.utmCampaign ? ` (${attribution.utmCampaign})` : ""}` : attribution.utmCampaign ?? "",
    attribution.referrerHost ? `from ${attribution.referrerHost}` : "",
    attribution.landingPath ? `landed on ${attribution.landingPath}` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Direct or not recorded";
}

const paidMedium = (medium: string | null) => /^(cpc|ppc|paid|paidsearch|paid_search|paid-search|paid_social|paidsocial|cpm|display)$/i.test(medium ?? "");
const assistants: [RegExp, string][] = [
  [/(^|\.)(chatgpt\.com|chat\.openai\.com)$/i, "ChatGPT"], [/(^|\.)perplexity\.ai$/i, "Perplexity"], [/(^|\.)claude\.ai$/i, "Claude"],
  [/(^|\.)gemini\.google\.com$/i, "Gemini"], [/(^|\.)copilot\.microsoft\.com$/i, "Microsoft Copilot"],
];
const searchEngines: [RegExp, string][] = [
  [/(^|\.)google\.[a-z.]+$/i, "Google search"], [/(^|\.)bing\.com$/i, "Bing search"], [/(^|\.)duckduckgo\.com$/i, "DuckDuckGo search"],
  [/(^|\.)yahoo\.com$/i, "Yahoo search"], [/(^|\.)ecosia\.org$/i, "Ecosia search"],
];
const social: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn", x: "X", twitter: "X", youtube: "YouTube" };
const named = (value: string | null, list: [RegExp, string][]) => (value ? list.find(([pattern]) => pattern.test(value))?.[1] ?? null : null);
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** What a Google ad click cost, from the keyword's day: exact when it was the keyword's only click that day, else the day's average. */
export function adCost(ad: AdClick): string | null {
  const clicks = ad.keywordClicks ?? null, cents = ad.keywordCostCents ?? null;
  if (clicks === null || cents === null || clicks < 1) return null;
  return clicks === 1 ? `${money(cents)} for this click` : `about ${money(Math.round(cents / clicks))} a click (${clicks} clicks on this keyword that day, ${money(cents)})`;
}

/**
 * How the person found the website, in plain words (owner, 2026-12-10: "I want to see all that detail on the people requested info on my
 * dashboard"): `channel` is where they came from (a Google search ad, ChatGPT, Google search that was not an ad, a link on another
 * site); `detail` what else is known: for a Google ad the keyword, ad group and cost Google Ads reported (adClick), else the campaign
 * the link was tagged with; and the page they landed on. Only what the lead recorded: nothing is guessed.
 */
export function howFound(lead: Pick<Lead, "attribution" | "clickIds" | "adClick">): { channel: string; detail: string[] } {
  const { utmSource, utmMedium, utmCampaign, referrerHost, landingPath } = lead.attribution;
  const source = (utmSource ?? "").toLowerCase();
  const clicks = lead.clickIds ?? [];
  const ad = lead.adClick ?? null;
  const landed = landingPath ? [`landed on ${landingPath}`] : [];
  const tagged = utmCampaign ? [`campaign ${utmCampaign}`] : [];
  if (clicks.includes("gclid") || (/^(google|adwords)$/.test(source) && paidMedium(utmMedium))) {
    if (ad?.found) {
      const cost = adCost(ad);
      return { channel: "Google search ad", detail: [
        ad.keyword ? `keyword "${ad.keyword}"` : "no keyword (Google matched the ad itself)",
        ...(ad.adGroup ? [`ad group ${ad.adGroup}`] : []), ...(cost ? [cost] : []), ...landed] };
    }
    const pending = clicks.includes("gclid") ? [ad?.found === false ? "Google Ads has no record of the click yet" : "keyword not read from Google Ads yet"] : [];
    return { channel: "Google search ad", detail: [...tagged, ...pending, ...landed] };
  }
  if (clicks.includes("fbclid") || (/^(facebook|instagram|meta|fb|ig)$/.test(source) && paidMedium(utmMedium))) return { channel: "Facebook or Instagram ad", detail: [...tagged, ...landed] };
  if (clicks.includes("liFatId") || (source === "linkedin" && paidMedium(utmMedium))) return { channel: "LinkedIn ad", detail: [...tagged, ...landed] };
  const assistant = named(utmSource, assistants) ?? named(referrerHost, assistants);
  if (assistant) return { channel: assistant, detail: landed };
  if (/^(email|e-mail)$/i.test(utmMedium ?? "") || /^(instantly|email|newsletter)$/.test(source)) return { channel: "An email", detail: [...tagged, ...landed] };
  if (social[source]) return { channel: social[source], detail: [...tagged, ...landed] };
  const engine = named(referrerHost, searchEngines);
  if (engine && !utmSource) return { channel: `${engine} (not an ad)`, detail: landed };
  if (utmSource) return { channel: `${utmSource}${utmMedium ? ` (${utmMedium})` : ""}`, detail: [...tagged, ...(referrerHost ? [`from ${referrerHost}`] : []), ...landed] };
  if (referrerHost) return { channel: `A link on ${referrerHost}`, detail: landed };
  return { channel: "No source recorded", detail: ["typed the address, a bookmark, or an app that hides where it came from", ...landed] };
}

/** How long the person was on the website before they asked, from their first visit; null when the first visit was not recorded. */
export function timeBeforeAsking(lead: Pick<Lead, "attribution" | "occurredAt">): string | null {
  const first = Date.parse(lead.attribution.firstSeenAt ?? ""), asked = Date.parse(lead.occurredAt);
  if (!Number.isFinite(first) || !Number.isFinite(asked) || asked < first) return null;
  const seconds = Math.round((asked - first) / 1000);
  const unit = (value: number, word: string) => `${value} ${word}${value === 1 ? "" : "s"}`;
  if (seconds < 60) return unit(seconds, "second");
  if (seconds < 3600) return unit(Math.round(seconds / 60), "minute");
  if (seconds < 172800) return unit(Math.round(seconds / 3600), "hour");
  return unit(Math.round(seconds / 86400), "day");
}

/** What the person asked for, in words: the kind, then its facts (a county report's county and state). */
export function askedFor(lead: Pick<Lead, "kind" | "details">): string {
  const { county, state, ...rest } = lead.details;
  const place = [county, state].filter(value => typeof value === "string" && value).join(", ");
  const facts = Object.entries(rest).map(([key, value]) => `${detailLabel(key)}: ${detailValue(value)}`);
  return [leadKindLabels[lead.kind], ...(place ? [place] : []), ...facts].join(" · ");
}

/** A detail key as words: facilityCount → "Facility count", the way the conversation's message lists it. */
export function detailLabel(key: string): string {
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export function detailValue(value: string | number | boolean): string {
  return typeof value === "boolean" ? (value ? "Yes" : "No") : String(value);
}
