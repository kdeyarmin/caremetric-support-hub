-- Only a closed category of the current permitted contact's stored role, never the title or a personal identifier.
-- A verified contact is not independent verification of a job title; this is conservative context, not an assertion about the recipient.
-- No table privileges, settings, message eligibility or sending behaviour are changed.
set local lock_timeout = '10s';
create or replace function private.growth_recipient_role(p_opportunity uuid, p_contact uuid, p_version integer, p_contact_version integer)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_role text;
begin
  perform private.require_hub_app_server();
  select lower(btrim(c.role)) into v_role
    from private.growth_opportunities o
    join private.growth_contacts c on c.id = o.contact_id and c.organization_id = o.organization_id
    join private.growth_organizations g on g.id = o.organization_id
    where o.id = p_opportunity and c.id = p_contact
      and o.version = p_version and c.version = p_contact_version
      and o.product = 'caremetric-intel' and not g.internal
      and c.eligibility = 'permitted' and c.verified_at is not null and c.source_kind <> 'role_address'
      and not private.growth_generic_address(c.email);
  return case
    when v_role in ('owner','administrator','executive director','chief executive officer','ceo','president','chief operating officer','coo','facility administrator') then 'executive'
    when v_role in ('director of business development','business development director','director of marketing','marketing director','director of sales and marketing','sales and marketing director','director of sales & marketing','marketing manager') then 'marketing_lead'
    when v_role in ('marketer','marketing coordinator','community liaison','clinical liaison','account executive','business development representative') then 'outreach'
    when v_role in ('admissions director','director of admissions','admissions coordinator','admissions manager') then 'admissions'
    when v_role in ('growth director','director of growth','growth manager','strategy director','director of strategy') then 'strategy'
    when v_role in ('director of nursing','clinical director','director of clinical services','chief nursing officer','don') then 'clinical'
    else 'unknown'
  end;
end;
$$;
revoke all on function private.growth_recipient_role(uuid,uuid,integer,integer) from public, anon, authenticated, service_role;
grant execute on function private.growth_recipient_role(uuid,uuid,integer,integer) to hub_app_server;
