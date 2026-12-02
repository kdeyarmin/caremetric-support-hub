/**
 * The one place the AI team imports the official Anthropic SDK, so the production image's build
 * proves it is installed. The Hub's case assistant keeps its own small fetch client
 * (server/ai-assistance.mjs); this one is for the agents, which need the SDK's request shape,
 * typed errors and request ids.
 *
 * Choices made here, not left to the SDK's defaults:
 * - The origin is pinned, so an ANTHROPIC_BASE_URL variable on the host cannot send customer
 *   text somewhere else.
 * - No automatic retry and a timeout of its own (90 seconds unless the run asks for longer; a run asks for three minutes, or up to
 *   five). The defaults (two retries, ten minutes) would outlive the scheduler's ten-minute limit for a task, and a call the scheduler
 *   has given up on would go on running and spending. A retry after a timeout or a dropped connection is also a
 *   second billable request whose cost the run (one reservation, one booked call) never sees. The
 *   scheduler's own retry makes the next attempt a separate run with its own budget check.
 * - The SDK's logger is off: its messages can name request details.
 * - `count` asks the provider how many tokens a request's prompt is (the token counting endpoint: free, and nothing is generated),
 *   so a call can be admitted against its real size instead of a bound several times larger. It has a short timeout of its own
 *   and the caller falls back to the bound when it fails, so it can never hold a task up.
 */
import Anthropic from '@anthropic-ai/sdk';
import { aiError } from './errors.mjs';

export const apiOrigin = 'https://api.anthropic.com';
export const requestTimeoutMs = 90_000;
export const countTimeoutMs = 8_000;

/**
 * `client` is for tests (anything with `messages.create`); `fetchImpl` swaps only the transport,
 * so a test can run the real SDK against a fake network.
 */
export function anthropicClient({ apiKey, client = null, fetchImpl = null, timeoutMs = requestTimeoutMs, maxRetries = 0 } = {}) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  const sdk = client ?? (key
    ? new Anthropic({ apiKey: key, baseURL: apiOrigin, timeout: timeoutMs, maxRetries, logLevel: 'off', ...(fetchImpl ? { fetch: fetchImpl } : {}) })
    : null);
  return {
    configured: sdk !== null,
    /** One Messages API call. Resolves to the response and the provider's request id; rejects with the SDK's own error. */
    async create(request, { signal, timeoutMs: callTimeoutMs = null } = {}) {
      if (!sdk) throw aiError('ai_not_configured');
      // A research round (server tools searching and reading) may need longer than an ordinary call; nothing else changes the timeout.
      const options = { ...(signal ? { signal } : {}), ...(callTimeoutMs ? { timeout: callTimeoutMs } : {}) };
      const message = await sdk.messages.create(request, Object.keys(options).length ? options : undefined);
      return { message, requestId: typeof message?._request_id === 'string' ? message._request_id : null };
    },
    /**
     * The provider's count of the prompt tokens in `request` (a Messages API body), or null when it gave none. Only what shapes the
     * prompt is sent: the model, the system blocks, the messages, the tools and the answer's format. Rejects with the SDK's own error.
     */
    async count(request, { signal } = {}) {
      if (!sdk) throw aiError('ai_not_configured');
      if (typeof sdk.messages?.countTokens !== 'function') return null;
      const { model, system, messages, tools, output_config: output } = request ?? {};
      const counted = await sdk.messages.countTokens({ model, messages, ...(system ? { system } : {}), ...(tools ? { tools } : {}), ...(output ? { output_config: output } : {}) },
        { timeout: countTimeoutMs, ...(signal ? { signal } : {}) });
      return Number.isInteger(counted?.input_tokens) && counted.input_tokens > 0 ? counted.input_tokens : null;
    },
  };
}
