/**
 * What a model call costs. The AI team's daily budgets are in cents, and the cost of a run is
 * written to the database only when the run ends, so this module has two jobs: price what a call
 * actually used, and price the worst case before it is made (the reservation the budget check
 * holds while the call is in flight).
 *
 * Prices are US dollars per million tokens, from the published Claude 5.5 price list. The table
 * is keyed by literal model ids, not by whatever `agentModels` currently names: pointing a tier at a
 * new model must not quietly give it the old model's rates. A model that is not in the table is
 * refused, so changing a tier in `agentModels` without pricing it stops the agents instead of letting
 * them spend unmetered, and a test holds the two together.
 *
 * Anthropic reports a call's prompt in three parts: `input_tokens` (not cached), the tokens read
 * from the cache and the tokens written to it. The first is billed at the input price, a cache
 * read at its own lower price, a five-minute cache write at 1.25 times the input price and a
 * one-hour cache write (a system block marked `cache: '1h'`) at twice. Haiku 5.5 is priced higher for the
 * whole call when the prompt, all three parts together, is over 100,000 tokens.
 */
import { aiError } from './errors.mjs';

const rate = (input, output, cacheRead) => Object.freeze({ input, output, cacheRead });

export const prices = Object.freeze({
  'claude-haiku-5-5': Object.freeze({ short: rate(0.10, 0.50, 0.01), long: rate(0.50, 2.50, 0.05), longAbove: 100_000 }),
  // Sonnet 5.5's cache reads are half Sonnet 5's: $0.10 per million.
  'claude-sonnet-5-5': Object.freeze({ short: rate(2, 10, 0.10) }),
  'claude-opus-5-5': Object.freeze({ short: rate(4, 20, 0.20) }),
});

/**
 * A rough estimate of tokens from characters, for sizing a prompt. It is NOT a bound: text in another
 * script, symbols or emoji can run denser than any characters-per-token guess. The reservation a call
 * is admitted against uses `inputTokenBound` in run.mjs instead, which cannot be too small.
 */
export const charsPerToken = 2.5;
export const estimateTokens = chars => Math.ceil(Math.max(Number(chars) || 0, 0) / charsPerToken);

const count = value => (Number.isFinite(value) && value > 0 ? value : 0);
const centsPerDollarPerMillion = 1 / 10_000;

function entryFor(model) {
  const entry = prices[model];
  if (!entry) throw aiError('unknown_model');
  return entry;
}

/**
 * Cents for a call that used `usage`. The result is rounded up at the fourth decimal (the database
 * keeps four), so a run is never recorded as cheaper than it was.
 */
export function costCents(model, usage = {}) {
  const entry = entryFor(model);
  const input = count(usage.inputTokens);
  const output = count(usage.outputTokens);
  const cacheRead = count(usage.cacheReadTokens);
  const cacheWrite = count(usage.cacheWriteTokens);
  const oneHour = Math.min(count(usage.cacheWriteOneHourTokens), cacheWrite);
  const prompt = input + cacheRead + cacheWrite;
  const price = entry.long && prompt > entry.longAbove ? entry.long : entry.short;
  const cents = (input * price.input + output * price.output + cacheRead * price.cacheRead
    + (cacheWrite - oneHour) * price.input * 1.25 + oneHour * price.input * 2) * centsPerDollarPerMillion;
  // toFixed first, so floating point noise (0.30000000000000004) cannot round a whole amount up.
  return Math.ceil(Number((cents * 10_000).toFixed(6))) / 10_000;
}

/**
 * The most a call could cost: `inputTokens` (the most the prompt can be, see `promptTokens` in run.mjs) at the
 * cache-write price when the request asks for a cache breakpoint (the first call after the cache lapsed writes
 * it), priced at the long-prompt rate when the bound crosses its threshold, and every output
 * token up to `maxTokens`. `cached` is false, true (the five-minute cache) or '1h' (the one-hour cache, written at twice the input price).
 */
export function worstCaseCents(model, { inputTokens, maxTokens, cached = false }) {
  const tokens = count(inputTokens);
  return costCents(model, { inputTokens: cached ? 0 : tokens, cacheWriteTokens: cached ? tokens : 0, cacheWriteOneHourTokens: cached === '1h' ? tokens : 0, outputTokens: maxTokens });
}

/** A web search's fee on top of tokens: $10 per 1,000 searches, one cent each. A web fetch costs only its tokens. */
export const searchCents = 1;

/** What a call whose outcome is unknown (a timeout, an abort, a dropped connection) is booked at: its input, as if it had been read. */
export const inputOnlyCents = (model, inputTokens) => costCents(model, { inputTokens: count(inputTokens) });
