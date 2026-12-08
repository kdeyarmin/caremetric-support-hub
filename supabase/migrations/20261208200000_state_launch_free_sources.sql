-- Free sources before Hunter (owner, 2026-12-08). A facility can be found from an address its own site publishes
-- (site_published), with no Hunter credit. The facility list shows that source and how many credits the lookup spent.
set local lock_timeout = '10s';

alter table private.state_launch_targets drop constraint if exists state_launch_targets_email_source_check;
alter table private.state_launch_targets add constraint state_launch_targets_email_source_check
  check (email_source in ('site_published', 'hunter_domain', 'hunter_finder', 'instantly_search'));

create or replace function hub.state_launch_detail(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$ begin
  perform hub.authorize_app_admin();
  if not exists (select 1 from private.state_launches where id = p_id) then raise exception 'Unknown launch' using errcode = 'P0002'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'ccn', t.ccn, 'setting', t.setting, 'name', t.name, 'city', t.city, 'county', t.county,
      'segment', t.segment, 'status', t.status, 'note', t.note, 'chainName', t.chain_name, 'personName', t.person_name, 'title', t.title,
      'email', t.email, 'domain', t.domain, 'emailSource', t.email_source, 'searches', t.searches) order by t.rank, t.segment, t.name), '[]'::jsonb)
    from (select x.*, case x.status when 'added' then 0 when 'found' then 1 when 'replied' then 2 when 'skipped' then 3 when 'not_found' then 4
      when 'pending' then 5 else 6 end as rank from private.state_launch_targets x where x.launch_id = p_id
      order by rank, x.segment, x.name limit 3000) t);
end; $$;
