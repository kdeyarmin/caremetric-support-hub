// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { MicrosoftAdsCallback, MicrosoftAdsConnection } from "./MicrosoftAdsConnection";
import { SettingsApiError } from "./settingsClient";
import type { MicrosoftAdsClient, MicrosoftAdsStatus } from "./microsoftAdsClient";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });
const status: MicrosoftAdsStatus = { available: true, redirectUri: "https://hub.example.test/admin/microsoft-ads/callback", clientId: "11111111-2222-4333-8444-555555555555",
  customerId: "255204751", connected: false, connectedAt: null, rotatedAt: null, clientSecret: false };
const client = (over: Partial<MicrosoftAdsStatus> = {}) => ({
  status: vi.fn<MicrosoftAdsClient["status"]>(async () => ({ ...status, ...over })),
  start: vi.fn<MicrosoftAdsClient["start"]>(async () => ({ url: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1" })),
  finish: vi.fn<MicrosoftAdsClient["finish"]>(async () => ({ connected: true as const })),
  disconnect: vi.fn<MicrosoftAdsClient["disconnect"]>(async () => ({ connected: false as const })),
});

it("shows the redirect address, masks the developer token and sends the owner to Microsoft's sign-in", async () => {
  const api = client(); const go = vi.fn();
  render(<MicrosoftAdsConnection client={api} go={go} />);
  expect(await screen.findByText(status.redirectUri)).toBeTruthy();
  const token = screen.getByLabelText("Developer token") as HTMLInputElement;
  expect(token.type).toBe("password");
  const connect = screen.getByRole("button", { name: "Connect" }) as HTMLButtonElement;
  expect(connect.disabled).toBe(true);
  fireEvent.change(token, { target: { value: "test-only-developer-token" } });
  fireEvent.click(connect);
  await waitFor(() => expect(go).toHaveBeenCalledWith("https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1"));
  expect(api.start).toHaveBeenCalledWith("test-only-developer-token");
  expect(token.value).toBe("");
  expect(localStorage.length).toBe(0); expect(sessionStorage.length).toBe(0);
});

it("waits for the client ID, reconnects with the saved token, disconnects, and says why a start was refused", async () => {
  render(<MicrosoftAdsConnection client={client({ clientId: null })} go={vi.fn()} />);
  expect(((await screen.findByRole("button", { name: "Connect" })) as HTMLButtonElement).disabled).toBe(true);
  cleanup();
  const api = client({ connected: true, connectedAt: "2026-12-18T22:00:00Z" });
  api.start.mockRejectedValueOnce(new SettingsApiError(409, "Enter the Microsoft Advertising customer ID in Settings → Paid ads first."));
  render(<MicrosoftAdsConnection client={api} go={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Reconnect" }));
  expect(await screen.findByText(/customer ID in Settings/)).toBeTruthy();
  expect(api.start).toHaveBeenCalledWith("");
  fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
  await waitFor(() => expect(api.disconnect).toHaveBeenCalled());
});

it("finishes once with Microsoft's code and state, and removes them from the address", async () => {
  const api = client();
  window.history.replaceState(null, "", "/admin/microsoft-ads/callback?code=abc&state=xyz");
  render(<MicrosoftAdsCallback client={api} search="?code=abc&state=xyz" />);
  expect(await screen.findByText(/Microsoft Advertising is connected/)).toBeTruthy();
  expect(api.finish).toHaveBeenCalledTimes(1);
  expect(api.finish).toHaveBeenCalledWith("abc", "xyz");
  expect(window.location.search).toBe("");
});

it("says a cancelled sign-in changed nothing", async () => {
  const api = client();
  render(<MicrosoftAdsCallback client={api} search="?error=access_denied&state=xyz" />);
  expect(await screen.findByText(/cancelled\. Nothing was changed/)).toBeTruthy();
  expect(api.finish).not.toHaveBeenCalled();
});
