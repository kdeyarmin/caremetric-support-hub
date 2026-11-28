begin;
select plan(12);

-- The AI team answers replies to the owner's Instantly campaigns (20261128200000_instantly_replies.sql).
select ok((hub.get_backend_contract() -> 'features') ? 'platform.agents.instantly-replies.v1', 'The Instantly replies feature is declared');
select ok(exists (select 1 from private.hub_settings where key = 'outreach.ai_replies' and kind = 'flag' and value is null),
  'Answering Instantly replies is a setting, on by the catalog''s default');
select ok(exists (select 1 from private.agent_autonomy_steps where category = 'cold_email_replies' and status = 'off'
    and changes = '[{"agent": "sales_executive", "config_key": "auto_approve_kinds", "values": ["outreach.reply"]}]'::jsonb)
  and not coalesce((select config -> 'auto_approve_kinds' ? 'outreach.reply' from private.agents where key = 'sales_executive'), false),
  'The answers have their own step, off until the owner hands them over');
select ok(not has_table_privilege('hub_app_server', 'private.outreach_report_claims', 'select')
  and not has_table_privilege('authenticated', 'private.outreach_report_claims', 'select'), 'The county report claims are closed to every role');
select ok(has_function_privilege('hub_app_server', 'private.outreach_reply_context(text,text)', 'execute')
  and not has_function_privilege('authenticated', 'private.outreach_report_claim(text,text)', 'execute')
  and not has_function_privilege('anon', 'private.outreach_report_release(text,text)', 'execute'), 'Only the Hub server reads a reply''s context and claims a report');
select throws_ok($$select private.outreach_report_claim('pat@example.org', 'PA')$$, '42501', null, 'A report is claimed only on the Hub server''s connection');

-- Supabase's test admin is not a superuser and cannot change session authorization (as in 121_campaign_creative_validation).
create or replace function private.require_hub_app_server() returns void
language plpgsql stable set search_path = '' as $$ begin return; end; $$;
select is(private.outreach_reply_context('57f2418a-c125-4fdb-b26d-a3fd04ff4f38', 'Pat@Example.org') - 'launchId',
  '{"state": "PA", "segment": "local", "reportSent": false, "target": null}'::jsonb,
  'A reply to Pennsylvania''s local campaign reads as Pennsylvania''s, in the local segment');
select is(private.outreach_reply_context('00000000-0000-4000-8000-000000000000', 'pat@example.org'), null::jsonb, 'A campaign no launch made has no context');
select is(array[private.outreach_report_claim('pat@example.org', 'PA'), private.outreach_report_claim('PAT@example.org', 'PA'), private.outreach_report_claim('pat@example.org', 'OH')],
  array[true, false, true], 'One county report per address and state');
select is(private.outreach_reply_context('57f2418a-c125-4fdb-b26d-a3fd04ff4f38', 'pat@example.org') -> 'reportSent', 'true'::jsonb, 'The context says the report went out');
select is(array[private.outreach_report_release('pat@example.org', 'PA'), private.outreach_report_claim('pat@example.org', 'PA')], array[true, true],
  'A report Intel could not send is claimed again next time');

-- Only the Sales Executive answers, one answer to each email a prospect sent.
insert into private.agent_tasks (id, agent_key, kind, request_key, status) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'sales_executive', 'outreach.reply', 'test:outreach:reply:1', 'running');
insert into private.agent_actions (task_id, agent_key, kind, target_kind, target_id, preview, input, status) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'sales_executive', 'outreach.reply', 'instantly_email', '0193aaaa-0000-7000-8000-000000000002', 'To: pat@example.org',
   '{"emailId": "0193aaaa-0000-7000-8000-000000000002"}', 'proposed');
select throws_ok($$insert into private.agent_actions (agent_key, kind, target_kind, target_id, preview, input, status) values
  ('sales_executive', 'outreach.reply', 'instantly_email', '0193aaaa-0000-7000-8000-000000000002', 'To: pat@example.org',
   '{"emailId": "0193aaaa-0000-7000-8000-000000000002"}', 'proposed')$$, '23505', null, 'A second answer to the same email is refused');

select * from finish();
rollback;
