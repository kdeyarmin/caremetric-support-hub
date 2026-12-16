import { useEffect, useRef, useState } from "react";
import type { CreativeClient, ScreenEditOptions, ScreenStudioInfo } from "./creativeClient";
import { creativeProducts, productLabels } from "./creativeProtocol";
import type { CreativeProduct } from "./creativeProtocol";
import { VideoProjectStudio } from "./VideoProjectStudio";

const limit = 30 * 1024 * 1024;
const formatNames = { landscape: "Landscape (1920 × 1080)", square: "Square (1080 × 1080)", portrait: "Portrait (1080 × 1350)", vertical: "Vertical (1080 × 1920)" } as const;
type Running = { recorder: MediaRecorder; stream: MediaStream; timer: ReturnType<typeof setTimeout>; discarded: boolean };
const errorText = (error: unknown) => error instanceof Error ? error.message : "The private screen preview could not be prepared.";

export function ScreenStudio({ client, disabled, onUse }: { client: CreativeClient; disabled: boolean; onUse: (file: File, product: CreativeProduct) => void }) {
  const [info, setInfo] = useState<ScreenStudioInfo | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [attested, setAttested] = useState(false);
  const [recipeId, setRecipeId] = useState("");
  const [source, setSource] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [output, setOutput] = useState<File | null>(null);
  const [outputUrl, setOutputUrl] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [product, setProduct] = useState<CreativeProduct>("caremetric-intel");
  const [format, setFormat] = useState<ScreenEditOptions["format"]>("landscape");
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(20);
  const [duration, setDuration] = useState<number | null>(null);
  const [zoom, setZoom] = useState<ScreenEditOptions["zoom"]>(1);
  const [focus, setFocus] = useState<ScreenEditOptions["focus"]>("center");
  const [title, setTitle] = useState("");
  const [cta, setCta] = useState("Learn more");
  const [captionText, setCaptionText] = useState("");
  const [narrate, setNarrate] = useState(false);
  const active = useRef<Running | null>(null);
  const sourceRef = useRef("");
  const outputRef = useRef("");
  const mounted = useRef(true);
  const [recording, setRecording] = useState(false);
  const canRecord = typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function" && typeof MediaRecorder !== "undefined";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const current = active.current;
      if (current) {
        current.discarded = true;
        clearTimeout(current.timer);
        if (current.recorder.state !== "inactive") current.recorder.stop();
        current.stream.getTracks().forEach(track => track.stop());
        active.current = null;
      }
      if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
      if (outputRef.current) URL.revokeObjectURL(outputRef.current);
    };
  }, []);

  const clearOutput = () => {
    if (outputRef.current) URL.revokeObjectURL(outputRef.current);
    outputRef.current = "";
    setOutput(null); setOutputUrl(""); setReviewed(false);
  };
  const selectSource = (file: File | null) => {
    if (file && (!["video/mp4", "video/webm"].includes(file.type) || !file.size || file.size > limit)) {
      setError("Choose a non-empty MP4 or WebM recording up to 30 MB."); return;
    }
    if (sourceRef.current) URL.revokeObjectURL(sourceRef.current);
    sourceRef.current = file ? URL.createObjectURL(file) : "";
    setSource(file); setSourceUrl(sourceRef.current); setStart(0); setEnd(20); setDuration(null);
    clearOutput(); setError("");
  };
  const stopRecording = () => {
    const current = active.current;
    if (!current) return;
    clearTimeout(current.timer);
    if (current.recorder.state !== "inactive") current.recorder.stop();
    current.stream.getTracks().forEach(track => track.stop());
  };
  const record = async () => {
    if (!attested || !canRecord || active.current || busy || disabled) return;
    setError(""); setBusy("permission");
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 24 }, audio: false });
      if (!mounted.current) { stream.getTracks().forEach(track => track.stop()); return; }
      const track = stream.getVideoTracks()[0];
      if (!track || track.getSettings().displaySurface !== "browser") throw new Error("Select a browser tab, not your full screen or a window. Use a synthetic demo account.");
      const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].find(value => MediaRecorder.isTypeSupported(value));
      if (!mime) throw new Error("This browser does not support a compatible screen recording format.");
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2500000 });
      const chunks: Blob[] = [];
      let bytes = 0;
      const current: Running = { recorder, stream, discarded: false, timer: setTimeout(stopRecording, 60000) };
      active.current = current;
      recorder.ondataavailable = event => {
        if (current.discarded || !event.data.size) return;
        bytes += event.data.size;
        if (bytes > limit) {
          current.discarded = true;
          if (mounted.current) setError("The recording exceeded 30 MB. Record a shorter clip.");
          stopRecording(); return;
        }
        chunks.push(event.data);
      };
      recorder.onerror = () => { current.discarded = true; if (mounted.current) setError("Screen recording failed."); stopRecording(); };
      recorder.onstop = () => {
        clearTimeout(current.timer);
        current.stream.getTracks().forEach(item => item.stop());
        if (active.current === current) active.current = null;
        if (!mounted.current) return;
        setRecording(false);
        if (!current.discarded && chunks.length) {
          const type = recorder.mimeType.startsWith("video/mp4") ? "video/mp4" : "video/webm";
          selectSource(new File(chunks, type === "video/mp4" ? "demo-tab.mp4" : "demo-tab.webm", { type }));
        }
      };
      track.addEventListener("ended", stopRecording, { once: true });
      recorder.start(500);
      setRecording(true);
    } catch (failure) {
      stream?.getTracks().forEach(track => track.stop());
      if (active.current) { active.current.discarded = true; clearTimeout(active.current.timer); active.current = null; }
      if (mounted.current) { setRecording(false); setError(errorText(failure)); }
    } finally { if (mounted.current) setBusy(""); }
  };
  const work = async (name: string, action: () => Promise<void>) => {
    if (busy || recording || disabled) return;
    setBusy(name); setError("");
    try { await action(); } catch (failure) { if (mounted.current) setError(errorText(failure)); }
    finally { if (mounted.current) setBusy(""); }
  };
  const load = () => void work("options", async () => {
    if (!client.screenInfo) return;
    const loaded = await client.screenInfo();
    if (!mounted.current) return;
    setInfo(loaded); setNarrate(false); setRecipeId("");
  });
  const auto = () => void work("automatic", async () => {
    if (!client.screenAuto || !attested || !recipeId) return;
    const recipe = info?.recipes.find(item => item.id === recipeId);
    if (!recipe) return;
    const file = await client.screenAuto(recipeId, true);
    if (mounted.current) { setProduct(recipe.product); selectSource(file); }
  });
  const render = () => void work("render", async () => {
    if (!client.screenRender || !source || !attested || !info?.enabled) return;
    const captionLines = captionText.split("\n").map(line => line.trim()).filter(Boolean);
    if (!title.trim() || !cta.trim() || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > 120 || end - start < 6 || end - start > 54 ||
        (duration !== null && end > duration) || captionLines.length > 6 || captionLines.some(line => line.length > 85) || (narrate && !captionLines.length)) {
      setError("Choose a 6–54 second portion, title, call to action, and up to six caption lines (85 characters each). Narration needs caption lines."); return;
    }
    clearOutput();
    const file = await client.screenRender(source, { product, format, start, end, zoom, focus, title, cta, captionLines, narrate, attested: true });
    if (!mounted.current) return;
    outputRef.current = URL.createObjectURL(file);
    setOutput(file); setOutputUrl(outputRef.current); setReviewed(false);
  });
  const locked = disabled || Boolean(busy) || recording;
  const readDuration = (value: number) => {
    if (Number.isFinite(value) && value > 0 && duration === null) {
      setDuration(value);
      setEnd(Math.min(54, Math.floor(value * 10) / 10));
    }
  };

  return <section className="panel" aria-labelledby="screen-studio-title">
    <div className="admin-section-title"><div><h2 id="screen-studio-title">Video Studio · record actual screens</h2>
      <p>Capture an actual synthetic demo tab or use a reviewed automatic browser recipe. Trim, zoom, resize, brand and narrate it. Everything stays private until you deliberately approve the finished video in the library.</p></div></div>
    <label className="creative-check"><input type="checkbox" checked={attested} disabled={locked} onChange={event => { setAttested(event.target.checked); setReviewed(false); }} />I am using only a synthetic demo account. No patient, resident, employee, customer, credential or personal information is visible.</label>
    <div className="button-row">
      <button type="button" className="button button-secondary" disabled={locked || !attested || !canRecord} onClick={() => void record()}>Record a browser tab</button>
      {recording && <button type="button" className="button button-primary" onClick={stopRecording}>Stop recording</button>}
      <button type="button" className="button button-secondary" disabled={locked} onClick={load}>{info ? "Refresh recording options" : "Load recording options"}</button>
    </div>
    {!canRecord && <p className="muted">Tab recording requires a compatible desktop browser such as Chrome or Edge. You can still import a recording.</p>}
    {recording && <p role="status">Recording the chosen tab, without sound. Stops automatically after one minute.</p>}
    {info && <>
      {!info.enabled && <p className="muted">The server editor is not enabled yet. Local recording and downloading remain available.</p>}
      {info.workerAvailable && info.recipes.length > 0 ? <div className="creative-form-grid">
        <label className="team-field">Automatic demo<select value={recipeId} disabled={locked} onChange={event => setRecipeId(event.target.value)}><option value="">Choose a reviewed recipe</option>
          {info.recipes.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <button type="button" className="button button-secondary" disabled={locked || !attested || !recipeId} onClick={auto}>Record automatic demo</button>
      </div> : <p className="muted">Automatic recording requires a configured, isolated demo worker and reviewed recipes.</p>}
    </>}
    <label className="team-field">Import existing recording<input type="file" accept="video/mp4,video/webm" disabled={locked} onChange={event => {
      const file = event.target.files?.[0]; if (file) { setAttested(false); selectSource(file); } event.target.value = "";
    }} /></label>
    {source && <>
      <video key={sourceUrl} className="screen-studio-preview" src={sourceUrl} controls playsInline preload="metadata" onLoadedMetadata={event => readDuration(event.currentTarget.duration)} onDurationChange={event => readDuration(event.currentTarget.duration)} />
      <div className="button-row"><a className="button button-secondary button-small" href={sourceUrl} download={source.name}>Download raw recording</a>
        <button type="button" className="button button-secondary button-small" disabled={locked} onClick={() => selectSource(null)}>Discard footage</button></div>
      <div className="creative-form-grid">
        <label className="team-field">Product<select value={product} disabled={locked} onChange={event => { setProduct(event.target.value as CreativeProduct); clearOutput(); }}>{creativeProducts.map(item => <option key={item} value={item}>{productLabels[item]}</option>)}</select></label>
        <label className="team-field">Output format<select value={format} disabled={locked} onChange={event => { setFormat(event.target.value as ScreenEditOptions["format"]); clearOutput(); }}>{Object.entries(formatNames).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="team-field">Start (seconds)<input type="number" min={0} max={120} step={0.1} value={start} disabled={locked} onChange={event => { setStart(event.target.valueAsNumber); clearOutput(); }} /></label>
        <label className="team-field">End (seconds)<input type="number" min={6} max={duration ?? 180} step={0.1} value={end} disabled={locked} onChange={event => { setEnd(event.target.valueAsNumber); clearOutput(); }} /></label>
        <label className="team-field">Zoom<select value={zoom} disabled={locked} onChange={event => { setZoom(Number(event.target.value) as ScreenEditOptions["zoom"]); clearOutput(); }}><option value={1}>Fit full screen</option><option value={1.15}>115%</option><option value={1.3}>130%</option></select></label>
        <label className="team-field">Zoom focus<select value={focus} disabled={locked || zoom === 1} onChange={event => { setFocus(event.target.value as ScreenEditOptions["focus"]); clearOutput(); }}><option value="center">Center</option><option value="top-left">Top left</option><option value="top-right">Top right</option><option value="bottom-left">Bottom left</option><option value="bottom-right">Bottom right</option></select></label>
        <label className="team-field">Opening title<input value={title} maxLength={64} disabled={locked} onChange={event => { setTitle(event.target.value); clearOutput(); }} placeholder="Find your next referral market" /></label>
        <label className="team-field">Call to action<input value={cta} maxLength={40} disabled={locked} onChange={event => { setCta(event.target.value); clearOutput(); }} /></label>
        <label className="team-field creative-wide">Caption and narration script (one short line per scene, up to six)<textarea value={captionText} maxLength={515} rows={5} disabled={locked} onChange={event => { setCaptionText(event.target.value); clearOutput(); }} /></label>
        <label className="creative-check creative-wide"><input type="checkbox" checked={narrate} disabled={locked || !info?.narration} onChange={event => { setNarrate(event.target.checked); clearOutput(); }} />Generate ElevenLabs narration from these lines (uses provider credits; no recorded footage is sent).</label>
      </div>
      <p className="muted">The editor adds a two-second opening and three-second closing card. Input sound is discarded. Silent captions are evenly spaced; narrated captions follow the returned speech timing.</p>
      <button type="button" className="button button-primary" disabled={locked || !attested || !info?.enabled} onClick={render}>Create private preview</button>
    </>}
    {busy && <p role="status">{busy === "permission" ? "Choose a demo browser tab." : busy === "automatic" ? "Recording the reviewed demo…" : busy === "render" ? "Preparing private preview…" : "Loading recording options…"}</p>}
    {output && <>
      <h3>Review the finished video</h3>
      <video className="screen-studio-preview" src={outputUrl} controls playsInline preload="metadata" />
      <a className="button button-secondary button-small" href={outputUrl} download={output.name}>Download finished MP4</a>
      <label className="creative-check"><input type="checkbox" checked={reviewed} disabled={locked} onChange={event => setReviewed(event.target.checked)} />I reviewed the entire finished video, including actual screen contents, captions and sound, for privacy and accuracy.</label>
      <button type="button" className="button button-primary" disabled={locked || !attested || !reviewed} onClick={() => onUse(output, product)}>Use reviewed MP4 in library form</button>
      <p className="muted">This only fills the existing upload form. You still choose placements, confirm privacy and explicitly add the video to the approved library.</p>
    </>}
    {error && <p className="form-message form-error" role="alert">{error}</p>}
    {client.screenProject && <details className="video-project-details"><summary>Advanced editor · multi-scene projects</summary><VideoProjectStudio client={client} info={info} currentSource={source} initialProduct={product} disabled={locked} onUse={onUse}/></details>}
  </section>;
}
