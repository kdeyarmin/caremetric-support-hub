// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LinkedInConnect, LinkedInConnectCallback } from "./LinkedInConnect";
import { renewalText } from "./linkedinConnectClient";
import { SettingsApiError } from "./settingsClient";
import type { LinkedInConnectClient } from "./linkedinConnectClient";
import type { SocialConnection } from "./socialConnectionsClient";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const version = "2026-11-11T05:00:00.000001+00:00";
const connection = (secrets: Record<string, boolean> = {}, renewal = { page: null as string | null, ads: null as string | null }): SocialConnection => ({
  provider: "linkedin", revision: "00000000-0000-4000-8000-000000000000", renewal,
  fields: { organizationId: { value: "147049306", changedAt: version }, adAccountId: { value: "561614589", changedAt: version },
    clientId: { value: "86afnday0pmfh3", changedAt: version }, adsClientId: { value: "86ln76q8pfrvlr", changedAt: version } },
  secrets: { token: true, refreshToken: true, clientSecret: true, adsToken: true, adsRefreshToken: true, adsClientSecret: false, memberToken: false, ...secrets },
});
const fields = (over: Record<string, string> = {}) => ({ organizationId: "147049306", adAccountId: "561614589", clientId: "86afnday0pmfh3", adsClientId: "86ln76q8pfrvlr", ...over });
const client = () => ({
  start: vi.fn<LinkedInConnectClient["start"]>(async () => ({ url: "https://www.linkedin.com/oauth/v2/authorization?client_id=x" })),
  finish: vi.fn<LinkedInConnectClient["finish"]>(async app => ({ connected: true as const, app, renewsUntil: "2027-12-19T16:00:00.000Z",
    check: { ok: true, message: "Page read access verified." } })),
});

it("tracks the yearly sign-in, warns within a month, and says when a hand-pasted token can't be tracked", () => {
  const now = Date.parse("2026-12-19T04:00:00Z");
  expect(renewalText("2027-12-19T16:00:00Z", true, now)).toEqual({ warn: false, text: expect.stringContaining("Renews on its own until Dec 19, 2027") });
  expect(renewalText("2027-01-10T16:00:00Z", true, now)).toEqual({ warn: true, text: expect.stringContaining("runs out on Jan 10, 2027") });
  expect(renewalText("2026-12-01T04:00:00Z", true, now).text).toContain("ran out");
  expect(renewalText(null, true, now).text).toContain("Choose Connect LinkedIn once");
  expect(renewalText(null, false, now).text).toBe("Not connected.");
});

it("sends the owner to LinkedIn for an app that is ready, and names what a missing app still needs", async () => {
  const api = client(); const go = vi.fn();
  render(<LinkedInConnect connection={connection()} fields={fields()} editable busy={false} client={api} go={go} />);
  const page = screen.getByRole("button", { name: "Connect LinkedIn Company Page" }) as HTMLButtonElement;
  const ads = screen.getByRole("button", { name: "Connect LinkedIn Advertising" }) as HTMLButtonElement;
  expect(page.disabled).toBe(false);
  expect(ads.disabled).toBe(true);
  expect(screen.getByText("Save the advertising app’s client secret below first.")).toBeTruthy();
  fireEvent.click(page);
  await waitFor(() => expect(go).toHaveBeenCalledWith("https://www.linkedin.com/oauth/v2/authorization?client_id=x"));
  expect(api.start).toHaveBeenCalledWith("page");
});

it("waits for an unsaved client ID and shows why a start was refused", async () => {
  render(<LinkedInConnect connection={connection()} fields={fields({ clientId: "changed1234" })} editable busy={false} client={client()} go={vi.fn()} />);
  expect((screen.getByRole("button", { name: "Connect LinkedIn Company Page" }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText("Save the client ID below first.")).toBeTruthy();
  cleanup();
  const api = client();
  api.start.mockRejectedValueOnce(new SettingsApiError(409, "Save the LinkedIn Company Page app’s client secret below first (its Auth tab)."));
  render(<LinkedInConnect connection={connection()} fields={fields()} editable busy={false} client={api} go={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Connect LinkedIn Company Page" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
});

it("finishes once with LinkedIn's code, says until when it renews, and removes the code from the address", async () => {
  const api = client();
  window.history.replaceState(null, "", "/admin/linkedin/callback?app=page&code=abc&state=xyz");
  render(<LinkedInConnectCallback client={api} search="?app=page&code=abc&state=xyz" />);
  expect(await screen.findByText(/Company Page is connected with every permission the Hub needs\. It renews on its own until Dec 19, 2027/)).toBeTruthy();
  expect(api.finish).toHaveBeenCalledTimes(1);
  expect(api.finish).toHaveBeenCalledWith("page", "abc", "xyz");
  expect(window.location.search).toBe("");
});

it("says a cancelled sign-in changed nothing and shows a refused connection's reason", async () => {
  const api = client();
  render(<LinkedInConnectCallback client={api} search="?app=page&error=user_cancelled_authorize" />);
  expect(await screen.findByText(/cancelled\. Nothing was changed/)).toBeTruthy();
  expect(api.finish).not.toHaveBeenCalled();
  cleanup();
  api.finish.mockRejectedValueOnce(new SettingsApiError(409, "LinkedIn did not grant rw_organization_admin, which the Hub needs, so nothing was saved."));
  render(<LinkedInConnectCallback client={api} search="?app=ads&code=abc&state=xyz" />);
  expect(await screen.findByText(/did not grant rw_organization_admin/)).toBeTruthy();
});
