// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaidVideoRelease } from "./PaidVideoRelease";
import type { PaidVideoClient, PaidVideoState } from "./paidVideoClient";
import { TeamApiError } from "./teamClient";

vi.hoisted(() => { vi.stubEnv("VITE_DEMO_MODE", "true"); });
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const assetId = "11111111-1111-4111-8111-111111111111", prepareId = "22222222-2222-4222-8222-222222222222", activationId = "33333333-3333-4333-8333-333333333333";
const state: PaidVideoState = { template: { identity: "561614589:147049306", sha256: "a".repeat(64), link: "https://www.caremetricintel.com/", cta: "SIGN_UP", title: "Approved headline", message: "Approved all-markets copy" },
  settingsReady: true, laterStartReviewAvailable: true, assets: [{ id: assetId, label: "Final flagship", sha256: "a".repeat(64), durationSeconds: 133, url: "/api/creative/a/synthetic.mp4" }], release: null };
const receipt = { campaignGroupId: "701", campaignId: "702", creativeId: "703", videoId: "urn:li:video:synthetic", postId: "urn:li:share:7100000000000000001",
  prepared: true, launched: false, review: null, providerServing: false, deliveryObserved: false as const, checkedAt: "2026-12-02T15:00:00Z" };
const providerSchedule = { id: "55555555-5555-4555-8555-555555555555", hash: "b".repeat(64), originalBindingHash: "c".repeat(64),
  startAt: "2026-12-02T15:20:00Z", endAt: "2026-12-12T15:00:00Z" };
const retrySchedule = { ...providerSchedule, id: "66666666-6666-4666-8666-666666666666", hash: "d".repeat(64), startAt: "2026-12-05T15:20:00Z" };
const closure = { releaseId: prepareId, actionId: prepareId, reason: "linkedin_campaign_outside_hub" as const, linkedinCampaignId: "915255634",
  closedAt: "2026-12-05T04:30:00.000Z", closedBy: assetId,
  ownerReport: { campaignName: "CareMetric Intel 2026-12 video", campaignId: "915255634", status: "PAUSED", spentCents: 4213, websiteVisits: 1 } };
const campaignRefusal = { error: "linkedin_invalid_request", linkedin: { method: "POST", status: 422, resource: "adCampaigns",
  fieldErrors: [{ code: "MISSING_FIELD", fieldPath: "/politicalIntent" }] } };
function harness() {
  let current = structuredClone(state);
  const execute = async (input: { actionId: string; decision: "approve" | "reject"; note?: string }) => {
    const release = current.release!;
    if (input.decision === "reject") {
      (release.activation ?? release.prepare).status = "rejected";
      return { id: input.actionId, kind: "social.intel_paid_video", status: "rejected", decided: true };
    }
    if (input.actionId === prepareId) {
      release.prepare.status = "executed"; release.draftReceipt = receipt;
      release.activation = { id: activationId, status: "proposed", result: null, decidedAt: null };
    } else { release.activation!.status = "executed"; release.launchReceipt = { ...receipt, launched: true, review: "PENDING" }; }
    return { id: input.actionId, kind: "social.intel_paid_video", status: "executed", decided: true };
  };
  const client = {
    state: vi.fn(async () => structuredClone(current)),
    request: vi.fn(async (input: { assetId: string; startAt: string; requestKey: string }) => {
      current.release = { id: "44444444-4444-4444-8444-444444444444", createdAt: "2026-12-02T12:00:00Z",
        binding: { ...current.template, assetId: input.assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" },
        prepare: { id: prepareId, status: "proposed", result: null, decidedAt: null }, activation: null, draftReceipt: null, launchReceipt: null };
      return { id: current.release.id, actionId: prepareId, already: false };
    }),
    decide: vi.fn(execute),
    decideSchedule: vi.fn(async (input: { actionId: string; decision: "approve" | "reject"; note?: string; expectedBindingHash: string; expectedScheduleHash: string }) => execute(input)),
    reviewLaterStart: vi.fn(async () => {
      current.release!.providerSchedule = structuredClone(providerSchedule);
      current.release!.prepare = { ...current.release!.prepare, status: "proposed", result: null, decidedAt: null };
      return { id: prepareId, status: "proposed", providerSchedule: structuredClone(providerSchedule) };
    }),
    reviewCampaignRetry: vi.fn(async () => {
      current.release!.providerSchedule = structuredClone(retrySchedule);
      current.release!.prepare = { ...current.release!.prepare, status: "proposed", result: null, decidedAt: null };
      return { id: prepareId, status: "proposed", providerSchedule: structuredClone(retrySchedule) };
    }),
    review: vi.fn(async () => ({ id: prepareId, status: "proposed" as const })),
    closeOutside: vi.fn(async () => {
      current.release!.closure = structuredClone(closure); current.campaignRetryReviewAvailable = false;
      return { ...structuredClone(closure), already: false };
    }),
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
    expect(h.client.decide.mock.calls[0][0]).toMatchObject({ actionId: prepareId, decision: "approve" });
    fireEvent.click(screen.getByRole("button", { name: "Approve activation — $100 total" }));
    await waitFor(() => expect(h.client.decide).toHaveBeenCalledTimes(2));
    expect(h.client.decide.mock.calls[1][0]).toMatchObject({ actionId: activationId, decision: "approve" });
    expect(await screen.findByText(/LinkedIn review: PENDING/)).toBeTruthy();
    expect(screen.getByText(/Delivery and spend have not yet been observed/)).toBeTruthy();
  });
  it.each([true, false])("respects settingsReady=%s when reviewing a refused group write", async (settingsReady) => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    const refusal = { error: "linkedin_permission", linkedin: { method: "POST", status: 403, resource: "adCampaignGroups" } };
    h.change({ settingsReady, release: { id: prepareId, binding, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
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
  it("reviews a later start without changing the original end or approving preparation", async () => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ release: { id: prepareId, binding, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
      prepare: { id: prepareId, status: "failed", decidedAt: binding.startAt,
        result: { error: "linkedin_invalid_request", linkedin: { method: "POST", status: 400, resource: "adCampaignGroups",
          errorCode: "DATE_TOO_EARLY", fieldErrors: [{ code: "DATE_TOO_EARLY", fieldPath: "/CampaignGroup/runSchedule/start" }] } } } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("elapsed start time"));
    fireEvent.click(screen.getByRole("button", { name: "Review later start" }));
    await waitFor(() => expect(h.client.reviewLaterStart).toHaveBeenCalledWith({ releaseId: prepareId, actionId: prepareId }));
    expect(await screen.findByText(/The later start shortens the original window/)).toBeTruthy();
    expect(screen.getByText(/Original authorized window:/).textContent).toContain("Dec 12, 2026, 10:00 AM");
    expect(screen.getByText(/Provider schedule:/).textContent).toContain("Dec 2, 2026, 10:20 AM");
    expect(screen.getByText(/Provider schedule:/).textContent).toContain("Dec 12, 2026, 10:00 AM");
    expect(screen.queryByRole("button", { name: "Review later start" })).toBeNull();
    expect(h.client.review).not.toHaveBeenCalled();
    expect(h.client.decide).not.toHaveBeenCalled();
    expect(h.client.decideSchedule).not.toHaveBeenCalled();
  });
  it("binds both amended preparation and activation to the displayed schedule hashes", async () => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ release: { id: prepareId, binding, providerSchedule, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
      prepare: { id: prepareId, status: "proposed", result: null, decidedAt: null } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve draft preparation" }));
    expect(await screen.findByRole("button", { name: "Approve activation — $100 total" })).toBeTruthy();
    expect(h.client.decideSchedule).toHaveBeenNthCalledWith(1, expect.objectContaining({ actionId: prepareId, decision: "approve",
      expectedBindingHash: providerSchedule.originalBindingHash, expectedScheduleHash: providerSchedule.hash }));
    fireEvent.click(screen.getByRole("button", { name: "Approve activation — $100 total" }));
    await waitFor(() => expect(h.client.decideSchedule).toHaveBeenCalledTimes(2));
    expect(h.client.decideSchedule).toHaveBeenNthCalledWith(2, expect.objectContaining({ actionId: activationId, decision: "approve",
      expectedBindingHash: providerSchedule.originalBindingHash, expectedScheduleHash: providerSchedule.hash }));
    expect(h.client.decide).not.toHaveBeenCalled();
    expect(screen.getByText(/Provider schedule:/).textContent).toContain("Dec 12, 2026, 10:00 AM");
  });
  it("surfaces a stale displayed schedule refusal without approval fallback or retry", async () => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ release: { id: prepareId, binding, providerSchedule, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
      prepare: { id: prepareId, status: "proposed", result: null, decidedAt: null } } });
    h.client.decideSchedule.mockRejectedValueOnce(new TeamApiError(409, "The displayed schedule changed. Refresh the release."));
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve draft preparation" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The displayed schedule changed. Refresh the release.");
    expect(h.client.decideSchedule).toHaveBeenCalledTimes(1);
    expect(h.client.decide).not.toHaveBeenCalled();
    expect(h.client.reviewLaterStart).not.toHaveBeenCalled();
  });
  it.each(["paid_video_start_elapsed", "linkedin_video_start_elapsed"])("stops %s without offering another amendment or generic retry", async error => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ release: { id: prepareId, binding, providerSchedule, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
      prepare: { id: prepareId, status: "failed", result: { error }, decidedAt: binding.startAt } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("will not move automatically"));
    expect(screen.queryByRole("button", { name: "Review later start" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Return failed step for review" })).toBeNull();
    expect(h.client.reviewLaterStart).not.toHaveBeenCalled();
    expect(h.client.review).not.toHaveBeenCalled();
  });
  it("allows readback recovery after the frozen start when an existing object's verification failed", async () => {
    vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ release: { id: prepareId, binding, providerSchedule, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
      prepare: { id: prepareId, status: "failed", result: { error: "linkedin_video_creative_mismatch" }, decidedAt: binding.startAt } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    fireEvent.click(await screen.findByRole("button", { name: "Return failed step for review" }));
    await waitFor(() => expect(h.client.review).toHaveBeenCalledWith({ releaseId: prepareId, actionId: prepareId }));
    expect(screen.queryByRole("button", { name: "Review later start" })).toBeNull();
    expect(screen.queryByText(/The frozen, reviewed provider start has elapsed/)).toBeNull();
    expect(h.client.reviewLaterStart).not.toHaveBeenCalled();
    expect(h.client.decideSchedule).not.toHaveBeenCalled();
  });
  it.each([{ laterStartReviewAvailable: false }, { settingsReady: false }])("keeps later-start review disabled when controls are unavailable: %j", async controls => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ ...controls, release: { id: prepareId, binding, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null, activation: null,
      prepare: { id: prepareId, status: "failed", decidedAt: binding.startAt, result: { error: "linkedin_invalid_request", linkedin: {
        method: "POST", status: 400, resource: "adCampaignGroups", errorCode: "DATE_TOO_EARLY",
        fieldErrors: [{ code: "DATE_TOO_EARLY", fieldPath: "/CampaignGroup/runSchedule/start" }] } } } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    const button = await screen.findByRole("button", { name: "Review later start" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(h.client.reviewLaterStart).not.toHaveBeenCalled();
    expect(h.client.review).not.toHaveBeenCalled();
  });
  it("reviews a campaign retry after LinkedIn refused the campaign request, without approving preparation", async () => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ campaignRetryReviewAvailable: true, release: { id: prepareId, binding, providerSchedule, createdAt: binding.startAt, draftReceipt: null,
      launchReceipt: null, activation: null, prepare: { id: prepareId, status: "failed", decidedAt: providerSchedule.startAt, result: campaignRefusal } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", expect.stringContaining("refused the campaign request"));
    expect(screen.queryByRole("button", { name: "Review later start" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Return failed step for review" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review campaign retry" }));
    await waitFor(() => expect(h.client.reviewCampaignRetry).toHaveBeenCalledWith({ releaseId: prepareId, actionId: prepareId }));
    expect(await screen.findByText(/The empty draft group was deleted/)).toBeTruthy();
    expect(screen.getByText(/Provider schedule:/).textContent).toContain("Dec 5, 2026, 10:20 AM");
    expect(screen.getByText(/Provider schedule:/).textContent).toContain("Dec 12, 2026, 10:00 AM");
    expect(screen.queryByRole("button", { name: "Review campaign retry" })).toBeNull();
    expect(h.client.review).not.toHaveBeenCalled();
    expect(h.client.reviewLaterStart).not.toHaveBeenCalled();
    expect(h.client.decide).not.toHaveBeenCalled();
    expect(h.client.decideSchedule).not.toHaveBeenCalled();
  });
  it.each([{ campaignRetryReviewAvailable: false }, { campaignRetryReviewAvailable: true, settingsReady: false }, {}])(
    "keeps campaign retry review disabled when controls are unavailable: %j", async controls => {
      const h = harness();
      const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
      h.change({ ...controls, release: { id: prepareId, binding, providerSchedule, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null,
        activation: null, prepare: { id: prepareId, status: "failed", decidedAt: providerSchedule.startAt, result: campaignRefusal } } });
      render(<PaidVideoRelease client={h.client} />);
      fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
      const button = await screen.findByRole("button", { name: "Review campaign retry" });
      expect((button as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(button);
      expect(h.client.reviewCampaignRetry).not.toHaveBeenCalled();
      expect(h.client.review).not.toHaveBeenCalled();
    });
  it("closes the refused release as handled outside the Hub only after confirmation, then offers nothing more", async () => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ campaignRetryReviewAvailable: true, closeAvailable: true, release: { id: prepareId, binding, providerSchedule, createdAt: binding.startAt,
      draftReceipt: null, launchReceipt: null, activation: null, closure: null,
      prepare: { id: prepareId, status: "failed", decidedAt: providerSchedule.startAt, result: campaignRefusal } } });
    const confirm = vi.fn(() => false); vi.stubGlobal("confirm", confirm);
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    fireEvent.click(await screen.findByRole("button", { name: "Close as handled outside the Hub" }));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("campaign 915255634"));
    expect(h.client.closeOutside).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Close as handled outside the Hub" }));
    await waitFor(() => expect(h.client.closeOutside).toHaveBeenCalledWith({ releaseId: prepareId, actionId: prepareId }));
    expect(await screen.findByText(/Closed as handled outside the Hub\./)).toBeTruthy();
    expect(screen.getByText(/LinkedIn campaign 915255634/).textContent).toContain("paused after $42.13 and 1 website visit.");
    expect(screen.getByText(/Nothing was sent to LinkedIn/)).toBeTruthy();
    for (const name of ["Review campaign retry", "Close as handled outside the Hub", "Return failed step for review", "Approve draft preparation"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryByText(/allocation stays reserved while this result is reviewed/)).toBeNull();
    expect(h.client.reviewCampaignRetry).not.toHaveBeenCalled();
    expect(h.client.review).not.toHaveBeenCalled();
    expect(h.client.decide).not.toHaveBeenCalled();
    expect(h.client.decideSchedule).not.toHaveBeenCalled();
  });
  it("offers no closure until it is installed, nor for any other failure", async () => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    const failed = (result: unknown) => ({ id: prepareId, binding, providerSchedule, createdAt: binding.startAt, draftReceipt: null, launchReceipt: null,
      activation: null, closure: null, prepare: { id: prepareId, status: "failed", decidedAt: providerSchedule.startAt, result } });
    h.change({ campaignRetryReviewAvailable: true, closeAvailable: false, release: failed(campaignRefusal) });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByRole("button", { name: "Review campaign retry" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close as handled outside the Hub" })).toBeNull();
    cleanup();
    h.change({ closeAvailable: true, release: failed({ error: "linkedin_invalid_request", linkedin: { method: "POST", status: 400, resource: "adCampaigns" } }) });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByRole("button", { name: "Return failed step for review" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Close as handled outside the Hub" })).toBeNull();
  });
  it("treats any other refusal of the campaign request as an ordinary failed step", async () => {
    const h = harness();
    const binding = { ...state.template, assetId, startAt: "2026-12-02T15:00:00Z", endAt: "2026-12-12T15:00:00Z" };
    h.change({ campaignRetryReviewAvailable: true, release: { id: prepareId, binding, providerSchedule, createdAt: binding.startAt, draftReceipt: null,
      launchReceipt: null, activation: null, prepare: { id: prepareId, status: "failed", decidedAt: providerSchedule.startAt,
        result: { error: "linkedin_invalid_request", linkedin: { method: "POST", status: 400, resource: "adCampaigns" } } } } });
    render(<PaidVideoRelease client={h.client} />);
    fireEvent.click(screen.getByRole("button", { name: "Review paid video release" }));
    expect(await screen.findByRole("button", { name: "Return failed step for review" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Review campaign retry" })).toBeNull();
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
