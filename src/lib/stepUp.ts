/**
 * An SMS code once per session before owner commands (owner decision, November 29, 2026). A password session reads everything;
 * its first command answers 403 `step_up_required` (server/sms-auth.mjs, hub.authorize_app_command). `hubFetch` then asks the
 * person to confirm a text code (the StepUpDialog registers how) and, once they have, sends the same request again. A session
 * signed in by SMS code is never asked.
 */
type Confirm = () => Promise<boolean>;

let confirmHandler: Confirm | null = null;
let pending: Promise<boolean> | null = null;

/** The dialog that asks for a text code registers itself here; null when it is gone. */
export function setStepUpHandler(handler: Confirm | null): void {
  confirmHandler = handler;
}

/** Whether a response is the command gate asking for a text code. */
export async function isStepUpRequired(response: Response): Promise<boolean> {
  if (response.status !== 403) return false;
  try {
    const data: unknown = await response.clone().json();
    const error = data && typeof data === "object" && "error" in data ? (data as { error: unknown }).error : null;
    return Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === "step_up_required");
  } catch {
    return false;
  }
}

/** Asks for a text code once, however many requests were refused at the same time. */
export function confirmStepUp(): Promise<boolean> {
  if (!confirmHandler) return Promise.resolve(false);
  pending ??= confirmHandler().catch(() => false).finally(() => { pending = null; });
  return pending;
}

/**
 * `fetch` for the Hub's own API: a request refused for want of a text code asks for one, then is sent again once. A request whose
 * own timeout ran out while the person typed the code gets a fresh one; one the caller cancelled is not sent again.
 */
export async function hubFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(input, init);
  if (!(await isStepUpRequired(response))) return response;
  if (!(await confirmStepUp())) return response;
  const signal = init.signal;
  if (signal?.aborted && (signal.reason as { name?: string } | undefined)?.name !== "TimeoutError") return response;
  return fetch(input, { ...init, signal: signal?.aborted ? AbortSignal.timeout(60_000) : signal });
}
