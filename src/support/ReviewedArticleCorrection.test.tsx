// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReviewedArticleCorrection, reviewedArticleKey } from "./ReviewedArticleCorrection";
import { appRequest } from "../lib/appSession";

vi.mock("../lib/appSession", () => ({ appRequest: vi.fn() }));
const request = vi.mocked(appRequest);
const preview = {
  status: "ready", key: reviewedArticleKey, title: "Home health referral marketing", revision: 2, targetRevision: 3,
  publishedAt: "2026-11-17T20:31:15.730Z", expectedBodySha256: "a".repeat(64), bodySha256: "b".repeat(64),
  oldSentence: "Old offer", newSentence: "Corrected county offer", oldLink: "Old link", newLink: "County link",
  correctedMarkdown: "Complete approved article",
};
afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe("reviewed article correction", () => {
  it("requires a reviewed preview and explicit confirmation, then sends its exact source identity", async () => {
    request.mockResolvedValueOnce(preview).mockResolvedValueOnce({
      status: "published", revision: 3, publishedAt: preview.publishedAt, approvedAt: "2026-11-29T10:00:00Z",
    });
    render(<ReviewedArticleCorrection />);
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Preview reviewed correction" }));
    await screen.findByText("Corrected county offer");
    expect(request).toHaveBeenNthCalledWith(1, "rpc/review_article_correction", { p_key: reviewedArticleKey, p_publish: false });
    const publish = screen.getByRole("button", { name: "Publish approved revision" }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(publish.disabled).toBe(false);
    fireEvent.click(publish);
    await screen.findByText("Revision 3 published.");
    expect(request).toHaveBeenNthCalledWith(2, "rpc/review_article_correction", {
      p_key: reviewedArticleKey, p_publish: true, p_expected_revision: 2, p_expected_body_sha256: preview.expectedBodySha256,
    });
  });
  it("does not announce publication after a rejected command or retry without reconfirmation", async () => {
    request.mockResolvedValueOnce(preview).mockRejectedValueOnce(new Error("The reviewed source changed."));
    render(<ReviewedArticleCorrection />);
    fireEvent.click(screen.getByRole("button", { name: "Preview reviewed correction" }));
    await screen.findByText("Corrected county offer");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Publish approved revision" }));
    await screen.findByRole("alert");
    await waitFor(() => expect((screen.getByRole("button", { name: "Publish approved revision" }) as HTMLButtonElement).disabled).toBe(true));
    expect(screen.queryByText("Revision 3 published.")).toBeNull();
  });
});
