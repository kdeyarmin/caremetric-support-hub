import { useEffect, useState } from "react";
import { organicReleaseClient, releasePlatforms } from "./organicReleaseClient";
import type { OrganicReleaseClient, OrganicReleaseOverview, ReleasePlatform } from "./organicReleaseClient";
import { TeamApiError } from "./teamClient";

const names: Record<ReleasePlatform, string> = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn · CareMetric Intel" };
const time = (value: string | null) => value ? new Date(value).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }) + " Eastern" : "Now, after approval";
// What each post's action status means here (agent_actions.status).
const statusWords: Record<string, string> = {
  proposed: "Waiting for your approval", approved: "Approved · publishes at its date", auto_approved: "Scheduled · publishes on its own at its date",
  executing: "Publishing", executed: "Published", failed: "Not published", rejected: "Rejected", expired: "Expired",
};
const errorText = (error: unknown) => error instanceof TeamApiError ? error.message : "The result could not be confirmed. Refresh the queue before trying again.";

function ReleaseWorkspace({ client }: { client: OrganicReleaseClient }) {
  const [data, setData] = useState<OrganicReleaseOverview | null>(null);
  const [selected, setSelected] = useState<ReleasePlatform[]>([...releasePlatforms]);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [attested, setAttested] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    client.overview(controller.signal).then(setData, failure => { if (!controller.signal.aborted) setError(errorText(failure)); });
    return () => controller.abort();
  }, [client]);
  const refresh = async () => { setError(""); setBusy(true); try { setData(await client.overview()); } catch (failure) { setError(errorText(failure)); } finally { setBusy(false); } };
  const importVideos = async () => {
    if (!data || busy || !attested) return;
    setBusy(true); setError(""); setNotice("");
    try {
      for (const entry of data.imports) {
        setNotice(`Importing ${entry.title} from the approved website release…`);
        await client.importVideo({ episode: entry.episode, attested: true });
      }
      setData(await client.overview());
      setNotice("The nine approved videos are imported. Review the eight-feature queue below; the website master is available for its separate paid release.");
    } catch (failure) { setError(errorText(failure)); setNotice("Import stopped. Retrying uses the same upload request IDs and retains completed imports."); }
    finally { setBusy(false); }
  };
  const assetsFor = (episode: number, platform: ReleasePlatform) => data?.assets.filter(asset => asset.episode === episode && asset.platform === (platform === "linkedin" ? "linkedin" : "meta")) ?? [];
  const chosen = (episode: number, platform: ReleasePlatform) => choices[`${episode}:${platform}`]
    ?? data?.actions.find(action => action.episode === episode && action.platform === platform)?.assetId
    ?? (assetsFor(episode, platform).length === 1 ? assetsFor(episode, platform)[0].id : "");
  const eligible = Boolean(data && data.agentStatus === "active" && selected.length && selected.every(platform => data.destinations.some(item => item.platform === platform && item.verified))
    && data.catalog.posts.every(post => selected.every(platform => assetsFor(post.episode, platform).some(asset => asset.id === chosen(post.episode, platform)))));
  const prepare = async () => {
    if (!data || !eligible || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await client.prepare({ platforms: selected, assets: data.catalog.posts.flatMap(post => selected.map(platform => ({ episode: post.episode, platform, assetId: chosen(post.episode, platform) }))) });
      setData({ ...data, actions: result.actions });
      setNotice(result.created ? `${result.created} exact posts prepared for review. Nothing was published by this step.` : "The existing release queue is shown. No duplicate posts were created.");
    } catch (failure) { setError(errorText(failure)); } finally { setBusy(false); }
  };
  const approve = async () => {
    if (!data || busy) return;
    const waiting = data.actions.filter(action => action.status === "proposed" && selected.includes(action.platform));
    setBusy(true); setError(""); setNotice("");
    try {
      for (const action of waiting) {
        const result = await client.decide({ actionId: action.id, decision: "approve" });
        if (!result.decided || result.status === "failed" || result.error) throw new TeamApiError(409, "A post could not be confirmed. Review its status before continuing; completed posts will not be repeated.");
      }
      setNotice(`${waiting.length} posts approved through the AI team. Future posts wait for their dates; published posts show a provider receipt below.`);
    } catch (failure) { setError(errorText(failure)); }
    finally {
      try { setData(await client.overview()); } catch { setError("Refresh the queue to confirm current post status before continuing."); }
      setBusy(false);
    }
  };
  const waiting = data?.actions.filter(action => action.status === "proposed" && selected.includes(action.platform)).length ?? 0;
  return <div className="panel" aria-label="Intel organic release queue">
    <p>Eight finished videos for home health, hospice, skilled nursing, personal care homes, and assisted living. Territory Research opens the series; the remaining features follow on their dates.</p>
    <p>Review the destination, exact video and post copy here. While the Social Media Manager is trusted with social posts, each scheduled post publishes on its own at its date, after the release’s checks of the exact video, copy and destination; otherwise it waits for your approval. Paid budgets are unchanged.</p>
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status" className="form-success">{notice}</p>}
    <button className="button button-secondary" disabled={busy} onClick={() => void refresh()}>Refresh destinations and queue</button>
    {!data && !error && <p role="status">Checking the release and destination connections…</p>}
    {data && <>
      <div className="panel"><h3>Import the finished videos</h3>
        <p>Import the eight shorts and unchanged website master from the approved CareMetric Intel website release. Each file must match its reviewed hash and byte count.</p>
        <label><input type="checkbox" checked={attested} disabled={busy} onChange={event => setAttested(event.target.checked)} /> I confirm these finished videos contain no patient, resident or private personal information.</label>
        <button className="button button-secondary" disabled={busy || !attested} onClick={() => void importVideos()}>Import approved release videos</button>
      </div>
      {data.agentStatus !== "active" && <p role="alert">The Social Media Manager is paused. Resume it in the AI team before preparing this release.</p>}
      <fieldset disabled={busy}><legend>Organic destinations</legend>
        {data.destinations.map(destination => <label key={destination.platform} className="team-field"><span>
          <input type="checkbox" checked={selected.includes(destination.platform)} onChange={event => setSelected(event.target.checked ? [...selected, destination.platform] : selected.filter(value => value !== destination.platform))} /> {names[destination.platform]}
          {" · "}{destination.destinationId}{" · "}{destination.verified ? "Connection read verified" : "Connection needs attention"}
        </span></label>)}
      </fieldset>
      <p>The Intel LinkedIn Page is 147049306. The shared legacy Page setting remains unchanged.</p>
      <div style={{ overflowX: "auto" }}><table><thead><tr><th>Feature</th><th>When</th>{selected.map(platform => <th key={platform}>{names[platform]}</th>)}</tr></thead><tbody>
        {data.catalog.posts.map(post => <tr key={post.episode}><td><strong>{post.title}</strong><details><summary>Review post copy and video</summary>
          {selected.map(platform => <div key={platform}><h4>{names[platform]}</h4><p style={{ whiteSpace: "pre-wrap" }}>{data.actions.find(action => action.episode === post.episode && action.platform === platform)?.message ?? post.messages[platform]}</p></div>)}
          <p>SHA256: <code>{post.sha256}</code></p>
          {selected.map(platform => chosen(post.episode, platform) ? <video key={platform} src={`/api/admin/creative/file/${chosen(post.episode, platform)}`} controls preload="none" playsInline style={{ maxWidth: 220 }} aria-label={`${post.title} ${names[platform]} preview`} /> : null)}
        </details></td><td>{time(post.scheduledFor)}</td>{selected.map(platform => <td key={platform}>
          <select aria-label={`${post.title} ${names[platform]} video`} value={chosen(post.episode, platform)} disabled={busy || data.actions.some(action => action.episode === post.episode && action.platform === platform)} onChange={event => setChoices({ ...choices, [`${post.episode}:${platform}`]: event.target.value })}>
            <option value="">Choose matching uploaded video</option>{assetsFor(post.episode, platform).map(asset => <option key={asset.id} value={asset.id}>{asset.title} · {asset.id.slice(0, 8)}</option>)}
          </select>
          {data.actions.filter(action => action.episode === post.episode && action.platform === platform).map(action => <p key={action.id}>{statusWords[action.status] ?? action.status}{action.result?.id ? ` · Provider receipt: ${String(action.result.id)}` : ""}</p>)}
        </td>)}</tr>)}
      </tbody></table></div>
      {!eligible && <p>Each selected destination needs a working connection and all eight matching uploaded videos marked for all five markets.</p>}
      <div className="button-row"><button className="button button-secondary" disabled={busy || !eligible} onClick={() => void prepare()}>Prepare {selected.length * 8} posts for review</button>
        {waiting > 0 && <button className="button button-primary" disabled={busy || !eligible} onClick={() => void approve()}>Approve and schedule {waiting} posts</button>}
      </div>
    </>}
  </div>;
}

export function OrganicRelease({ client = organicReleaseClient }: { client?: OrganicReleaseClient }) {
  const [open, setOpen] = useState(false);
  return <section className="panel"><h2>Intel feature release</h2><p>Publish the approved feature series to the verified Intel destinations.</p>
    <button className="button button-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close release queue" : "Open Intel release queue"}</button>
    {open && <ReleaseWorkspace client={client} />}
  </section>;
}
