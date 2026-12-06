begin;
select plan(4);

-- Marketing review of December 6, 2026: the weekly strategist judges the Instantly campaigns' week too, and a note can name one of
-- their figures to watch next Monday (20261206120000_strategist_instantly.sql).
select lives_ok($$ insert into private.agent_strategy_notes (week, constraint_key, headline, why, move, watch, chosen_by, prompt_version)
  values ('2026-11-30', 'engagement', 'h', 'w', 'm', 'instantlyReplies', 'rules', 'strategist.6') $$, 'A note can watch the Instantly campaigns'' replies');
select lives_ok($$ update private.agent_strategy_notes set constraint_key = 'deliverability', watch = 'instantlyBounceRate' where week = '2026-11-30' $$,
  'and their bounce rate');
select throws_ok($$ update private.agent_strategy_notes set watch = 'instantlyOpens' where week = '2026-11-30' $$, '23514', null,
  'A figure the strategist does not read is still refused');
select ok(hub.get_backend_contract() -> 'features' ? 'platform.agents.strategist-instantly.v1', 'The feature is declared');

select * from finish();
rollback;
