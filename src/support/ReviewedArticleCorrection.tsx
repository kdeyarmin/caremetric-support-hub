import { useState } from "react";
import { appRequest } from "../lib/appSession";

export const reviewedArticleKey = "home-health-referral-marketing-focused-outreach-plan";
type Preview = {
  status: "ready"; key: string; title: string; revision: number; targetRevision: number;
  publishedAt: string; expectedBodySha256: string; bodySha256: string;
  oldSentence: string; newSentence: string; oldLink: string; newLink: string; correctedMarkdown: string;
};
type Receipt = {
  status: "published" | "already_published"; key: string; title: string; revision: number;
  revisionId: string; publishedAt: string; approvedAt: string; bodySha256: string;
};
type Result = Preview | Receipt;

export function ReviewedArticleCorrection() {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const preview = result?.status === "ready" ? result : null;
  const receipt = result && result.status !== "ready" ? result : null;

  async function review(publish: boolean) {
    if (busy || (publish && (!preview || !confirmed))) return;
    setBusy(true);
    setError("");
    try {
      const response = await appRequest<Result>("rpc/review_article_correction", {
        p_key: reviewedArticleKey, p_publish: publish,
        ...(publish && preview ? { p_expected_revision: preview.revision, p_expected_body_sha256: preview.expectedBodySha256 } : {}),
      });
      setResult(response);
      setConfirmed(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The correction could not be completed.");
      setConfirmed(false);
    } finally { setBusy(false); }
  }

  return <section className="panel" aria-labelledby="reviewed-article-correction-title">
    <h3 id="reviewed-article-correction-title">Reviewed article correction</h3>
    <p>Replace the retired agency report offer with the free county report (Support Hub issue #334). This changes only the existing article's two reviewed passages. Its URL, original date and prior revisions stay intact.</p>
    {error && <p role="alert">{error}</p>}
    {!receipt && <button type="button" className="button button-secondary" disabled={busy} onClick={() => void review(false)}>{busy && !preview ? "Loading…" : "Preview reviewed correction"}</button>}
    {preview && <>
      <p>Revision {preview.revision} → {preview.targetRevision}. Original publication: <time dateTime={preview.publishedAt}>{preview.publishedAt.slice(0, 10)}</time>.</p>
      <dl>
        <dt>Previous offer</dt><dd>{preview.oldSentence}</dd>
        <dt>Corrected offer</dt><dd>{preview.newSentence}</dd>
        <dt>Previous link</dt><dd style={{ overflowWrap: "anywhere" }}>{preview.oldLink}</dd>
        <dt>Corrected link</dt><dd style={{ overflowWrap: "anywhere" }}>{preview.newLink}</dd>
      </dl>
      <details><summary>Read the complete corrected article</summary><pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{preview.correctedMarkdown}</pre></details>
      <label className="publication-check"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> I approve this exact new revision for public release.</label>
      <button type="button" className="button button-primary" disabled={busy || !confirmed} onClick={() => void review(true)}>{busy ? "Working…" : "Publish approved revision"}</button>
    </>}
    {receipt && <div role="status">
      <p><strong>Revision {receipt.revision} {receipt.status === "published" ? "published" : "already published"}.</strong> The previous version is preserved.</p>
      <p>Approval recorded <time dateTime={receipt.approvedAt}>{receipt.approvedAt}</time>. Original date <time dateTime={receipt.publishedAt}>{receipt.publishedAt.slice(0, 10)}</time>.</p>
      <p>Public feed and help-center caches may take up to five minutes to refresh under normal operation. Intel's website requires its separate reviewed sync and deployment.</p>
      <a href="/api/public/articles/home-health-referral-marketing-focused-outreach-plan?product=caremetric-intel" target="_blank" rel="noreferrer">Verify the authoritative public article feed</a>
      <button type="button" className="button button-secondary" onClick={() => window.location.reload()}>Refresh catalog</button>
    </div>}
  </section>;
}
