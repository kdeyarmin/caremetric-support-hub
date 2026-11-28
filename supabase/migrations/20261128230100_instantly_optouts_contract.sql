-- Declares platform.agents.instantly-optouts.v1 once opt-outs reach Instantly (20261128230000): state launches are declared, the
-- setting exists, the record of what Instantly was told is closed to every role, its functions are the Hub server's alone and require
-- its connection, the sweep reads the suppression and do-not-contact lists, a block is audited, and an opt-out Instantly reports is
-- queued for Instantly's blocklist.
do $$
declare
  contract jsonb := hub.get_backend_contract();
  feature constant text := 'platform.agents.instantly-optouts.v1';
  fn text;
  d text;
begin
  if (contract @> '{"api_version":4,"features":["platform.agents.state-launches.v1"]}'::jsonb) is not true then
    raise exception 'Apply the state launches migrations first' using errcode = '55000';
  end if;
  if not exists (select 1 from private.hub_settings where key = 'outreach.instantly_optouts' and kind = 'flag') then
    raise exception 'The opt-out setting is missing' using errcode = '55000';
  end if;
  if not (select c.relrowsecurity from pg_class c where c.oid = 'private.instantly_blocks'::regclass)
     or exists (select 1 from unnest(array['anon', 'authenticated', 'service_role', 'hub_app_server']) x
                where has_table_privilege(x, 'private.instantly_blocks', 'select,insert,update,delete')) then
    raise exception 'The Instantly blocks must be closed to hub_app_server and every other role' using errcode = '55000';
  end if;
  foreach fn in array array['private.outreach_block_next(integer)', 'private.outreach_block_done(text,text,boolean,text)',
      'private.outreach_block_counts()', 'private.state_launch_event(text,text,text)'] loop
    if exists (select 1 from unnest(array['anon', 'authenticated', 'service_role']) x where has_function_privilege(x, fn, 'execute'))
       or not has_function_privilege('hub_app_server', fn, 'execute')
       or position('require_hub_app_server' in pg_get_functiondef(fn::regprocedure)) = 0 then
      raise exception 'The opt-out functions must be the Hub server''s alone and require its connection' using errcode = '55000';
    end if;
  end loop;
  d := pg_get_functiondef('private.outreach_block_next(integer)'::regprocedure);
  if position('email_suppressions' in d) = 0 or position('outreach_do_not_contact' in d) = 0 or position('state_launch_targets' in d) = 0
     or position('growth_contacts' in d) = 0 or position('owner_sequence_recipients' in d) = 0 then
    raise exception 'The sweep must read the suppression and do-not-contact lists for every address the Hub holds' using errcode = '55000';
  end if;
  if position('audit_events' in pg_get_functiondef('private.outreach_block_done(text,text,boolean,text)'::regprocedure)) = 0 then
    raise exception 'Each block must be audited' using errcode = '55000';
  end if;
  d := pg_get_functiondef('private.state_launch_event(text,text,text)'::regprocedure);
  if position('instantly_blocks' in d) = 0 or position('outreach_do_not_contact' in d) = 0 or position('email_suppressions' in d) = 0 then
    raise exception 'An opt-out Instantly reports must reach the do-not-contact list and Instantly''s blocklist' using errcode = '55000';
  end if;
  if not (contract -> 'features' @> to_jsonb(array[feature])) then
    contract := jsonb_set(contract, '{features}', (contract -> 'features') || to_jsonb(array[feature]));
  end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L',
    'select ' || quote_literal(contract::text) || '::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon, authenticated;
