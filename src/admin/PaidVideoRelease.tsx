import { useRef, useState } from "react";
import { paidVideoClient } from "./paidVideoClient";
import type { PaidVideoClient, PaidVideoState } from "./paidVideoClient";
import { TeamApiError } from "./teamClient";
import { errorLabel } from "./teamProtocol";

const eastern = (value: string) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const dollars = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const message = (error: unknown) => error instanceof TeamApiError ? error.message : "The result is uncertain. Refresh this release before taking another action.";
const actionError = (result: unknown) => result && typeof result === "object" && "error" in result && typeof result.error === "string" ? errorLabel(result.error) : null;

function campaignGroupCreationDenied(result: unknown) {
  if (!result || typeof result !== "object" || !("error" in result) || result.error !== "linkedin_permission" || !("linkedin" in result)) return false;
  const detail = result.linkedin;
  return detail !== null && typeof detail === "object" && "status" in detail && detail.status === 403 &&
    "method" in detail && detail.method === "POST" && "resource" in detail && detail.resource === "adCampaignGroups";
}

function campaignGroupStartRejected(result: unknown) {
  if (!result || typeof result !== "object" || !("error" in result) || result.error !== "linkedin_invalid_request" || !("linkedin" in result)) return false;
  const detail = result.linkedin;
  return detail !== null && typeof detail === "object" && "status" in detail && detail.status === 400 &&
    "method" in detail && detail.method === "POST" && "resource" in detail && detail.resource === "adCampaignGroups" &&
    "errorCode" in detail && detail.errorCode === "DATE_TOO_EARLY" && "fieldErrors" in detail && Array.isArray(detail.fieldErrors) &&
    detail.fieldErrors.some(item => item?.code === "DATE_TOO_EARLY" && item?.fieldPath === "/CampaignGroup/runSchedule/start");
}

// LinkedIn refused the campaign request itself (HTTP 422) after its draft campaign group was created: December 2, 2026.
function campaignRequestRefused(result: unknown) {
  if (!result || typeof result !== "object" || !("error" in result) || result.error !== "linkedin_invalid_request" || !("linkedin" in result)) return false;
  const detail = result.linkedin;
  return detail !== null && typeof detail === "object" && "status" in detail && detail.status === 422 &&
    "method" in detail && detail.method === "POST" && "resource" in detail && detail.resource === "adCampaigns";
}

export function PaidVideoRelease({ client = paidVideoClient }: { client?: PaidVideoClient }) {
  const [state, setState] = useState<PaidVideoState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [assetId, setAssetId] = useState("");
  const [startAt, setStartAt] = useState(() => new Date(Date.now() + 30 * 60000).toISOString().replace(/\.\d{3}Z$/, "Z"));
  const requestKey = useRef<string | null>(null);
  const lock = useRef(false);
  const run = async (work: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null); setNotice(null);
    try { await work(); } catch (failure) { setError(message(failure)); }
    finally { lock.current = false; setBusy(false); }
  };
  const refresh = async () => {
    const next = await client.state(); setState(next);
    setAssetId(previous => next.assets.some(asset => asset.id === previous) ? previous : next.assets[0]?.id ?? "");
  };
  const release = state?.release;
  const current = release?.activation ?? release?.prepare;
  const providerSchedule = release?.providerSchedule;
  const groupDenied = current?.status === "failed" && !release?.activation && campaignGroupCreationDenied(current.result);
  const startRejected = current?.status === "failed" && !release?.activation && !providerSchedule && campaignGroupStartRejected(current.result);
  const frozenStartElapsed = current?.status === "failed" && !release?.activation && !!providerSchedule &&
    (campaignGroupStartRejected(current.result) ||
      (current.result !== null && typeof current.result === "object" && "error" in current.result && ["paid_video_start_elapsed", "linkedin_video_start_elapsed"].includes(String(current.result.error))));
  const closure = release?.closure ?? null;
  const campaignRefused = !closure && current?.status === "failed" && !release?.activation && !!providerSchedule && campaignRequestRefused(current.result);
  const asset = state?.assets.find(item => item.id === (release?.binding.assetId ?? assetId));
  const decide = (input: { actionId: string; decision: "approve" | "reject"; note: string }) => providerSchedule
    ? client.decideSchedule({ ...input, expectedBindingHash: providerSchedule.originalBindingHash, expectedScheduleHash: providerSchedule.hash })
    : client.decide(input);
  const approve = async () => {
    if (!current || current.status !== "proposed") return;
    const result = await decide({ actionId: current.id, decision: "approve", note: release?.activation
      ? "Approve activation of the displayed exact Intel video flight and provider schedule, unchanged original end and fixed December allocation."
      : "Approve draft preparation for the displayed exact Intel video flight and provider schedule, unchanged original end and fixed allocation; activation requires a separate decision." });
    await refresh();
    setNotice(result.error ? errorLabel(result.error) : "Decision recorded. The provider receipt and current action state appear below.");
  };
  return <section className="panel" aria-labelledby="paid-video-title">
    <div className="admin-section-title"><div><h2 id="paid-video-title">December Intel video campaign</h2>
      <p>One Pennsylvania LinkedIn flight using the approved 133-second flagship: a $100 total cap and $10 daily budget within the original approved window.</p></div>
      <button type="button" className="button button-secondary button-small" disabled={busy} onClick={() => void run(refresh)}>{busy ? "Checking…" : "Review paid video release"}</button></div>
    {error && <p className="form-message form-error" role="alert">{error}</p>}
    {notice && <p className="form-message" role="status">{notice}</p>}
    {state && <>
      <p>CareMetric Intel Page <strong>147049306</strong> · ad account <strong>561614589</strong>. Pennsylvania healthcare executives or marketing and business development roles. Audience expansion and offsite delivery are off.</p>
      <h3>{state.template.title}</h3><p>{state.template.message}</p>
      <p><a href={state.template.link} target="_blank" rel="noreferrer">Trial destination</a> · Call to action: Sign up</p>
      {asset && <video src={asset.url} controls preload="metadata" playsInline aria-label="Approved all-markets Intel flagship" style={{ width: "100%", maxWidth: 720 }} />}
      {!state.settingsReady && <p role="alert" className="form-message form-error">The team, Social Media Manager or Intel marketing is paused, or the saved identity, Pennsylvania scope or fixed December budget no longer matches. Review the team controls and Settings before proceeding.</p>}
      {!release && <form onSubmit={event => { event.preventDefault(); void run(async () => {
        requestKey.current ??= crypto.randomUUID();
        await client.request({ assetId, startAt, requestKey: requestKey.current });
        await refresh(); setNotice("The exact flight is proposed below. Approve preparation to create and verify drafts.");
      }); }}>
        <label className="team-field">Approved flagship<select value={assetId} onChange={event => { setAssetId(event.target.value); requestKey.current = null; }} disabled={busy}>
          <option value="">Choose the approved video</option>{state.assets.map(item => <option value={item.id} key={item.id}>{item.label} · {item.durationSeconds}s</option>)}
        </select></label>
        {!state.assets.length && <p className="muted">Import the final flagship through the Intel release catalog, or add its unchanged MP4 as an all-markets LinkedIn landscape video.</p>}
        <label className="team-field">Start time (UTC, ending in Z)<input value={startAt} onChange={event => { setStartAt(event.target.value); requestKey.current = null; }} disabled={busy} required /></label>
        <p className="muted">The ten-day flight must fit within December 2026. Its dates become fixed when the proposal is saved.</p>
        <button type="submit" className="button button-primary button-small" disabled={busy || !assetId || !state.settingsReady}>Propose exact flight</button>
      </form>}
      {release && <>
        <p>Original authorized window: <strong>{eastern(release.binding.startAt)} – {eastern(release.binding.endAt)} Eastern</strong></p>
        {providerSchedule && <div>
          <p>Provider schedule: <strong>{eastern(providerSchedule.startAt)} – {eastern(providerSchedule.endAt)} Eastern</strong></p>
          <p>The later start shortens the original window. The original end, approved video, Pennsylvania audience, $100 total cap and $10 daily budget stay fixed.</p>
        </div>}
        <p>Preparation: <strong>{release.prepare.status}</strong>{release.activation && <> · Activation: <strong>{release.activation.status}</strong></>}{closure && <> · <strong>Closed outside the Hub</strong></>}</p>
        {closure && <div className="form-message" role="status">
          <strong>Closed as handled outside the Hub.</strong>
          <p>The December flight ran as LinkedIn campaign {closure.ownerReport.campaignId} (“{closure.ownerReport.campaignName}”), set up and launched in Campaign Manager rather than by the Hub. It was {closure.ownerReport.status === "PAUSED" ? "paused" : closure.ownerReport.status.toLowerCase()} after {dollars(closure.ownerReport.spentCents)} and {closure.ownerReport.websiteVisits} website {closure.ownerReport.websiteVisits === 1 ? "visit" : "visits"}. The Hub sends nothing more to LinkedIn for this release, and the December allocation stays used, so no second December flight can be created.</p>
          <p className="muted">Closed {eastern(closure.closedAt)} Eastern.</p>
        </div>}
        {groupDenied && <div className="form-message form-error" role="alert">
          <strong>LinkedIn refused draft campaign group creation (HTTP 403).</strong>
          <p>Check the advertising app’s access to ad account 561614589. For a Development-tier app, open Products → Advertising API → View ad accounts and verify this account is on the list for edits. After restoring access, return this flight to review. A new approval rechecks LinkedIn for an existing group or campaign before creating a draft.</p>
          <a href="https://www.linkedin.com/developers/apps" target="_blank" rel="noreferrer">Open LinkedIn Developer Portal</a>
        </div>}
        {startRejected && <p className="form-message form-error" role="alert">LinkedIn rejected the campaign’s elapsed start time. Review later start checks the current account, finalized video and complete provider inventory, then proposes a fixed start about 10 minutes ahead inside the original window. The original end and allocation stay unchanged. Review that shorter schedule before approving draft preparation separately.</p>}
        {startRejected && !state.laterStartReviewAvailable && <p>The guarded later-start review is not available yet. Refresh after the reviewed update is installed.</p>}
        {frozenStartElapsed && <p className="form-message form-error" role="alert">The frozen, reviewed provider start has elapsed or is too close to dispatch. Preparation stopped. The schedule will not move automatically, and this screen cannot propose another later start.</p>}
        {campaignRefused && <p className="form-message form-error" role="alert">LinkedIn refused the campaign request after its draft campaign group was created; nothing was spent. Review campaign retry checks that the group is still an empty draft, deletes it, reads the whole ad account again, then proposes a new start about 10 minutes ahead inside the original window. The original end and allocation stay unchanged. Review that schedule before approving draft preparation separately.</p>}
        {campaignRefused && !state.campaignRetryReviewAvailable && <p>The reviewed campaign retry is not available yet. Refresh after the reviewed update is installed.</p>}
        {campaignRefused && state.closeAvailable && <p>If the December flight already ran as a campaign made in LinkedIn Campaign Manager, close this release instead of retrying it. Nothing is sent to LinkedIn.</p>}
        {!closure && !groupDenied && !startRejected && !frozenStartElapsed && !campaignRefused && actionError(current?.result) && <p className="form-message form-error" role="alert">{actionError(current?.result)}</p>}
        {release.draftReceipt && <p>Verified draft campaign {release.draftReceipt.campaignId}; creative {release.draftReceipt.creativeId}. The unchanged flagship and exact copy are bound to this release.</p>}
        {current?.status === "proposed" && <div className="button-row">
          <button type="button" className="button button-primary button-small" disabled={busy || !state.settingsReady || (!!providerSchedule && !state.laterStartReviewAvailable)} onClick={() => void run(approve)}>
            {release.activation ? "Approve activation — $100 total" : "Approve draft preparation"}</button>
          <button type="button" className="button button-secondary button-small" disabled={busy || (!!providerSchedule && !state.laterStartReviewAvailable)} onClick={() => void run(async () => {
            await decide({ actionId: current.id, decision: "reject", note: "Rejected this exact paid release and displayed provider schedule in the Creative review." }); await refresh();
          })}>Reject</button>
        </div>}
        {current && ["approved", "executing"].includes(current.status) && <p role="status">The approved step is processing. Refresh to read its recorded outcome.</p>}
        {release.launchReceipt && <p role="status"><strong>Activation verified.</strong> LinkedIn review: {release.launchReceipt.review ?? "not returned"}. Provider serving flag: {release.launchReceipt.providerServing ? "eligible" : "not serving yet"}. Delivery and spend have not yet been observed. Checked {eastern(release.launchReceipt.checkedAt)} Eastern.</p>}
        {current?.status === "failed" && !closure && <>
          <p>The December allocation stays reserved while this result is reviewed, preventing a duplicate flight. A partial provider creation must be reconciled before it can continue.</p>
          {!frozenStartElapsed && <button type="button" className="button button-secondary button-small" disabled={busy || !state.settingsReady || (startRejected && !state.laterStartReviewAvailable) || (campaignRefused && !state.campaignRetryReviewAvailable)} onClick={() => void run(async () => {
            if (startRejected) await client.reviewLaterStart({ releaseId: release.id, actionId: current.id });
            else if (campaignRefused) await client.reviewCampaignRetry({ releaseId: release.id, actionId: current.id });
            else await client.review({ releaseId: release.id, actionId: current.id });
            await refresh();
            setNotice(startRejected ? "The later provider start is proposed below. Review the shorter schedule, then approve draft preparation separately."
              : campaignRefused ? "The empty draft group was deleted and a new provider start is proposed below. Review it, then approve draft preparation separately."
              : "The same step is proposed again. Review and approve it separately; prior provider writes remain recorded.");
          })}>{startRejected ? "Review later start" : campaignRefused ? "Review campaign retry" : groupDenied ? "Review same flight after restoring access" : "Return failed step for review"}</button>}
          {campaignRefused && state.closeAvailable && <button type="button" className="button button-secondary button-small" disabled={busy} onClick={() => {
            if (!window.confirm("Close the December release as handled outside the Hub? Record that the flight ran as LinkedIn campaign 915255634, made in Campaign Manager and paused after $42.13. The Hub will not retry or run this release again.")) return;
            void run(async () => {
              await client.closeOutside({ releaseId: release.id, actionId: current.id });
              await refresh();
              setNotice("The December release is closed as handled outside the Hub. Nothing was sent to LinkedIn.");
            });
          }}>Close as handled outside the Hub</button>}
        </>}
      </>}
    </>}
  </section>;
}
