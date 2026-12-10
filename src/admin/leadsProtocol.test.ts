import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adCost, askedFor, howFound, leadEmailPattern, leadSchema, timeBeforeAsking } from "./leadsProtocol";

const migration = readFileSync(new URL("../../supabase/migrations/20261103120000_lead_desk.sql", import.meta.url), "utf8");
/** A SQL string literal's text: '' is one quote. */
const sqlText = (literal: string) => literal.replace(/''/g, "'");

describe("lead protocol and the database", () => {
  it("checks an address with exactly the pattern the intake and the table use", () => {
    const intake = migration.match(/v_email !~ '((?:[^']|'')+)'/);
    const table = migration.match(/and contact_email ~ '((?:[^']|'')+)'/);
    expect(intake && sqlText(intake[1])).toBe(leadEmailPattern.source);
    expect(table && sqlText(table[1])).toBe(leadEmailPattern.source);
  });

  it("reports the deepest page hub.list_leads serves, the same ceiling it enforces", () => {
    const list = migration.slice(migration.indexOf("create function hub.list_leads("), migration.indexOf("create function hub.update_lead_status("));
    expect(list).toMatch(/v_max_offset constant integer := 10000;/);
    expect(list).toContain("p_offset > v_max_offset");
    expect(list).toContain("'maxOffset', v_max_offset");
    expect(list).not.toMatch(/p_offset > \d/);
  });

  it("accepts the punctuation real addresses use and nothing that means something in a mailto: link", () => {
    for (const address of ["jordan.rivera@sunrise.example", "o'brien.ops+leads_2026@mail-1.example.co.uk", "a1@b2.io"]) {
      expect(leadEmailPattern.test(address), address).toBe(true);
    }
    for (const address of [
      "jordan@example.org?bcc=other%40example.net", "jordan&co@example.org", "jordan#1@example.org", "jordan%40ops@example.org",
      "jordan/ops@example.org", "jordan\\ops@example.org", "jordan@example.org,other@example.net", "jordan@example.org;other@example.net",
      "jordan=ops@example.org", "jordan@example.org:25", "\"jordan rivera\"@example.org", "Jordan@example.org", "jordan@[192.0.2.1]",
      "jordan..rivera@example.org", ".jordan@example.org", "jordan@localhost", "jordan@example..org", "jordán@example.org",
    ]) {
      expect(leadEmailPattern.test(address), address).toBe(false);
    }
    const lead = leadSchema.shape.contact;
    expect(lead.safeParse({ name: null, email: "jordan@example.org?bcc=x%40y.z", phone: null, organization: null, role: null }).success).toBe(false);
    expect(lead.safeParse({ name: null, email: "jordan@example.org", phone: null, organization: null, role: null }).success).toBe(true);
  });
});

// How each lead found the website, in plain words (owner, 2026-12-10). The cases are December 9, 2026's four county report requests.
const none = { utmSource: null, utmMedium: null, utmCampaign: null, utmTerm: null, utmContent: null, referrerHost: null, landingPath: null, firstSeenAt: null };
const googleAd = { ...none, utmSource: "google", utmMedium: "cpc", utmCampaign: "search-market-data", referrerHost: "www.google.com", landingPath: "/county-report",
  firstSeenAt: "2026-12-09T22:37:07.301Z" };
const marketData = { found: true, day: "2026-12-09", campaign: "CareMetric Intel search: all five kinds", adGroup: "Market data (all five kinds)",
  keyword: "home health market share", matchType: "PHRASE", device: "DESKTOP", keywordClicks: 2, keywordCostCents: 1344, readAt: "2026-12-10T05:30:00.000Z" };

describe("how a lead found the website", () => {
  it("names a Google ad's keyword, ad group and cost once Google Ads reported them", () => {
    expect(howFound({ attribution: googleAd, clickIds: ["gclid"], adClick: marketData })).toEqual({ channel: "Google search ad", detail: [
      'keyword "home health market share"', "ad group Market data (all five kinds)", "about $6.72 a click (2 clicks on this keyword that day, $13.44)", "landed on /county-report"] });
    expect(howFound({ attribution: { ...googleAd, utmCampaign: "search-hospice" }, clickIds: ["gclid"],
      adClick: { ...marketData, adGroup: "Hospice", keyword: "hospice marketing", keywordClicks: 1, keywordCostCents: 651 } }).detail)
      .toEqual(['keyword "hospice marketing"', "ad group Hospice", "$6.51 for this click", "landed on /county-report"]);
    // Before Google Ads is read, and while it has no record of the click, the tagged campaign is all there is.
    expect(howFound({ attribution: googleAd, clickIds: ["gclid"], adClick: null }).detail)
      .toEqual(["campaign search-market-data", "keyword not read from Google Ads yet", "landed on /county-report"]);
    expect(howFound({ attribution: googleAd, clickIds: ["gclid"], adClick: { found: false, day: "2026-12-09" } }).detail)
      .toEqual(["campaign search-market-data", "Google Ads has no record of the click yet", "landed on /county-report"]);
    // A server without the lookup sends neither field; the tags alone still say it was a Google ad.
    expect(howFound({ attribution: googleAd }).channel).toBe("Google search ad");
    expect(adCost({ found: true, day: "2026-12-09", keywordClicks: 0, keywordCostCents: 0 })).toBeNull();
    expect(adCost({ found: true, day: "2026-12-09" })).toBeNull();
  });

  it("says where any other visitor came from, and nothing it does not know", () => {
    expect(howFound({ attribution: { ...none, utmSource: "chatgpt.com", landingPath: "/" } })).toEqual({ channel: "ChatGPT", detail: ["landed on /"] });
    expect(howFound({ attribution: { ...none, referrerHost: "www.perplexity.ai" } }).channel).toBe("Perplexity");
    expect(howFound({ attribution: { ...none, referrerHost: "www.google.com", landingPath: "/markets/pa" } }))
      .toEqual({ channel: "Google search (not an ad)", detail: ["landed on /markets/pa"] });
    expect(howFound({ attribution: { ...none, referrerHost: "www.bing.com" } }).channel).toBe("Bing search (not an ad)");
    expect(howFound({ attribution: none, clickIds: ["fbclid"] }).channel).toBe("Facebook or Instagram ad");
    expect(howFound({ attribution: { ...none, utmSource: "linkedin", utmMedium: "social" } }).channel).toBe("LinkedIn");
    expect(howFound({ attribution: { ...none, utmSource: "instantly", utmMedium: "email", utmCampaign: "pa-snf" } }))
      .toEqual({ channel: "An email", detail: ["campaign pa-snf"] });
    expect(howFound({ attribution: { ...none, referrerHost: "www.pahomecare.org" } }).channel).toBe("A link on www.pahomecare.org");
    expect(howFound({ attribution: { ...none, utmSource: "partner", utmMedium: "referral" } }).channel).toBe("partner (referral)");
    expect(howFound({ attribution: none })).toEqual({ channel: "No source recorded", detail: ["typed the address, a bookmark, or an app that hides where it came from"] });
  });

  it("says how long the person was on the site before asking, and what they asked for", () => {
    expect(timeBeforeAsking({ attribution: googleAd, occurredAt: "2026-12-09T22:37:49.008Z" })).toBe("42 seconds");
    expect(timeBeforeAsking({ attribution: { ...googleAd, firstSeenAt: "2026-12-10T04:51:49.488Z" }, occurredAt: "2026-12-10T04:56:40.217Z" })).toBe("5 minutes");
    expect(timeBeforeAsking({ attribution: { ...googleAd, firstSeenAt: "2026-12-01T12:00:00Z" }, occurredAt: "2026-12-09T12:00:00Z" })).toBe("8 days");
    expect(timeBeforeAsking({ attribution: none, occurredAt: "2026-12-09T22:37:49.008Z" })).toBeNull();
    expect(askedFor({ kind: "county_report", details: { state: "NC", county: "Alamance County" } })).toBe("County report · Alamance County, NC");
    expect(askedFor({ kind: "demo_request", details: { facilityCount: 2 } })).toBe("Demo request · Facility count: 2");
  });

  it("reads a lead from a server with or without the Google Ads lookup", () => {
    const base = { id: "11111111-1111-4111-8111-111111111111", source: "intel", kind: "county_report", externalId: "x-1", test: false,
      occurredAt: "2026-12-09T22:37:49.008Z", receivedAt: "2026-12-09T22:37:49.500Z",
      contact: { name: null, email: "pat@agency.example", phone: null, organization: null, role: null }, details: {}, attribution: googleAd,
      productId: null, conversation: null, status: "new", createdAt: "2026-12-09T22:37:49.500Z", updatedAt: "2026-12-09T22:37:49.500Z" };
    expect(leadSchema.safeParse(base).success).toBe(true);
    expect(leadSchema.safeParse({ ...base, clickIds: ["gclid"], adClick: marketData }).success).toBe(true);
    expect(leadSchema.safeParse({ ...base, clickIds: ["gclid"], adClick: { found: false, day: "2026-12-09", readAt: "2026-12-10T05:30:00+00:00" } }).success).toBe(true);
    expect(leadSchema.safeParse({ ...base, clickIds: ["wbraid"] }).success).toBe(false);
  });
});
