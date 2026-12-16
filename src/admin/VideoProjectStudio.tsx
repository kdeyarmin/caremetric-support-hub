import { useEffect, useRef, useState } from "react";
import type { CreativeClient, ScreenStudioInfo } from "./creativeClient";
import type { CreativeProduct } from "./creativeProtocol";
import { creativeProducts, fittingPlacements, productLabels } from "./creativeProtocol";
import { projectCaption, projectCharacters, projectClipLimit, projectDuration, projectProblems, projectSceneLimit, projectTotalLimit, projectVtt, readStoryboard, storyboardPresets } from "./videoProject";
import type { ProjectScene, VideoProjectOptions } from "./videoProject";

type DraftScene = Omit<ProjectScene,"source"> & { id: number; label: string; file: File | null };
type Controls = Omit<VideoProjectOptions,"scenes">;
const formats = { landscape: [1920,1080], square:[1080,1080], portrait:[1080,1350], vertical:[1080,1920] } as const;
const emptyScene = (id: number): DraftScene => ({id,label:"Screen demonstration",file:null,start:0,end:8,zoom:1,focus:"center",caption:""});
const errorText = (error: unknown) => error instanceof Error ? error.message : "The project could not be prepared.";
const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1) + " MB";

function saveText(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], {type}));
  const link = document.createElement("a");
  link.href = url; link.download = name;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** All source files and drafts remain in this tab until the owner requests a
 * private render. Never save footage to browser storage or auto-publish. */
export function VideoProjectStudio({client,info,currentSource,initialProduct,disabled,onUse}:{
  client: CreativeClient; info: ScreenStudioInfo | null; currentSource: File | null;
  initialProduct: CreativeProduct; disabled: boolean; onUse: (file:File,product:CreativeProduct)=>void;
}) {
  const [scenes,setScenes] = useState<DraftScene[]>([emptyScene(1)]);
  const [controls,setControls] = useState<Controls>({product:initialProduct,format:"landscape",title:"",cta:"Learn more",
    attested:false,narrate:false,music:"none",transition:"cut"});
  const [preset,setPreset] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [reviewed,setReviewed] = useState(false);
  const [preview,setPreview] = useState<{url:string;name:string}|null>(null);
  const [result,setResult] = useState<{file:File;url:string;options:VideoProjectOptions}|null>(null);
  const nextId = useRef(2), active = useRef<AbortController|null>(null);
  const previewUrl=useRef(""), resultUrl=useRef("");
  useEffect(()=>()=>{active.current?.abort();if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);if(resultUrl.current)URL.revokeObjectURL(resultUrl.current);},[]);
  const locked = disabled || busy;
  const files = Array.from(new Set(scenes.flatMap(s=>s.file?[s.file]:[])));
  const options: VideoProjectOptions = {...controls,scenes:scenes.map(s=>({source:s.file?files.indexOf(s.file):-1,start:s.start,end:s.end,zoom:s.zoom,focus:s.focus,caption:s.caption}))};
  const duration=projectDuration(options.scenes);
  const chars=projectCharacters(options);
  const placements=Number.isFinite(duration)?fittingPlacements({width:formats[controls.format][0],height:formats[controls.format][1],durationSeconds:duration}):[];
  const invalidate=()=>{if(resultUrl.current)URL.revokeObjectURL(resultUrl.current);resultUrl.current="";setResult(null);setReviewed(false);setError("");};
  const change=(patch:Partial<Controls>)=>{invalidate();setControls(c=>({...c,...patch}));};
  const edit=(id:number,patch:Partial<DraftScene>)=>{invalidate();setScenes(list=>list.map(s=>s.id===id?{...s,...patch}:s));};
  const reorder=(id:number,delta:number)=>{
    invalidate();setScenes(list=>{const i=list.findIndex(s=>s.id===id);if(i<0||i+delta<0||i+delta>=list.length)return list;
      const next=[...list];[next[i],next[i+delta]]=[next[i+delta],next[i]];return next;});
  };
  const add=()=>{if(scenes.length>=projectSceneLimit)return;invalidate();const id=nextId.current++;setScenes(list=>[...list,emptyScene(id)]);};
  const duplicate=(scene:DraftScene)=>{if(scenes.length>=projectSceneLimit)return;invalidate();const id=nextId.current++;
    setScenes(list=>{const i=list.findIndex(s=>s.id===scene.id);return [...list.slice(0,i+1),{...scene,id},...list.slice(i+1)];});};
  const remove=(id:number)=>{if(scenes.length<=1)return;invalidate();setScenes(list=>list.filter(s=>s.id!==id));};
  const attach=(id:number,file:File)=>{
    if(!["video/mp4","video/webm"].includes(file.type)||file.size<16||file.size>projectClipLimit){setError("Choose a non-empty MP4 or WebM source under 30 MB.");return;}
    edit(id,{file});setControls(c=>({...c,attested:false}));
  };
  const showSource=(file:File)=>{
    if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);
    previewUrl.current=URL.createObjectURL(file);setPreview({url:previewUrl.current,name:file.name});
  };
  const closePreview=()=>{if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);previewUrl.current="";setPreview(null);};
  const applyPreset=()=>{
    const chosen=storyboardPresets.find(p=>p.id===preset);if(!chosen)return;
    invalidate();closePreview();
    setControls(c=>({...c,product:chosen.product,title:chosen.title,cta:chosen.cta,attested:false}));
    setScenes(chosen.shots.map(shot=>({...emptyScene(nextId.current++),label:shot.label,caption:shot.caption,end:shot.seconds})));
  };
  const render=async()=>{
    if(locked||active.current||!client.screenProject||!info?.projectEditor)return;
    const problems=projectProblems(files,options);
    if(problems.length){setError(problems.join(" "));return;}
    if(options.narrate&&!info.narration){setError("Configure narration before using paid speech.");return;}
    if(options.music!=="none"&&!info.projectMusic){setError("No licensed background music is installed.");return;}
    invalidate();closePreview();setBusy(true);
    const controller=new AbortController();active.current=controller;
    try {
      const file=await client.screenProject(files,options,controller.signal);
      if(controller.signal.aborted)return;
      resultUrl.current=URL.createObjectURL(file);setResult({file,url:resultUrl.current,options});
    } catch(failure){if(!controller.signal.aborted)setError(errorText(failure));}
    finally {if(!controller.signal.aborted)setBusy(false);if(active.current===controller)active.current=null;}
  };
  const cancel=()=>{active.current?.abort();active.current=null;setBusy(false);setError("Render cancelled. Narration requests already sent may have consumed credits.");};
  const importStoryboard=async(file:File)=>{
    if(locked||active.current)return;
    setBusy(true);
    try{const saved=await readStoryboard(file);invalidate();closePreview();setControls(saved.settings);setPreset("");
      setScenes(saved.scenes.map(s=>({...s,id:nextId.current++,file:null})));}
    catch(failure){setError(errorText(failure));}finally{setBusy(false);}
  };
  const storyboard=()=>saveText("caremetric-storyboard.json",JSON.stringify({version:1,...options,attested:false,
    scenes:options.scenes.map((scene,i)=>({...scene,label:scenes[i].label}))},null,2),"application/json");

  return <section className="video-project-studio" aria-labelledby="video-project-title">
    <div className="admin-section-title"><div><h3 id="video-project-title">Advanced Video Studio</h3>
      <p>Build a complete multi-scene video from real screen recordings, approved presenter clips, or other authorized footage. Add your script, scene-level framing and branding. Original source audio is removed; optional generated narration and licensed music are added separately.</p></div></div>
    {!info?.projectEditor&&<p className="muted">The private project renderer must be enabled and recording options loaded before rendering. You can still plan a storyboard.</p>}
    <div className="creative-form-grid">
      <label className="team-field">Storyboard template<select value={preset} disabled={locked} onChange={e=>setPreset(e.target.value)}><option value="">Choose an editable starter</option>
        {storyboardPresets.map(p=><option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      <button type="button" className="button button-secondary" disabled={locked||!preset} onClick={applyPreset}>Load template (replace scenes)</button>
      <label className="team-field">Project product<select value={controls.product} disabled={locked} onChange={e=>change({product:e.target.value as CreativeProduct})}>{creativeProducts.map(p=><option key={p} value={p}>{productLabels[p]}</option>)}</select></label>
      <label className="team-field">Video format<select value={controls.format} disabled={locked} onChange={e=>change({format:e.target.value as Controls["format"]})}>{Object.entries(formats).map(([f,[w,h]])=><option key={f} value={f}>{f} · {w} × {h}</option>)}</select></label>
      <label className="team-field">Project title<input maxLength={64} value={controls.title} disabled={locked} onChange={e=>change({title:e.target.value})}/></label>
      <label className="team-field">Closing call to action<input maxLength={40} value={controls.cta} disabled={locked} onChange={e=>change({cta:e.target.value})}/></label>
      <label className="team-field">Scene transitions<select value={controls.transition} disabled={locked} onChange={e=>change({transition:e.target.value as Controls["transition"]})}><option value="cut">Clean cut</option><option value="fade">Short dip to black</option></select></label>
      <label className="team-field">Background music<select value={controls.music} disabled={locked} onChange={e=>change({music:e.target.value as Controls["music"]})}><option value="none">None</option><option value="quiet" disabled={!info?.projectMusic}>Quiet licensed track</option><option value="standard" disabled={!info?.projectMusic}>Standard licensed track</option></select></label>
    </div>
    <div className="video-project-summary" aria-label="Project summary">
      <span><strong>{Number.isFinite(duration)?duration.toFixed(2).replace(/\.?0+$/,""):"—"}s</strong> finished duration</span>
      <span><strong>{scenes.length}/{projectSceneLimit}</strong> scenes</span>
      <span><strong>{mb(files.reduce((n,f)=>n+f.size,0))}</strong> of {mb(projectTotalLimit)} source limit</span>
    </div>
    <div className="video-project-timeline" aria-label="Scene timeline">
      <span className="project-card-segment">Intro · 2s</span>
      {scenes.map((s,i)=><span className="project-scene-segment" key={s.id} style={{flexGrow:Math.max(1,Number.isFinite(s.end-s.start)?s.end-s.start:1)}}>{i+1} · {Number.isFinite(s.end-s.start)?s.end-s.start:"—"}s</span>)}
      <span className="project-card-segment">Close · 3s</span>
    </div>
    <div className="video-project-scenes">
      {scenes.map((scene,i)=><article className="video-project-scene" key={scene.id}>
        <div className="admin-section-title"><div><h4>Scene {i+1} · {scene.label}</h4><p>{scene.file?scene.file.name+" · "+mb(scene.file.size):"Attach the footage for this scene."}</p></div>
          <div className="button-row"><button type="button" className="button button-secondary button-small" aria-label={"Move scene "+(i+1)+" earlier"} disabled={locked||i===0} onClick={()=>reorder(scene.id,-1)}>↑</button>
          <button type="button" className="button button-secondary button-small" aria-label={"Move scene "+(i+1)+" later"} disabled={locked||i===scenes.length-1} onClick={()=>reorder(scene.id,1)}>↓</button>
          <button type="button" className="button button-secondary button-small" disabled={locked||scenes.length===projectSceneLimit} onClick={()=>duplicate(scene)}>Duplicate</button>
          <button type="button" className="button button-secondary button-small" disabled={locked||scenes.length===1} onClick={()=>remove(scene.id)}>Remove</button></div>
        </div>
        <label className="team-field">Scene {i+1} footage<input type="file" accept="video/mp4,video/webm" disabled={locked} onChange={e=>{const file=e.target.files?.[0];if(file)attach(scene.id,file);e.target.value="";}}/></label>
        <div className="button-row">
          {currentSource&&<button type="button" className="button button-secondary button-small" disabled={locked} onClick={()=>attach(scene.id,currentSource)}>Use current recording</button>}
          {scene.file&&<button type="button" className="button button-secondary button-small" disabled={locked} onClick={()=>showSource(scene.file!)}>Preview footage</button>}
        </div>
        <div className="creative-form-grid">
          <label className="team-field">Scene {i+1} start (seconds)<input type="number" min={0} max={150} step={0.25} disabled={locked} value={Number.isFinite(scene.start)?scene.start:""} onChange={e=>edit(scene.id,{start:e.target.valueAsNumber})}/></label>
          <label className="team-field">Scene {i+1} end (seconds)<input type="number" min={6} max={180} step={0.25} disabled={locked} value={Number.isFinite(scene.end)?scene.end:""} onChange={e=>edit(scene.id,{end:e.target.valueAsNumber})}/></label>
          <label className="team-field">Scene {i+1} zoom<select value={scene.zoom} disabled={locked} onChange={e=>edit(scene.id,{zoom:Number(e.target.value) as ProjectScene["zoom"]})}><option value={1}>Fit full screen</option><option value={1.15}>115%</option><option value={1.3}>130%</option></select></label>
          <label className="team-field">Scene {i+1} focus<select value={scene.focus} disabled={locked||scene.zoom===1} onChange={e=>edit(scene.id,{focus:e.target.value as ProjectScene["focus"]})}><option value="center">Center</option><option value="top-left">Top left</option><option value="top-right">Top right</option><option value="bottom-left">Bottom left</option><option value="bottom-right">Bottom right</option></select></label>
          <label className="team-field creative-wide">Scene {i+1} caption / narration<textarea rows={2} maxLength={85} value={scene.caption} disabled={locked} onChange={e=>edit(scene.id,{caption:e.target.value})}/><span className="muted">{scene.caption.length}/85 characters</span></label>
        </div>
      </article>)}
    </div>
    <button type="button" className="button button-secondary" disabled={locked||scenes.length===projectSceneLimit} onClick={add}>Add scene</button>
    {preview&&<div><div className="button-row"><strong>{preview.name}</strong><button type="button" className="button button-secondary button-small" onClick={closePreview}>Close preview</button></div><video className="screen-studio-preview" src={preview.url} controls playsInline preload="metadata"/></div>}
    <label className="creative-check"><input type="checkbox" checked={controls.narrate} disabled={locked||!info?.narration} onChange={e=>change({narrate:e.target.checked})}/>Generate narration for each scene using ElevenLabs.</label>
    <p className="muted">{controls.narrate?chars+" script characters across "+scenes.length+" provider requests. Actual provider credits and charges depend on your plan.":"No paid narration requests."} Original audio is not used.</p>
    <p className="muted">{placements.length? "Matching library placements: "+placements.map(p=>p.label).join(", ")+".":"No current social library placement matches this length and format. You can download the video instead."}</p>
    <label className="creative-check"><input type="checkbox" checked={controls.attested} disabled={locked} onChange={e=>change({attested:e.target.checked})}/>All footage and captions are synthetic or authorized for marketing and show no patient, resident, employee, customer, credential or other personal information.</label>
    <div className="button-row">
      <button type="button" className="button button-primary" disabled={locked||!info?.projectEditor||!controls.attested||!client.screenProject} onClick={()=>void render()}>{busy?"Rendering…":"Render private project"}</button>
      {busy&&<button type="button" className="button button-secondary" onClick={cancel}>Cancel render</button>}
      <button type="button" className="button button-secondary" disabled={locked} onClick={storyboard}>Download storyboard JSON</button>
      <label className="team-field">Reopen storyboard (replace scenes)<input type="file" accept=".json,application/json" disabled={locked} onChange={e=>{const file=e.target.files?.[0];if(file)void importStoryboard(file);e.target.value="";}}/></label>
    </div>
    {error&&<p role="alert" className="form-message form-error">{error}</p>}
    {result&&<div>
      <h4>Review finished project</h4>
      <video className="screen-studio-preview" src={result.url} controls playsInline preload="metadata"/>
      <div className="button-row">
        <a className="button button-secondary button-small" href={result.url} download={result.file.name}>Download finished MP4</a>
        <button type="button" className="button button-secondary button-small" onClick={()=>saveText("caremetric-captions.vtt",projectVtt(result.options),"text/vtt")}>Download subtitles (VTT)</button>
        <button type="button" className="button button-secondary button-small" onClick={()=>saveText("caremetric-script.txt",result.options.scenes.map(s=>projectCaption(s.caption,result.options.narrate)).join("\n\n"),"text/plain")}>Download narration script</button>
      </div>
      <label className="creative-check"><input type="checkbox" checked={reviewed} disabled={locked} onChange={e=>setReviewed(e.target.checked)}/>I reviewed the entire finished video for privacy, claims, audio and readability.</label>
      <button type="button" className="button button-primary" disabled={locked||!reviewed||!controls.attested||!placements.length} onClick={()=>onUse(result.file,result.options.product)}>Use reviewed project in library form</button>
      <p className="muted">This is a private preview. Nothing is added to the library or published until you explicitly approve the next step.</p>
    </div>}
  </section>;
}
