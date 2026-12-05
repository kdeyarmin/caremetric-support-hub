-- One schedule for social posts (owner decision, December 5, 2026: "Implement your plan"). The December Intel feature series
-- (intel-features-2026-12) publishes at its dates on its own while the Social Media Manager is trusted with social posts, like every
-- other post the weekly plan schedules, instead of waiting for the owner to approve each of its eighteen remaining posts. The county
-- report revision (20261203211009) set them back to proposed, so none of them would have gone out on December 7.
--
-- Nothing about what is published changes: the release check still re-reads the exact copy (its hash in the ledger), the exact file
-- bytes, the Intel destination, the publishing window and the agent's state immediately before each post. Only the approval may now
-- be the software's, through private.agent_action_trusted, the same rule every automatically approved post is held to at publish
-- time: pausing the Social Media Manager, setting it to propose only, or taking social posts out of its automatic kinds ("Keep
-- approving" on the AI team page) stops every release post that has not gone out, and the owner can still reject any one of them.
set local lock_timeout = '10s';

create or replace function private.intel_organic_release_check(p_action uuid,p_execution integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a private.agent_actions%rowtype; r private.intel_organic_release_items%rowtype;
begin
  perform private.require_hub_app_server();
  select * into a from private.agent_actions where id=p_action;
  select * into r from private.intel_organic_release_items where action_id=p_action;
  if not found or a.kind is distinct from 'social.post' or a.agent_key is distinct from 'social_manager'
    or a.status is distinct from 'executing' or a.executions is distinct from p_execution
    -- The owner's decision, or the trust the Social Media Manager holds for social posts at this moment.
    or not private.agent_action_trusted(p_action,p_execution)
    or a.expires_at <= now() or (a.input->>'scheduledFor')::timestamptz > now()
    or r.input_sha256 is distinct from encode(sha256(convert_to(a.input::text,'UTF8')),'hex')
    or not private.intel_video_organic_allowed(r.asset_id)
    or not exists(select 1 from private.creative_assets ca join private.creative_files f on f.asset_id=ca.id
      where ca.id=r.asset_id and ca.status in ('approved','live') and ca.intel_video_sha256=r.sha256
        and f.sha256=r.sha256 and f.sha256=encode(sha256(f.bytes),'hex')) then
    raise exception 'The approved release, file or publishing window changed.' using errcode='55000';
  end if;
  return jsonb_build_object('ready',exists(select 1 from private.agents where key='social_manager' and status='active'),
    'destinationId',r.destination_id,'platform',r.platform,'sha256',r.sha256);
end; $$;
revoke all on function private.intel_organic_release_check(uuid,integer) from public, anon, authenticated, service_role;
grant execute on function private.intel_organic_release_check(uuid,integer) to hub_app_server;

-- The release posts still waiting for a decision, approved by the software as the weekly plan's posts are, while (and only while) the
-- Social Media Manager is active, acting and trusted with social posts. A post already decided, claimed, past its date or whose copy no
-- longer matches its ledger hash is left as it is. Each change is audited. Callable by the database owner only: this migration, and
-- the test that proves it.
create or replace function private.intel_organic_release_on_its_own() returns integer
language plpgsql security definer set search_path='' as $$
declare v_action private.agent_actions%rowtype; v_item private.intel_organic_release_items%rowtype; v_count integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('intel-organic-release:2026-12',0));
  if not exists(select 1 from private.agents where key='social_manager' and status='active' and autonomy='act'
      and jsonb_typeof(config->'auto_approve_kinds')='array' and (config->'auto_approve_kinds') ? 'social.post') then
    return 0;
  end if;
  for v_item in select r.* from private.intel_organic_release_items r order by r.episode, r.platform for update of r loop
    select * into v_action from private.agent_actions where id=v_item.action_id for update;
    if not found or v_action.kind is distinct from 'social.post' or v_action.agent_key is distinct from 'social_manager'
      or v_action.status is distinct from 'proposed' or v_action.decided_by is not null or v_action.executions<>0
      or v_action.executed_at is not null or v_action.result is not null or v_action.not_before is null or v_action.not_before<=now()
      or v_action.expires_at<=now() or v_action.input->>'organicRelease' is distinct from 'intel-features-2026-12'
      or v_item.input_sha256 is distinct from encode(sha256(convert_to(v_action.input::text,'UTF8')),'hex') then
      continue;
    end if;
    update private.agent_actions set status='auto_approved', updated_at=clock_timestamp() where id=v_action.id;
    insert into private.audit_events(action,entity_type,entity_id,changed_columns,metadata)
    values('social.release.auto_approved','agent_action',v_action.id,array['status'],
      jsonb_build_object('release','intel-features-2026-12','episode',v_item.episode,'platform',v_item.platform,
        'destinationId',v_item.destination_id,'inputSha256',v_item.input_sha256,'scheduledFor',v_action.input->>'scheduledFor',
        'previousStatus','proposed','reason','owner_decision_2026_12_05_one_schedule'));
    v_count := v_count+1;
  end loop;
  return v_count;
end; $$;
revoke all on function private.intel_organic_release_on_its_own() from public, anon, authenticated, service_role, hub_app_server;

do $$
declare v_count integer := private.intel_organic_release_on_its_own();
begin
  raise notice 'December Intel feature release: % waiting posts now publish on their own at their dates.', v_count;
end $$;

-- The release check must stay on the fenced server boundary and hold every post to the trust rule.
do $$
begin
  if not (select prosecdef and coalesce(proconfig @> array['search_path=""'],false) from pg_proc
      where oid='private.intel_organic_release_check(uuid,integer)'::regprocedure)
    or position('private.require_hub_app_server()' in pg_get_functiondef('private.intel_organic_release_check(uuid,integer)'::regprocedure))=0
    or position('private.agent_action_trusted(p_action,p_execution)' in pg_get_functiondef('private.intel_organic_release_check(uuid,integer)'::regprocedure))=0
    or not has_function_privilege('hub_app_server','private.intel_organic_release_check(uuid,integer)','EXECUTE')
    or has_function_privilege('authenticated','private.intel_organic_release_check(uuid,integer)','EXECUTE')
    or has_function_privilege('hub_app_server','private.intel_organic_release_on_its_own()','EXECUTE')
    or has_function_privilege('authenticated','private.intel_organic_release_on_its_own()','EXECUTE') then
    raise exception 'The organic release check must stay server-only and trust-checked.' using errcode='55000';
  end if;
end $$;
