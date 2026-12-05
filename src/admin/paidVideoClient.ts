import { z } from "zod";
import { config } from "../lib/config";
import { sessionEvent, responseErrorMessage } from "../lib/appSession";
import { hubFetch } from "../lib/stepUp";
import { TeamApiError } from "./teamClient";
import { decisionSchema } from "./teamProtocol";

const template = z.object({ identity: z.string(), sha256: z.string(), link: z.string().url(), cta: z.string(), title: z.string(), message: z.string() });
const action = z.object({ id: z.string().uuid(), status: z.string(), result: z.unknown(), decidedAt: z.string().nullable() });
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const providerSchedule = z.object({ id: z.string().uuid(), hash, startAt: z.string(), endAt: z.string(), originalBindingHash: hash });
const receipt = z.object({ campaignGroupId: z.string(), campaignId: z.string(), creativeId: z.string(), videoId: z.string(), postId: z.string(),
  prepared: z.boolean(), launched: z.boolean(), review: z.string().nullable(), providerServing: z.boolean(), deliveryObserved: z.literal(false), checkedAt: z.string() });
// The December release closed as handled outside the Hub (December 5, 2026): what the owner read in Campaign Manager, as recorded.
const closure = z.object({ releaseId: z.string().uuid(), actionId: z.string().uuid(), reason: z.literal("linkedin_campaign_outside_hub"),
  linkedinCampaignId: z.string(), closedAt: z.string(), closedBy: z.string().uuid(),
  ownerReport: z.object({ campaignName: z.string(), campaignId: z.string(), status: z.string(), spentCents: z.number().int(), websiteVisits: z.number().int() }) });
const stateSchema = z.object({
  template, settingsReady: z.boolean(), laterStartReviewAvailable: z.boolean().optional(), campaignRetryReviewAvailable: z.boolean().optional(),
  closeAvailable: z.boolean().optional(),
  assets: z.array(z.object({ id: z.string().uuid(), label: z.string(), sha256: z.string(), durationSeconds: z.number(), url: z.string() })),
  release: z.object({ id: z.string().uuid(), binding: template.extend({ assetId: z.string().uuid(), startAt: z.string(), endAt: z.string() }),
    createdAt: z.string(), prepare: action, activation: action.nullable(), draftReceipt: receipt.nullable(), launchReceipt: receipt.nullable(),
    providerSchedule: providerSchedule.nullable().optional(), closure: closure.nullable().optional() }).nullable(),
});
export type PaidVideoState = z.infer<typeof stateSchema>;

async function post<S extends z.ZodType>(path: string, body: unknown, schema: S, timeout = 30000): Promise<z.infer<S>> {
  if (config.demoMode) throw new TeamApiError(503, "The paid video release is not available in the preview.");
  const response = await hubFetch(`/api/admin/${path}`, { method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    throw new TeamApiError(response.status, responseErrorMessage(data) ?? "The paid release could not be confirmed. Refresh its state before trying again.");
  }
  return schema.parse(data);
}
export const paidVideoClient = {
  state: () => post("creative/paidVideoState", {}, stateSchema),
  request: (input: { assetId: string; startAt: string; requestKey: string }) => post("creative/paidVideoRequest", input,
    z.object({ id: z.string().uuid(), actionId: z.string().uuid(), already: z.boolean() })),
  review: (input: { releaseId: string; actionId: string }) => post("creative/paidVideoReview", input, z.object({ id: z.string().uuid(), status: z.literal("proposed") })),
  reviewLaterStart: (input: { releaseId: string; actionId: string }) => post("creative/paidVideoLaterStartReview", input,
    z.object({ id: z.string().uuid(), status: z.string(), providerSchedule }), 120000),
  // Deletes the refused request's empty draft group on LinkedIn, then proposes a new start: allow for several provider reads.
  reviewCampaignRetry: (input: { releaseId: string; actionId: string }) => post("creative/paidVideoCampaignRetryReview", input,
    z.object({ id: z.string().uuid(), status: z.string(), providerSchedule }), 180000),
  // Records the flight as handled outside the Hub and stops the release; nothing is sent to LinkedIn.
  closeOutside: (input: { releaseId: string; actionId: string }) => post("creative/paidVideoCloseOutside", input, closure.extend({ already: z.boolean() })),
  decideSchedule: (input: { actionId: string; decision: "approve" | "reject"; note?: string; expectedBindingHash: string; expectedScheduleHash: string }) =>
    post("creative/paidVideoScheduleDecision", input, decisionSchema, 600000),
  // The standard audited owner decision, with enough time for the video upload and provider readbacks.
  decide: (input: { actionId: string; decision: "approve" | "reject"; note?: string }) => post("team/decide", input, decisionSchema, 600000),
};
export type PaidVideoClient = typeof paidVideoClient;
