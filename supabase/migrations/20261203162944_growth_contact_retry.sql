-- Failed website reads are unknown, not evidence that a business has no address for 90 days.
-- Retain the usual no-address cooldown; retry transient failures once a day, behind unsearched businesses.
set local lock_timeout = '10s';
alter table private.growth_organizations add column contact_search_retry_at timestamptz;

-- Completing a search through the original writer also clears any retry, including after an application rollback.
do $$
declare d text := pg_get_functiondef('private.growth_record_contact(uuid,text,text)'::regprocedure);
begin
  if position('set contact_searched_at=now() where id=g.id' in d)=0 then
    raise exception 'Contact search completion changed; review retry integration' using errcode='55000';
  end if;
  execute replace(d,'set contact_searched_at=now() where id=g.id','set contact_searched_at=now(),contact_search_retry_at=null where id=g.id');
end $$;

create function private.growth_record_contact_search(p_org uuid,p_email text,p_source_url text,p_outcome text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
  perform private.require_hub_app_server();
  if p_outcome is null or p_outcome not in ('complete','unreachable')
    or (p_outcome='unreachable' and (p_email is not null or p_source_url is not null)) then
    raise exception 'Invalid contact search outcome' using errcode='22023';
  end if;
  -- The existing operation locks and validates the discovered business and still enforces address provenance and suppression.
  v_result := private.growth_record_contact(p_org,p_email,p_source_url);
  update private.growth_organizations
     set contact_search_retry_at=case when p_outcome='unreachable' then now()+interval '1 day' end
   where id=p_org;
  if p_outcome='unreachable' then return jsonb_build_object('found',false,'retrying',true); end if;
  return v_result;
end; $$;
revoke all on function private.growth_record_contact_search(uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function private.growth_record_contact_search(uuid,text,text,text) to hub_app_server;

create or replace function private.growth_contact_candidates(p_limit integer) returns jsonb
language plpgsql stable security definer set search_path='' as $$ begin
 perform private.require_hub_app_server();
 if p_limit is null or p_limit<1 or p_limit>20 then raise exception 'Invalid page' using errcode='22023'; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'domain',x.domain) order by x.reask,x.contact_searched_at nulls first,x.discovered_at,x.id),'[]'::jsonb) from (
  select g.id,g.domain,g.discovered_at,g.contact_searched_at,not y.missing as reask from private.growth_organizations g
  cross join lateral (select
    -- A completed search with no address waits 90 days; an unreadable site retries after a day.
    (g.contact_searched_at is null or g.contact_searched_at<now()-interval '90 days' or g.contact_search_retry_at<=now())
      and exists(select 1 from private.growth_opportunities o where o.organization_id=g.id and o.contact_id is null and o.stage in ('identified','researched','qualified')) as missing,
    -- A re-ask not yet sent whose role address or evidence would be too old for the claim: read again once a week.
    (g.contact_searched_at is null or g.contact_searched_at<now()-interval '7 days' or g.contact_search_retry_at<=now())
      and exists(select 1 from private.growth_opportunities o join private.growth_contacts c on c.id=o.contact_id
        where o.organization_id=g.id and o.owner_agent='marketing_manager' and o.stage='qualified' and o.memory ? 'reengagedAt' and c.eligibility='permitted'
          and not exists(select 1 from private.growth_messages m where m.opportunity_id=o.id and m.purpose='marketing' and m.attempted_at is not null
            and m.attempted_at>=case when (o.memory->>'reengagedAt') ~ '^\d{4}-\d{2}-\d{2}' then (o.memory->>'reengagedAt')::timestamptz end)
          and ((c.source_kind='role_address' and (c.verified_at is null or c.verified_at<now()-interval '80 days'))
            or not exists(select 1 from private.growth_evidence e where e.opportunity_id=o.id and e.observed_at>now()-interval '21 days'
              and e.observed_at<=now() and e.claim not like 'Research only, not for outreach:%'))) as reask) y
  where g.discovered_at is not null and not g.internal and g.tenant_id is null and (g.contact_search_retry_at is null or g.contact_search_retry_at<=now()) and (y.missing or y.reask)
  order by not y.missing,g.contact_searched_at nulls first,g.discovered_at,g.id limit p_limit) x);
end; $$;

