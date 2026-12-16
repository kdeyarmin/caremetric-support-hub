import { z } from "zod";
import type { CreativeProduct } from "./creativeProtocol";
import type { ScreenEditOptions } from "./creativeClient";

export const projectClipLimit = 30 * 1024 * 1024;
export const projectTotalLimit = 60 * 1024 * 1024;
export const projectSceneLimit = 6;
export const projectDurationLimit = 120;
export interface ProjectScene {
  source: number; start: number; end: number; zoom: ScreenEditOptions["zoom"];
  focus: ScreenEditOptions["focus"]; caption: string;
}
export interface VideoProjectOptions {
  product: CreativeProduct; format: ScreenEditOptions["format"]; title: string; cta: string;
  attested: boolean; narrate: boolean; music: "none" | "quiet" | "standard"; transition: "cut" | "fade";
  scenes: ProjectScene[];
}
export const projectDuration = (scenes: ProjectScene[]) => 5 + scenes.reduce((sum, scene) => sum + scene.end - scene.start, 0);
export function projectCaption(value: string, narrated: boolean) {
  const line = value.trim().replace(/\s+/g, " ");
  return line && narrated && !/[.!?]$/.test(line) ? line + "." : line;
}
export const projectCharacters = (project: VideoProjectOptions) => project.narrate
  ? project.scenes.reduce((n, scene) => n + Array.from(projectCaption(scene.caption, true)).length, 0) : 0;
export function projectPacket(files: File[], options: VideoProjectOptions) {
  const manifest = new TextEncoder().encode(JSON.stringify({ ...options, files: files.map(f => f.size) }));
  if (manifest.length > 16384) throw new Error("The project manifest exceeds its limit.");
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, manifest.length);
  return new Blob([size, manifest, ...files], { type: "application/octet-stream" });
}
// Preserve the exact ASCII control-character exclusion without disabling lint.
const hasControlCharacters = (value: string) => Array.from(value).some(character => {
  const code = character.charCodeAt(0);
  return code <= 31 || code === 127;
});
export function projectProblems(files: File[], options: VideoProjectOptions): string[] {
  const problems: string[] = [];
  if (!options.attested) problems.push("Confirm the footage uses only synthetic or authorized non-personal content.");
  if (!options.title.trim() || options.title.length > 64 || !options.cta.trim() || options.cta.length > 40)
    problems.push("Enter a title (up to 64 characters) and call to action (up to 40 characters).");
  if (!files.length || files.length > projectSceneLimit || files.some(f => !["video/mp4","video/webm"].includes(f.type) || f.size < 16 || f.size > projectClipLimit) ||
      files.reduce((sum, f) => sum + f.size, 0) > projectTotalLimit)
    problems.push("Use MP4 or WebM clips, up to six files, 30 MB each and 60 MB in total.");
  if (!options.scenes.length || options.scenes.length > projectSceneLimit) problems.push("Add one to six scenes.");
  const used = new Set<number>();
  options.scenes.forEach((s, i) => {
    used.add(s.source);
    const duration = s.end - s.start;
    if (!Number.isInteger(s.source) || s.source < 0 || s.source >= files.length ||
        !Number.isInteger(s.start * 4) || !Number.isInteger(s.end * 4) ||
        s.start < 0 || s.start > 150 || s.end > 180 || duration < 6 || duration > 30)
      problems.push("Scene " + (i+1) + ": choose a valid clip and 6–30 seconds, in quarter-second increments.");
    if (s.caption.length > 85 || hasControlCharacters(s.caption) ||
        (options.narrate && (!s.caption.trim() || s.caption.trim().split(/\s+/).length > Math.floor(duration * 3.1))))
      problems.push("Scene " + (i+1) + ": use a short caption (85 characters maximum) that fits the narration time.");
  });
  if (used.size !== files.length) problems.push("Remove source clips that aren't used by a scene.");
  if (projectDuration(options.scenes) > projectDurationLimit) problems.push("Keep the finished video at or below two minutes, including opening and closing cards.");
  return problems;
}

const stamp = (seconds: number) => {
  const millis = Math.round(seconds * 1000);
  const hours = Math.floor(millis / 3600000);
  const minutes = Math.floor(millis / 60000) % 60;
  const secs = Math.floor(millis / 1000) % 60;
  return [hours, minutes, secs].map(n => String(n).padStart(2,"0")).join(":") + "." + String(millis % 1000).padStart(3,"0");
};
/** Scene-aligned subtitles; actual TTS may have leading/trailing pauses. */
export function projectVtt(project: VideoProjectOptions) {
  let at = 2;
  const blocks: string[] = [];
  for (const scene of project.scenes) {
    const end = at + scene.end - scene.start;
    const text = projectCaption(scene.caption, project.narrate);
    if (text) blocks.push(stamp(at) + " --> " + stamp(end) + "\n" + text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"));
    at = end;
  }
  return "WEBVTT\n\n" + blocks.join("\n\n") + "\n";
}

export interface StoryboardPreset {
  id: string; label: string; product: CreativeProduct; title: string; cta: string;
  shots: { label: string; caption: string; seconds: number }[];
}
/** Script starters, not factual results or AI-generated claims. All wording
 * is editable and subject to the current product's server-side copy rules. */
export const storyboardPresets: StoryboardPreset[] = [
  { id:"intel-tour", label:"Intel · product overview", product:"caremetric-intel", title:"Explore CareMetric Intel", cta:"Learn more",
    shots:[{label:"Market overview",caption:"Explore your market.",seconds:8},{label:"Provider comparison",caption:"Compare healthcare providers.",seconds:8},{label:"Reports",caption:"Review the available reports.",seconds:8}] },
  { id:"intel-expansion", label:"Intel · market expansion", product:"caremetric-intel", title:"Explore new healthcare markets", cta:"Learn more",
    shots:[{label:"Choose a market",caption:"Start with a county or market.",seconds:8},{label:"Review providers",caption:"Explore healthcare providers in the area.",seconds:10},{label:"Market comparison",caption:"Compare market information before making decisions.",seconds:10}] },
  ...[
    ["home-health","Home health"],["hospice","Hospice"],["snf","Skilled nursing"],["pch","Personal care"],["alf","Assisted living"]
  ].map(([id,label]): StoryboardPreset => ({ id:"intel-"+id,label:"Intel · "+label,product:"caremetric-intel",title:"Explore the "+label.toLowerCase()+" market",cta:"Learn more",
    shots:[{label:"Select market",caption:"Choose the geographic area.",seconds:8},{label:"Review providers",caption:"Review available provider information.",seconds:8},{label:"Review report",caption:"Explore market reports.",seconds:8}] })),
  { id:"carebase-onboard",label:"CareBase · onboarding",product:"carebase",title:"Getting started with CareBase",cta:"Explore CareBase",
    shots:[{label:"Dashboard",caption:"Start at the dashboard.",seconds:10},{label:"Navigation",caption:"Review the available sections.",seconds:10},{label:"Next steps",caption:"Explore the tools for your workflow.",seconds:10}] },
  { id:"carebase-training",label:"CareBase · training walkthrough",product:"carebase",title:"A CareBase walkthrough",cta:"Learn more",
    shots:[{label:"Open workflow",caption:"Open the appropriate section.",seconds:10},{label:"Demonstrate workflow",caption:"Review each step of the workflow.",seconds:12},{label:"Finish",caption:"Review your work before continuing.",seconds:8}] },
];

const storyboardFileSchema = z.object({
  version: z.literal(1), product: z.enum(["caremetric-intel","carebase"]),
  format: z.enum(["landscape","square","portrait","vertical"]), title: z.string().max(64), cta: z.string().max(40),
  attested: z.boolean(), narrate:z.boolean(), music:z.enum(["none","quiet","standard"]), transition:z.enum(["cut","fade"]),
  scenes:z.array(z.object({source:z.number().int().min(-1).max(5),start:z.number().min(0).max(150),
    end:z.number().min(6).max(180),zoom:z.union([z.literal(1),z.literal(1.15),z.literal(1.3)]),
    focus:z.enum(["center","top-left","top-right","bottom-left","bottom-right"]),caption:z.string().max(85),
    label:z.string().min(1).max(80)}).strict()).min(1).max(6)
}).strict();
export async function readStoryboard(file: File) {
  if (!file.size || file.size > 16384) throw new Error("Choose a storyboard JSON file under 16 KB.");
  let json:unknown;
  try { json=JSON.parse(await file.text()); } catch { throw new Error("This is not a valid storyboard JSON file."); }
  const parsed=storyboardFileSchema.safeParse(json);
  if(!parsed.success) throw new Error("The storyboard file does not match the supported project format.");
  const {scenes,version,...settings}=parsed.data;
  void version;
  if(scenes.some(s=>!Number.isInteger(s.start*4)||!Number.isInteger(s.end*4)||s.end-s.start<6||s.end-s.start>30||hasControlCharacters(s.caption))||
    projectDuration(scenes)>projectDurationLimit) throw new Error("The storyboard timing or captions are invalid.");
  // A storyboard has no media and no reusable authorization. Reconnect each
  // file manually and require a fresh attestation and provider selection.
  return { settings:{...settings,attested:false,narrate:false,music:"none" as const},
    scenes:scenes.map(({source,...scene})=>{void source;return scene;}) };
}
