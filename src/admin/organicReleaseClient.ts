import { z } from "zod";
import { hubFetch } from "../lib/stepUp";
import { responseErrorMessage, sessionEvent } from "../lib/appSession";
import { TeamApiError, teamClient } from "./teamClient";
import { uploadResultSchema } from "./creativeProtocol";

export const releasePlatforms = ["facebook", "instagram", "linkedin"] as const;
export type ReleasePlatform = typeof releasePlatforms[number];
const platform = z.enum(releasePlatforms);
const actionSchema = z.object({ id: z.uuid(), episode: z.number().int(), platform, destinationId: z.string(), assetId: z.uuid(), sha256: z.string(),
  status: z.string(), message: z.string(), scheduledFor: z.string(), expiresAt: z.string(), result: z.record(z.string(), z.unknown()).nullable(),
  decidedAt: z.string().nullable(), executedAt: z.string().nullable() });
const overviewSchema = z.object({
  agentStatus: z.string().nullable(),
  imports: z.array(z.object({ episode: z.number().int(), title: z.string(), sha256: z.string(), placements: z.array(z.string()) })),
  assets: z.array(z.object({ id: z.uuid(), episode: z.number().int(), platform: z.enum(["meta", "linkedin"]), title: z.string(), sha256: z.string(), scope: z.literal("all_markets"), status: z.string(), placement: z.string() })),
  actions: z.array(actionSchema),
  destinations: z.array(z.object({ platform, destinationId: z.string(), verified: z.boolean(), error: z.string().optional() })),
  catalog: z.object({ id: z.string(), product: z.literal("caremetric-intel"), scope: z.literal("all_markets"), timezone: z.string(), sectors: z.array(z.string()),
    destinations: z.record(platform, z.string()), posts: z.array(z.object({ episode: z.number().int(), sequence: z.number().int(), title: z.string(), sha256: z.string(), scheduledFor: z.string().nullable(), messages: z.record(platform, z.string()) })) }),
});
export type OrganicReleaseOverview = z.infer<typeof overviewSchema>;
export type OrganicReleaseAction = z.infer<typeof actionSchema>;
export interface ReleaseSelections { platforms: ReleasePlatform[]; assets: Array<{ episode: number; platform: ReleasePlatform; assetId: string }> }
async function post<S extends z.ZodType>(action: string, body: unknown, schema: S, signal?: AbortSignal): Promise<z.infer<S>> {
  const response = await hubFetch(`/api/admin/intel-organic-release/${action}`, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180000)]) : AbortSignal.timeout(180000) });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    throw new TeamApiError(response.status, responseErrorMessage(data) ?? "The release could not be confirmed. Refresh before trying again.");
  }
  return schema.parse(data);
}
export const organicReleaseClient = {
  overview: (signal?: AbortSignal) => post("overview", {}, overviewSchema, signal),
  prepare: (input: ReleaseSelections) => post("prepare", input, z.object({ created: z.number().int(), actions: z.array(actionSchema) })),
  importVideo: (input: { episode: number; attested: boolean }) => post("importVideo", input, uploadResultSchema),
  decide: teamClient.decide,
};
export type OrganicReleaseClient = typeof organicReleaseClient;
