begin;
select plan(6);

-- Owner direction 2026-12-02, "I don't want to approve anything" (20261202130000_owner_hands_off.sql).
select ok((select (c -> 'values') @> '["cancel_save", "trial_ended"]'::jsonb
    from private.agent_autonomy_steps s, jsonb_array_elements(s.changes) c
   where s.category = 'account_emails' and c ->> 'agent' = 'account_manager' and c ->> 'config_key' = 'auto_send_templates'),
  'The cancellation and ended-trial check-ins can be handed over with the other account emails');
select is((select status from private.agent_autonomy_steps where category = 'content_briefs'), 'held',
  'The SEO content briefs step ships held: a new database never starts automatic');
select is((select changes from private.agent_autonomy_steps where category = 'content_briefs'),
  '[{"agent": "seo_analyst", "config_key": "auto_approve_kinds", "values": ["growth.content"]}]'::jsonb,
  'It hands over the SEO Analyst''s content briefs, and nothing else');
select is((select (private.agent_autonomy_apply('content_briefs', 'automatic', null, 'test')) ->> 'status'), 'automatic',
  'Made automatic, as production is by the owner''s decision');
select ok((select config -> 'auto_approve_kinds' ? 'growth.content' from private.agents where key = 'seo_analyst'),
  'The SEO Analyst then records a content brief on its own');
select ok(position('status=''proposed''' in pg_get_functiondef('private.growth_propose_content(uuid,text,jsonb)'::regprocedure)) = 0,
  'A content brief is no longer put back to proposed when its agent is trusted with it');

select * from finish();
rollback;
