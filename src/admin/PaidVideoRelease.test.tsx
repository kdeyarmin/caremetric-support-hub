// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaidVideoRelease } from "./PaidVideoRelease";
import type { PaidVideoClient, PaidVideoState } from "./paidVideoClient";
import { TeamApiError } from "./teamClient";

vi.hoisted(() => { vi.stubEnv("VITE_DEMO_MODE", "true"); });
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const assetId = "11111111-1111-4111-8111-111111111111", prepareId = "22222222-2222-4222-8222-222222222222", activationId = "33333333-3333-4333-8333-333333333333";
const state: PaidVideoState = { template: { identity: "561614589:147049306", sha256: "a".repeat(64), link: "https://www.caremetricintel.com/", cta: "SIGN_UP", title: "Approved headline", message: "Approved all-markets copy" },
  settingsReady: true, assets: [{ id: assetId, label: "Final flagship", sha256: "a".repeat(64), durationSeconds: 133, url: "/api/creative/a/synthetic.mp4" }], release: null };
const receipt = { campaignGroupId: "701", campaignId: "702", creativeId: "703", videoId: "urn:li:video:synthetic", postId: "urn:li:share:7100000000000000001",
  prepared: true, launched: false, review: null, providerServing: false, deliveryObserved: false as const, checkedAt: "2026-12-02T15:00:00Z" };
function harness() {
  let current = structuredClone(state);
  const client = {
    state: vi.fn(async () => structuredClone(current)),
    request: vi.fn(async (input: { assetId: string; startAt: string; requestKey: string }) => {
      current.release = { bindingHash: "b".repeat(64), id: "44444444-4444-4444-8444-444444444444", createdAt: "2026-12-02T12:00:00Z",
        binding: { ...current.template, assetId: input.assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" },
        prepare: { id: prepareId, status: "proposed", result: null, decidedAt: null }, activation: null, draftReceipt: null, launchReceipt: null };
      return { id: current.release.id, actionId: prepareId, already: false };
    }),
    decide: vi.fn(async (input: { actionId: string; decision: "approve" | "reject"; note?: string }) => {
      const release = current.release!;
      if (input.actionId === prepareId) {
        release.prepare.status = "executed"; release.draftReceipt = receipt;
        release.activation = { id: activationId, status: "proposed", result: null, decidedAt: null };
      } else { release.activation!.status = "executed"; release.launchReceipt = { ...receipt, launched: true, review: "PENDING" }; }
      return { id: input.actionId, kind: "social.intel_paid_video", status: "executed", decided: true };
    }),
    review: vi.fn(async () => ({ id: prepareId, status: "proposed" as const })),
  } satisfies PaidVideoClient;
  return { client, change: (over: Partial<PaidVideoState>) => { current = { ...current, ...over }; } };
}
describe("paid release review", () => {
  it("makes preparation and activation separate ordinary owner decisions", async () => {
    const h = harness(); render(<PaidVideoRelease client={h.client} />);
    expect(h.client.state).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByText("Approved all-markets copy")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Propose exact flight" }));
    expect(await screen.findByRole("button", { name: "Approve draft preparation" })).toBeTruthy();
    expect(h.client.decide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Approve draft preparation" }));
    expect(await screen.findByRole("button", { name: "Approve activation — $100 total" })).toBeTruthy();
    expect(h.client.decide).toHaveBeenCalledTimes(1);
    expect(h.client.decide.mock.calls[0][0]).toMatchObject({ actionId: prepareId, bindingHash: "b".repeat(64), decision: "approve" });
    fireEvent.click(screen.getByRole("button", { name: "Approve activation — $100 total" }));
    await waitFor(() => expect(h.client.decide).toHaveBeenCalledTimes(2));
    expect(h.client.decide.mock.calls[1][0]).toMatchObject({ actionId: activationId, bindingHash: "b".repeat(64), decision: "approve" });
    expect(await screen.findByText(/LinkedIn review: PENDING/)).toBeTruthy();
    expect(screen.getByText(/Delivery and spend have not yet been observed/)).toBeTruthy();
  });
  it.each([true, false])("respects settingsReady=%s when reviewing a refused group write", async (settingsReady) => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    const refusal = { error: "linkedin_permission", linkedin: { method: "POST", status: 403, resource: "adCampaignGroups" } };
    h.change({ settingsReady, release: { bindingHash: "b".repeat(64), id: prepareId, binding, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
      prepare: { id: prepareId, status: "failed", result: refusal, decidedAt: binding.startAt } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByText("LinkedIn refused draft campaign group creation (HTTP 403).")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open LinkedIn Developer Portal" })).toHaveProperty("href", "https://www.linkedin.com/developers/apps");
    expect(screen.queryByRole("button", { name: "Return failed step for review" })).toBeNull();
    expect(h.client.review).not.toHaveBeenCalled();
    const reviewButton = screen.getByRole("button", { name: "Review same flight after restoring access" }) as HTMLButtonElement;
    expect(reviewButton.disabled).toBe(!settingsReady);
    fireEvent.click(reviewButton);
    if (!settingsReady) {
      expect(h.client.review).not.toHaveBeenCalled();
      return;
    }
    await waitFor(() => expect(h.client.review).toHaveBeenCalledWith({ releaseId: prepareId, actionId: prepareId }));
    expect(h.client.decide).not.toHaveBeenCalled();
  });
  it("explains an elapsed start and proposes new dates before any approval", async () => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ release: { bindingHash: "b".repeat(64), id: prepareId, binding, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
      prepare: { id: prepareId, status: "failed", decidedAt: binding.startAt,
        result: { error: "linkedin_invalid_request", linkedin: { method: "POST", status: 400, resource: "adCampaignGroups",
          errorCode: "DATE_TOO_EARLY", fieldErrors: [{ code: "DATE_TOO_EARLY", fieldPath: "/CampaignGroup/runSchedule/start" }] } } } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("elapsed start time"));
    fireEvent.click(screen.getByRole("button", { name: "Propose a fresh 10-day schedule" }));
    await waitFor(() => expect(h.client.review).toHaveBeenCalledWith({ releaseId: prepareId, actionId: prepareId }));
    expect(h.client.decide).not.toHaveBeenCalled();
  });
  it("blocks proposal when current controls have changed", async () => {
    const h = harness(); h.change({ settingsReady: false }); render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    const button = await screen.findByRole("button", { name: "Propose exact flight" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(h.client.request).not.toHaveBeenCalled();
  });
  it("keeps a failed/uncertain request visible without automatically repeating it", async () => {
    const h = harness(); h.client.request.mockRejectedValueOnce(new TeamApiError(503, "The result is uncertain. Refresh first."));
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    fireEvent.click(await screen.findByRole("button", { name: "Propose exact flight" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The result is uncertain. Refresh first.");
    expect(h.client.request).toHaveBeenCalledTimes(1);
    expect(h.client.decide).not.toHaveBeenCalled();
  });
});
