-- Owner direction, December 2, 2026: the highest intelligence works on everything the AI team does, with Claude Opus 5.5 as the top
-- model. The Hub's code now runs every tier of the team on Opus 5.5 (server/ai-assistance.mjs, agentModels) and gives each call room
-- for the model's reasoning (server/agents/runtime/run.mjs). What is left is a setting on each agent's own row: the effort its calls
-- ask the model for. The agents that write what a customer, a prospect or the public reads were seeded at "medium" (the SEO Analyst
-- at "low"); they move to "high" (the SEO Analyst, which suggests page titles and descriptions, to "medium").
--
-- The Marketing Manager is included because the answers to replies to its state launch campaigns are drafted under its task
-- (server/outreach/replies.mjs) and read this setting; its emails name their own effort in code (server/growth/draft.mjs).
-- Agents that call no model (Platform Engineer, Growth Manager, Account Manager) and the Chief of Staff, whose one call names its own
-- effort, are left as they are. Nothing else on a row changes: status, autonomy, budget and what each agent may do on its own stay
-- the owner's. A row already at the new value is not touched, so this is safe to apply twice.
update private.agents
   set config = jsonb_set(config, '{effort}', '"high"'::jsonb), updated_at = now()
 where key in ('content_marketer', 'creative_director', 'marketing_manager', 'sales_executive', 'social_manager', 'support_concierge')
   and config ->> 'effort' is distinct from 'high';

update private.agents
   set config = jsonb_set(config, '{effort}', '"medium"'::jsonb), updated_at = now()
 where key = 'seo_analyst'
   and coalesce(config ->> 'effort', 'low') = 'low';
