-- Read only closed, non-identifying metadata from confirmed outreach to the exact current contact.
-- No previous subject, body, URL, provider identifier, customer reply or raw arm is returned.
set local lock_timeout = '10s';
create or replace function private.growth_previous_outreach(p_opportunity uuid, p_contact uuid, p_version integer, p_contact_version integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_focus text;
begin
  perform private.require_hub_app_server();
  select case when m.arms->>'angle' in ('referral_sources','territory','competitors','visit_prep','hospital_outcomes','slipping_sources')
    then m.arms->>'angle' else 'unknown' end into v_focus
  from private.growth_opportunities o
  join private.growth_contacts c on c.id=o.contact_id and c.organization_id=o.organization_id
  join private.growth_organizations g on g.id=o.organization_id
  join private.growth_messages m on m.opportunity_id=o.id and m.contact_id=c.id and m.contact_version=c.version
  where o.id=p_opportunity and c.id=p_contact and o.version=p_version and c.version=p_contact_version
    and o.product='caremetric-intel' and not g.internal
    and c.eligibility='permitted' and c.verified_at between now()-interval '90 days' and now()
    and not exists(select 1 from private.email_suppressions s where s.email_hash=encode(extensions.digest(c.email,'sha256'),'hex'))
    and m.purpose='marketing' and m.status in ('accepted','delivered') and m.withdrawn_at is null
    and m.attempted_at between now()-interval '90 days' and now()
    and nullif(btrim(m.provider_id),'') is not null
  order by m.attempted_at desc,m.id desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('previouslySent',true,'plannedFocus',v_focus);
end;
$$;
revoke all on function private.growth_previous_outreach(uuid,uuid,integer,integer) from public, anon, authenticated, service_role;
grant execute on function private.growth_previous_outreach(uuid,uuid,integer,integer) to hub_app_server;
