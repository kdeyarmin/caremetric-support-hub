// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { RecentLeads, recentLeadCount } from "./RecentLeads";
import { LeadsApiError } from "./leadsClient";
import type { LeadsClient } from "./leadsClient";
import type { Lead, LeadPage } from "./leadsProtocol";

// DOM tests inject every data client; initialize the app's ordinary explicit preview configuration.
vi.hoisted(() => { vi.stubEnv("VITE_DEMO_MODE", "true"); });
afterEach(cleanup);

const noAttribution = { utmSource: null, utmMedium: null, utmCampaign: null, utmTerm: null, utmContent: null, referrerHost: null, landingPath: null, firstSeenAt: null };
// December 9, 2026's first county report request, with a made-up contact.
const fromAd: Lead = {
  id: "11111111-1111-4111-8111-111111111111", source: "intel", kind: "county_report", externalId: "intel-41", test: false,
  occurredAt: "2026-12-09T22:37:49.008Z", receivedAt: "2026-12-09T22:37:49.500Z",
  contact: { name: null, email: "pat@agency.example", phone: "(336) 555-0101", organization: "Example Home Health", role: null },
  details: { state: "NC", county: "Alamance County" },
  attribution: { ...noAttribution, utmSource: "google", utmMedium: "cpc", utmCampaign: "search-market-data", referrerHost: "www.google.com",
    landingPath: "/county-report", firstSeenAt: "2026-12-09T22:37:07.301Z" },
  clickIds: ["gclid"],
  adClick: { found: true, day: "2026-12-09", campaign: "CareMetric Intel search: all five kinds", adGroup: "Market data (all five kinds)",
    keyword: "home health market share", matchType: "PHRASE", device: "DESKTOP", keywordClicks: 1, keywordCostCents: 651, readAt: "2026-12-10T05:30:00.000Z" },
  productId: null,
  conversation: { id: "22222222-2222-4222-8222-222222222222", reference: "CM-2001", status: "waiting" },
  status: "new", createdAt: "2026-12-09T22:37:49.500Z", updatedAt: "2026-12-09T22:37:49.500Z",
};
const fromChat: Lead = {
  ...fromAd, id: "33333333-3333-4333-8333-333333333333", externalId: "intel-42",
  contact: { name: "Sam Reader", email: "sam@reader.example", phone: null, organization: null, role: null },
  details: { state: "MO", county: "Washington County" },
  attribution: { ...noAttribution, utmSource: "chatgpt.com", landingPath: "/" }, clickIds: [], adClick: null, conversation: null,
};
const page = (items: Lead[]): LeadPage => ({ items, total: items.length, offset: 0, limit: recentLeadCount, maxOffset: 10000 });
const client = (list: LeadsClient["list"]): LeadsClient => ({ list, setStatus: vi.fn() });
const entry = (text: string) => screen.getByText(text).closest("li") as HTMLElement;

describe("people who asked for information, on the dashboard", () => {
  it("shows the newest leads, tests left out, with how each found the website and how long they were on it first", async () => {
    const list = vi.fn(async () => page([fromAd, fromChat]));
    render(<MemoryRouter><RecentLeads client={client(list)} /></MemoryRouter>);
    await screen.findByText("Example Home Health");
    expect(list).toHaveBeenCalledWith({ kind: null, source: null, includeTest: false, offset: 0, limit: recentLeadCount }, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(screen.getByRole("link", { name: "All leads" }).getAttribute("href")).toBe("/admin/leads");

    const ad = entry("Example Home Health");
    expect(within(ad).getByText("Intel · County report · Alamance County, NC")).toBeTruthy();
    expect(within(ad).getByText("Google search ad")).toBeTruthy();
    expect(within(ad).getByText(/keyword "home health market share" · ad group Market data \(all five kinds\) · \$6\.51 for this click · landed on \/county-report/)).toBeTruthy();
    expect(within(ad).getByText("42 seconds")).toBeTruthy();
    expect(within(ad).getByRole("link", { name: "pat@agency.example" }).getAttribute("href")).toBe("mailto:pat@agency.example");
    expect(within(ad).getByText(/\(336\) 555-0101/)).toBeTruthy();
    expect(within(ad).getByRole("link", { name: "CM-2001 (waiting)" }).getAttribute("href")).toBe("/communications?search=CM-2001&status=all");

    const chat = entry("Sam Reader");
    expect(within(chat).getByText("ChatGPT")).toBeTruthy();
    expect(within(chat).getByText("First visit not recorded")).toBeTruthy();
    expect(within(chat).getByText("None")).toBeTruthy();
  });

  it("says when no one has asked yet", async () => {
    render(<RecentLeads client={client(vi.fn(async () => page([])))} />);
    expect(await screen.findByText(/No one has asked yet/)).toBeTruthy();
  });

  it("shows a read failure and reads again on Retry", async () => {
    const list = vi.fn<LeadsClient["list"]>().mockRejectedValueOnce(new LeadsApiError(502, "upstream")).mockResolvedValue(page([fromChat]));
    render(<RecentLeads client={client(list)} />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Sam Reader")).toBeTruthy());
    expect(list).toHaveBeenCalledTimes(2);
  });
});
