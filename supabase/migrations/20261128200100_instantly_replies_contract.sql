-- Declares platform.agents.instantly-replies.v1 once the AI team's answers to Instantly replies (20261128200000) are in place: the setting
-- exists, only the Sales Executive proposes an answer and only to one email a prospect sent, each such email gets at most one answer, the
-- county report claims are closed to every role, the Hub server's functions are its alone and require its connection, and the answers
-- have their own autonomy step, "Cold email replies", which hands over nothing else.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.instantly-replies.v1';
  d text;
  fn text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.state-launches.v1","platform.agents.sales-executive.v1","platform.agents.autonomy.v1"]}'::jsonb) is not true then
    raise exception 'Apply the state launches, Sales Executive and autonomy migrations first' using errcode = '55000';
  end if;
  if not exists (select 1 from private.hub_settings where key = 'outreach.ai_replies' and kind = 'flag') then
    raise exception 'The setting for answering Instantly replies is missing' using errcode = '55000';
  end if;
  select pg_get_constraintdef(oid) into d from pg_constraint
  where conrelid = 'private.agent_actions'::regclass and conname = 'agent_actions_kind_check';
  if d is null or position('''outreach.reply''' in d) = 0 then
    raise exception 'The answer to a cold email reply is not an admitted action kind' using errcode = '55000';
  end if;
  select pg_get_constraintdef(oid) into d from pg_constraint
  where conrelid = 'private.agent_actions'::regclass and conname = 'agent_actions_target_kind_check';
  if d is null or position('''instantly_email''' in d) = 0 then
    raise exception 'An Instantly email is not an admitted action target' using errcode = '55000';
  end if;
  select pg_get_constraintdef(oid) into d from pg_constraint
  where conrelid = 'private.agent_actions'::regclass and conname = 'agent_actions_outreach_reply_check' and convalidated;
  if d is null or position('sales_executive' in d) = 0 or position('instantly_email' in d) = 0 or position('emailId' in d) = 0 then
    raise exception 'Only the Sales Executive may answer, and only an email a prospect sent' using errcode = '55000';
  end if;
  select pg_get_indexdef(i.indexrelid) into d from pg_index i join pg_class c on c.oid = i.indexrelid
  where i.indrelid = 'private.agent_actions'::regclass and c.relname = 'agent_actions_outreach_reply_once' and i.indisunique;
  if d is null or position('outreach.reply' in d) = 0 then
    raise exception 'Each email a prospect sent must get at most one answer' using errcode = '55000';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'private.outreach_report_claims'::regclass)
     or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) x
                where has_table_privilege(x, 'private.outreach_report_claims', 'select,insert,update,delete')) then
    raise exception 'The county report claims must be closed to hub_app_server and every other role' using errcode = '55000';
  end if;
  foreach fn in array array['private.outreach_reply_context(text,text)', 'private.outreach_report_claim(text,text)',
      'private.outreach_report_release(text,text)'] loop
    if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) x where has_function_privilege(x, fn, 'execute'))
       or not has_function_privilege('hub_app_server', fn, 'execute')
       or position('require_hub_app_server' in pg_get_functiondef(fn::regprocedure)) = 0 then
      raise exception 'The reply functions must be the Hub server''s alone and require its connection' using errcode = '55000';
    end if;
  end loop;
  if not exists (select 1 from private.agent_autonomy_steps where category = 'cold_email_replies' and requires_feature = feature
      and changes = '[{"agent": "sales_executive", "config_key": "auto_approve_kinds", "values": ["outreach.reply"]}]'::jsonb) then
    raise exception 'The "Cold email replies" step must exist and hand over the answers alone' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
