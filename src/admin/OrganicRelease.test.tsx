// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OrganicRelease } from "./OrganicRelease";
import type { OrganicReleaseClient, OrganicReleaseOverview } from "./organicReleaseClient";
vi.hoisted(() => { vi.stubEnv("VITE_DEMO_MODE", "true"); });
afterEach(cleanup);
const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;
const state = (): OrganicReleaseOverview => ({ agentStatus: "active", imports: [], assets: Array.from({ length: 8 }, (_, n) => ["meta", "linkedin"].map((platform, p) => ({
  id: id(n * 2 + p + 1), episode: n + 1, platform: platform as "meta" | "linkedin", title: `Video ${n + 1}`, sha256: String(n + 1).repeat(64), scope: "all_markets" as const, status: "approved", placement: `${platform}.video_vertical`,
}))).flat(), actions: [], destinations: [
  { platform: "facebook", destinationId: "921764454357420", verified: true },
  { platform: "instagram", destinationId: "17841480097789214", verified: true },
  { platform: "linkedin", destinationId: "147049306", verified: true },
], catalog: { id: "intel-features-2026-12", product: "caremetric-intel", scope: "all_markets", timezone: "America/New_York", sectors: ["home_health", "hospice", "skilled_nursing", "personal_care", "assisted_living"],
  destinations: { facebook: "921764454357420", instagram: "17841480097789214", linkedin: "147049306" }, posts: Array.from({ length: 8 }, (_, n) => ({ episode: n + 1, sequence: n + 1,
    title: `Feature ${n + 1}`, sha256: String(n + 1).repeat(64), scheduledFor: "2026-12-03T15:00:00Z", messages: { facebook: `Facebook copy ${n + 1}`, instagram: `Instagram copy ${n + 1}`, linkedin: `LinkedIn copy ${n + 1}` } })) } });
const clientFor = (data: OrganicReleaseOverview): OrganicReleaseClient => ({ overview: vi.fn(async () => data), prepare: vi.fn(async () => ({ created: 24, actions: [] })), importVideo: vi.fn(async () => ({ briefId: id(200), already: false, assets: [] })),
  decide: vi.fn(async ({ actionId }) => ({ id: actionId, kind: "social.post", status: "approved", decided: true })) });

describe("Intel organic release review", () => {
  it("loads only when opened, presents destinations/copy and prepares exact IDs without approving", async () => {
    const client = clientFor(state());
    render(<OrganicRelease client={client} />);
    expect(client.overview).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Open Intel release queue" }));
    await screen.findByText("Feature 1");
    expect(screen.getByText(/The Intel LinkedIn Page is 147049306/)).toBeTruthy();
    expect(screen.getByText("LinkedIn copy 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Prepare 24 posts for review" }));
    await screen.findByText(/24 exact posts prepared for review/);
    expect(client.prepare).toHaveBeenCalledWith(expect.objectContaining({ assets: expect.arrayContaining([
      { episode: 1, platform: "facebook", assetId: id(1) }, { episode: 1, platform: "instagram", assetId: id(1) }, { episode: 1, platform: "linkedin", assetId: id(2) },
    ]) }));
    expect(client.decide).not.toHaveBeenCalled();
  });
  it("holds an unverified destination and uses normal decisions for prepared posts", async () => {
    const data = state(); data.destinations[2].verified = false;
    const client = clientFor(data);
    render(<OrganicRelease client={client} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Intel release queue" }));
    await screen.findByText("Feature 1");
    expect((screen.getByRole("button", { name: "Prepare 24 posts for review" }) as HTMLButtonElement).disabled).toBe(true);
    expect(client.prepare).not.toHaveBeenCalled();
    cleanup();
    const approved = state(); approved.actions = [{ id: id(100), episode: 1, platform: "linkedin", destinationId: "147049306", assetId: id(2), sha256: "1".repeat(64), status: "proposed",
      message: "Approved copy", scheduledFor: "2026-12-03T15:00:00Z", expiresAt: "2026-12-05T15:00:00Z", result: null, decidedAt: null, executedAt: null }];
    const readyClient = clientFor(approved);
    render(<OrganicRelease client={readyClient} />);
    fireEvent.click(screen.getByRole("button", { name: "Open Intel release queue" }));
    fireEvent.click(await screen.findByRole("button", { name: "Approve and schedule 1 posts" }));
    await waitFor(() => expect(readyClient.decide).toHaveBeenCalledWith({ actionId: id(100), decision: "approve" }));
    expect(readyClient.prepare).not.toHaveBeenCalled();
  });
});
