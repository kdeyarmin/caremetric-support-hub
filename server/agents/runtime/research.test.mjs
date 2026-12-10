import { describe, expect, it, vi } from 'vitest';
import { aiModels } from '../../ai-assistance.mjs';
import { anthropicClient } from './client.mjs';
import { costCents, inputOnlyCents, searchCents, worstCaseCents } from './pricing.mjs';
import { fitResearchRound, inputTokenBound, minResearchRoundTokens, modelRunner, researchCeilingCents, thinkingRoomTokens, toolInputTokens } from './run.mjs';
import { serverTools, sourcesOf } from './tools.mjs';

const usage = (over = {}) => ({ input_tokens: 2000, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, server_tool_use: { web_search_requests: 2, web_fetch_requests: 1 }, ...over });
const searchBlock = { type: 'web_search_tool_result', tool_use_id: 'srvtoolu_1', content: [{ type: 'web_search_result', url: 'https://valleyhospice.org/services', title: 'Services', encrypted_content: 'x' }] };
const fetchBlock = { type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_2', content: { type: 'web_fetch_result', url: 'https://valleyhospice.org/careers', content: { type: 'document', title: 'Careers', source: { type: 'text', media_type: 'text/plain', data: 'Hiring a community liaison.' } } } };
const message = (over = {}) => ({ id: 'msg_1', type: 'message', role: 'assistant', model: aiModels.draft,
  content: [searchBlock, fetchBlock, { type: 'text', text: 'Valley Hospice serves Philadelphia. https://valleyhospice.org/services' }], stop_reason: 'end_turn', stop_sequence: null, usage: usage(), ...over });
const reply = body => ({ body, status: 200, headers: { 'content-type': 'application/json', 'request-id': 'req_r1' } });
const request = (over = {}) => ({ promptVersion: 'research.1', system: [{ text: 'Research one organization.', cache: true }], user: '{"organization":"Valley Hospice"}',
  tools: ['web_search', 'web_fetch'], maxSearches: 4, maxFetches: 3, maxRounds: 3, maxTokens: 3000, ceilingCents: 30, ...over });
const task = (over = {}) => ({ id: 't1', agentKey: 'marketing_manager', kind: 'growth.research', attempts: 1, agent: { modelTier: 'draft', toolAllowlist: ['growth_research', 'web_search', 'web_fetch'] }, ...over });

// The token counting endpoint is scripted apart (`count`: a number of tokens, or null for an endpoint that is down, when a round is
// sized by the bytes of its request), and `seen` holds the calls to the model only.
function fixture({ remaining = 300, steps = [reply(message())], count = null } = {}) {
  const seen = [], runs = [], counts = [];
  const fetchImpl = async (url, init) => {
    if (String(url).endsWith('/count_tokens')) {
      counts.push(JSON.parse(init.body));
      return new Response(JSON.stringify(count === null ? { type: 'error', error: { type: 'api_error', message: 'down' } } : { input_tokens: count }),
        { status: count === null ? 500 : 200, headers: { 'content-type': 'application/json' } });
    }
    seen.push(JSON.parse(init.body));
    const step = steps[Math.min(seen.length - 1, steps.length - 1)];
    return new Response(JSON.stringify(step.body), { status: step.status, headers: step.headers });
  };
  const store = {
    budget: vi.fn(async () => ({ remainingCents: remaining })),
    startRun: vi.fn(async () => { runs.push({ id: `run-${runs.length + 1}` }); return runs.at(-1).id; }),
    finishRun: vi.fn(async (id, outcome, used, summary, errorCode) => { Object.assign(runs.find(run => run.id === id), { outcome, usage: used, summary, errorCode }); }),
  };
  const runner = modelRunner({ client: anthropicClient({ apiKey: 'sk-test-key', fetchImpl }), store, log: () => {}, now: () => new Date('2026-11-13T15:00:00Z'), models: aiModels });
  return { runner, store, seen, runs, counts };
}

describe('server tools', () => {
  it('uses the current web tools on Sonnet and Opus 5.5 and the basic ones on Haiku, capped per request', () => {
    expect(serverTools('claude-sonnet-5-5', { tools: ['web_search', 'web_fetch'], maxSearches: 4, maxFetches: 3 })).toEqual([
      { type: 'web_search_20260209', name: 'web_search', max_uses: 4 },
      { type: 'web_fetch_20260209', name: 'web_fetch', max_uses: 3, max_content_tokens: 8000 }]);
    expect(serverTools('claude-haiku-5-5', { tools: ['web_search'], maxSearches: 2, maxFetches: 0 })).toEqual([{ type: 'web_search_20250305', name: 'web_search', max_uses: 2 }]);
  });
  it('collects every address a response saw', () => {
    expect(sourcesOf(message().content).map(source => source.url)).toEqual(['https://valleyhospice.org/services', 'https://valleyhospice.org/careers']);
    expect(sourcesOf([{ type: 'text', text: 'x', citations: [{ url: 'http://insecure.example/' }, { url: 'https://cited.example/a', title: 'A' }] }])).toEqual([{ url: 'https://cited.example/a', title: 'A' }]);
  });
});

describe('a research run', () => {
  it('sends the allowed tools without a schema, and books one run with its rounds, tool calls, tokens and search fees', async () => {
    const f = fixture();
    const result = await f.runner.research(task(), request());
    expect(f.seen[0].tools.map(tool => tool.name)).toEqual(['web_search', 'web_fetch']);
    expect(f.seen[0].output_config).toEqual({ effort: 'medium' });
    expect(f.seen[0]).not.toHaveProperty('output_config.format');
    const cents = costCents(aiModels.draft, { inputTokens: 2000, outputTokens: 300 }) + 2 * searchCents;
    expect(result).toMatchObject({ outcome: 'completed', searches: 2, fetches: 1, rounds: 1, text: expect.stringContaining('Philadelphia') });
    expect(result.costCents).toBeCloseTo(cents, 4);
    expect(result.sources).toHaveLength(2);
    expect(f.runs[0]).toMatchObject({ outcome: 'completed', usage: { rounds: 1, toolCalls: 3, inputTokens: 2000, outputTokens: 300 } });
    expect(f.runs[0].usage.costCents).toBeCloseTo(cents, 4);
  });

  it('continues a paused turn by sending it back unchanged, without a new user message', async () => {
    const paused = message({ stop_reason: 'pause_turn', content: [{ type: 'server_tool_use', id: 'srvtoolu_9', name: 'web_search', input: { query: 'valley hospice' } }] });
    const f = fixture({ steps: [reply(paused), reply(message())] });
    const result = await f.runner.research(task(), request());
    expect(result).toMatchObject({ outcome: 'completed', rounds: 2, searches: 4 });
    expect(f.seen[1].messages).toHaveLength(2);
    expect(f.seen[1].messages[1]).toEqual({ role: 'assistant', content: paused.content });
  });

  it('stops at the round limit or before a round that could pass the ceiling, keeping what it found and wrote', async () => {
    const paused = message({ stop_reason: 'pause_turn' });
    const rounds = fixture({ steps: [reply(paused)] });
    const limited = await rounds.runner.research(task(), request({ maxRounds: 2 }));
    expect(limited).toMatchObject({ outcome: 'stopped', stopped: 'rounds', rounds: 2 });
    expect(limited.text).toContain('Valley Hospice serves Philadelphia.');
    const ceiling = fixture({ steps: [reply(paused)] });
    const capped = await ceiling.runner.research(task(), request({ ceilingCents: 6 }));
    expect(capped).toMatchObject({ outcome: 'stopped', stopped: 'ceiling' });
    expect(capped.sources.length).toBeGreaterThan(0);
    expect(capped.text).toContain('Philadelphia');
    expect(capped.costCents).toBeLessThanOrEqual(6);
  });

  it('fits the first round into the ceiling too, with fewer output tokens and searches, and declines when not even that fits', async () => {
    // The full caps could cost more than 6 cents (3,000 output tokens, the room for reasoning and four searches), so the first round asks for less.
    const f = fixture();
    expect(await f.runner.research(task(), request({ ceilingCents: 6 }))).toMatchObject({ outcome: 'completed', rounds: 1 });
    const sent = f.seen[0];
    const worst = worstCaseCents(aiModels.draft, { inputTokens: inputTokenBound(sent), maxTokens: sent.max_tokens, cached: true })
      + sent.tools.find(tool => tool.name === 'web_search').max_uses * searchCents;
    expect(worst).toBeLessThanOrEqual(6);
    expect(sent.max_tokens).toBeLessThan(3000);
    expect(sent.max_tokens).toBeGreaterThanOrEqual(minResearchRoundTokens);
    // A ceiling that cannot cover the prompt, one search and the fewest output tokens makes no call at all, even with one round of the web
    // tools' pages allowed on top of it.
    const tiny = fixture();
    expect(await tiny.runner.research(task(), request({ ceilingCents: 1, user: JSON.stringify({ organization: 'Valley Hospice', notes: 'x'.repeat(60_000) }) })))
      .toMatchObject({ outcome: 'stopped', stopped: 'ceiling', rounds: 0, text: '', costCents: 0 });
    expect(tiny.seen).toHaveLength(0);
    // When the full caps fit, the round is asked for its text and the room for the model's reasoning, and the tool definitions are sent
    // exactly as configured.
    const roomy = fixture();
    await roomy.runner.research(task(), request());
    expect(roomy.seen[0]).toMatchObject({ max_tokens: 3000 + thinkingRoomTokens, tools: serverTools(aiModels.draft, { tools: ['web_search', 'web_fetch'], maxSearches: 4, maxFetches: 3 }) });
  });

  it('sends every round the tool definitions of the first, trimming only output tokens, and stops rather than change them', async () => {
    const paused = message({ stop_reason: 'pause_turn' });
    // The first round keeps its four searches; its continuation, with a longer conversation and less left, fits by asking for fewer output tokens only.
    const tight = fixture({ steps: [reply(paused), reply(message())] });
    expect(await tight.runner.research(task(), request({ ceilingCents: 9 }))).toMatchObject({ outcome: 'completed', rounds: 2 });
    expect(tight.seen).toHaveLength(2);
    expect(tight.seen[1].tools).toEqual(tight.seen[0].tools);
    expect(tight.seen[0].tools.find(tool => tool.name === 'web_search').max_uses).toBe(4);
    expect(tight.seen[1].max_tokens).toBeLessThan(3000);
    // A continuation that could not afford the same searches with the fewest output tokens stops at the ceiling. It used to ask for
    // fewer searches instead, which changed the tools and so the request's cached prefix.
    const short = fixture({ steps: [reply(paused), reply(message())] });
    expect(await short.runner.research(task(), request({ ceilingCents: 7.5 }))).toMatchObject({ outcome: 'stopped', stopped: 'ceiling', rounds: 1 });
    expect(short.seen).toHaveLength(1);
  });

  it('sizes each round by the provider\'s count of its prompt, so pages already read do not crowd out the next round', async () => {
    // A paused turn comes back with the pages it read: about 60,000 bytes here, which the byte bound would price as 60,000 tokens
    // (15 cents to write to the cache) and stop the research at its ceiling. Their real size is a fraction of that.
    const pages = { type: 'web_fetch_tool_result', tool_use_id: 'srvtoolu_3', content: { type: 'web_fetch_result', url: 'https://valleyhospice.org/about',
      content: { type: 'document', title: 'About', source: { type: 'text', media_type: 'text/plain', data: 'Valley Hospice has served the county since 1998. '.repeat(1200) } } } };
    const paused = message({ stop_reason: 'pause_turn', content: [pages] });
    const blind = fixture({ steps: [reply(paused), reply(message())] });
    expect(await blind.runner.research(task(), request({ ceilingCents: 20 }))).toMatchObject({ outcome: 'stopped', stopped: 'ceiling', rounds: 1 });
    const sized = fixture({ steps: [reply(paused), reply(message())], count: 900 });
    expect(await sized.runner.research(task(), request({ ceilingCents: 20 }))).toMatchObject({ outcome: 'completed', rounds: 2 });
    // One count per round, each of the conversation as it stood, with the tools and without max_tokens.
    expect(sized.counts).toHaveLength(2);
    expect(sized.counts[1].messages).toHaveLength(2);
    expect(sized.counts.every(body => Array.isArray(body.tools) && !('max_tokens' in body))).toBe(true);
  });

  it('keeps the text of a paused turn with the text that finishes it', async () => {
    const paused = message({ stop_reason: 'pause_turn', content: [searchBlock, { type: 'text', text: 'Valley Hospice opened a Bucks County office.' }] });
    const f = fixture({ steps: [reply(paused), reply(message())] });
    const result = await f.runner.research(task(), request());
    expect(result.outcome).toBe('completed');
    expect(result.text).toBe('Valley Hospice opened a Bucks County office.\n\nValley Hospice serves Philadelphia. https://valleyhospice.org/services');
  });

  it('refuses a tool the agent\'s allowlist does not name, and spends nothing past the day\'s budget', async () => {
    const f = fixture();
    await expect(f.runner.research(task({ agent: { modelTier: 'draft', toolAllowlist: ['growth_research'] } }), request())).rejects.toMatchObject({ code: 'tool_not_allowed' });
    await expect(f.runner.research(task(), request({ tools: ['code_execution'] }))).rejects.toMatchObject({ code: 'request_rejected' });
    expect(f.seen).toHaveLength(0);
    const poor = fixture({ remaining: 10 });
    // The run reserves the caller's ceiling and one round of what the web tools can bring in.
    const needed = Math.ceil(researchCeilingCents(aiModels.draft, request()));
    expect(needed).toBeGreaterThan(30);
    expect(await poor.runner.research(task(), request())).toMatchObject({ outcome: 'budget_exhausted', neededCents: needed });
    expect(poor.seen).toHaveLength(0);
  });

  it('counts the search results and pages a round can read as input, and allows one round of them on top of the ceiling (review R3)', () => {
    const spec = { system: [{ text: 'Find the site.' }], tools: ['web_search', 'web_fetch'], maxSearches: 3, maxFetches: 2, maxTokens: 600, ceilingCents: 10 };
    // Three searches at 4,000 tokens and two pages at the fetch tool's 8,000: 28,000 tokens, about 11 cents on the top model.
    expect(toolInputTokens(spec, 3)).toBe(28_000);
    expect(toolInputTokens({ ...spec, tools: ['web_search'] }, 3)).toBe(12_000);
    const allowance = inputOnlyCents(aiModels.draft, 28_000);
    expect(researchCeilingCents(aiModels.draft, spec)).toBeCloseTo(10 + allowance, 6);
    const fit = fitResearchRound(aiModels.draft, spec, 1000, 10 + allowance);
    expect(fit.worst).toBeCloseTo(worstCaseCents(aiModels.draft, { inputTokens: 1000, maxTokens: fit.maxTokens }) + fit.searches * searchCents
      + inputOnlyCents(aiModels.draft, toolInputTokens(spec, fit.searches)), 6);
    expect(fit.worst).toBeLessThanOrEqual(10 + allowance);
    // What the old bound said the full round could cost no longer covers it: the round is trimmed, or not made.
    const oldBound = worstCaseCents(aiModels.draft, { inputTokens: 1000, maxTokens: 600 }) + 3 * searchCents;
    const trimmed = fitResearchRound(aiModels.draft, spec, 1000, oldBound);
    expect(trimmed === null || trimmed.searches < 3 || trimmed.maxTokens < 600).toBe(true);
    // Fewer searches are chosen when the results of more would not fit.
    const perSearch = searchCents + inputOnlyCents(aiModels.draft, 4000);
    const roomForOne = worstCaseCents(aiModels.draft, { inputTokens: 1000, maxTokens: 600 }) + inputOnlyCents(aiModels.draft, 16_000) + 1.5 * perSearch;
    expect(fitResearchRound(aiModels.draft, spec, 1000, roomForOne)).toMatchObject({ maxTokens: 600, searches: 1 });
  });
});
