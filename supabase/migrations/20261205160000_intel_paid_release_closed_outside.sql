-- Close the December Intel video release as handled outside the Hub (owner decision, December 5, 2026: "Your recommendation").
--
-- On December 2 at 04:15 UTC LinkedIn refused the release's campaign request (HTTP 422, no politicalIntent) after the Hub created draft
-- campaign group 1262996744. The Hub recorded no campaign and never touched LinkedIn ads again. On December 5 the owner's reviewed
-- campaign retry was refused because the account now held that group as ACTIVE with one ACTIVE campaign: in Campaign Manager it is
-- "CareMetric Intel 2026-12 video", campaign 915255634, Website visits, $100.00 budget, continuous schedule, made and launched outside
-- the Hub. It had spent $42.13 for one website visit when the owner paused it that day and chose not to run the flight again.
--
-- This records that outcome once, for that exact refused step only, and stops the release for good: no retry, no later start, no
-- return for review and no execution of its steps afterwards. Nothing is sent to LinkedIn, the refused step's result, checkpoints and
-- history stay as they are, and the single December allocation stays reserved, so no second December flight can be created.
set local lock_timeout = '10s';

create table if not exists private.intel_paid_release_closures (
  release_id uuid primary key references private.intel_paid_video_releases(id) on delete restrict,
  action_id uuid not null unique references private.agent_actions(id) on delete restrict,
  reason text not null check (reason='linkedin_campaign_outside_hub'),
  linkedin_campaign_id text not null check (linkedin_campaign_id='915255634'),
  owner_report jsonb not null,
  closed_by uuid not null references auth.users(id),
  closed_at timestamptz not null default now()
);
alter table private.intel_paid_release_closures enable row level security;
revoke all on private.intel_paid_release_closures from public,anon,authenticated,service_role,hub_app_server;
drop trigger if exists intel_paid_release_closure_append_only on private.intel_paid_release_closures;
create trigger intel_paid_release_closure_append_only before update or delete on private.intel_paid_release_closures
  for each row execute function private.intel_paid_start_append_only();

-- What the owner read in Campaign Manager on December 5, 2026, kept with the closure as reported (the Hub cannot read it back).
create or replace function private.intel_paid_release_closure_report() returns jsonb
language sql immutable set search_path='' as $$
select jsonb_build_object('campaignName','CareMetric Intel 2026-12 video','campaignId','915255634','campaignGroupId','1262996744',
  'status','PAUSED','spentCents',4213,'websiteVisits',1,'budgetCents',10000,'schedule','continuous','reportedOn','2026-12-05',
  'source','LinkedIn Campaign Manager, read by the owner');
$$;
revoke all on function private.intel_paid_release_closure_report() from public,anon,authenticated,service_role,hub_app_server;

-- Once closed, a step of the release never moves again: every re-review, retry, decision and execution changes its status or input.
create or replace function private.intel_paid_release_closed_guard() returns trigger
language plpgsql security definer set search_path='' as $$ begin
  if exists(select 1 from private.intel_paid_release_closures where action_id=old.id) then
    raise exception 'This December release was closed as handled outside the Hub. Its steps do not run again.' using errcode='55000';
  end if;
  return new;
end $$;
revoke all on function private.intel_paid_release_closed_guard() from public,anon,authenticated,service_role,hub_app_server;
drop trigger if exists intel_paid_release_closed_guard on private.agent_actions;
create trigger intel_paid_release_closed_guard before update on private.agent_actions
  for each row when (old.kind='social.intel_paid_video' and (new.status is distinct from old.status or new.input is distinct from old.input))
  execute function private.intel_paid_release_closed_guard();

-- The reviewed campaign retry's owner request, unchanged except that a closed release is refused before LinkedIn is asked anything.
create or replace function hub.intel_paid_campaign_retry_review_context(p_release uuid,p_action uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb; source jsonb; c private.intel_paid_campaign_retries%rowtype; current_status text;
begin
  perform private.require_hub_app_server(); actor:=hub.authorize_app_command();
  perform pg_advisory_xact_lock(hashtextextended('ads.launch',0));
  if not exists(select 1 from private.intel_paid_video_releases where id=p_release and prepare_action=p_action) then
    raise exception 'Unknown release step.' using errcode='22023'; end if;
  if exists(select 1 from private.intel_paid_release_closures where release_id=p_release) then
    raise exception 'This December release was closed as handled outside the Hub. No retry is offered.' using errcode='55000'; end if;
  select * into c from private.intel_paid_campaign_retries where release_id=p_release;
  if found then
    select status into current_status from private.agent_actions where id=p_action;
    return jsonb_build_object('already',true,'id',p_action,'status',current_status,'providerSchedule',private.intel_paid_provider_schedule(p_release));
  end if;
  source:=private.intel_paid_campaign_retry_source(p_release,p_action);
  if source is null then raise exception 'Only the unchanged execution-8 campaign refusal qualifies.' using errcode='55000'; end if;
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values((actor->>'user_id')::uuid,'ads.intel_video_group_retire_requested','agent_action',p_action,
      jsonb_build_object('releaseId',p_release,'campaignGroupId',source->>'groupId','sourceExecution',8,'sourceSha256',source->>'sourceSha256'));
  return (source-'sourceSnapshot')||jsonb_build_object('already',false,'reviewerId',actor->>'user_id');
end $$;
revoke all on function hub.intel_paid_campaign_retry_review_context(uuid,uuid) from public,anon,service_role,hub_app_server;
grant execute on function hub.intel_paid_campaign_retry_review_context(uuid,uuid) to authenticated;

create or replace function private.intel_paid_release_closure_json(p_release uuid) returns jsonb
language sql stable set search_path='' as $$
select jsonb_build_object('releaseId',c.release_id,'actionId',c.action_id,'reason',c.reason,'linkedinCampaignId',c.linkedin_campaign_id,
  'ownerReport',c.owner_report,'closedBy',c.closed_by,'closedAt',to_char(c.closed_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
from private.intel_paid_release_closures c where c.release_id=p_release;
$$;
revoke all on function private.intel_paid_release_closure_json(uuid) from public,anon,authenticated,service_role,hub_app_server;

-- The owner's command. Only the exact refused campaign request qualifies: the December release's preparation, failed with LinkedIn's
-- HTTP 422 on the campaign request, with no draft or launch receipt and no activation step. Repeating it returns the same closure.
create or replace function hub.close_intel_paid_video_release(p_release uuid,p_action uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare actor jsonb; r private.intel_paid_video_releases%rowtype; a private.agent_actions%rowtype;
  refused jsonb:='{"error":"linkedin_invalid_request","linkedin":{"method":"POST","status":422,"resource":"adCampaigns"}}';
begin
  perform private.require_hub_app_server(); actor:=hub.authorize_app_command();
  perform pg_advisory_xact_lock(hashtextextended('ads.launch',0));
  select * into r from private.intel_paid_video_releases where id=p_release and prepare_action=p_action and month='2026-12' for update;
  if not found then raise exception 'Unknown release step.' using errcode='22023'; end if;
  if exists(select 1 from private.intel_paid_release_closures where release_id=r.id) then
    return private.intel_paid_release_closure_json(r.id)||jsonb_build_object('already',true); end if;
  select * into a from private.agent_actions where id=p_action for update;
  if r.activation_action is not null or r.draft_receipt is not null or r.launch_receipt is not null
    or a.kind<>'social.intel_paid_video' or a.status<>'failed' or a.result is distinct from refused
    or not exists(select 1 from private.ads_launch_reservations where action_id=a.id and month='2026-12') then
    raise exception 'Only the December release whose campaign request LinkedIn refused can be closed here.' using errcode='55000'; end if;
  insert into private.intel_paid_release_closures(release_id,action_id,reason,linkedin_campaign_id,owner_report,closed_by)
    values(r.id,a.id,'linkedin_campaign_outside_hub','915255634',private.intel_paid_release_closure_report(),(actor->>'user_id')::uuid);
  insert into private.audit_events(actor_id,action,entity_type,entity_id,metadata)
    values((actor->>'user_id')::uuid,'ads.intel_video_release_closed_outside_hub','agent_action',a.id,
      jsonb_build_object('releaseId',r.id,'bindingHash',r.binding_hash,'providerResult',a.result,'executions',a.executions,
        'campaignGroupId','1262996744','ownerReport',private.intel_paid_release_closure_report(),'allocationKept',true));
  return private.intel_paid_release_closure_json(r.id)||jsonb_build_object('already',false);
end $$;
revoke all on function hub.close_intel_paid_video_release(uuid,uuid) from public,anon,service_role,hub_app_server;
grant execute on function hub.close_intel_paid_video_release(uuid,uuid) to authenticated;

create or replace function hub.get_intel_paid_release_closure() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform hub.authorize_app_admin();
  return (select private.intel_paid_release_closure_json(r.id) from private.intel_paid_video_releases r where r.month='2026-12');
end $$;
revoke all on function hub.get_intel_paid_release_closure() from public,anon,service_role,hub_app_server;
grant execute on function hub.get_intel_paid_release_closure() to authenticated;

-- Advertise the reviewed release closure
do $$ declare contract jsonb:=hub.get_backend_contract(); feature text:='platform.agents.intel-paid-release-close.v1'; begin
  if not contract->'features' @> '["platform.agents.intel-paid-campaign-retry.v1"]'::jsonb then raise exception 'Apply the reviewed campaign retry first'; end if;
  if not contract->'features' @> to_jsonb(array[feature]) then contract:=jsonb_set(contract,'{features}',(contract->'features')||to_jsonb(array[feature])); end if;
  execute format('create or replace function hub.get_backend_contract() returns jsonb language sql stable security invoker set search_path='''' as %L','select '||quote_literal(contract::text)||'::jsonb');
end $$;
revoke all on function hub.get_backend_contract() from public;
grant execute on function hub.get_backend_contract() to anon,authenticated;

-- The closure stays an owner command on the fenced server boundary, and its evidence stays private.
do $$
declare f text;
begin
  foreach f in array array['hub.close_intel_paid_video_release(uuid,uuid)','hub.intel_paid_campaign_retry_review_context(uuid,uuid)'] loop
    if not (select prosecdef and coalesce(proconfig @> array['search_path=""'],false) from pg_proc where oid=f::regprocedure)
      or position('private.require_hub_app_server()' in pg_get_functiondef(f::regprocedure))=0
      or position('hub.authorize_app_command()' in pg_get_functiondef(f::regprocedure))=0
      or position('private.intel_paid_release_closures' in pg_get_functiondef(f::regprocedure))=0
      or has_function_privilege('anon',f,'EXECUTE') or has_function_privilege('hub_app_server',f,'EXECUTE') then
      raise exception 'The release closure must stay an owner command on the server boundary: %',f using errcode='55000';
    end if;
  end loop;
  if exists(select 1 from unnest(array['anon','authenticated','service_role','hub_app_server']) role
      where has_table_privilege(role,'private.intel_paid_release_closures','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
        or has_function_privilege(role,'private.intel_paid_release_closure_json(uuid)','EXECUTE')
        or has_function_privilege(role,'private.intel_paid_release_closed_guard()','EXECUTE')) then
    raise exception 'Release closure evidence must stay private.' using errcode='55000';
  end if;
end $$;
