import { z } from "zod";
import { config } from "../lib/config";
import { sessionEvent, responseErrorMessage } from "../lib/appSession";
import { brandKitSchema, briefSchema, studioSchema, uploadResultSchema } from "./creativeProtocol";
import type { BrandKit, CreativeBrief, CreativePlatform, CreativeProduct, CreativeStatus, CreativeStudio, UploadResult } from "./creativeProtocol";
import { TeamApiError, teamClient } from "./teamClient";
import type { Decision } from "./teamProtocol";
import { hubFetch } from "../lib/stepUp";
import { projectPacket, projectTotalLimit } from "./videoProject";
import type { VideoProjectOptions } from "./videoProject";

async function post<S extends z.ZodType>(path: string, body: unknown, schema: S, signal?: AbortSignal): Promise<z.infer<S>> {
  if (config.demoMode) throw new TeamApiError(503, "The Creative Director is not available in the preview.");
  const response = await hubFetch(`/api/admin/creative/${path}`, {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    const message = responseErrorMessage(data) ?? "The request could not be completed.";
    throw new TeamApiError(response.status, message);
  }
  return schema.parse(data);
}

export interface StudioFilter { product: CreativeProduct | null; platform: CreativePlatform | null; status: CreativeStatus | null; offset: number; limit: number }
export interface NewBrief {
  product: CreativeProduct; goal: string; audience: string; platforms: CreativePlatform[]; formats: Array<"static" | "video">;
  videoLengths: Array<"6s" | "15s" | "30s" | "45-60s">; angle: string; offerCode: string | null; requestKey: string;
}
export type BrandKitPatch = Partial<Pick<BrandKit, "primaryColor" | "secondaryColor" | "accentColor" | "textColor" | "backgroundColor" | "headingFont" | "bodyFont" | "videoAvatarId" | "videoVoiceId">> & {
  voiceNotes?: string; requiredDisclaimers?: string[]; bannedPhrases?: string[]; captionsDefault?: boolean;
};

export interface ScreenEditOptions {
  product: CreativeProduct; format: "landscape" | "square" | "portrait" | "vertical"; start: number; end: number;
  zoom: 1 | 1.15 | 1.3; focus: "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right";
  title: string; cta: string; captionLines: string[]; narrate: boolean; attested: boolean;
}
const screenInfoSchema = z.object({ enabled: z.boolean(), narration: z.boolean(), workerAvailable: z.boolean(),
  projectEditor: z.boolean().optional(), projectMusic: z.boolean().optional(),
  recipes: z.array(z.object({ id: z.string(), label: z.string(), product: z.enum(["caremetric-intel", "carebase"]) })) });
export type ScreenStudioInfo = z.infer<typeof screenInfoSchema>;
async function screenFile(path: string, init: RequestInit, expected: "video/webm" | "video/mp4", max: number): Promise<File> {
  if (config.demoMode) throw new TeamApiError(503, "Screen editing is not available in the preview.");
  const response = await hubFetch("/api/admin/creative/" + path, { method: "POST", credentials: "same-origin", cache: "no-store",
    redirect: "error", signal: AbortSignal.timeout(240000), ...init });
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    throw new TeamApiError(response.status, responseErrorMessage(await response.json().catch(() => null)) ?? "The private recording could not be prepared.");
  }
  if (response.headers.get("content-type")?.split(";")[0] !== expected) throw new TeamApiError(502, "Unexpected recording response.");
  const blob = await response.blob();
  if (!blob.size || blob.size > max) throw new TeamApiError(502, "The recording exceeded its size limit.");
  return new File([blob], expected === "video/mp4" ? "screen-demo-review.mp4" : "demo-capture.webm", { type: expected });
}

export interface CreativeClient {
  screenInfo?(): Promise<ScreenStudioInfo>;
  screenAuto?(recipeId: string, attested: boolean): Promise<File>;
  screenRender?(file: File, options: ScreenEditOptions): Promise<File>;
  screenProject?(files: File[], options: VideoProjectOptions, signal?: AbortSignal): Promise<File>;
  studio(filter: StudioFilter, options: { signal: AbortSignal }): Promise<CreativeStudio>;
  setBrandKit(input: { product: CreativeProduct; kit: Record<string, unknown>; expectedVersion: number }): Promise<BrandKit>;
  addBrandFile(input: { product: CreativeProduct; kind: "logo" | "screenshot"; data: string; label?: string; attested: boolean }): Promise<BrandKit>;
  removeBrandFile(input: { id: string }): Promise<BrandKit>;
  createBrief(input: NewBrief): Promise<CreativeBrief>;
  /** Approve, reject or ask for changes (a rejection with a note), through the AI team's own decide route. */
  decide(input: { actionId: string; decision: "approve" | "reject"; note?: string }): Promise<Decision>;
  /** The owner's own finished video, sent as the raw MP4; it becomes approved creative for each chosen placement. */
  uploadVideo(input: { product: CreativeProduct; placements: string[]; label: string; attested: boolean; requestKey: string; file: File; videoScope?: string }): Promise<UploadResult>;
  /** A finished replacement package, staged for separate manual review. */
  importReplacementDrafts?(input: unknown): Promise<{assets: Array<{id:string; originalAssetId:string; already:boolean; status:string}>}>;
  /** A picked video's size and length, as the browser reads them (the server reads them again from the file). */
  videoInfo(file: File): Promise<{ width: number; height: number; durationSeconds: number }>;
}

export const creativeClient: CreativeClient = {
  screenInfo: () => post("screen-info", {}, screenInfoSchema),
  screenAuto: (recipeId, attested) => screenFile("screen-auto", { headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ recipeId, attested }) }, "video/webm", 30 * 1024 * 1024),
  screenRender: (file, options) => screenFile("screen-render", { headers: { "Content-Type": file.type, "X-Screen-Edit": encodeURIComponent(JSON.stringify(options)) },
    body: file }, "video/mp4", 60 * 1024 * 1024),
  screenProject: (files, options, signal) => screenFile("screen-project", { headers: { "Content-Type": "application/octet-stream" },
    body: projectPacket(files, options), signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(240000)]) }, "video/mp4", projectTotalLimit),
  studio: (filter, { signal }) => post("studio", Object.fromEntries(Object.entries(filter).filter(([, value]) => value !== null)), studioSchema, signal),
  setBrandKit: input => post("brandKit", input, brandKitSchema),
  addBrandFile: input => post("brandFile", input, brandKitSchema),
  removeBrandFile: input => post("removeBrandFile", input, brandKitSchema),
  createBrief: ({ offerCode, ...input }) => post("brief", offerCode ? { ...input, offerCode } : input, briefSchema),
  decide: input => teamClient.decide(input),
  uploadVideo: async ({ product, placements, label, attested, requestKey, file, videoScope }) => {
    if (config.demoMode) throw new TeamApiError(503, "The Creative Director is not available in the preview.");
    const response = await hubFetch("/api/admin/creative/video", {
      method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "video/mp4", "X-Creative-Product": product, "X-Creative-Placements": placements.join(","), "X-Creative-Label": encodeURIComponent(label),
        "X-Creative-Attested": attested ? "true" : "false", "X-Creative-Request": requestKey, ...(videoScope ? { "X-Creative-Video-Scope": videoScope } : {}) },
      body: file, signal: AbortSignal.timeout(600000),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
      const message = responseErrorMessage(data) ?? "The video could not be added.";
      throw new TeamApiError(response.status, message);
    }
    return uploadResultSchema.parse(data);
  },
  importReplacementDrafts: input => post("replacementDrafts",input,z.object({assets:z.array(z.object({id:z.string().uuid(),originalAssetId:z.string().uuid(),already:z.boolean(),status:z.string()}))})),
  videoInfo: file => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    const done = () => { URL.revokeObjectURL(url); video.removeAttribute("src"); };
    video.preload = "metadata";
    video.onloadedmetadata = () => { const info = { width: video.videoWidth, height: video.videoHeight, durationSeconds: Math.round(video.duration * 100) / 100 }; done(); resolve(info); };
    video.onerror = () => { done(); reject(new TeamApiError(400, "This file could not be read as a video.")); };
    video.src = url;
  }),
};

/** A file the owner picked, as base64 for the JSON body. */
export async function fileAsBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}
