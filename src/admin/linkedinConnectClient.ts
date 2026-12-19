import { z } from "zod";
import { config } from "../lib/config";
import { sessionEvent, responseErrorMessage } from "../lib/appSession";
import { SettingsApiError } from "./settingsClient";
import { connectionCheckSchema } from "./socialConnectionsClient";
import { hubFetch } from "../lib/stepUp";

// Connect LinkedIn (server/social-connections.mjs): each of the Hub's two LinkedIn apps is authorized by signing in. No answer holds a secret.
export type LinkedInApp = "page" | "ads";
const finishSchema = z.object({
  connected: z.literal(true), app: z.enum(["page", "ads"]), renewsUntil: z.string().max(60).nullable(), check: connectionCheckSchema.nullable(),
}).strict();
export type LinkedInConnected = z.infer<typeof finishSchema>;

async function post(body: unknown): Promise<unknown> {
  if (config.demoMode) throw new SettingsApiError(503, "LinkedIn connections are unavailable in the preview.");
  const response = await hubFetch("/api/admin/linkedin-connect", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(45000),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    throw new SettingsApiError(response.status, responseErrorMessage(data) ?? "The LinkedIn connection could not be completed.");
  }
  return data;
}

export interface LinkedInConnectClient {
  /** LinkedIn's sign-in address for this app; the server sets the sealed state cookie. */
  start(app: LinkedInApp): Promise<{ url: string }>;
  finish(app: LinkedInApp, code: string, state: string): Promise<LinkedInConnected>;
}
export const linkedinConnectClient: LinkedInConnectClient = {
  start: async app => {
    const answer = z.object({ url: z.string().url().max(4096) }).strict().parse(await post({ action: "start", app }));
    if (!answer.url.startsWith("https://www.linkedin.com/oauth/v2/authorization?")) throw new SettingsApiError(502, "The sign-in address was not LinkedIn’s.");
    return answer;
  },
  finish: async (app, code, state) => finishSchema.parse(await post({ action: "finish", app, code, state })),
};

const day = 86400000;
export const shownDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
/** What a connection's renewal looks like to the owner: a date the Hub tracks, a warning within 30 days, or why it can't tell. */
export function renewalText(renewsUntil: string | null | undefined, tokenSaved: boolean, now = Date.now()): { warn: boolean; text: string } {
  if (renewsUntil && Number.isFinite(Date.parse(renewsUntil))) {
    const left = Math.floor((Date.parse(renewsUntil) - now) / day);
    if (left < 0) return { warn: true, text: `The yearly LinkedIn sign-in ran out on ${shownDate(renewsUntil)}. Choose Connect LinkedIn.` };
    if (left <= 30) return { warn: true, text: `The yearly LinkedIn sign-in runs out on ${shownDate(renewsUntil)}. Choose Connect LinkedIn before then.` };
    return { warn: false, text: `Renews on its own until ${shownDate(renewsUntil)}. The Hub warns you a month before.` };
  }
  return tokenSaved
    ? { warn: false, text: "Saved by hand, so the Hub can’t tell when its yearly sign-in runs out. Choose Connect LinkedIn once to have it tracked." }
    : { warn: false, text: "Not connected." };
}
