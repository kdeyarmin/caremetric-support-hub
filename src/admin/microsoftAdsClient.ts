import { z } from "zod";
import { config } from "../lib/config";
import { sessionEvent, responseErrorMessage } from "../lib/appSession";
import { SettingsApiError } from "./settingsClient";
import { hubFetch } from "../lib/stepUp";

// Microsoft Advertising reporting, connected by signing in (server/marketing/microsoft-connection.mjs). No answer ever holds a secret.
export const microsoftAdsStatusSchema = z.object({
  available: z.boolean(), redirectUri: z.string().url().max(500), clientId: z.string().max(100).nullable(), customerId: z.string().max(40).nullable(),
  connected: z.boolean(), connectedAt: z.string().max(60).nullable(), rotatedAt: z.string().max(60).nullable(), clientSecret: z.boolean(),
}).strict();
export type MicrosoftAdsStatus = z.infer<typeof microsoftAdsStatusSchema>;

async function post(body: unknown, signal?: AbortSignal): Promise<unknown> {
  if (config.demoMode) throw new SettingsApiError(503, "Microsoft Advertising is unavailable in the preview.");
  const response = await hubFetch("/api/admin/microsoft-ads", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    throw new SettingsApiError(response.status, responseErrorMessage(data) ?? "The Microsoft Advertising request could not be completed.");
  }
  return data;
}

export interface MicrosoftAdsClient {
  status(signal: AbortSignal): Promise<MicrosoftAdsStatus>;
  /** Microsoft's sign-in address for this owner; the server sets the sealed state cookie. */
  start(developerToken: string): Promise<{ url: string }>;
  finish(code: string, state: string): Promise<{ connected: true }>;
  disconnect(): Promise<{ connected: false }>;
}
export const microsoftAdsClient: MicrosoftAdsClient = {
  status: async signal => microsoftAdsStatusSchema.parse(await post({ action: "status" }, signal)),
  start: async developerToken => {
    const answer = z.object({ url: z.string().url().max(4096) }).strict().parse(await post({ action: "start", developerToken }));
    if (!answer.url.startsWith("https://login.microsoftonline.com/")) throw new SettingsApiError(502, "The sign-in address was not Microsoft’s.");
    return answer;
  },
  finish: async (code, state) => z.object({ connected: z.literal(true) }).strict().parse(await post({ action: "finish", code, state })),
  disconnect: async () => z.object({ connected: z.literal(false) }).strict().parse(await post({ action: "disconnect" })),
};
