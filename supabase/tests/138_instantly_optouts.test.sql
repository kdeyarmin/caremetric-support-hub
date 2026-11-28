begin;
select plan(7);

-- Opt-outs reach Instantly (20261128230000_instantly_optouts.sql): every opt-out the Hub can name goes to Instantly's blocklist.
select ok((hub.get_backend_contract() -> 'features') ? 'platform.agents.instantly-optouts.v1', 'Opt-outs reaching Instantly is declared');
select ok(exists (select 1 from private.hub_settings where key = 'outreach.instantly_optouts' and kind = 'flag' and value is null),
  'Tell Instantly about opt-outs exists and keeps its default (on) until the owner sets it');
select ok(not has_table_privilege('hub_app_server', 'private.instantly_blocks', 'select')
  and not has_table_privilege('authenticated', 'private.instantly_blocks', 'select')
  and (select relrowsecurity from pg_class where oid = 'private.instantly_blocks'::regclass), 'What Instantly was told is closed to every role');
select ok(has_function_privilege('hub_app_server', 'private.outreach_block_next(integer)', 'execute')
  and not has_function_privilege('authenticated', 'private.outreach_block_next(integer)', 'execute')
  and not has_function_privilege('anon', 'private.outreach_block_done(text,text,boolean,text)', 'execute')
  and not has_function_privilege('service_role', 'private.outreach_block_counts()', 'execute'), 'Only the Hub server sends opt-outs to Instantly');
select throws_ok($$select private.outreach_block_next(10)$$, '42501', null, 'The sweep runs only on the Hub server''s connection');
select ok(position('email_suppressions' in pg_get_functiondef('private.outreach_block_next(integer)'::regprocedure)) > 0
  and position('owner_sequence_recipients' in pg_get_functiondef('private.outreach_block_next(integer)'::regprocedure)) > 0
  and position('audit_events' in pg_get_functiondef('private.outreach_block_done(text,text,boolean,text)'::regprocedure)) > 0,
  'The sweep reads the suppression and do-not-contact lists for every address the Hub holds, and each block is audited');
select ok(position('instantly_blocks' in pg_get_functiondef('private.state_launch_event(text,text,text)'::regprocedure)) > 0,
  'An opt-out Instantly reports is queued for Instantly''s blocklist');

select * from finish();
rollback;
