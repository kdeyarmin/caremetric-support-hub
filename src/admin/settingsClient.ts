import { config } from "../lib/config";
import { sessionEvent, responseErrorMessage } from "../lib/appSession";
import { hubFetch } from "../lib/stepUp";

import { settingsViewSchema } from "./settingsProtocol";
import type { SettingsView, SettingValue } from "./settingsProtocol";
export { settingsViewSchema } from "./settingsProtocol";
export type { SettingsView, HubSetting, SettingValue } from "./settingsProtocol";

/** A failed settings request. The message is the server's reviewed text (for example "This setting changed. Refresh and review again."). */
export class SettingsApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code ?? (status === 401 ? "401" : status === 403 ? "403" : status === 503 ? "unconfigured" : "upstream");
  }
}

async function post(body: unknown, signal?: AbortSignal): Promise<SettingsView> {
  if (config.demoMode) throw new SettingsApiError(503, "Settings are not available in the preview.");
  const response = await hubFetch("/api/admin/settings", {
    method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error",
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event(sessionEvent));
    const message = responseErrorMessage(data) ?? "The request could not be completed.";
    throw new SettingsApiError(response.status, message);
  }
  const parsed = settingsViewSchema.safeParse(data);
  if (!parsed.success) throw new SettingsApiError(200, "The Hub responded, but its settings format could not be verified. Refresh before making another change.", "settings_response_invalid");
  return parsed.data;
}

export interface SettingsClient {
  view(options: { signal: AbortSignal }): Promise<SettingsView>;
  /** Saves one setting, or clears it (null) so its default applies. Returns every setting as saved. */
  save(input: { key: string; value: SettingValue; expectedChangedAt: string }): Promise<SettingsView>;
}

export const settingsClient: SettingsClient = {
  view: ({ signal }) => post({ action: "list" }, signal),
  save: input => post({ action: "save", ...input }),
};
